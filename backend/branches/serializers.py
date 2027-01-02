import calendar
from datetime import date
from decimal import Decimal, ROUND_HALF_UP

from django.db import IntegrityError, transaction
from django.utils import timezone
from rest_framework import serializers

from inventory.models import (
    ItemSerial,
    Section,
    StockMovement,
    StoreItem,
    Supplier,
)
from inventory.serializers import (
    PartyInputSerializer,
    _resolve_party,
    user_from_code,
)
from inventory.services import clone_catalog_to_branch
from inventory.utils import normalize_phone

from .models import (
    Branch,
    Client,
    CommunicationLog,
    CommunicationTemplate,
    CustomerPrepayment,
    Delivery,
    Expense,
    FixedExpense,
    Sale,
    SaleKindChange,
    SaleLine,
    SaleStatusChange,
    SalePayment,
    TillDrawing,
    TradePayment,
    TillSession,
    TillSessionEdit,
    clean_branch_settings,
    delivery_enabled,
    merged_pos_settings,
    pos_defaults,
    till_required,
)
from .receipt_security import receipt_token


class BranchSerializer(serializers.ModelSerializer):
    password = serializers.CharField(
        write_only=True, required=False, max_length=6
    )
    created_by_name = serializers.CharField(
        source="created_by.full_name", read_only=True
    )
    settings = serializers.JSONField(
        source="pos_settings", required=False
    )
    # Per-section choice at registration: {"COUNTER": true, "SHELF": false}
    # — a truthy section clones the main-store catalog into the new
    # branch (items at qty 0); falsy sections start empty.
    same_stock = serializers.JSONField(write_only=True, required=False)
    # Write `suspended: true/false` to suspend/restore the branch;
    # `is_suspended`/`suspended_at` report the state on reads.
    suspended = serializers.BooleanField(write_only=True, required=False)
    is_suspended = serializers.BooleanField(read_only=True)
    # True when the requesting user is allocated to the branch — the
    # "Branch Login" shortcut lets members switch in without typing the
    # branch password.
    is_member = serializers.SerializerMethodField()

    class Meta:
        model = Branch
        fields = [
            "id",
            "name",
            "location",
            "place_id",
            "lat",
            "lng",
            "email",
            "contact",
            "password",
            "settings",
            "same_stock",
            "suspended",
            "is_suspended",
            "is_member",
            "suspended_at",
            "created_by_name",
            "created_at",
        ]
        read_only_fields = ["id", "suspended_at", "created_at"]

    def get_is_member(self, obj):
        request = self.context.get("request")
        user = getattr(request, "user", None)
        if user is None or not getattr(user, "is_authenticated", False):
            return False
        return any(m.pk == user.pk for m in obj.members.all())

    def to_representation(self, instance):
        data = super().to_representation(instance)
        # Serialized `settings` are the branch's effective settings:
        # the global defaults under its own pos_settings. Branches that
        # never saved settings therefore follow the dashboard defaults.
        if not hasattr(self, "_pos_defaults_cache"):
            self._pos_defaults_cache = pos_defaults()
        data["settings"] = merged_pos_settings(
            instance, self._pos_defaults_cache
        )
        # DecimalField serializes an unpinned shop as "" — emit null so
        # clients can't coerce it into a 0,0 origin.
        for key in ("lat", "lng"):
            if data.get(key) == "":
                data[key] = None
        return data

    def validate_settings(self, value):
        if not isinstance(value, dict):
            raise serializers.ValidationError(
                "Settings must be an object."
            )
        # pos_settings stores only the branch's real overrides — values
        # matching the global defaults stay inherited (so default
        # changes keep reaching the branch) and company-level blocks
        # (company/sections/apis/…) never get pinned into it.
        return clean_branch_settings(value)

    def validate_name(self, value):
        value = value.strip().upper()
        if not value:
            raise serializers.ValidationError("Branch name is required.")
        return value

    def validate_location(self, value):
        value = value.strip().upper()
        if not value:
            raise serializers.ValidationError("Branch location is required.")
        return value

    def validate_email(self, value):
        return value.strip().lower()

    def validate_contact(self, value):
        return value.strip()

    def validate_password(self, value):
        if not (len(value) == 6 and value.isdigit()):
            raise serializers.ValidationError(
                "Password must be exactly 6 digits."
            )
        return value

    def validate_same_stock(self, value):
        if not isinstance(value, dict):
            raise serializers.ValidationError(
                "same_stock must be an object keyed by section."
            )
        unknown = [k for k in value if k not in Section.values]
        if unknown:
            raise serializers.ValidationError(
                f"Unknown sections: {', '.join(unknown)}."
            )
        return {k: bool(v) for k, v in value.items()}

    def validate(self, attrs):
        if self.instance is None and not attrs.get("password"):
            raise serializers.ValidationError(
                {"password": "A login password is required."}
            )
        # The shop pin travels as a pair — half a pin can't price a
        # rider's trip.
        lat = attrs.get(
            "lat", self.instance.lat if self.instance else None
        )
        lng = attrs.get(
            "lng", self.instance.lng if self.instance else None
        )
        if (lat is None) != (lng is None):
            raise serializers.ValidationError(
                {"lat": "Latitude and longitude are set together."}
            )
        if lat is not None and not (-90 <= lat <= 90):
            raise serializers.ValidationError(
                {"lat": "Latitude must be between -90 and 90."}
            )
        if lng is not None and not (-180 <= lng <= 180):
            raise serializers.ValidationError(
                {"lng": "Longitude must be between -180 and 180."}
            )
        return attrs

    def create(self, validated_data):
        raw_password = validated_data.pop("password")
        same_stock = validated_data.pop("same_stock", None) or {}
        with transaction.atomic():
            branch = Branch(**validated_data)
            branch.set_password(raw_password)
            branch.save()
            sections = [s for s in Section.values if same_stock.get(s)]
            if sections:
                clone_catalog_to_branch(
                    branch, sections=sections, user=branch.created_by
                )
        return branch

    def update(self, instance, validated_data):
        raw_password = validated_data.pop("password", None)
        # Registration-only input — ignored on updates.
        validated_data.pop("same_stock", None)
        suspended = validated_data.pop("suspended", None)
        for attr, value in validated_data.items():
            setattr(instance, attr, value)
        if raw_password:
            instance.set_password(raw_password)
        if suspended is True and not instance.suspended_at:
            instance.suspended_at = timezone.now()
        elif suspended is False:
            instance.suspended_at = None
        instance.save()
        return instance


class BranchLoginSerializer(serializers.Serializer):
    # Optional — users allocated to the branch sign in without it.
    password = serializers.CharField(
        max_length=64, required=False, allow_blank=True
    )


class BranchOptionSerializer(serializers.ModelSerializer):
    """Minimal branch details for the public sign-in picker."""

    class Meta:
        model = Branch
        fields = ["id", "name", "location"]


class BranchSignInSerializer(serializers.Serializer):
    branch = serializers.PrimaryKeyRelatedField(
        queryset=Branch.objects.all()
    )
    password = serializers.CharField(max_length=64)

    def validate(self, attrs):
        if attrs["branch"].is_suspended:
            raise serializers.ValidationError(
                {"password": "This branch is suspended."}
            )
        if not attrs["branch"].check_password(attrs["password"]):
            raise serializers.ValidationError(
                {"password": "Incorrect branch password."}
            )
        return attrs


class ClientSerializer(serializers.ModelSerializer):
    class Meta:
        model = Client
        fields = ["id", "name", "phone", "created_at"]
        read_only_fields = ["id", "created_at"]


class ClientInputSerializer(serializers.Serializer):
    id = serializers.IntegerField(required=False)
    name = serializers.CharField(
        required=False, allow_blank=True, max_length=150
    )
    phone = serializers.CharField(
        required=False, allow_blank=True, max_length=30
    )

    def validate_name(self, value):
        return value.strip().upper()

    def validate_phone(self, value):
        value = value.strip()
        if not value:
            return value
        phone = normalize_phone(value)
        if not phone:
            raise serializers.ValidationError(
                "Enter a valid phone number, e.g. +254712345678."
            )
        return phone

    def validate(self, attrs):
        # Either field alone is enough — a name-only account carries no
        # number, and a bare number doubles as the account name.
        if not attrs.get("id") and not (
            attrs.get("name") or attrs.get("phone")
        ):
            raise serializers.ValidationError(
                {"phone": "Enter the client's name or phone number."}
            )
        return attrs


class SaleLineInputSerializer(serializers.Serializer):
    item = serializers.PrimaryKeyRelatedField(
        queryset=StoreItem.objects.all()
    )
    qty = serializers.DecimalField(
        max_digits=12,
        decimal_places=6,
        required=False,
        min_value=Decimal("0.000001"),
    )
    serials = serializers.ListField(
        child=serializers.CharField(max_length=100, allow_blank=True),
        required=False,
    )
    # Discounted unit price — only honoured when the branch's POS
    # settings allow discounts; checked in SaleCreateSerializer.validate.
    price = serializers.DecimalField(
        max_digits=12,
        decimal_places=2,
        required=False,
        min_value=Decimal("0"),
    )

    def validate_serials(self, values):
        return [
            cleaned
            for v in values
            if (cleaned := v.strip().upper())
        ]


class SaleLineSerializer(serializers.ModelSerializer):
    line_total = serializers.SerializerMethodField()

    class Meta:
        model = SaleLine
        fields = [
            "id",
            "item",
            "item_name",
            "unit_of_measure",
            "qty",
            "unit_price",
            "serials",
            "line_total",
        ]

    def get_line_total(self, obj):
        return obj.line_total


class ExpenseSerializer(serializers.ModelSerializer):
    supplier_name = serializers.CharField(
        source="supplier.name", read_only=True
    )
    supplier_contact = serializers.CharField(
        source="supplier.contact", read_only=True
    )
    branch_name = serializers.CharField(
        source="branch.name", read_only=True, default=None
    )
    created_by_name = serializers.CharField(
        source="created_by.full_name", read_only=True, default=None
    )

    class Meta:
        model = Expense
        fields = [
            "id",
            "supplier",
            "supplier_name",
            "supplier_contact",
            "branch",
            "branch_name",
            "description",
            "amount",
            "mode",
            "created_by_name",
            "created_at",
        ]
        read_only_fields = ["id", "created_at"]


class ExpenseCreateSerializer(serializers.Serializer):
    supplier = PartyInputSerializer(required=False, allow_null=True)
    branch = serializers.PrimaryKeyRelatedField(
        queryset=Branch.objects.all(), required=False, allow_null=True
    )
    description = serializers.CharField(
        required=False, allow_blank=True, max_length=255
    )
    amount = serializers.DecimalField(
        max_digits=14, decimal_places=2, min_value=Decimal("0.01")
    )
    mode = serializers.ChoiceField(
        choices=SalePayment.Mode.choices, default=SalePayment.Mode.CASH
    )

    def validate_description(self, value):
        return value.strip().upper()

    def validate(self, attrs):
        # Money can only leave through an open till — the picked branch's
        # till (or the general till for a no-branch expense) must be open.
        # A branch that switched till usage off in its POS settings never
        # opens one, so it's exempt.
        branch = attrs.get("branch")
        if branch is not None and not till_required(branch):
            return attrs
        qs = TillSession.objects.filter(is_open=True)
        qs = (
            qs.filter(branch=branch)
            if branch is not None
            else qs.filter(branch__isnull=True)
        )
        if not qs.exists():
            raise serializers.ValidationError(
                "The till for this branch is closed — open it before "
                "recording an expense."
            )
        return attrs

    def create(self, validated_data):
        supplier = _resolve_party(
            Supplier, validated_data.get("supplier")
        )
        # Till-side posts (branch token) pass the signature-code user as
        # `recorded_by`; staff posts fall back to request.user, which is
        # anonymous on the branch-token endpoint.
        recorded_by = self.context.get("recorded_by")
        if recorded_by is None:
            user = self.context["request"].user
            recorded_by = user if user.is_authenticated else None
        return Expense.objects.create(
            supplier=supplier,
            branch=validated_data.get("branch"),
            description=validated_data.get("description", ""),
            amount=validated_data["amount"],
            mode=validated_data["mode"],
            created_by=recorded_by,
        )


class FixedExpenseSerializer(serializers.ModelSerializer):
    supplier_name = serializers.CharField(
        source="supplier.name", read_only=True, default=None
    )
    supplier_contact = serializers.CharField(
        source="supplier.contact", read_only=True, default=None
    )
    branch_name = serializers.CharField(
        source="branch.name", read_only=True, default=None
    )
    created_by_name = serializers.CharField(
        source="created_by.full_name", read_only=True, default=None
    )
    next_due = serializers.SerializerMethodField()

    class Meta:
        model = FixedExpense
        fields = [
            "id",
            "name",
            "supplier",
            "supplier_name",
            "supplier_contact",
            "branch",
            "branch_name",
            "amount",
            "due_day",
            "note",
            "active",
            "next_due",
            "created_by_name",
            "created_at",
        ]
        read_only_fields = ["id", "created_at"]

    def get_next_due(self, obj):
        # Next occurrence of the due day — clamped for short months
        # (a "31st" bill lands on the 28th/30th in shorter months).
        today = timezone.localdate()
        y, m = today.year, today.month
        day = min(obj.due_day, calendar.monthrange(y, m)[1])
        if date(y, m, day) < today:
            y, m = (y + 1, 1) if m == 12 else (y, m + 1)
            day = min(obj.due_day, calendar.monthrange(y, m)[1])
        return date(y, m, day).isoformat()


class FixedExpenseWriteSerializer(serializers.Serializer):
    name = serializers.CharField(max_length=120)
    supplier = PartyInputSerializer(required=False, allow_null=True)
    branch = serializers.PrimaryKeyRelatedField(
        queryset=Branch.objects.all(), required=False, allow_null=True
    )
    amount = serializers.DecimalField(
        max_digits=14, decimal_places=2, min_value=Decimal("0.01")
    )
    due_day = serializers.IntegerField(min_value=1, max_value=31)
    note = serializers.CharField(
        required=False, allow_blank=True, max_length=255
    )
    active = serializers.BooleanField(required=False, default=True)

    def validate_name(self, value):
        return value.strip().upper()

    def validate_note(self, value):
        return value.strip().upper()

    def create(self, validated_data):
        return FixedExpense.objects.create(
            name=validated_data["name"],
            supplier=_resolve_party(
                Supplier, validated_data.get("supplier")
            ),
            branch=validated_data.get("branch"),
            amount=validated_data["amount"],
            due_day=validated_data["due_day"],
            note=validated_data.get("note", ""),
            active=validated_data.get("active", True),
            created_by=self.context["request"].user,
        )

    def update(self, instance, validated_data):
        if "supplier" in validated_data:
            instance.supplier = _resolve_party(
                Supplier, validated_data["supplier"]
            )
        for field in (
            "name",
            "branch",
            "amount",
            "due_day",
            "note",
            "active",
        ):
            if field in validated_data:
                setattr(instance, field, validated_data[field])
        instance.save()
        return instance


class CustomerPrepaymentSerializer(serializers.ModelSerializer):
    client_name = serializers.CharField(
        source="client.name", read_only=True
    )
    client_phone = serializers.CharField(
        source="client.phone", read_only=True
    )
    branch_name = serializers.CharField(
        source="branch.name", read_only=True, default=None
    )
    created_by_name = serializers.CharField(
        source="created_by.full_name", read_only=True, default=None
    )

    class Meta:
        model = CustomerPrepayment
        fields = [
            "id",
            "client",
            "client_name",
            "client_phone",
            "branch",
            "branch_name",
            "note",
            "amount",
            "mode",
            "created_by_name",
            "created_at",
        ]
        read_only_fields = ["id", "created_at"]


class CustomerPrepaymentCreateSerializer(serializers.Serializer):
    client = ClientInputSerializer()
    branch = serializers.PrimaryKeyRelatedField(
        queryset=Branch.objects.all(), required=False, allow_null=True
    )
    note = serializers.CharField(
        required=False, allow_blank=True, max_length=255
    )
    amount = serializers.DecimalField(
        max_digits=14, decimal_places=2, min_value=Decimal("0.01")
    )
    mode = serializers.ChoiceField(
        choices=SalePayment.Mode.choices, default=SalePayment.Mode.CASH
    )

    def validate_note(self, value):
        return value.strip().upper()

    def create(self, validated_data):
        client = SaleCreateSerializer._resolve_client(
            validated_data["client"]
        )
        if client is None:
            raise serializers.ValidationError(
                {"client": "Enter the client's details."}
            )
        return CustomerPrepayment.objects.create(
            client=client,
            branch=validated_data.get("branch"),
            note=validated_data.get("note", ""),
            amount=validated_data["amount"],
            mode=validated_data["mode"],
            created_by=self.context["request"].user,
        )


class TradePaymentSerializer(serializers.ModelSerializer):
    trade_party_name = serializers.CharField(
        source="trade_party.name", read_only=True
    )
    branch_name = serializers.CharField(
        source="branch.name", read_only=True, default=None
    )
    # The converted sale's receipt number — what the printed slip and
    # the receipts list know the payment as.
    receipt_no = serializers.CharField(
        source="sale.receipt_no", read_only=True, default=None
    )
    sale_cancelled = serializers.SerializerMethodField()
    created_by_name = serializers.CharField(
        source="created_by.full_name", read_only=True, default=None
    )

    def get_sale_cancelled(self, p):
        return bool(p.sale_id and p.sale.is_cancelled)

    class Meta:
        model = TradePayment
        fields = [
            "id",
            "trade_party",
            "trade_party_name",
            "branch",
            "branch_name",
            "sale",
            "receipt_no",
            "sale_cancelled",
            "note",
            "amount",
            "mode",
            "mpesa_code",
            "lines",
            "created_by_name",
            "created_at",
        ]
        read_only_fields = ["id", "created_at"]


class SalePaymentSerializer(serializers.ModelSerializer):
    created_by_name = serializers.CharField(
        source="created_by.full_name", read_only=True, default=None
    )

    class Meta:
        model = SalePayment
        fields = [
            "id",
            "mode",
            "amount",
            "mpesa_code",
            "created_by_name",
            "created_at",
        ]


class SaleKindChangeSerializer(serializers.ModelSerializer):
    changed_by_name = serializers.CharField(
        source="changed_by.full_name", read_only=True, default=None
    )
    approved_by_name = serializers.CharField(
        source="approved_by.full_name", read_only=True, default=None
    )

    class Meta:
        model = SaleKindChange
        fields = [
            "id",
            "from_kind",
            "to_kind",
            "changed_by_name",
            "approved_by_name",
            "created_at",
        ]
        read_only_fields = ["id", "created_at"]


class SaleStatusChangeSerializer(serializers.ModelSerializer):
    changed_by_name = serializers.CharField(
        source="changed_by.full_name", read_only=True, default=None
    )
    approved_by_name = serializers.CharField(
        source="approved_by.full_name", read_only=True, default=None
    )

    class Meta:
        model = SaleStatusChange
        fields = [
            "id",
            "from_status",
            "to_status",
            "changed_by_name",
            "approved_by_name",
            "created_at",
        ]
        read_only_fields = ["id", "created_at"]


class DeliverySlipSerializer(serializers.ModelSerializer):
    """The delivery block carried on a sale payload — enough for the
    delivery note the POS prints and a dispatched badge on the receipts
    pages. The full dispatch row is `DeliverySerializer`."""

    rider_name = serializers.CharField(
        source="rider.full_name", read_only=True, default=None
    )

    class Meta:
        model = Delivery
        fields = [
            "status",
            "address",
            "place_id",
            "lat",
            "lng",
            "note",
            "rider",
            "rider_name",
            "delivered_at",
        ]


class SaleSerializer(serializers.ModelSerializer):
    lines = SaleLineSerializer(many=True, read_only=True)
    payments = SalePaymentSerializer(many=True, read_only=True)
    branch_name = serializers.CharField(
        source="branch.name", read_only=True
    )
    client_name = serializers.CharField(
        source="client.name", read_only=True, default=None
    )
    client_phone = serializers.CharField(
        source="client.phone", read_only=True, default=None
    )
    # A converted trade payment's trader — the receipt carries no
    # client, so lists can still name who it settled.
    trade_party_name = serializers.CharField(
        source="trade_payment.trade_party.name",
        read_only=True,
        default=None,
    )
    served_by_name = serializers.CharField(
        source="served_by.full_name", read_only=True, default=None
    )
    receipt_no = serializers.CharField(read_only=True)
    offline_receipt_no = serializers.CharField(read_only=True)
    amount_paid = serializers.DecimalField(
        max_digits=14, decimal_places=2, read_only=True
    )
    balance = serializers.DecimalField(
        max_digits=14, decimal_places=2, read_only=True
    )
    payment_status = serializers.CharField(read_only=True)
    cancelled_by_name = serializers.CharField(
        source="cancelled_by.full_name", read_only=True, default=None
    )
    confirmed_at = serializers.DateTimeField(read_only=True)
    confirmed_by_name = serializers.CharField(
        source="confirmed_by.full_name", read_only=True, default=None
    )
    is_confirmed = serializers.BooleanField(read_only=True)
    verification_code = serializers.SerializerMethodField()
    kind_changes = SaleKindChangeSerializer(many=True, read_only=True)
    status_changes = SaleStatusChangeSerializer(many=True, read_only=True)
    tax_amount = serializers.SerializerMethodField()
    delivery = DeliverySlipSerializer(read_only=True)

    def get_verification_code(self, sale):
        return receipt_token(sale)

    def get_tax_amount(self, sale):
        # The sale total is VAT-inclusive — the taxable base is
        # total ÷ (1 + rate/100), and the tax part is the remainder.
        if not sale.tax_applied or not sale.tax_rate or sale.total is None:
            return None
        rate = sale.tax_rate / Decimal("100")
        taxable = (sale.total / (Decimal("1") + rate)).quantize(
            Decimal("0.01")
        )
        return sale.total - taxable

    class Meta:
        model = Sale
        fields = [
            "id",
            "receipt_no",
            "offline_receipt_no",
            "branch",
            "branch_name",
            "kind",
            "client",
            "client_name",
            "client_phone",
            "trade_party_name",
            "served_by",
            "served_by_name",
            "total",
            "amount_paid",
            "balance",
            "payment_status",
            "is_cancelled",
            "cancelled_at",
            "cancelled_by_name",
            "is_confirmed",
            "confirmed_at",
            "confirmed_by_name",
            "verification_code",
            "kind_changes",
            "status_changes",
            "lines",
            "payments",
            "client_ref",
            "synced_at",
            "stock_conflict",
            "etims_invoice",
            "tax_applied",
            "tax_rate",
            "tax_amount",
            "delivery",
            "created_at",
        ]


class SaleSummarySerializer(serializers.ModelSerializer):
    """Receipt list rows — money status and display names without the
    nested lines/payments/verification payload, which makes the full
    SaleSerializer ~10x heavier per row. Requires the queryset to
    annotate `paid` (Sum of payments__amount)."""

    branch_name = serializers.CharField(
        source="branch.name", read_only=True
    )
    client_name = serializers.CharField(
        source="client.name", read_only=True, default=None
    )
    client_phone = serializers.CharField(
        source="client.phone", read_only=True, default=None
    )
    trade_party_name = serializers.CharField(
        source="trade_payment.trade_party.name",
        read_only=True,
        default=None,
    )
    served_by_name = serializers.CharField(
        source="served_by.full_name", read_only=True, default=None
    )
    receipt_no = serializers.CharField(read_only=True)
    offline_receipt_no = serializers.CharField(read_only=True)
    amount_paid = serializers.DecimalField(
        source="paid", max_digits=14, decimal_places=2, read_only=True
    )
    balance = serializers.SerializerMethodField()
    payment_status = serializers.SerializerMethodField()
    cancelled_by_name = serializers.CharField(
        source="cancelled_by.full_name", read_only=True, default=None
    )
    confirmed_by_name = serializers.CharField(
        source="confirmed_by.full_name", read_only=True, default=None
    )
    line_count = serializers.SerializerMethodField()
    tax_amount = serializers.SerializerMethodField()
    # Dispatch slip — lets the receipts lists badge a delivered order
    # without loading the full sale payload.
    delivery = DeliverySlipSerializer(read_only=True)
    # KRA eTIMS receipt signature — set once the sale has been
    # invoiced via `/receipts/<id>/etims-invoice/`; null otherwise.
    etims_rcpt_sign = serializers.SerializerMethodField()

    def get_etims_rcpt_sign(self, sale):
        inv = sale.etims_invoice or {}
        return inv.get("rcptSign") or None

    def get_line_count(self, sale):
        # Annotated on list endpoints that show an items column; null
        # elsewhere — cheaper than serialising lines just to count them.
        return getattr(sale, "line_count", None)

    def get_balance(self, sale):
        return max(sale.total - sale.paid, Decimal("0"))

    def get_tax_amount(self, sale):
        # Same VAT-inclusive split the detail serializer computes.
        if not sale.tax_applied or not sale.tax_rate or sale.total is None:
            return None
        rate = sale.tax_rate / Decimal("100")
        taxable = (sale.total / (Decimal("1") + rate)).quantize(
            Decimal("0.01")
        )
        return sale.total - taxable

    def get_payment_status(self, sale):
        if sale.paid >= sale.total and sale.total > 0:
            return Sale.PaymentStatus.CONFIRMED
        if sale.paid > 0:
            return Sale.PaymentStatus.PARTIAL
        return Sale.PaymentStatus.PENDING

    class Meta:
        model = Sale
        fields = [
            "id",
            "receipt_no",
            "offline_receipt_no",
            "branch",
            "branch_name",
            "kind",
            "client",
            "client_name",
            "client_phone",
            "trade_party_name",
            "served_by",
            "served_by_name",
            "total",
            "amount_paid",
            "balance",
            "payment_status",
            "is_cancelled",
            "cancelled_at",
            "cancelled_by_name",
            "is_confirmed",
            "confirmed_at",
            "confirmed_by_name",
            "line_count",
            "client_ref",
            "stock_conflict",
            "delivery",
            "etims_rcpt_sign",
            "tax_applied",
            "tax_rate",
            "tax_amount",
            "created_at",
        ]


class GiftReceiptSerializer(serializers.ModelSerializer):
    """Gift-receipt rows for the analytics Gifts page — the client it
    was issued to plus the nested lines, so the page can group the flat
    list into per-client and per-item portals itself."""

    lines = SaleLineSerializer(many=True, read_only=True)
    branch_name = serializers.CharField(
        source="branch.name", read_only=True
    )
    client_name = serializers.CharField(
        source="client.name", read_only=True, default=None
    )
    client_phone = serializers.CharField(
        source="client.phone", read_only=True, default=None
    )
    served_by_name = serializers.CharField(
        source="served_by.full_name", read_only=True, default=None
    )
    receipt_no = serializers.CharField(read_only=True)
    offline_receipt_no = serializers.CharField(read_only=True)
    cancelled_by_name = serializers.CharField(
        source="cancelled_by.full_name", read_only=True, default=None
    )

    class Meta:
        model = Sale
        fields = [
            "id",
            "receipt_no",
            "offline_receipt_no",
            "branch",
            "branch_name",
            "client",
            "client_name",
            "client_phone",
            "served_by_name",
            "total",
            "is_cancelled",
            "cancelled_by_name",
            "lines",
            "created_at",
        ]


class OfflineReceiptNoSerializer(serializers.Serializer):
    """One client_ref → printed OFF-… number pair reported by a till —
    backfills sales synced before the server kept the printed number."""

    client_ref = serializers.UUIDField()
    receipt_no = serializers.CharField(max_length=32)


class SalePaymentLineSerializer(serializers.Serializer):
    mode = serializers.ChoiceField(choices=SalePayment.Mode.choices)
    amount = serializers.DecimalField(
        max_digits=14, decimal_places=2, min_value=Decimal("0.01")
    )
    mpesa_code = serializers.CharField(
        required=False, allow_blank=True, max_length=50
    )

    def validate_mpesa_code(self, value):
        return value.strip().upper()

    def validate(self, attrs):
        if attrs["mode"] in SalePayment.MOBILE_MODES:
            if not attrs.get("mpesa_code"):
                raise serializers.ValidationError(
                    {
                        "mpesa_code": "Enter the M-Pesa transaction code."
                    }
                )
        else:
            attrs["mpesa_code"] = ""
        return attrs


class SalePaymentCreateSerializer(serializers.Serializer):
    """One or more payment installments (split payments allowed)."""

    payments = SalePaymentLineSerializer(many=True)

    def validate_payments(self, value):
        if not value:
            raise serializers.ValidationError("Add at least one payment.")
        return value

    def validate(self, attrs):
        sale = self.context["sale"]
        if sale.kind not in (Sale.Kind.SALE, Sale.Kind.CREDIT):
            raise serializers.ValidationError(
                "Payments apply to sales and credits only."
            )
        # Money can only move through an open till — the receipt's
        # branch till must be open before a payment is confirmed. A
        # branch with till usage off in its POS settings is exempt.
        if till_required(sale.branch) and not TillSession.objects.filter(
            is_open=True, branch_id=sale.branch_id
        ).exists():
            raise serializers.ValidationError(
                "The till for this branch is closed — open it before "
                "confirming a payment."
            )
        total_new = sum(p["amount"] for p in attrs["payments"])
        if total_new > sale.balance:
            raise serializers.ValidationError(
                f"Payments exceed the balance of {sale.balance}."
            )
        return attrs

    @transaction.atomic
    def create(self, validated_data):
        sale = self.context["sale"]
        # Branch sessions have no request.user — the view passes the
        # authorising code's user as `actor` instead.
        user = self.context.get("actor") or self.context["request"].user
        # Delivery endpoints tag their rows with the delivery so a
        # pending collection can be amended (reversed + re-recorded)
        # without touching payments recorded at the till.
        delivery = self.context.get("delivery")
        new_total = Decimal("0")
        for p in validated_data["payments"]:
            SalePayment.objects.create(
                sale=sale, created_by=user, delivery=delivery, **p
            )
            new_total += p["amount"]
        # `sale.balance` still reads the payments prefetched before the
        # creates — covering it fully confirms the receipt, so credit
        # whoever recorded the money (scan-confirm keeps first stamp).
        if (
            sale.confirmed_at is None
            and sale.total > 0
            and new_total >= sale.balance
        ):
            sale.confirmed_at = timezone.now()
            sale.confirmed_by = user
            sale.save(update_fields=["confirmed_at", "confirmed_by"])
        return sale


class ReceiptKindUpdateSerializer(serializers.Serializer):
    """Change a receipt's kind — SALE ↔ CREDIT ↔ GIFT. The `code` of an
    employee allowed to change receipt kinds authorises the change
    (flag checked in the view). Quotations never join: they moved no
    stock, so converting one would leave stock/finances inconsistent.
    `client` is only needed when the target kind requires one and the
    receipt has none yet."""

    kind = serializers.ChoiceField(
        choices=[Sale.Kind.SALE, Sale.Kind.CREDIT, Sale.Kind.GIFT]
    )
    code = serializers.CharField(max_length=6)
    client = ClientInputSerializer(required=False, allow_null=True)

    def validate(self, attrs):
        sale = self.context["sale"]
        kind = attrs["kind"]
        if sale.is_cancelled:
            raise serializers.ValidationError(
                "A cancelled receipt cannot be changed."
            )
        if sale.kind == Sale.Kind.QUOTATION:
            raise serializers.ValidationError(
                "A quotation cannot be converted to a sale."
            )
        if kind == sale.kind:
            raise serializers.ValidationError(
                f"This receipt is already a "
                f"{Sale.Kind(kind).label.lower()}."
            )
        if kind == Sale.Kind.GIFT and sale.amount_paid > 0:
            raise serializers.ValidationError(
                "This receipt has collected payments — a gift voucher "
                "cannot have payments. Cancel the receipt instead."
            )
        if (
            kind != Sale.Kind.SALE
            and sale.client is None
            and not attrs.get("client")
        ):
            raise serializers.ValidationError(
                {"client": "Client details are required."}
            )
        return attrs


class ReceiptStatusUpdateSerializer(serializers.Serializer):
    """Change a receipt's confirmation status — CONFIRMED ↔ PENDING, or
    to CANCELLED. The `code` of an employee allowed to authorise the
    transition approves it (the view picks the flag: void rights for
    PENDING/CANCELLED since collected money may be returned,
    receipt-kind rights for a bare CONFIRMED stamp). Quotations never
    join: they moved no stock and carry no payments, so their only
    meaningful status change stays the plain cancel endpoint."""

    status = serializers.ChoiceField(
        choices=[
            Sale.ReceiptStatus.PENDING,
            Sale.ReceiptStatus.CONFIRMED,
            Sale.ReceiptStatus.CANCELLED,
        ]
    )
    code = serializers.CharField(max_length=6)

    def validate(self, attrs):
        sale = self.context["sale"]
        target = attrs["status"]
        if sale.is_cancelled:
            raise serializers.ValidationError(
                "A cancelled receipt cannot be changed."
            )
        if sale.kind == Sale.Kind.QUOTATION:
            raise serializers.ValidationError(
                "A quotation's status cannot be changed."
            )
        current = sale.receipt_status
        if target == current:
            raise serializers.ValidationError(
                f"This receipt is already "
                f"{Sale.ReceiptStatus(target).label.lower()}."
            )
        if target == Sale.ReceiptStatus.CONFIRMED:
            # Same gate as scan-confirm: money confirmation only happens
            # while the branch's till is open — unless the branch
            # switched till usage off in its POS settings.
            if till_required(sale.branch) and not TillSession.objects.filter(
                is_open=True, branch_id=sale.branch_id
            ).exists():
                raise serializers.ValidationError(
                    "The till for this branch is closed — open it "
                    "before confirming receipts."
                )
        return attrs


class ClientCreditPaymentSerializer(serializers.Serializer):
    """One or more payment lines paid off a client's outstanding credit
    receipts — the view spreads them across receipts oldest-first."""

    payments = SalePaymentLineSerializer(many=True)

    def validate_payments(self, value):
        if not value:
            raise serializers.ValidationError("Add at least one payment.")
        return value


class DeliverySerializer(serializers.ModelSerializer):
    """A delivery row for the staff list and the rider portal — receipt
    money status, rider, destination and the estimated-vs-actual journey
    figures. `sale__payments` is prefetched by the list views so the
    money properties stay query-free."""

    receipt_no = serializers.CharField(
        source="sale.receipt_no", read_only=True
    )
    kind = serializers.CharField(source="sale.kind", read_only=True)
    client_name = serializers.CharField(
        source="sale.client.name", read_only=True, default=None
    )
    client_phone = serializers.CharField(
        source="sale.client.phone", read_only=True, default=None
    )
    total = serializers.DecimalField(
        source="sale.total",
        max_digits=14,
        decimal_places=2,
        read_only=True,
    )
    amount_paid = serializers.SerializerMethodField()
    balance = serializers.SerializerMethodField()
    payment_status = serializers.SerializerMethodField()
    branch_name = serializers.CharField(
        source="branch.name", read_only=True
    )
    # The shop's Maps pin — the rider's accept-estimate prices the run
    # from here rather than wherever their phone happens to be. Method
    # fields so an unpinned shop reads null, not DecimalField's "".
    branch_lat = serializers.SerializerMethodField()
    branch_lng = serializers.SerializerMethodField()
    rider_name = serializers.CharField(
        source="rider.full_name", read_only=True, default=None
    )
    rider_phone = serializers.CharField(
        source="rider.phone", read_only=True, default=None
    )
    created_by_name = serializers.CharField(
        source="created_by.full_name", read_only=True, default=None
    )
    confirmed_by_name = serializers.CharField(
        source="confirmed_by.full_name", read_only=True, default=None
    )
    actual_seconds = serializers.IntegerField(read_only=True)
    eta_delta_seconds = serializers.IntegerField(read_only=True)
    maps_url = serializers.SerializerMethodField()
    payment_methods = serializers.SerializerMethodField()
    paid_modes = serializers.SerializerMethodField()
    pending_payments = serializers.SerializerMethodField()
    # Full payment rows (mode + amount + M-Pesa ref) — the staff
    # confirm popup shows exactly how the rider collected the money.
    payments = SalePaymentSerializer(
        source="sale.payments", many=True, read_only=True
    )

    def get_paid_modes(self, d):
        # Net per channel — reversal rows (refunds, amended delivery
        # collections) cancel their originals out.
        net = {}
        for p in d.sale.payments.all():
            net[p.mode] = net.get(p.mode, Decimal("0")) + p.amount
        return [
            m for m in SalePayment.Mode.values if net.get(m, 0) > 0
        ]

    def get_pending_payments(self, d):
        """The rider collection still awaiting branch sign-off — the
        payment rows tagged to this delivery netted per (mode, ref), so
        an amendment's reversal rows cancel their originals. Empty once
        the delivery leaves PENDING."""
        if d.status != Delivery.Status.PENDING:
            return []
        net = {}
        order = []
        for p in d.sale.payments.all():
            if p.delivery_id != d.id:
                continue
            key = (p.mode, p.mpesa_code)
            if key not in net:
                net[key] = Decimal("0")
                order.append(key)
            net[key] += p.amount
        return [
            {"mode": m, "mpesa_code": c, "amount": str(net[(m, c)])}
            for (m, c) in order
            if net[(m, c)] > 0
        ]

    def get_payment_methods(self, d):
        # Branch.payment_modes merges POS defaults + the branch's own
        # settings — cached per branch so a long list doesn't repeat
        # the defaults lookup per row.
        if not hasattr(self, "_modes_cache"):
            self._modes_cache = {}
        if d.branch_id not in self._modes_cache:
            self._modes_cache[d.branch_id] = d.branch.payment_modes
        return self._modes_cache[d.branch_id]

    def get_amount_paid(self, d):
        return d.sale.amount_paid

    def get_balance(self, d):
        return d.sale.balance

    def get_payment_status(self, d):
        return d.sale.payment_status

    def get_branch_lat(self, d):
        return d.branch.lat

    def get_branch_lng(self, d):
        return d.branch.lng

    def get_maps_url(self, d):
        if d.lat is None or d.lng is None:
            return None
        return (
            "https://www.google.com/maps/dir/?api=1"
            f"&destination={d.lat},{d.lng}"
        )

    class Meta:
        model = Delivery
        fields = [
            "id",
            "sale",
            "receipt_no",
            "kind",
            "client_name",
            "client_phone",
            "total",
            "amount_paid",
            "balance",
            "payment_status",
            "payment_methods",
            "paid_modes",
            "pending_payments",
            "payments",
            "branch",
            "branch_name",
            "branch_lat",
            "branch_lng",
            "rider",
            "rider_name",
            "rider_phone",
            "status",
            "address",
            "place_id",
            "lat",
            "lng",
            "note",
            "eta_seconds",
            "distance_meters",
            "actual_seconds",
            "eta_delta_seconds",
            "maps_url",
            "created_by_name",
            "confirmed_by",
            "confirmed_by_name",
            "confirmed_at",
            "pay_later",
            "accepted_at",
            "started_at",
            "delivered_at",
            "cancelled_at",
            "created_at",
        ]


class DeliveryInputSerializer(serializers.Serializer):
    """Dispatch details attached to a POS sale — ticking "Deliver" at
    checkout. `rider` names the rider to allocate; blank leaves an
    unclaimed run any of the branch's riders can take."""

    address = serializers.CharField(max_length=255)
    lat = serializers.DecimalField(
        max_digits=9, decimal_places=6, required=False, allow_null=True
    )
    lng = serializers.DecimalField(
        max_digits=9, decimal_places=6, required=False, allow_null=True
    )
    place_id = serializers.CharField(
        required=False, allow_blank=True, max_length=120
    )
    rider = serializers.IntegerField(required=False, allow_null=True)
    note = serializers.CharField(
        required=False, allow_blank=True, max_length=255
    )
    # The till's background route estimate (branch → destination),
    # priced when the pin was picked — the "expected" leg of the
    # estimated-vs-actual comparison on the rider's delivered history.
    eta_seconds = serializers.IntegerField(
        required=False, allow_null=True, min_value=0
    )
    distance_meters = serializers.IntegerField(
        required=False, allow_null=True, min_value=0
    )

    def validate_address(self, value):
        value = value.strip()
        if not value:
            raise serializers.ValidationError(
                "Enter the delivery location."
            )
        return value


def _resolve_rider(rider_id, branch):
    """The user an open ticket/assignment names — an approved rider
    allocated to the delivery's branch, else a validation error."""
    from django.contrib.auth import get_user_model

    User = get_user_model()
    rider = (
        User.objects.filter(
            pk=rider_id,
            role=User.Role.BRANCH_RIDER,
            status=User.Status.APPROVED,
            branches=branch,
        ).first()
        if rider_id
        else None
    )
    if rider is None:
        raise serializers.ValidationError(
            {
                "delivery": {
                    "rider": "Pick a rider allocated to this branch."
                }
            }
        )
    return rider


class ReceiptDeliveryUpdateSerializer(serializers.Serializer):
    """Attach, update or remove the delivery on a receipt — the receipt
    editor's "Deliver this order" tick. `delivery` carries the dispatch
    details in the checkout shape (DeliveryInputSerializer);
    `delivery: null` removes the ticket (cancelled, the same way the
    deliveries board cancels a run). The `code` of an employee allowed
    to change receipt types authorises the change — the flag is checked
    in the view."""

    code = serializers.CharField(max_length=6)
    delivery = DeliveryInputSerializer(allow_null=True)

    def validate(self, attrs):
        sale = self.context["sale"]
        if sale.is_cancelled:
            raise serializers.ValidationError(
                "A cancelled receipt cannot be changed."
            )
        data = attrs["delivery"]
        current = getattr(sale, "delivery", None)
        live = (
            current is not None
            and current.status != Delivery.Status.CANCELLED
        )
        if data is None:
            if live and current.status in (
                Delivery.Status.PENDING,
                Delivery.Status.DELIVERED,
            ):
                raise serializers.ValidationError(
                    {
                        "delivery": (
                            "This delivery already ended — it can't "
                            "be removed."
                        )
                    }
                )
            return attrs
        if sale.kind == Sale.Kind.QUOTATION:
            raise serializers.ValidationError(
                {"delivery": "A quotation cannot be delivered."}
            )
        if not delivery_enabled(sale.branch):
            raise serializers.ValidationError(
                {
                    "delivery": (
                        "Delivery is switched off in this branch's "
                        "POS settings."
                    )
                }
            )
        if live and (
            current.status
            not in (
                Delivery.Status.OPEN,
                Delivery.Status.ASSIGNED,
                Delivery.Status.EN_ROUTE,
            )
            or (
                current.status == Delivery.Status.EN_ROUTE
                and current.rider_id is not None
            )
        ):
            raise serializers.ValidationError(
                {
                    "delivery": (
                        "A rider is already on this delivery — it "
                        "can't be changed."
                    )
                }
            )
        if data.get("rider"):
            attrs["delivery_rider"] = _resolve_rider(
                data["rider"], sale.branch
            )
        return attrs


def _line_price(line):
    """Effective unit price — the discount override when the till sent
    one, else the item's selling price."""
    if line.get("price") is not None:
        return line["price"]
    return line["item"].min_selling_price or Decimal("0")


class SaleCreateSerializer(serializers.Serializer):
    kind = serializers.ChoiceField(choices=Sale.Kind.choices)
    client = ClientInputSerializer(required=False, allow_null=True)
    code = serializers.CharField(max_length=6)
    lines = SaleLineInputSerializer(many=True)
    payments = SalePaymentLineSerializer(many=True, required=False)
    delivery = DeliveryInputSerializer(required=False, allow_null=True)
    # Every POS sale carries the till's idempotency key so a retry or an
    # offline-queue replay can never duplicate it. `offline` marks a
    # queued replay (relaxed stock checks + real sale time honored) —
    # without it a live sale keeps strict validation.
    client_ref = serializers.UUIDField(required=False)
    offline = serializers.BooleanField(required=False, default=False)
    sold_at = serializers.DateTimeField(required=False)
    # The OFF-… number the till already printed for this sale — only
    # honoured on offline replays; the synced sale keeps it as its
    # receipt number so the printed slip stays valid.
    offline_receipt_no = serializers.CharField(
        required=False, allow_blank=True, max_length=32
    )

    def validate(self, attrs):
        # The sale is already recorded — the live upload landed even
        # though the till timed out and queued it. The replay only
        # needs create()'s idempotent return; the world (codes, prices,
        # catalog, permissions) may have moved since the sale
        # physically happened, so validating it now would wrongly park
        # the queued copy and leave the OFF-… row beside the recorded
        # receipt forever.
        ref = attrs.get("client_ref")
        if ref and Sale.objects.filter(client_ref=ref).exists():
            return attrs
        kind = attrs["kind"]
        lines = attrs["lines"]
        if not lines:
            raise serializers.ValidationError(
                {"lines": "Add at least one item to the cart."}
            )
        if kind != Sale.Kind.SALE and not attrs.get("client"):
            raise serializers.ValidationError(
                {"client": "Client details are required."}
            )
        payments = attrs.get("payments") or []
        if payments and kind not in (Sale.Kind.SALE, Sale.Kind.CREDIT):
            raise serializers.ValidationError(
                {
                    "payments": (
                        "Payments apply to sales and credits only."
                    )
                }
            )
        delivery = attrs.get("delivery")
        if delivery and kind == Sale.Kind.QUOTATION:
            raise serializers.ValidationError(
                {"delivery": "A quotation cannot be delivered."}
            )
        if delivery and not delivery_enabled(self.context["branch"]):
            raise serializers.ValidationError(
                {
                    "delivery": (
                        "Delivery is switched off in this branch's "
                        "POS settings."
                    )
                }
            )
        if delivery and delivery.get("rider"):
            attrs["delivery_rider"] = _resolve_rider(
                delivery["rider"], self.context["branch"]
            )
        served_by = user_from_code(attrs["code"])
        # Each transaction kind has its own per-user permission flag —
        # QUOTATION moves no stock and stays open to everyone. A branch
        # manager's code stays authorised at their own branches even
        # with the flag off (User.can_authorize).
        kind_perm = {
            Sale.Kind.SALE: ("can_make_sales", "make sales"),
            Sale.Kind.CREDIT: ("can_give_credit", "give credit"),
            Sale.Kind.GIFT: ("can_give_gifts", "give gifts"),
        }.get(kind)
        if kind_perm and not served_by.can_authorize(
            kind_perm[0], self.context["branch"]
        ):
            raise serializers.ValidationError(
                {
                    "code": (
                        f"{served_by.full_name} is not permitted to "
                        f"{kind_perm[1]}."
                    )
                }
            )
        if payments and not served_by.can_authorize(
            "can_record_payments", self.context["branch"]
        ):
            raise serializers.ValidationError(
                {
                    "payments": (
                        "Only an authorised employee can record a "
                        "payment — untick 'Add payment' or use an "
                        "authorised code."
                    )
                }
            )
        attrs["served_by"] = served_by

        # Per-line price overrides are the till's discounts — only when
        # the branch's POS settings enable them, and a discount can only
        # ever lower the selling price.
        discounted = [l for l in lines if l.get("price") is not None]
        if discounted:
            pos_cfg = (
                merged_pos_settings(self.context["branch"]).get("pos")
                or {}
            )
            if not pos_cfg.get("discounts"):
                raise serializers.ValidationError(
                    {
                        "lines": (
                            "Price discounts are disabled in this "
                            "branch's POS settings."
                        )
                    }
                )
            for l in discounted:
                list_price = l["item"].min_selling_price or Decimal("0")
                if l["price"] > list_price:
                    raise serializers.ValidationError(
                        {
                            "lines": (
                                f'"{l["item"].name}": a discount cannot '
                                f"exceed the selling price of "
                                f"{list_price}."
                            )
                        }
                    )

        # Offline-synced sales already happened physically — stock and
        # availability checks are skipped (a shortage is re-detected under
        # the row lock in create() and flagged as stock_conflict instead
        # of failing the upload). Payload-integrity checks still apply.
        is_sync = bool(attrs.get("client_ref")) and attrs.get("offline")

        errors = []
        moves_stock = kind != Sale.Kind.QUOTATION
        seen = set()
        for line in lines:
            item = line["item"]
            serials = line.get("serials") or []
            if item.pk in seen:
                errors.append(f'"{item.name}" appears more than once.')
                continue
            seen.add(item.pk)
            if item.branch_id != self.context["branch"].pk:
                errors.append(
                    f'"{item.name}" is not in this branch\'s catalog.'
                )
                continue
            if (
                item.section != Section.COUNTER
                or (not is_sync and (not item.for_sale or item.is_suspended))
            ):
                errors.append(f'"{item.name}" is not available for sale.')
                continue
            if item.track_serials:
                if not serials:
                    errors.append(
                        f'"{item.name}" requires serial number selection.'
                    )
                    continue
                if len(set(serials)) != len(serials):
                    errors.append(
                        f'"{item.name}" has a duplicate serial number.'
                    )
                    continue
                if not is_sync:
                    # in_transit serials are on the road to another
                    # branch — registered but not sellable.
                    available = set(
                        item.serials.filter(in_transit=False).values_list(
                            "serial_number", flat=True
                        )
                    )
                    missing = [s for s in serials if s not in available]
                    if missing:
                        errors.append(
                            f'"{item.name}" serial(s) not available: '
                            + ", ".join(missing)
                        )
                        continue
                line["qty"] = Decimal(len(serials))
            elif item.track_stock:
                if line.get("qty") is None:
                    errors.append(f'Enter a quantity for "{item.name}".')
                    continue
                if (
                    not is_sync
                    and moves_stock
                    and line["qty"] > (item.stock_qty or 0)
                ):
                    errors.append(
                        f'Not enough stock for "{item.name}" '
                        f"(available {item.stock_qty or 0})."
                    )
            else:
                if line.get("qty") is None:
                    errors.append(f'Enter a quantity for "{item.name}".')
        if errors:
            raise serializers.ValidationError({"lines": errors})
        if payments:
            expected = sum(
                line["qty"] * _line_price(line) for line in lines
            )
            tax_cfg = merged_pos_settings(self.context["branch"]).get("tax") or {}
            if tax_cfg.get("enabled") and tax_cfg.get("rate"):
                expected = expected * (
                    1 + Decimal(str(tax_cfg["rate"])) / Decimal("100")
                )
            expected = expected.quantize(Decimal("0.01"))
            if sum(p["amount"] for p in payments) > expected:
                raise serializers.ValidationError(
                    {
                        "payments": (
                            f"Payments exceed the total of {expected}."
                        )
                    }
                )
        return attrs

    @staticmethod
    def _resolve_client(data):
        if not data:
            return None
        data = dict(data)
        if data.get("phone"):
            # Validated input already carries the +254 form — this
            # keeps direct callers (kind changes, offline replays)
            # consistent with it.
            data["phone"] = (
                normalize_phone(data["phone"]) or data["phone"]
            )
        if data.get("id"):
            client = Client.objects.filter(pk=data["id"]).first()
            if client is None:
                raise serializers.ValidationError(
                    {"client": "The selected client no longer exists."}
                )
            phone = data.get("phone") or client.phone
            name = data.get("name") or client.name or phone
            if phone and phone != client.phone:
                other = Client.objects.filter(phone=phone).first()
                if other is not None:
                    if other.name != name:
                        other.name = name
                        other.save(update_fields=["name"])
                    return other
                client.phone = phone
            if name != client.name:
                client.name = name
            client.save()
            return client
        phone = data.get("phone") or None
        name = data.get("name") or ""
        if phone:
            client = Client.objects.filter(phone=phone).first()
            if client is None:
                # A number given on its own doubles as the account name.
                client = Client.objects.create(
                    name=name or phone, phone=phone
                )
            elif name and client.name != name:
                client.name = name
                client.save(update_fields=["name"])
            return client
        if not name:
            return None
        # Name-only accounts carry no number — the same name reuses the
        # same account so repeat sales don't stack duplicates.
        client = Client.objects.filter(
            phone__isnull=True, name__iexact=name
        ).first()
        if client is None:
            client = Client.objects.create(name=name)
        return client

    @transaction.atomic
    def create(self, validated_data):
        branch = self.context["branch"]
        client_ref = validated_data.get("client_ref")
        is_sync = bool(client_ref) and validated_data.get("offline")
        # Only sync uploads may carry the number the till printed;
        # a live sale can never rename itself.
        off_no = (
            (validated_data.get("offline_receipt_no") or "").strip() or None
            if is_sync
            else None
        )
        if client_ref:
            # Idempotent create — a retried upload or offline-queue
            # replay returns the sale already recorded for this ref.
            # Runs before client/code resolution so nothing in the
            # payload can strand a sale that already exists.
            existing = Sale.objects.filter(client_ref=client_ref).first()
            if existing is not None:
                if off_no and not existing.offline_receipt_no:
                    # The first upload was a live POST that timed out on
                    # the till — the customer walked away with the OFF
                    # slip, so record its number on the stored sale.
                    existing.offline_receipt_no = off_no
                    existing.save(update_fields=["offline_receipt_no"])
                return existing

        kind = validated_data["kind"]
        client = self._resolve_client(validated_data.get("client"))
        # validate() sets served_by — a replay short-circuited there
        # never reaches this line (its sale exists), so a missing value
        # only surfaces if the stored sale vanished mid-request.
        served_by = validated_data.get("served_by")
        moves_stock = kind != Sale.Kind.QUOTATION

        # Only sync uploads may carry the real sale time; a live sale can
        # never backdate itself. Future timestamps are clock skew — clamp.
        sold_at = None
        if is_sync:
            sold_at = validated_data.get("sold_at")
            if sold_at and sold_at > timezone.now():
                sold_at = timezone.now()

        # Lock the line items before moving stock — the instances checked
        # in validate() were fetched unlocked, so a concurrent sale at
        # another till could have drained stock/serials in between and
        # oversold. `order_by("pk")` keeps lock acquisition consistent
        # between transactions, avoiding deadlocks on multi-line sales.
        # The locks and every write share one transaction —
        # select_for_update is an error in autocommit mode (MySQL).
        locked = {}
        stock_conflict = False
        tax_cfg = merged_pos_settings(branch).get("tax") or {}
        tax_applied = bool(tax_cfg.get("enabled"))
        try:
            with transaction.atomic():
                if moves_stock:
                    locked = {
                        i.pk: i
                        for i in StoreItem.objects.select_for_update()
                        .filter(
                            pk__in={
                                l["item"].pk
                                for l in validated_data["lines"]
                            }
                        )
                        .order_by("pk")
                    }
                    shortage = []
                    for line in validated_data["lines"]:
                        item = locked.get(line["item"].pk)
                        if item is None:
                            continue
                        if item.track_serials:
                            available = set(
                                item.serials.filter(
                                    in_transit=False
                                ).values_list("serial_number", flat=True)
                            )
                            missing = [
                                s
                                for s in (line.get("serials") or [])
                                if s not in available
                            ]
                            if missing:
                                if is_sync:
                                    # The serials were sold elsewhere while this
                                    # till was offline — record the sale and flag
                                    # it for review instead of failing the upload.
                                    stock_conflict = True
                                else:
                                    shortage.append(
                                        f'"{item.name}" serial(s) no longer available: '
                                        + ", ".join(missing)
                                    )
                        elif item.track_stock and line["qty"] > (
                            item.stock_qty or 0
                        ):
                            if is_sync:
                                stock_conflict = True
                            else:
                                shortage.append(
                                    f'Not enough stock for "{item.name}" '
                                    f"(available {item.stock_qty or 0})."
                                )
                    if shortage:
                        raise serializers.ValidationError(
                            {"lines": shortage}
                        )
                sale = Sale.objects.create(
                    branch=branch,
                    kind=kind,
                    client=client,
                    served_by=served_by,
                    client_ref=client_ref,
                    offline_receipt_no=off_no,
                    synced_at=timezone.now() if is_sync else None,
                    stock_conflict=stock_conflict,
                    tax_applied=tax_applied,
                    tax_rate=tax_cfg.get("rate") if tax_applied else None,
                )
                movements = []
                payments_made = []
                total = Decimal("0")
                for line in validated_data["lines"]:
                    item = locked.get(line["item"].pk, line["item"])
                    serials = line.get("serials") or []
                    qty = line["qty"]
                    price = _line_price(line)
                    total += qty * price
                    components = list(item.components.select_related("item"))
                    SaleLine.objects.create(
                        sale=sale,
                        item=item,
                        item_name=item.name,
                        unit_of_measure=item.unit_of_measure,
                        qty=qty,
                        unit_price=price,
                        serials=serials,
                        components=[
                            {"item": c.item_id, "portions": str(c.portions)}
                            for c in components
                        ],
                    )
                    if not moves_stock:
                        continue
                    # Untracked items still move stock — track_stock only
                    # gates the not-enough-stock check in validate(), so
                    # balances here are allowed to go negative.
                    if item.track_serials:
                        ItemSerial.objects.filter(
                            item=item,
                            serial_number__in=serials,
                            in_transit=False,
                        ).delete()
                        item.stock_qty = item.serials.count()
                    else:
                        item.stock_qty = (
                            item.stock_qty or Decimal("0")
                        ) - qty
                    item.save(update_fields=["stock_qty"])
                    movements.append(
                        StockMovement.objects.create(
                            item=item,
                            kind=StockMovement.Kind.STOCK_OUT,
                            qty=qty,
                            serials=(
                                serials if item.track_serials else []
                            ),
                            reason=f"POS {kind} {sale.receipt_no}",
                            created_by=served_by,
                        )
                    )
                    for comp in components:
                        component = comp.item
                        if component.track_serials:
                            continue
                        deduct = (qty * comp.portions).quantize(
                            Decimal("0.000001"), rounding=ROUND_HALF_UP
                        )
                        component.stock_qty = (
                            component.stock_qty or Decimal("0")
                        ) - deduct
                        component.save(update_fields=["stock_qty"])
                        movements.append(
                            StockMovement.objects.create(
                                item=component,
                                kind=StockMovement.Kind.STOCK_OUT,
                                qty=deduct,
                                reason=(
                                    f"POS {kind} {sale.receipt_no} "
                                    f"({item.name})"
                                ),
                                created_by=served_by,
                            )
                        )
                if sale.tax_applied and sale.tax_rate:
                    total = total * (1 + sale.tax_rate / Decimal("100"))
                sale.total = total.quantize(
                    Decimal("0.01"), rounding=ROUND_HALF_UP
                )
                sale.save(update_fields=["total"])
                for p in validated_data.get("payments") or []:
                    payments_made.append(
                        SalePayment.objects.create(
                            sale=sale, created_by=served_by, **p
                        )
                    )
                # A receipt paid in full at the till is confirmed by whoever
                # served it — the receipts list credits them straight away.
                if (
                    served_by is not None
                    and sale.confirmed_at is None
                    and sale.total > 0
                    and sale.amount_paid >= sale.total
                ):
                    sale.confirmed_at = sold_at or timezone.now()
                    sale.confirmed_by = served_by
                    sale.save(
                        update_fields=["confirmed_at", "confirmed_by"]
                    )
                if sold_at is not None:
                    # The sale happened earlier on the till — backdate the sale,
                    # its payments and stock movements so daily reports, till
                    # windows and stock reports keep the real timeline.
                    sale.created_at = sold_at
                    sale.save(update_fields=["created_at"])
                    for p in payments_made:
                        p.created_at = sold_at
                        p.save(update_fields=["created_at"])
                    for mv in movements:
                        mv.created_at = sold_at
                        mv.save(update_fields=["created_at"])
                delivery_data = validated_data.get("delivery")
                if delivery_data:
                    rider = validated_data.get("delivery_rider")
                    # The run starts at sale — EN_ROUTE straight away
                    # with the journey clock stamped on the sale's own
                    # timestamp (a backdated offline sync keeps its real
                    # start). A named rider is already accepted; a
                    # rider-less run stays claimable until one takes it.
                    Delivery.objects.create(
                        sale=sale,
                        branch=branch,
                        rider=rider,
                        status=Delivery.Status.EN_ROUTE,
                        started_at=sale.created_at,
                        accepted_at=sale.created_at if rider else None,
                        address=delivery_data["address"],
                        lat=delivery_data.get("lat"),
                        lng=delivery_data.get("lng"),
                        place_id=delivery_data.get("place_id") or "",
                        note=delivery_data.get("note") or "",
                        eta_seconds=delivery_data.get("eta_seconds"),
                        distance_meters=delivery_data.get(
                            "distance_meters"
                        ),
                        created_by=served_by,
                    )
        except IntegrityError:
            # A duplicate client_ref raced this request — the first
            # upload already recorded it; return that sale.
            if is_sync:
                existing = Sale.objects.filter(client_ref=client_ref).first()
                if existing is not None:
                    if off_no and not existing.offline_receipt_no:
                        existing.offline_receipt_no = off_no
                        existing.save(update_fields=["offline_receipt_no"])
                    return existing
            raise
        return sale


class TillSessionEditSerializer(serializers.ModelSerializer):
    edited_by_name = serializers.CharField(
        source="edited_by.full_name", read_only=True, default=None
    )
    verified_by_name = serializers.CharField(
        source="verified_by.full_name", read_only=True, default=None
    )

    class Meta:
        model = TillSessionEdit
        fields = [
            "id",
            "edited_by_name",
            "verified_by_name",
            "changes",
            "created_at",
        ]
        read_only_fields = ["id", "created_at"]


class TillSessionSerializer(serializers.ModelSerializer):
    branch_name = serializers.CharField(
        source="branch.name", read_only=True, default=None
    )
    opened_by_name = serializers.CharField(
        source="opened_by.full_name", read_only=True, default=None
    )
    closed_by_name = serializers.CharField(
        source="closed_by.full_name", read_only=True, default=None
    )
    opening_float = serializers.DecimalField(
        max_digits=14, decimal_places=2, read_only=True
    )
    variance = serializers.DecimalField(
        max_digits=14, decimal_places=2, read_only=True, allow_null=True
    )
    edits = TillSessionEditSerializer(many=True, read_only=True)

    class Meta:
        model = TillSession
        fields = [
            "id",
            "branch",
            "branch_name",
            "floats",
            "opening_float",
            "expected_amounts",
            "closing_counts",
            "variance",
            "is_open",
            "note",
            "variance_reason",
            "target",
            "opened_by",
            "opened_by_name",
            "opened_at",
            "closed_by_name",
            "closed_at",
            "edits",
        ]
        read_only_fields = ["id", "is_open", "opened_at", "closed_at"]


class TillSessionOpenSerializer(serializers.Serializer):
    branch = serializers.PrimaryKeyRelatedField(
        queryset=Branch.objects.all(), required=False, allow_null=True
    )
    floats = serializers.DictField(
        child=serializers.DecimalField(
            max_digits=14, decimal_places=2, min_value=Decimal("0")
        ),
        required=False,
        default=dict,
    )
    note = serializers.CharField(
        required=False, allow_blank=True, max_length=255
    )
    variance_reason = serializers.CharField(
        required=False, allow_blank=True, max_length=255
    )
    # Optional daily sales target — set at open; changing it later goes
    # through the edit endpoint with an authorised employee's code.
    target = serializers.DecimalField(
        max_digits=14,
        decimal_places=2,
        min_value=Decimal("0"),
        required=False,
        allow_null=True,
    )

    def validate_note(self, value):
        return value.strip().upper()

    def validate_variance_reason(self, value):
        return value.strip().upper()

    def validate_floats(self, value):
        # All-zero is a legal open — a till may start with no float.
        return {
            k: str(v)
            for k, v in value.items()
            if k in SalePayment.Mode.values and v > 0
        }

    def validate(self, attrs):
        branch = attrs.get("branch")
        qs = TillSession.objects.filter(is_open=True)
        qs = (
            qs.filter(branch=branch)
            if branch is not None
            else qs.filter(branch__isnull=True)
        )
        if qs.exists():
            raise serializers.ValidationError(
                {"branch": "A till is already open for this branch."}
            )
        return attrs

    def create(self, validated_data):
        try:
            return TillSession.objects.create(
                opened_by=self.context["request"].user, **validated_data
            )
        except IntegrityError:
            # Lost the race against a concurrent open — the unique
            # open_branch_key fired where validate()'s pre-check
            # couldn't see it.
            raise serializers.ValidationError(
                {"branch": "A till is already open for this branch."}
            )


class TillSessionCloseSerializer(serializers.Serializer):
    counts = serializers.DictField(
        child=serializers.DecimalField(
            max_digits=14, decimal_places=2, min_value=Decimal("0")
        ),
        required=False,
        default=dict,
    )

    def validate_counts(self, value):
        return {
            k: str(v)
            for k, v in value.items()
            if k in SalePayment.Mode.values
        }


class TillSessionUpdateSerializer(serializers.Serializer):
    """Edits saved on a till session — floats/note/variance reason
    while open; counted amounts too once closed (a second employee's
    6-digit `code` authorises those, checked in the view). A `target`
    change always needs a verifying `code` from another employee who
    may edit tills — open or closed."""

    target = serializers.DecimalField(
        max_digits=14,
        decimal_places=2,
        min_value=Decimal("0"),
        required=False,
        allow_null=True,
    )
    floats = serializers.DictField(
        child=serializers.DecimalField(
            max_digits=14, decimal_places=2, min_value=Decimal("0")
        ),
        required=False,
    )
    closing_counts = serializers.DictField(
        child=serializers.DecimalField(
            max_digits=14, decimal_places=2, min_value=Decimal("0")
        ),
        required=False,
    )
    note = serializers.CharField(
        required=False, allow_blank=True, max_length=255
    )
    variance_reason = serializers.CharField(
        required=False, allow_blank=True, max_length=255
    )
    code = serializers.CharField(
        required=False, allow_blank=True, max_length=6
    )

    def validate_floats(self, value):
        # Zeroing every channel is allowed — a till may carry no float.
        return {
            k: str(v)
            for k, v in value.items()
            if k in SalePayment.Mode.values and v > 0
        }

    def validate_closing_counts(self, value):
        bad = [k for k in value if k not in SalePayment.Mode.values]
        if bad:
            raise serializers.ValidationError(
                f"Unknown payment channel: {', '.join(bad)}."
            )
        cleaned = {k: str(v) for k, v in value.items() if v > 0}
        if not cleaned:
            raise serializers.ValidationError(
                "Enter a counted amount for at least one channel."
            )
        return cleaned

    def validate_note(self, value):
        return value.strip().upper()

    def validate_variance_reason(self, value):
        return value.strip().upper()


class TillDrawingSerializer(serializers.ModelSerializer):
    branch_name = serializers.CharField(
        source="branch.name", read_only=True, default=None
    )
    created_by_name = serializers.CharField(
        source="created_by.full_name", read_only=True, default=None
    )
    total_deducted = serializers.DecimalField(
        max_digits=14, decimal_places=2, read_only=True
    )

    class Meta:
        model = TillDrawing
        fields = [
            "id",
            "branch",
            "branch_name",
            "kind",
            "mode",
            "splits",
            "amount",
            "transaction_cost",
            "cost_mode",
            "total_deducted",
            "note",
            "received_by",
            "created_by_name",
            "created_at",
        ]
        read_only_fields = ["id", "created_at"]


class TillDrawingCreateSerializer(serializers.Serializer):
    branch = serializers.PrimaryKeyRelatedField(
        queryset=Branch.objects.all(), required=False, allow_null=True
    )
    kind = serializers.ChoiceField(
        choices=TillDrawing.Kind.choices, default=TillDrawing.Kind.BANKING
    )
    mode = serializers.ChoiceField(
        choices=SalePayment.Mode.choices, default=SalePayment.Mode.CASH
    )
    # Optional {MODE: amount} spread of the drawing across channels.
    splits = serializers.DictField(
        child=serializers.DecimalField(
            max_digits=14, decimal_places=2, min_value=Decimal("0")
        ),
        required=False,
        default=dict,
    )
    amount = serializers.DecimalField(
        max_digits=14, decimal_places=2, min_value=Decimal("0.01")
    )
    transaction_cost = serializers.DecimalField(
        max_digits=14,
        decimal_places=2,
        min_value=Decimal("0"),
        default=Decimal("0"),
    )
    # Channel the transaction cost came out of ("" → `mode`).
    cost_mode = serializers.ChoiceField(
        choices=SalePayment.Mode.choices,
        required=False,
        allow_blank=True,
        default="",
    )
    note = serializers.CharField(
        required=False, allow_blank=True, max_length=255
    )
    # Name of who physically received the withdrawal — accountability
    # for cash leaving the till; required on every new drawing.
    received_by = serializers.CharField(max_length=120)

    def validate_splits(self, value):
        bad = [k for k in value if k not in SalePayment.Mode.values]
        if bad:
            raise serializers.ValidationError(
                f"Unknown payment channel: {', '.join(bad)}."
            )
        return {k: v for k, v in value.items() if v > 0}

    def validate(self, attrs):
        splits = attrs.get("splits") or {}
        if splits:
            if sum(splits.values()) != attrs["amount"]:
                raise serializers.ValidationError(
                    {
                        "splits": (
                            "Channel amounts must add up to the "
                            "drawing amount."
                        )
                    }
                )
            attrs["mode"] = next(iter(splits))
            attrs["splits"] = {
                k: str(v) for k, v in splits.items()
            }
        if attrs["transaction_cost"] > 0:
            if not attrs.get("cost_mode"):
                attrs["cost_mode"] = attrs["mode"]
        else:
            attrs["cost_mode"] = ""
        return attrs

    def validate_note(self, value):
        return value.strip().upper()

    def validate_received_by(self, value):
        return value.strip().upper()

    def create(self, validated_data):
        return TillDrawing.objects.create(
            created_by=self.context["request"].user, **validated_data
        )


class TillDrawingUpdateSerializer(serializers.Serializer):
    """Corrections on a banking/owner-drawing record, saved from a
    till's Edit modal. `session` identifies the till the change is
    audited on — the view applies the open/closed verification rule
    from that session's state. `mode`/`amount` are derived from the
    channel splits the way the create serializer resolves them."""

    session = serializers.PrimaryKeyRelatedField(
        queryset=TillSession.objects.all()
    )
    kind = serializers.ChoiceField(
        choices=TillDrawing.Kind.choices, required=False
    )
    splits = serializers.DictField(
        child=serializers.DecimalField(
            max_digits=14, decimal_places=2, min_value=Decimal("0")
        ),
        required=False,
    )
    amount = serializers.DecimalField(
        max_digits=14,
        decimal_places=2,
        min_value=Decimal("0.01"),
        required=False,
    )
    transaction_cost = serializers.DecimalField(
        max_digits=14,
        decimal_places=2,
        min_value=Decimal("0"),
        required=False,
    )
    cost_mode = serializers.ChoiceField(
        choices=SalePayment.Mode.choices, required=False, allow_blank=True
    )
    # Blank rejected — the recipient's name is the accountability the
    # field exists for, so an edit may change it but never erase it.
    received_by = serializers.CharField(max_length=120, required=False)
    note = serializers.CharField(
        required=False, allow_blank=True, max_length=255
    )
    code = serializers.CharField(
        required=False, allow_blank=True, max_length=6
    )

    def validate_splits(self, value):
        bad = [k for k in value if k not in SalePayment.Mode.values]
        if bad:
            raise serializers.ValidationError(
                f"Unknown payment channel: {', '.join(bad)}."
            )
        cleaned = {k: v for k, v in value.items() if v > 0}
        if not cleaned:
            raise serializers.ValidationError(
                "Enter an amount for at least one channel."
            )
        return cleaned

    def validate(self, attrs):
        splits = attrs.get("splits")
        if splits is not None:
            total = sum(splits.values())
            amount = attrs.get("amount")
            if amount is not None and amount != total:
                raise serializers.ValidationError(
                    {
                        "splits": (
                            "Channel amounts must add up to the "
                            "drawing amount."
                        )
                    }
                )
            attrs["amount"] = total
            attrs["mode"] = next(iter(splits))
            attrs["splits"] = {k: str(v) for k, v in splits.items()}
        return attrs

    def validate_note(self, value):
        return value.strip().upper()

    def validate_received_by(self, value):
        return value.strip().upper()


class CommunicationTemplateSerializer(serializers.ModelSerializer):
    """A trigger-bound SMS template — the Communication Settings rows.
    `event` must be one of the trigger's own events (or "" for every
    event); the choices live in messaging.TRIGGER_META."""

    class Meta:
        model = CommunicationTemplate
        fields = [
            "id",
            "trigger",
            "event",
            "name",
            "message",
            "status",
            "send_to_client",
            "send_to_branch_phone",
            "send_to_branch_staff",
            "send_to_admin",
            "recipients",
            "compose",
            "created_at",
            "updated_at",
        ]
        read_only_fields = ["id", "created_at", "updated_at"]

    def validate_event(self, value):
        return (value or "").strip().upper()

    def validate_compose(self, value):
        if not isinstance(value, dict):
            raise serializers.ValidationError("Send an object.")
        return value

    def validate_name(self, value):
        value = (value or "").strip()
        if not value:
            raise serializers.ValidationError("Name the message.")
        return value

    def validate_message(self, value):
        value = (value or "").strip()
        if not value:
            raise serializers.ValidationError(
                "Write the message text."
            )
        return value

    def validate(self, attrs):
        from .messaging import TRIGGER_META

        trigger = attrs.get(
            "trigger",
            self.instance.trigger if self.instance else None,
        )
        event = attrs.get(
            "event", self.instance.event if self.instance else ""
        )
        allowed = (TRIGGER_META.get(trigger) or {}).get("events") or {}
        if event not in allowed:
            raise serializers.ValidationError(
                {"event": f"Unknown event for {trigger}: {event!r}."}
            )
        return attrs


class CommunicationLogSerializer(serializers.ModelSerializer):
    branch_name = serializers.CharField(
        source="branch.name", read_only=True, default=""
    )
    receipt_no = serializers.CharField(
        source="sale.receipt_no", read_only=True, default=""
    )
    # Who the recipient number belongs to — resolved per page by the
    # view (`context["recipients"]`: phone → {"name", "kind"}) so a
    # 100-row page doesn't run a lookup per row.
    recipient_name = serializers.SerializerMethodField()
    recipient_kind = serializers.SerializerMethodField()

    def _recipient(self, obj):
        num = normalize_phone(obj.recipient) or obj.recipient
        return (self.context.get("recipients") or {}).get(num) or {}

    def get_recipient_name(self, obj):
        return self._recipient(obj).get("name", "")

    def get_recipient_kind(self, obj):
        return self._recipient(obj).get("kind", "")

    class Meta:
        model = CommunicationLog
        fields = [
            "id",
            "template",
            "template_name",
            "trigger",
            "event",
            "recipient",
            "recipient_name",
            "recipient_kind",
            "message",
            "status",
            "detail",
            "branch",
            "branch_name",
            "sale",
            "receipt_no",
            "delivery",
            "dedupe_key",
            "created_at",
        ]
