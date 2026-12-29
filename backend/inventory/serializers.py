import json
from decimal import Decimal, InvalidOperation

from django.conf import settings
from django.db import transaction
from django.utils import timezone
from rest_framework import serializers

from .models import (
    BranchTransfer,
    BranchTransferLine,
    ItemCategory,
    ItemComponent,
    ItemSerial,
    ProductionBatch,
    ProductionLink,
    Requisition,
    RequisitionLine,
    Section,
    SerialEvent,
    StockMovement,
    StockTake,
    StoreItem,
    StoreRequest,
    StoreRequestLine,
    StoreReturn,
    StoreReturnLine,
    Supplier,
    TradeParty,
    stock_settings,
)
from .services import find_or_create_counterpart
from .signals import drop_item_caches
from .utils import (
    looks_like_phone,
    normalize_phone,
    optimize_item_image,
)
from branches.messaging import notify_stock
from branches.models import (
    Branch,
    Expense,
    SalePayment,
    TillSession,
    section_enabled,
    till_required,
)


class ItemCategorySerializer(serializers.ModelSerializer):
    class Meta:
        model = ItemCategory
        fields = ["id", "section", "name"]
        read_only_fields = ["id"]

    def validate_name(self, value):
        value = value.strip().upper()
        if not value:
            raise serializers.ValidationError("Category name is required.")
        return value

    def validate(self, attrs):
        # Categories are per-branch (branch=None is the main store) —
        # uniqueness is enforced inside the request's stock scope.
        qs = ItemCategory.objects.filter(
            branch=self.context.get("stock_branch"),
            section=attrs["section"],
            name__iexact=attrs["name"],
        )
        if self.instance:
            qs = qs.exclude(pk=self.instance.pk)
        if qs.exists():
            raise serializers.ValidationError(
                {"name": "This category already exists for this section."}
            )
        return attrs


class ItemComponentSerializer(serializers.ModelSerializer):
    item_name = serializers.CharField(source="item.name", read_only=True)
    unit_of_measure = serializers.CharField(
        source="item.unit_of_measure", read_only=True
    )
    portions = serializers.DecimalField(
        max_digits=12, decimal_places=6, min_value=Decimal("0.000001")
    )

    class Meta:
        model = ItemComponent
        fields = ["id", "item", "item_name", "unit_of_measure", "portions"]
        read_only_fields = ["id"]


class StoreItemSerializer(serializers.ModelSerializer):
    category = ItemCategorySerializer(read_only=True)
    category_name = serializers.CharField(write_only=True)
    image = serializers.ImageField(required=False, allow_null=True)
    serials = serializers.ListField(
        child=serializers.CharField(max_length=100, allow_blank=True),
        required=False,
        write_only=True,
    )
    components = ItemComponentSerializer(many=True, required=False)
    # JSON list written by the item form's per-branch grid — only
    # applies to main-store items (branch=NULL): each entry pushes a
    # selling price / low-stock level onto that branch's own copy of
    # the item.
    branch_settings = serializers.CharField(
        write_only=True, required=False, allow_blank=True
    )
    code = serializers.CharField(write_only=True, required=False, allow_blank=True)
    updated_by_name = serializers.CharField(
        source="updated_by.full_name", read_only=True
    )

    class Meta:
        model = StoreItem
        fields = [
            "id",
            "section",
            "category",
            "category_name",
            "name",
            "unit_of_measure",
            "description",
            "image",
            "for_sale",
            "min_selling_price",
            "last_buying_price",
            "track_stock",
            "track_serials",
            "stock_qty",
            "low_stock_alert",
            "low_stock_level",
            "serials",
            "components",
            "branch_settings",
            "is_suspended",
            "code",
            "updated_by_name",
            "created_at",
        ]
        read_only_fields = ["id", "created_at"]

    def to_representation(self, instance):
        data = super().to_representation(instance)
        request = self.context.get("request")
        # `_image_fallback`: a MEDIA_ROOT-relative path the view attached —
        # the branch row has no image but its main-store namesake does.
        image = instance.image or getattr(instance, "_image_fallback", None)
        if image and request:
            url = (
                image.url
                if hasattr(image, "url")
                else settings.MEDIA_URL + image
            )
            data["image"] = request.build_absolute_uri(url)
        data["serials"] = [
            s.serial_number for s in instance.serials.all()
        ]
        # Serials out on a pending branch transfer stay registered but
        # can't be sold — POS pickers use this list.
        data["available_serials"] = [
            s.serial_number
            for s in instance.serials.all()
            if not s.in_transit
        ]
        return data

    def validate_category_name(self, value):
        value = value.strip().upper()
        if not value:
            raise serializers.ValidationError("Category is required.")
        return value

    def validate_name(self, value):
        value = value.strip().upper()
        if not value:
            raise serializers.ValidationError("Item name is required.")
        return value

    def validate_unit_of_measure(self, value):
        value = value.strip().upper()
        if not value:
            raise serializers.ValidationError("Unit of measure is required.")
        return value

    def validate_description(self, value):
        return value.strip().upper()

    def validate_image(self, value):
        # Multipart clears a saved image with an empty value, which
        # resolves to None before this hook runs.
        if value is None:
            return value
        try:
            return optimize_item_image(value)
        except Exception:
            raise serializers.ValidationError("Could not process this image file.")

    def validate_serials(self, values):
        cleaned, seen = [], set()
        for v in values:
            v = v.strip().upper()
            if not v:
                continue
            if v in seen:
                raise serializers.ValidationError(
                    f'Duplicate serial number "{v}".'
                )
            seen.add(v)
            cleaned.append(v)
        return cleaned

    def validate_branch_settings(self, value):
        if not str(value).strip():
            return []
        try:
            rows = json.loads(value)
        except (TypeError, ValueError):
            raise serializers.ValidationError(
                "Branch settings must be a JSON list."
            )
        if not isinstance(rows, list):
            raise serializers.ValidationError(
                "Branch settings must be a JSON list."
            )
        cleaned, seen = [], set()
        for row in rows:
            if not isinstance(row, dict):
                raise serializers.ValidationError(
                    "Each branch setting must be an object."
                )
            branch = Branch.objects.filter(pk=row.get("branch")).first()
            if branch is None:
                raise serializers.ValidationError(
                    f'Unknown branch "{row.get("branch")}".'
                )
            if branch.pk in seen:
                continue
            seen.add(branch.pk)
            entry = {"branch": branch}
            for key in ("price", "low_stock_level"):
                raw = row.get(key)
                if raw in (None, ""):
                    continue
                try:
                    val = Decimal(str(raw))
                except (InvalidOperation, TypeError, ValueError):
                    val = None
                if val is None or not val.is_finite():
                    raise serializers.ValidationError(
                        f'"{branch.name}" has an invalid '
                        f'{"price" if key == "price" else "low stock level"}.'
                    )
                if val < 0:
                    raise serializers.ValidationError(
                        f'"{branch.name}": value cannot be negative.'
                    )
                entry[key] = val
            cleaned.append(entry)
        return cleaned

    def validate_components(self, components):
        seen = set()
        for line in components:
            item = line["item"]
            if item.pk in seen:
                raise serializers.ValidationError(
                    f'"{item.name}" appears more than once.'
                )
            seen.add(item.pk)
            if self.instance is not None and item.pk == self.instance.pk:
                raise serializers.ValidationError(
                    "A combination cannot contain itself."
                )
            if item.is_suspended:
                raise serializers.ValidationError(
                    f'"{item.name}" is suspended.'
                )
            if item.track_serials:
                raise serializers.ValidationError(
                    f'"{item.name}" is tracked by serial numbers.'
                )
            if item.components.exists():
                raise serializers.ValidationError(
                    f'"{item.name}" is itself a combination.'
                )
        return components

    # Updates that only touch these fields are stock-keeping operations
    # (Stock page) — anything else is a settings change and requires the
    # 6-digit code of an approved user, recorded on `updated_by`.
    STOCK_ONLY_FIELDS = {"stock_qty", "serials", "code"}

    def validate(self, attrs):
        code = attrs.pop("code", None)
        self._actor = user_from_code(code) if code else None
        if (
            self.instance is not None
            and self._actor is None
            and set(self.initial_data) - self.STOCK_ONLY_FIELDS
        ):
            raise serializers.ValidationError(
                {"code": "Enter your 6-digit code to change item settings."}
            )

        section = attrs.get(
            "section", getattr(self.instance, "section", None)
        )
        branch_id = getattr(
            attrs.get("branch", getattr(self.instance, "branch", None)),
            "pk",
            None,
        )
        if "components" in attrs:
            has_components = bool(attrs["components"])
        else:
            has_components = (
                self.instance is not None
                and self.instance.components.exists()
            )
        for line in attrs.get("components") or []:
            if line["item"].branch_id != branch_id:
                raise serializers.ValidationError(
                    {
                        "components": (
                            f'"{line["item"].name}" belongs to a '
                            "different branch's catalog."
                        )
                    }
                )
            if line["item"].section != section:
                raise serializers.ValidationError(
                    {
                        "components": (
                            f'"{line["item"].name}" belongs to a '
                            "different section."
                        )
                    }
                )
        for_sale = attrs.get(
            "for_sale", getattr(self.instance, "for_sale", False)
        )
        price = attrs.get(
            "min_selling_price", getattr(self.instance, "min_selling_price", None)
        )
        if for_sale and price is None:
            raise serializers.ValidationError(
                {"min_selling_price": "Required when the item is for sale."}
            )
        if not for_sale:
            attrs["min_selling_price"] = None

        track_stock = attrs.get(
            "track_stock", getattr(self.instance, "track_stock", False)
        )
        track_serials = attrs.get(
            "track_serials", getattr(self.instance, "track_serials", False)
        )
        if track_serials and has_components:
            raise serializers.ValidationError(
                {
                    "track_serials": (
                        "A combination cannot use serial tracking."
                    )
                }
            )
        if track_serials and not track_stock:
            if "track_serials" in attrs:
                raise serializers.ValidationError(
                    {
                        "track_serials": "Enable track stock before serial tracking."
                    }
                )
            attrs["track_serials"] = False
            track_serials = False
        if "serials" in attrs and not track_serials:
            raise serializers.ValidationError(
                {"serials": "Enable serial tracking to add serial numbers."}
            )
        low_stock_alert = attrs.get(
            "low_stock_alert",
            getattr(self.instance, "low_stock_alert", False),
        )
        if low_stock_alert and not track_stock:
            if "low_stock_alert" in attrs:
                raise serializers.ValidationError(
                    {
                        "low_stock_alert": "Enable track stock before low stock alerts."
                    }
                )
            attrs["low_stock_alert"] = False
            low_stock_alert = False
        if low_stock_alert:
            if (
                attrs.get(
                    "low_stock_level",
                    getattr(self.instance, "low_stock_level", None),
                )
                is None
            ):
                raise serializers.ValidationError(
                    {
                        "low_stock_level": "Required when the low stock alert is enabled."
                    }
                )
        else:
            attrs["low_stock_level"] = None
        # track_stock only controls whether sales/usage are blocked at
        # zero — every item keeps a running stock_qty (serial-tracked
        # items derive theirs from the serial rows instead).
        if track_serials:
            attrs["stock_qty"] = None
        elif (
            attrs.get("stock_qty") is None
            and getattr(self.instance, "stock_qty", None) is None
        ):
            attrs["stock_qty"] = 0
        return attrs

    @staticmethod
    def _resolve_category(section, name, branch=None):
        category = ItemCategory.objects.filter(
            branch=branch, section=section, name__iexact=name
        ).first()
        if category is None:
            category = ItemCategory.objects.create(
                branch=branch, section=section, name=name
            )
        return category

    def _serials_submitted(self):
        return any(
            key == "serials" or str(key).startswith("serials[")
            for key in self.initial_data
        )

    @staticmethod
    def _log_serial_stock_out(item, numbers, actor, note=""):
        if not numbers:
            return
        SerialEvent.objects.bulk_create(
            [
                SerialEvent(
                    item=item,
                    serial_number=n,
                    kind=SerialEvent.Kind.STOCK_OUT,
                    note=note,
                    created_by=actor,
                )
                for n in numbers
            ]
        )

    @staticmethod
    def _sync_serials(item, serials, actor=None):
        qs = ItemSerial.objects.filter(item=item)
        if serials is not None:
            wanted = list(dict.fromkeys(serials))
            # Serials dispatched on a pending transfer are never removed
            # by an item-form save — the transfer owns them until it's
            # closed.
            removed_qs = qs.exclude(serial_number__in=wanted).filter(
                in_transit=False
            )
            StoreItemSerializer._log_serial_stock_out(
                item,
                list(removed_qs.values_list("serial_number", flat=True)),
                actor,
            )
            removed_qs.delete()
            existing = set(qs.values_list("serial_number", flat=True))
            ItemSerial.objects.bulk_create(
                [
                    ItemSerial(item=item, serial_number=n)
                    for n in wanted
                    if n not in existing
                ]
            )
        item.stock_qty = qs.count()
        item.save(update_fields=["stock_qty"])

    @staticmethod
    def _sync_components(instance, components):
        instance.components.all().delete()
        ItemComponent.objects.bulk_create(
            [
                ItemComponent(combo=instance, **line)
                for line in components
            ]
        )

    @transaction.atomic
    def _apply_branch_settings(self, instance, rows, old_name=None):
        """Push the submitted per-branch values onto this main-store
        item's counterpart in each branch — matched by name+section
        (the key `find_or_create_counterpart` uses; a rename is
        followed via `old_name` so the copy is renamed rather than
        duplicated), created when the branch doesn't carry the item
        yet. Only `min_selling_price` / `for_sale` and the low-stock
        pair are managed — every other field stays branch-local."""
        if instance.branch_id is not None or not rows:
            return
        actor = getattr(self, "_actor", None) or getattr(
            self.context.get("request"), "user", None
        )
        for row in rows:
            branch = row["branch"]
            qs = StoreItem.objects.filter(
                branch=branch, section=instance.section
            )
            copy = qs.filter(name__iexact=instance.name).first()
            renamed = False
            if copy is None and old_name and old_name != instance.name:
                copy = qs.filter(name__iexact=old_name).first()
                renamed = copy is not None
            if copy is None:
                copy = find_or_create_counterpart(
                    instance, branch, user=actor
                )
            changed = []
            if renamed:
                copy.name = instance.name
                changed.append("name")
            if row.get("price") is not None:
                copy.min_selling_price = row["price"]
                changed.append("min_selling_price")
                if instance.for_sale:
                    copy.for_sale = True
                    changed.append("for_sale")
            if row.get("low_stock_level") is not None:
                copy.low_stock_alert = True
                copy.low_stock_level = row["low_stock_level"]
                changed += ["low_stock_alert", "low_stock_level"]
            if actor is not None:
                copy.updated_by = actor
                changed.append("updated_by")
            if changed:
                copy.save(update_fields=changed)

    def create(self, validated_data):
        serials = validated_data.pop("serials", [])
        components = validated_data.pop("components", [])
        branch_settings = validated_data.pop("branch_settings", [])
        category_name = validated_data.pop("category_name")
        validated_data["category"] = self._resolve_category(
            validated_data["section"],
            category_name,
            branch=validated_data.get("branch"),
        )
        instance = super().create(validated_data)
        if instance.track_serials:
            self._sync_serials(
                instance,
                serials,
                actor=self.context["request"].user,
            )
        if components:
            self._sync_components(instance, components)
        self._apply_branch_settings(instance, branch_settings)
        return instance

    def update(self, instance, validated_data):
        if getattr(self, "_actor", None) is not None:
            validated_data["updated_by"] = self._actor
        serials = (
            validated_data.pop("serials", [])
            if self._serials_submitted()
            else None
        )
        components = validated_data.pop("components", None)
        branch_settings = validated_data.pop("branch_settings", [])
        category_name = validated_data.pop("category_name", None)
        old_name = instance.name
        if category_name:
            validated_data["category"] = self._resolve_category(
                validated_data.get("section", instance.section),
                category_name,
                branch=instance.branch,
            )
        instance = super().update(instance, validated_data)
        actor = getattr(self, "_actor", None) or self.context[
            "request"
        ].user
        if instance.track_serials:
            self._sync_serials(instance, serials, actor=actor)
        else:
            removed = list(
                ItemSerial.objects.filter(item=instance).values_list(
                    "serial_number", flat=True
                )
            )
            self._log_serial_stock_out(
                instance, removed, actor, note="SERIAL TRACKING DISABLED"
            )
            ItemSerial.objects.filter(item=instance).delete()
        if components is not None:
            self._sync_components(instance, components)
        self._apply_branch_settings(
            instance, branch_settings, old_name=old_name
        )
        return instance


class ProductionLinkSerializer(serializers.ModelSerializer):
    shelf_item_name = serializers.CharField(
        source="shelf_item.name", read_only=True
    )
    shelf_unit = serializers.CharField(
        source="shelf_item.unit_of_measure", read_only=True
    )
    counter_item_name = serializers.CharField(
        source="counter_item.name", read_only=True
    )
    counter_unit = serializers.CharField(
        source="counter_item.unit_of_measure", read_only=True
    )

    class Meta:
        model = ProductionLink
        fields = [
            "id",
            "shelf_item",
            "shelf_item_name",
            "shelf_unit",
            "counter_item",
            "counter_item_name",
            "counter_unit",
            "yield_qty",
            "created_at",
        ]
        read_only_fields = ["id", "created_at"]

    def validate_yield_qty(self, value):
        if value is None or value <= 0:
            raise serializers.ValidationError(
                "Yield must be more than zero."
            )
        return value

    def validate(self, attrs):
        shelf = attrs.get(
            "shelf_item", getattr(self.instance, "shelf_item", None)
        )
        counter = attrs.get(
            "counter_item", getattr(self.instance, "counter_item", None)
        )
        if shelf is not None and shelf.section != Section.SHELF:
            raise serializers.ValidationError(
                {"shelf_item": "Select a shelf item."}
            )
        if counter is not None and counter.section != Section.COUNTER:
            raise serializers.ValidationError(
                {"counter_item": "Select a counter item."}
            )
        if (
            shelf is not None
            and counter is not None
            and shelf.branch_id != counter.branch_id
        ):
            raise serializers.ValidationError(
                "Both items must belong to the same branch's catalog."
            )
        if "stock_branch" in self.context:
            scope_id = getattr(
                self.context.get("stock_branch"), "pk", None
            )
            if shelf is not None and shelf.branch_id != scope_id:
                raise serializers.ValidationError(
                    {"shelf_item": "Item is not in this branch's catalog."}
                )
        if shelf is not None and counter is not None:
            qs = ProductionLink.objects.filter(
                shelf_item=shelf, counter_item=counter
            )
            if self.instance:
                qs = qs.exclude(pk=self.instance.pk)
            if qs.exists():
                raise serializers.ValidationError(
                    {
                        "counter_item": (
                            "This counter item is already linked to "
                            "the shelf item."
                        )
                    }
                )
        return attrs


class RequisitionLineSerializer(serializers.ModelSerializer):
    item_name = serializers.SerializerMethodField()
    unit_of_measure = serializers.CharField(
        required=False, allow_blank=True, default=""
    )
    buying_price = serializers.DecimalField(
        max_digits=12, decimal_places=2, required=True
    )
    line_total = serializers.SerializerMethodField()
    in_stock = serializers.DecimalField(
        source="item.stock_qty",
        max_digits=12,
        decimal_places=6,
        read_only=True,
    )

    class Meta:
        model = RequisitionLine
        fields = [
            "id",
            "item",
            "item_name",
            "custom_name",
            "unit_of_measure",
            "qty",
            "in_stock",
            "buying_price",
            "line_total",
        ]
        extra_kwargs = {"item": {"required": False, "allow_null": True}}

    def get_item_name(self, obj):
        return obj.item.name if obj.item else obj.custom_name

    def get_line_total(self, obj):
        if obj.buying_price is None:
            return None
        return obj.qty * obj.buying_price

    def validate_custom_name(self, value):
        return value.strip().upper()

    def validate_qty(self, value):
        if value is None or value <= 0:
            raise serializers.ValidationError("Quantity must be more than zero.")
        return value

    def validate_unit_of_measure(self, value):
        return value.strip().upper()

    def validate(self, attrs):
        if not attrs.get("item") and not attrs.get("custom_name"):
            raise serializers.ValidationError(
                {"custom_name": "Select an item or enter a custom name."}
            )
        if not attrs.get("unit_of_measure") and attrs.get("item"):
            attrs["unit_of_measure"] = attrs["item"].unit_of_measure
        return attrs

    def to_representation(self, instance):
        data = super().to_representation(instance)
        if not data.get("unit_of_measure") and instance.item_id:
            data["unit_of_measure"] = instance.item.unit_of_measure
        return data


class _PartySerializer(serializers.ModelSerializer):
    def validate_name(self, value):
        value = value.strip().upper()
        if not value:
            raise serializers.ValidationError("Name is required.")
        return value

    def validate_contact(self, value):
        value = value.strip()
        if not value or not looks_like_phone(value):
            return value.upper()
        phone = normalize_phone(value)
        if not phone:
            raise serializers.ValidationError(
                "Enter a valid phone number, e.g. +254712345678."
            )
        return phone


class SupplierSerializer(_PartySerializer):
    class Meta:
        model = Supplier
        fields = ["id", "name", "contact", "created_at"]
        read_only_fields = ["id", "created_at"]


class TradePartySerializer(_PartySerializer):
    class Meta:
        model = TradeParty
        fields = ["id", "name", "contact", "created_at"]
        read_only_fields = ["id", "created_at"]


class ProductionBatchSerializer(serializers.ModelSerializer):
    shelf_item_name = serializers.CharField(
        source="shelf_item.name", read_only=True
    )
    shelf_unit = serializers.CharField(
        source="shelf_item.unit_of_measure", read_only=True
    )
    created_by_name = serializers.CharField(
        source="created_by.full_name", read_only=True
    )

    class Meta:
        model = ProductionBatch
        fields = [
            "id",
            "shelf_item",
            "shelf_item_name",
            "shelf_unit",
            "qty_used",
            "accounted_qty",
            "waste_qty",
            "deducted_qty",
            "waste_reason",
            "note",
            "created_by_name",
            "created_at",
        ]
        read_only_fields = fields


class StockMovementSerializer(serializers.ModelSerializer):
    batch = ProductionBatchSerializer(read_only=True)
    item_name = serializers.CharField(source="item.name", read_only=True)
    section = serializers.CharField(source="item.section", read_only=True)
    unit_of_measure = serializers.CharField(
        source="item.unit_of_measure", read_only=True
    )
    track_serials = serializers.BooleanField(
        source="item.track_serials", read_only=True
    )
    supplier_name = serializers.CharField(
        source="supplier.name", read_only=True
    )
    supplier_contact = serializers.CharField(
        source="supplier.contact", read_only=True
    )
    trade_party_name = serializers.CharField(
        source="trade_party.name", read_only=True
    )
    trade_party_contact = serializers.CharField(
        source="trade_party.contact", read_only=True
    )
    created_by_name = serializers.CharField(
        source="created_by.full_name", read_only=True
    )
    edited_by_name = serializers.CharField(
        source="edited_by.full_name", read_only=True
    )
    is_edited = serializers.SerializerMethodField()
    type = serializers.ReadOnlyField()
    is_system = serializers.ReadOnlyField()

    def get_is_edited(self, obj):
        return obj.edited_at is not None

    class Meta:
        model = StockMovement
        fields = [
            "id",
            "kind",
            "type",
            "is_system",
            "item",
            "item_name",
            "section",
            "unit_of_measure",
            "track_serials",
            "qty",
            "serials",
            "buying_price",
            "supplier",
            "supplier_name",
            "supplier_contact",
            "paid",
            "payment_mode",
            "paid_from_till",
            "payment_amount",
            "expense",
            "reason",
            "money_returned",
            "returned_amount",
            "trade_reason",
            "trade_party",
            "trade_party_name",
            "trade_party_contact",
            "created_by_name",
            "edited_by_name",
            "edited_at",
            "is_edited",
            "batch",
            "created_at",
        ]


class PartyInputSerializer(serializers.Serializer):
    id = serializers.IntegerField(required=False)
    name = serializers.CharField(
        required=False, allow_blank=True, max_length=150
    )
    contact = serializers.CharField(
        required=False, allow_blank=True, max_length=100
    )

    def validate_contact(self, value):
        value = value.strip()
        if not value or not looks_like_phone(value):
            return value
        phone = normalize_phone(value)
        if not phone:
            raise serializers.ValidationError(
                "Enter a valid phone number, e.g. +254712345678."
            )
        return phone

    def validate(self, attrs):
        if not attrs.get("id") and not (attrs.get("name") or "").strip():
            raise serializers.ValidationError(
                {"name": "Pick a suggestion or enter a name."}
            )
        return attrs


def _resolve_party(model, data):
    if not data:
        return None
    contact = (data.get("contact") or "").strip().upper()
    if looks_like_phone(contact):
        # Validated input already carries the +254 form — this keeps
        # direct callers consistent with it.
        contact = normalize_phone(contact) or contact
    if data.get("id"):
        party = model.objects.filter(pk=data["id"]).first()
        if party is None:
            raise serializers.ValidationError(
                {"detail": "The selected record no longer exists."}
            )
        if contact and party.contact != contact:
            party.contact = contact
            party.save(update_fields=["contact"])
        return party
    name = data["name"].strip().upper()
    party = model.objects.filter(name__iexact=name).first()
    if party is None:
        party = model.objects.create(name=name, contact=contact)
    elif contact and party.contact != contact:
        party.contact = contact
        party.save(update_fields=["contact"])
    return party


class StockMovementLineSerializer(serializers.Serializer):
    item = serializers.PrimaryKeyRelatedField(
        queryset=StoreItem.objects.all()
    )
    qty = serializers.DecimalField(
        max_digits=12,
        decimal_places=6,
        min_value=Decimal("0.000001"),
        required=False,
    )
    serials = serializers.ListField(
        child=serializers.CharField(max_length=100, allow_blank=False),
        required=False,
    )
    buying_price = serializers.DecimalField(
        max_digits=12,
        decimal_places=2,
        required=False,
        allow_null=True,
        min_value=Decimal("0"),
    )


class StockMovementBatchSerializer(serializers.Serializer):
    kind = serializers.ChoiceField(
        choices=[
            StockMovement.Kind.STOCK_IN,
            StockMovement.Kind.STOCK_OUT,
            StockMovement.Kind.TRADE_OUT,
        ]
    )
    lines = StockMovementLineSerializer(many=True)
    supplier = PartyInputSerializer(required=False)
    paid = serializers.BooleanField(required=False)
    payment_mode = serializers.ChoiceField(
        choices=SalePayment.Mode.choices, required=False
    )
    paid_from_till = serializers.BooleanField(required=False)
    payment_amount = serializers.DecimalField(
        max_digits=14,
        decimal_places=2,
        required=False,
        allow_null=True,
        min_value=Decimal("0.01"),
    )
    reason = serializers.CharField(
        required=False, allow_blank=True, max_length=255
    )
    money_returned = serializers.BooleanField(required=False)
    returned_amount = serializers.DecimalField(
        max_digits=12,
        decimal_places=2,
        required=False,
        allow_null=True,
        min_value=Decimal("0"),
    )
    trade_reason = serializers.ChoiceField(
        choices=StockMovement.TradeReason.choices, required=False
    )
    trade_party = PartyInputSerializer(required=False, allow_null=True)

    def validate(self, attrs):
        kind = attrs["kind"]
        lines = attrs["lines"]
        if not lines:
            raise serializers.ValidationError(
                {"lines": "Enter a quantity for at least one item."}
            )
        seen = set()
        scope_set = "stock_branch" in self.context
        scope_id = getattr(self.context.get("stock_branch"), "pk", None)
        for line in lines:
            item = line["item"]
            serials = [
                s.strip().upper()
                for s in (line.get("serials") or [])
                if s.strip()
            ]
            line["serials"] = serials
            if item.pk in seen:
                raise serializers.ValidationError(
                    {"lines": f'"{item.name}" appears more than once.'}
                )
            seen.add(item.pk)
            if scope_set and item.branch_id != scope_id:
                raise serializers.ValidationError(
                    {
                        "lines": (
                            f'"{item.name}" is not in this '
                            "branch's catalog."
                        )
                    }
                )
            if item.is_suspended:
                raise serializers.ValidationError(
                    {"lines": f'"{item.name}" is suspended.'}
                )
            if item.track_serials:
                # Scanned serials ARE the quantity — stock-in registers
                # each one, out-kinds remove existing ones.
                if not serials:
                    raise serializers.ValidationError(
                        {
                            "lines": (
                                f'"{item.name}" needs its serial '
                                "numbers scanned."
                            )
                        }
                    )
                if len(set(serials)) != len(serials):
                    raise serializers.ValidationError(
                        {
                            "lines": (
                                f'"{item.name}" has a duplicate '
                                "serial number."
                            )
                        }
                    )
                registered = set(
                    item.serials.values_list("serial_number", flat=True)
                )
                if kind == StockMovement.Kind.STOCK_IN:
                    dupes = [s for s in serials if s in registered]
                    if dupes:
                        raise serializers.ValidationError(
                            {
                                "lines": (
                                    f'"{item.name}" serial(s) already '
                                    "in stock: " + ", ".join(dupes)
                                )
                            }
                        )
                else:
                    available = set(
                        item.serials.filter(in_transit=False).values_list(
                            "serial_number", flat=True
                        )
                    )
                    missing = [s for s in serials if s not in available]
                    if missing:
                        raise serializers.ValidationError(
                            {
                                "lines": (
                                    f'"{item.name}" serial(s) not '
                                    "available: " + ", ".join(missing)
                                )
                            }
                        )
                line["qty"] = Decimal(len(serials))
            elif line.get("qty") is None:
                raise serializers.ValidationError(
                    {"lines": f'Enter a quantity for "{item.name}".'}
                )
            elif (
                kind != StockMovement.Kind.STOCK_IN
                and item.track_stock
                and line["qty"] > (item.stock_qty or 0)
            ):
                raise serializers.ValidationError(
                    {
                        "lines": (
                            f'Not enough stock for "{item.name}" '
                            f"(available {item.stock_qty or 0})."
                        )
                    }
                )

        # Per-section stock settings decide which optional details are
        # REQUIRED / OPTIONAL / OFF (hidden — never required).
        sec_cfg = {}

        def cfg(item):
            if item.section not in sec_cfg:
                sec_cfg[item.section] = stock_settings(item.section)
            return sec_cfg[item.section]

        def required(field):
            return any(cfg(l["item"])[field] == "REQUIRED" for l in lines)

        def hidden(field):
            return all(cfg(l["item"])[field] == "OFF" for l in lines)

        if kind == StockMovement.Kind.STOCK_IN:
            if required("supplier"):
                if not attrs.get("supplier"):
                    raise serializers.ValidationError(
                        {"supplier": "Enter the supplier's details."}
                    )
                if "paid" not in attrs:
                    raise serializers.ValidationError(
                        {"paid": "Select whether the supplier was paid."}
                    )
            for line in lines:
                if (
                    cfg(line["item"])["buying_price"] == "REQUIRED"
                    and line.get("buying_price") is None
                ):
                    raise serializers.ValidationError(
                        {
                            "lines": (
                                f'Enter a buying price for '
                                f'"{line["item"].name}".'
                            )
                        }
                    )
            # Paying from the till IS paying — coerce the flag so the
            # two picks can't disagree.
            if attrs.get("paid_from_till"):
                attrs["paid"] = True
            if attrs.get("paid"):
                # The payment channel is only meaningful for till
                # money (it lands on the Expense row) — a supplier paid
                # outside the till is shared out via WhatsApp instead
                # of recording a mode/amount.
                if attrs.get("paid_from_till"):
                    if not attrs.get("payment_mode"):
                        raise serializers.ValidationError(
                            {
                                "payment_mode": (
                                    "Select the payment method the "
                                    "supplier was paid through."
                                )
                            }
                        )
                    # Till money only moves through an open till — same
                    # rule the expense endpoint enforces (a branch with
                    # till usage switched off is exempt).
                    branch = self.context.get("stock_branch")
                    if till_required(branch) and not TillSession.objects.filter(
                        is_open=True, branch=branch
                    ).exists():
                        raise serializers.ValidationError(
                            {
                                "paid_from_till": (
                                    "The till for this branch is "
                                    "closed — open it before paying "
                                    "the supplier from it."
                                    if branch is not None
                                    else "The general till is closed — "
                                    "open it before paying the "
                                    "supplier from it."
                                )
                            }
                        )
                    if not (
                        attrs.get("payment_amount")
                        or self._lines_cost(lines)
                    ) > 0:
                        raise serializers.ValidationError(
                            {
                                "payment_amount": (
                                    "Enter the amount paid to the "
                                    "supplier."
                                )
                            }
                        )
            attrs["trade_reason"] = None
            attrs["trade_party"] = None
        elif kind == StockMovement.Kind.STOCK_OUT:
            if required("stock_out_reason") and not (
                attrs.get("reason") or ""
            ).strip():
                raise serializers.ValidationError(
                    {"reason": "Enter the reason for the stock out."}
                )
            if "money_returned" not in attrs:
                raise serializers.ValidationError(
                    {"money_returned": "Select whether money was returned."}
                )
            if attrs["money_returned"]:
                if not attrs.get("returned_amount"):
                    raise serializers.ValidationError(
                        {
                            "returned_amount": (
                                "Enter the amount that was returned."
                            )
                        }
                    )
            else:
                attrs["returned_amount"] = None
            attrs["supplier"] = None
            attrs["payment_mode"] = None
            attrs["paid_from_till"] = False
            attrs["payment_amount"] = None
            attrs["trade_reason"] = None
            attrs["trade_party"] = None
        else:
            if not attrs.get("trade_reason"):
                raise serializers.ValidationError(
                    {"trade_reason": "Select the reason for the trade."}
                )
            if (
                attrs["trade_reason"]
                == StockMovement.TradeReason.PRODUCTION
                and not section_enabled("production_management")
            ):
                raise serializers.ValidationError(
                    {"trade_reason": "Production is switched off."}
                )
            if (
                required("trade_party")
                or (
                    attrs["trade_reason"] == StockMovement.TradeReason.OTHER
                    and not hidden("trade_party")
                )
            ) and not attrs.get("trade_party"):
                raise serializers.ValidationError(
                    {
                        "trade_party": (
                            "Enter the details of the person who picked "
                            "the items."
                        )
                    }
                )
            if (
                attrs["trade_reason"] == StockMovement.TradeReason.OTHER
                and not hidden("trade_party")
            ):
                party_in = attrs.get("trade_party") or {}
                contact = (party_in.get("contact") or "").strip()
                if not contact and party_in.get("id"):
                    contact = (
                        TradeParty.objects.filter(pk=party_in["id"])
                        .values_list("contact", flat=True)
                        .first()
                        or ""
                    ).strip()
                if not contact:
                    raise serializers.ValidationError(
                        {
                            "trade_party": (
                                "Enter the trader's phone number."
                            )
                        }
                    )
            attrs["supplier"] = None
            attrs["payment_mode"] = None
            attrs["paid_from_till"] = False
            attrs["payment_amount"] = None
        return attrs

    @staticmethod
    def _lines_cost(lines):
        """The batch's purchase value — entered buying prices, falling
        back to each item's last buying price when a line carries none
        (same convention the FIFO ledger uses for unpriced stock-ins)."""
        total = Decimal("0")
        for line in lines:
            price = line.get("buying_price")
            if price is None:
                price = line["item"].last_buying_price or Decimal("0")
            total += line["qty"] * price
        return total

    @transaction.atomic
    def create(self, validated_data):
        kind = validated_data["kind"]
        is_in = kind == StockMovement.Kind.STOCK_IN
        supplier = _resolve_party(Supplier, validated_data.get("supplier"))
        trade_party = _resolve_party(
            TradeParty, validated_data.get("trade_party")
        )
        money_returned = validated_data.get("money_returned")
        # Till-side posts (branch token) pass the signature-code user as
        # `recorded_by`; staff posts fall back to request.user, which is
        # anonymous on the branch-token endpoint.
        actor = self.context.get("recorded_by")
        if actor is None:
            user = self.context["request"].user
            actor = user if getattr(user, "is_authenticated", False) else None
        stock_branch = self.context.get("stock_branch")
        paid = validated_data.get("paid") if is_in else None
        payment_mode = (
            validated_data.get("payment_mode") if is_in and paid else None
        )
        paid_from_till = bool(
            is_in and paid and validated_data.get("paid_from_till")
        )
        # What the supplier actually left with — the entered figure,
        # else the batch's purchase value. A till payment also writes an
        # Expense row: it's what deducts the money from the open till's
        # expected balance and lands the payment on the supplier's
        # account and the expenses books.
        payment_amount = None
        if is_in and paid:
            payment_amount = validated_data.get("payment_amount") or (
                self._lines_cost(validated_data["lines"]) or None
            )
        expense = None
        if paid_from_till:
            names = [l["item"].name for l in validated_data["lines"]]
            summary = ", ".join(names[:3])
            if len(names) > 3:
                summary += f" +{len(names) - 3} MORE"
            expense = Expense.objects.create(
                supplier=supplier,
                branch=stock_branch,
                description=f"STOCK PURCHASE — {summary}"[:255],
                amount=payment_amount,
                mode=payment_mode,
                created_by=actor,
            )
        movements = []
        for line in validated_data["lines"]:
            item = line["item"]
            qty = line["qty"]
            serials = line.get("serials") or []
            if item.track_serials:
                # Serial stock derives from the ItemSerial rows — a
                # stock-in registers each scanned serial, an out-kind
                # deletes it (logged on SerialEvent so the serial
                # history keeps the whole journey).
                if is_in:
                    ItemSerial.objects.bulk_create(
                        [
                            ItemSerial(item=item, serial_number=s)
                            for s in serials
                        ]
                    )
                else:
                    removed = item.serials.filter(
                        serial_number__in=serials, in_transit=False
                    )
                    StoreItemSerializer._log_serial_stock_out(
                        item,
                        list(
                            removed.values_list("serial_number", flat=True)
                        ),
                        actor,
                        note=(
                            validated_data.get("reason", "").strip().upper()
                            if kind == StockMovement.Kind.STOCK_OUT
                            else f"TRADE OUT {trade_party.name if trade_party else ''}".strip()
                        ),
                    )
                    removed.delete()
                item.stock_qty = item.serials.filter(
                    in_transit=False
                ).count()
                update_fields = ["stock_qty"]
            else:
                item.stock_qty = (item.stock_qty or Decimal("0")) + (
                    qty if is_in else -qty
                )
                update_fields = ["stock_qty"]
            if is_in and line.get("buying_price") is not None:
                item.last_buying_price = line["buying_price"]
                update_fields.append("last_buying_price")
            item.save(update_fields=update_fields)
            movements.append(
                StockMovement.objects.create(
                    item=item,
                    kind=kind,
                    qty=qty,
                    serials=serials,
                    buying_price=line.get("buying_price") if is_in else None,
                    supplier=supplier,
                    paid=validated_data.get("paid") if is_in else None,
                    payment_mode=payment_mode,
                    paid_from_till=paid_from_till,
                    payment_amount=payment_amount,
                    expense=expense,
                    reason=(
                        validated_data.get("reason", "").strip().upper()
                        if kind == StockMovement.Kind.STOCK_OUT
                        else ""
                    ),
                    money_returned=(
                        money_returned
                        if kind == StockMovement.Kind.STOCK_OUT
                        else None
                    ),
                    returned_amount=(
                        validated_data.get("returned_amount")
                        if kind == StockMovement.Kind.STOCK_OUT
                        and money_returned
                        else None
                    ),
                    trade_reason=(
                        validated_data.get("trade_reason")
                        if kind == StockMovement.Kind.TRADE_OUT
                        else None
                    ),
                    trade_party=trade_party,
                    created_by=actor,
                )
            )
        # Stock-movement SMS (stock received / issued / low-stock
        # alerts) — queued until this transaction commits, then sent
        # off-thread by the messaging engine.
        notify_stock(
            [m.pk for m in movements],
            getattr(stock_branch, "pk", None),
            getattr(actor, "full_name", "") or "",
        )
        return movements


class StockMovementUpdateSerializer(serializers.Serializer):
    """Edit the details of an existing movement — requires the 6-digit
    code of an approved user, recorded on `edited_by`/`edited_at`. A qty
    change re-balances the item's stock by the difference."""

    code = serializers.CharField(write_only=True)
    qty = serializers.DecimalField(
        max_digits=12,
        decimal_places=6,
        min_value=Decimal("0.000001"),
        required=False,
    )
    buying_price = serializers.DecimalField(
        max_digits=12,
        decimal_places=2,
        required=False,
        allow_null=True,
        min_value=Decimal("0"),
    )
    supplier = PartyInputSerializer(required=False)
    paid = serializers.BooleanField(required=False)
    reason = serializers.CharField(
        required=False, allow_blank=True, max_length=255
    )
    money_returned = serializers.BooleanField(required=False)
    returned_amount = serializers.DecimalField(
        max_digits=12,
        decimal_places=2,
        required=False,
        allow_null=True,
        min_value=Decimal("0"),
    )
    trade_reason = serializers.ChoiceField(
        choices=StockMovement.TradeReason.choices, required=False
    )
    trade_party = PartyInputSerializer(required=False, allow_null=True)

    def validate(self, attrs):
        mv = self.instance
        if mv.is_system:
            raise serializers.ValidationError(
                {
                    "detail": (
                        "This movement was recorded automatically by a "
                        "sale or a receipt cancellation and cannot be "
                        "edited."
                    )
                }
            )
        kind = mv.kind
        self._actor = user_from_code(attrs.pop("code", None))

        qty = attrs.get("qty", mv.qty)
        item = mv.item
        if qty != mv.qty and item.track_serials:
            raise serializers.ValidationError(
                {
                    "qty": (
                        f'"{item.name}" is tracked by serial numbers — '
                        "the quantity cannot be edited."
                    )
                }
            )
        if item.track_stock and kind in (
            StockMovement.Kind.STOCK_OUT,
            StockMovement.Kind.TRADE_OUT,
            StockMovement.Kind.TRANSFER,
        ):
            delta = qty - mv.qty
            if delta > (item.stock_qty or Decimal("0")):
                raise serializers.ValidationError(
                    {
                        "qty": (
                            f'Not enough stock for "{item.name}" '
                            f"(available {item.stock_qty or 0})."
                        )
                    }
                )

        cfg = stock_settings(item.section)

        if kind == StockMovement.Kind.STOCK_IN:
            if mv.paid_from_till and "paid" in attrs and attrs["paid"] is not True:
                raise serializers.ValidationError(
                    {
                        "paid": (
                            "This delivery was paid from the till — "
                            "it cannot be marked unpaid."
                        )
                    }
                )
            if cfg["supplier"] == "REQUIRED":
                if not attrs.get("supplier") and not mv.supplier_id:
                    raise serializers.ValidationError(
                        {"supplier": "Enter the supplier's details."}
                    )
                paid = attrs.get("paid", mv.paid)
                if paid is None:
                    raise serializers.ValidationError(
                        {"paid": "Select whether the supplier was paid."}
                    )
            if (
                cfg["buying_price"] == "REQUIRED"
                and attrs.get("buying_price", mv.buying_price) is None
            ):
                raise serializers.ValidationError(
                    {"buying_price": "Enter the buying price."}
                )
        elif kind == StockMovement.Kind.STOCK_OUT:
            if cfg["stock_out_reason"] == "REQUIRED" and not (
                attrs.get("reason", mv.reason) or ""
            ).strip():
                raise serializers.ValidationError(
                    {"reason": "Enter the reason for the stock out."}
                )
            returned = attrs.get("money_returned", mv.money_returned)
            if returned is None:
                raise serializers.ValidationError(
                    {"money_returned": "Select whether money was returned."}
                )
            if returned and not attrs.get(
                "returned_amount", mv.returned_amount
            ):
                raise serializers.ValidationError(
                    {
                        "returned_amount": (
                            "Enter the amount that was returned."
                        )
                    }
                )
        elif kind == StockMovement.Kind.TRADE_OUT:
            trade_reason = attrs.get("trade_reason", mv.trade_reason)
            if not trade_reason:
                raise serializers.ValidationError(
                    {"trade_reason": "Select the reason for the trade."}
                )
            # A legacy production trade keeps its reason on edit; switching
            # a row TO production is blocked while the section is off.
            if (
                trade_reason == StockMovement.TradeReason.PRODUCTION
                and mv.trade_reason != StockMovement.TradeReason.PRODUCTION
                and not section_enabled("production_management")
            ):
                raise serializers.ValidationError(
                    {"trade_reason": "Production is switched off."}
                )
            if (
                cfg["trade_party"] != "OFF"
                and (
                    cfg["trade_party"] == "REQUIRED"
                    or trade_reason == StockMovement.TradeReason.OTHER
                )
                and not attrs.get("trade_party")
                and not mv.trade_party_id
            ):
                raise serializers.ValidationError(
                    {
                        "trade_party": (
                            "Enter the details of the person who picked "
                            "the items."
                        )
                    }
                )
            if (
                cfg["trade_party"] != "OFF"
                and trade_reason == StockMovement.TradeReason.OTHER
            ):
                if "trade_party" in attrs:
                    party_in = attrs["trade_party"] or {}
                    contact = (party_in.get("contact") or "").strip()
                    if not contact and party_in.get("id"):
                        contact = (
                            TradeParty.objects.filter(pk=party_in["id"])
                            .values_list("contact", flat=True)
                            .first()
                            or ""
                        ).strip()
                else:
                    contact = (
                        mv.trade_party.contact if mv.trade_party_id else ""
                    ).strip()
                if not contact:
                    raise serializers.ValidationError(
                        {
                            "trade_party": (
                                "Enter the trader's phone number."
                            )
                        }
                    )
        return attrs

    @transaction.atomic
    def update(self, mv, attrs):
        item = mv.item
        kind = mv.kind
        item_fields = set()

        new_qty = attrs.get("qty", mv.qty)
        delta = new_qty - mv.qty
        if delta:
            if kind in (
                StockMovement.Kind.STOCK_IN,
                StockMovement.Kind.TRADE_IN,
                StockMovement.Kind.PRODUCED,
            ):
                item.stock_qty = (item.stock_qty or Decimal("0")) + delta
            else:
                item.stock_qty = (item.stock_qty or Decimal("0")) - delta
            item_fields.add("stock_qty")
        mv.qty = new_qty

        if "reason" in attrs and kind != StockMovement.Kind.STOCK_IN:
            mv.reason = attrs["reason"].strip().upper()

        if kind == StockMovement.Kind.STOCK_IN:
            mv.buying_price = attrs.get("buying_price", mv.buying_price)
            mv.paid = attrs.get("paid", mv.paid)
            if "supplier" in attrs:
                mv.supplier = _resolve_party(Supplier, attrs["supplier"])
            if mv.buying_price is not None:
                # Keep the item's last buying price honest — only update
                # it when this is still the latest priced stock-in.
                latest = (
                    StockMovement.objects.filter(
                        item=item,
                        kind=StockMovement.Kind.STOCK_IN,
                        buying_price__isnull=False,
                    )
                    .exclude(pk=mv.pk)
                    .order_by("-created_at", "-pk")
                    .first()
                )
                if latest is None or latest.created_at <= mv.created_at:
                    item.last_buying_price = mv.buying_price
                    item_fields.add("last_buying_price")
        elif kind == StockMovement.Kind.STOCK_OUT:
            mv.money_returned = attrs.get(
                "money_returned", mv.money_returned
            )
            mv.returned_amount = (
                attrs.get("returned_amount", mv.returned_amount)
                if mv.money_returned
                else None
            )
        elif kind == StockMovement.Kind.TRADE_OUT:
            mv.trade_reason = attrs.get("trade_reason", mv.trade_reason)
            if "trade_party" in attrs:
                mv.trade_party = _resolve_party(
                    TradeParty, attrs["trade_party"]
                )

        if item_fields:
            item.save(update_fields=list(item_fields))
        mv.edited_by = self._actor
        mv.edited_at = timezone.now()
        mv.save()
        return mv


def user_from_code(code):
    from django.contrib.auth import get_user_model

    User = get_user_model()
    code = str(code or "").strip()
    user = (
        User.objects.filter(login_code=code, status=User.Status.APPROVED).first()
        if code.isdigit() and len(code) == 6
        else None
    )
    if user is None:
        raise serializers.ValidationError(
            {"code": "Invalid code. Enter the 6-digit code of an approved user."}
        )
    return user


class RequisitionSerializer(serializers.ModelSerializer):
    lines = RequisitionLineSerializer(many=True)
    requested_by_name = serializers.CharField(
        source="requested_by.full_name", read_only=True
    )
    approved_by_name = serializers.CharField(
        source="approved_by.full_name", read_only=True
    )
    requested_by_code = serializers.CharField(write_only=True, required=True)

    class Meta:
        model = Requisition
        fields = [
            "id",
            "status",
            "is_production",
            "department",
            "supply_date",
            "notes",
            "requested_by_name",
            "approved_by_name",
            "requested_by_code",
            "approved_at",
            "lines",
            "created_at",
        ]
        read_only_fields = [
            "id",
            "approved_at",
            "created_at",
        ]

    def validate_status(self, value):
        if value not in (
            Requisition.Status.DRAFT,
            Requisition.Status.PENDING,
        ):
            raise serializers.ValidationError(
                "Status can only be set to draft or pending."
            )
        if (
            self.instance is not None
            and self.instance.status == Requisition.Status.PENDING
            and value == Requisition.Status.DRAFT
        ):
            raise serializers.ValidationError(
                "A submitted requisition cannot go back to draft."
            )
        return value

    def validate_department(self, value):
        return value.strip().upper()

    def validate(self, attrs):
        target = attrs.get("status") or (
            self.instance.status
            if self.instance is not None
            else Requisition.Status.PENDING
        )
        if target != Requisition.Status.DRAFT:
            department = attrs.get(
                "department",
                getattr(self.instance, "department", ""),
            )
            if not department.strip():
                raise serializers.ValidationError(
                    {"department": "Department is required."}
                )
        return attrs

    def validate_notes(self, value):
        return value.strip().upper()

    def _scope_branch_id(self):
        if self.instance is not None:
            return self.instance.branch_id
        return getattr(self.context.get("stock_branch"), "pk", None)

    def validate_lines(self, lines):
        if not lines:
            raise serializers.ValidationError("Add at least one item line.")
        seen = set()
        for line in lines:
            item = line.get("item")
            if item is None:
                continue
            if item.pk in seen:
                raise serializers.ValidationError(
                    f'"{item.name}" appears more than once.'
                )
            seen.add(item.pk)
            if item.branch_id != self._scope_branch_id():
                raise serializers.ValidationError(
                    f'"{item.name}" is not in this branch\'s catalog.'
                )
        return lines

    def create(self, validated_data):
        lines = validated_data.pop("lines")
        requester = user_from_code(validated_data.pop("requested_by_code"))
        with transaction.atomic():
            requisition = Requisition.objects.create(
                requested_by=requester, **validated_data
            )
            RequisitionLine.objects.bulk_create(
                [
                    RequisitionLine(requisition=requisition, **line)
                    for line in lines
                ]
            )
            for line in lines:
                if line.get("item") is not None:
                    StoreItem.objects.filter(pk=line["item"].pk).update(
                        last_buying_price=line["buying_price"]
                    )
        # .update() fires no signals — drop the item-list caches.
        drop_item_caches()
        return requisition

    def update(self, instance, validated_data):
        lines = validated_data.pop("lines", None)
        # The production flag is fixed at creation — a cross-page edit
        # must not flip it.
        validated_data.pop("is_production", None)
        code = validated_data.pop("requested_by_code", None)
        if code:
            instance.requested_by = user_from_code(code)
        for attr, value in validated_data.items():
            setattr(instance, attr, value)
        with transaction.atomic():
            instance.save()
            if lines is not None:
                instance.lines.all().delete()
                RequisitionLine.objects.bulk_create(
                    [
                        RequisitionLine(requisition=instance, **line)
                        for line in lines
                    ]
                )
                for line in lines:
                    if line.get("item") is not None:
                        StoreItem.objects.filter(pk=line["item"].pk).update(
                            last_buying_price=line["buying_price"]
                        )
        if lines is not None:
            drop_item_caches()
        return instance


class StoreRequestLineSerializer(serializers.ModelSerializer):
    item_name = serializers.CharField(source="item.name", read_only=True)
    section = serializers.CharField(source="item.section", read_only=True)
    unit_of_measure = serializers.CharField(
        source="item.unit_of_measure", read_only=True
    )
    in_stock = serializers.DecimalField(
        source="item.stock_qty",
        max_digits=12,
        decimal_places=6,
        read_only=True,
    )

    class Meta:
        model = StoreRequestLine
        fields = [
            "id",
            "item",
            "item_name",
            "section",
            "unit_of_measure",
            "in_stock",
            "qty",
        ]
        read_only_fields = ["id"]

    def validate_qty(self, value):
        if value is None or value <= 0:
            raise serializers.ValidationError("Quantity must be more than zero.")
        return value


class StoreRequestSerializer(serializers.ModelSerializer):
    lines = StoreRequestLineSerializer(many=True)
    requested_by_name = serializers.CharField(
        source="requested_by.full_name", read_only=True
    )
    decided_by_name = serializers.CharField(
        source="decided_by.full_name", read_only=True
    )

    class Meta:
        model = StoreRequest
        fields = [
            "id",
            "status",
            "notes",
            "requested_by_name",
            "decided_by_name",
            "decided_at",
            "lines",
            "created_at",
        ]
        read_only_fields = [
            "id",
            "status",
            "decided_by_name",
            "decided_at",
            "created_at",
        ]

    def validate_notes(self, value):
        return value.strip().upper()

    def validate_lines(self, lines):
        if not lines:
            raise serializers.ValidationError(
                "Enter a quantity for at least one item."
            )
        seen = set()
        scope_id = getattr(
            self.context.get("stock_branch"), "pk", None
        )
        for line in lines:
            item = line["item"]
            if item.pk in seen:
                raise serializers.ValidationError(
                    f'"{item.name}" appears more than once.'
                )
            seen.add(item.pk)
            if item.branch_id != scope_id:
                raise serializers.ValidationError(
                    f'"{item.name}" is not in this branch\'s catalog.'
                )
            if item.track_serials:
                raise serializers.ValidationError(
                    f'"{item.name}" cannot be requested from the store.'
                )
            if item.is_suspended:
                raise serializers.ValidationError(
                    f'"{item.name}" is suspended.'
                )
            if item.track_stock and line["qty"] > (
                item.stock_qty or Decimal("0")
            ):
                raise serializers.ValidationError(
                    f'Not enough stock for "{item.name}" '
                    f"(available {item.stock_qty or 0})."
                )
        return lines

    def create(self, validated_data):
        lines = validated_data.pop("lines")
        store_request = StoreRequest.objects.create(
            requested_by=self.context["request"].user, **validated_data
        )
        StoreRequestLine.objects.bulk_create(
            [
                StoreRequestLine(request=store_request, **line)
                for line in lines
            ]
        )
        return store_request


class StoreReturnLineSerializer(serializers.ModelSerializer):
    item_name = serializers.CharField(source="item.name", read_only=True)
    section = serializers.CharField(source="item.section", read_only=True)
    unit_of_measure = serializers.CharField(
        source="item.unit_of_measure", read_only=True
    )
    in_stock = serializers.DecimalField(
        source="item.stock_qty",
        max_digits=12,
        decimal_places=6,
        read_only=True,
    )

    class Meta:
        model = StoreReturnLine
        fields = [
            "id",
            "item",
            "item_name",
            "section",
            "unit_of_measure",
            "in_stock",
            "qty",
        ]
        read_only_fields = ["id"]

    def validate_qty(self, value):
        if value is None or value <= 0:
            raise serializers.ValidationError("Quantity must be more than zero.")
        return value


class StoreReturnSerializer(serializers.ModelSerializer):
    lines = StoreReturnLineSerializer(many=True)
    returned_by_name = serializers.CharField(
        source="returned_by.full_name", read_only=True
    )
    decided_by_name = serializers.CharField(
        source="decided_by.full_name", read_only=True
    )

    class Meta:
        model = StoreReturn
        fields = [
            "id",
            "status",
            "notes",
            "returned_by_name",
            "decided_by_name",
            "decided_at",
            "lines",
            "created_at",
        ]
        read_only_fields = [
            "id",
            "status",
            "decided_by_name",
            "decided_at",
            "created_at",
        ]

    def validate_notes(self, value):
        return value.strip().upper()

    def validate_lines(self, lines):
        if not lines:
            raise serializers.ValidationError(
                "Enter a quantity for at least one item."
            )
        seen = set()
        scope_id = getattr(
            self.context.get("stock_branch"), "pk", None
        )
        for line in lines:
            item = line["item"]
            if item.pk in seen:
                raise serializers.ValidationError(
                    f'"{item.name}" appears more than once.'
                )
            seen.add(item.pk)
            if item.branch_id != scope_id:
                raise serializers.ValidationError(
                    f'"{item.name}" is not in this branch\'s catalog.'
                )
            if item.track_serials:
                raise serializers.ValidationError(
                    f'"{item.name}" is tracked by serial numbers — '
                    "it cannot be returned in bulk."
                )
        return lines

    def create(self, validated_data):
        lines = validated_data.pop("lines")
        store_return = StoreReturn.objects.create(
            returned_by=self.context["request"].user, **validated_data
        )
        StoreReturnLine.objects.bulk_create(
            [
                StoreReturnLine(ret=store_return, **line)
                for line in lines
            ]
        )
        return store_return


class StockTakeSerializer(serializers.ModelSerializer):
    item_name = serializers.CharField(source="item.name", read_only=True)
    section = serializers.CharField(source="item.section", read_only=True)
    unit_of_measure = serializers.CharField(
        source="item.unit_of_measure", read_only=True
    )
    counted_by_name = serializers.CharField(
        source="counted_by.full_name", read_only=True
    )

    class Meta:
        model = StockTake
        fields = [
            "id",
            "item",
            "item_name",
            "section",
            "unit_of_measure",
            "system_qty",
            "physical_qty",
            "variance",
            "counted_by_name",
            "created_at",
        ]
        read_only_fields = fields


class StockTakeCreateSerializer(serializers.Serializer):
    item = serializers.PrimaryKeyRelatedField(
        queryset=StoreItem.objects.all()
    )
    physical_qty = serializers.DecimalField(
        max_digits=12, decimal_places=6, min_value=Decimal("0")
    )

    def validate_item(self, item):
        scope_id = getattr(
            self.context.get("stock_branch"), "pk", None
        )
        if item.branch_id != scope_id:
            raise serializers.ValidationError(
                "This item is not in this branch's catalog."
            )
        return item

    def create(self, validated_data):
        item = validated_data["item"]
        system = item.stock_qty or Decimal("0")
        physical = validated_data["physical_qty"]
        return StockTake.objects.create(
            item=item,
            system_qty=system,
            physical_qty=physical,
            variance=physical - system,
            counted_by=self.context["request"].user,
        )


class BranchTransferLineSerializer(serializers.ModelSerializer):
    item_name = serializers.CharField(source="item.name", read_only=True)
    section = serializers.CharField(source="item.section", read_only=True)
    unit_of_measure = serializers.CharField(
        source="item.unit_of_measure", read_only=True
    )
    track_serials = serializers.BooleanField(
        source="item.track_serials", read_only=True
    )
    category_name = serializers.CharField(
        source="item.category.name", read_only=True
    )

    class Meta:
        model = BranchTransferLine
        fields = [
            "id",
            "item",
            "item_name",
            "section",
            "category_name",
            "unit_of_measure",
            "track_serials",
            "qty_sent",
            "qty_received",
            "serials_sent",
            "serials_received",
        ]
        read_only_fields = fields


class BranchTransferSerializer(serializers.ModelSerializer):
    lines = BranchTransferLineSerializer(many=True, read_only=True)
    source_branch_name = serializers.CharField(
        source="source_branch.name", read_only=True, default=None
    )
    target_branch_name = serializers.CharField(
        source="target_branch.name", read_only=True
    )
    sent_by_name = serializers.CharField(
        source="sent_by.full_name", read_only=True
    )
    received_by_name = serializers.CharField(
        source="received_by.full_name", read_only=True
    )

    class Meta:
        model = BranchTransfer
        fields = [
            "id",
            "reference",
            "source_branch",
            "source_branch_name",
            "target_branch",
            "target_branch_name",
            "status",
            "send_note",
            "return_note",
            "sent_by_name",
            "received_by_name",
            "source_acknowledged",
            "lines",
            "created_at",
            "closed_at",
        ]
        read_only_fields = fields


class BranchTransferSendLineSerializer(serializers.Serializer):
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
        child=serializers.CharField(max_length=100, allow_blank=False),
        required=False,
    )


class BranchTransferSendSerializer(serializers.Serializer):
    """Dispatch stock out of the request's scope (source branch — or the
    main store) to another branch. Stock moves out immediately; serials
    named for serial-tracked items are flagged in_transit until the
    receiver confirms or the consignment comes back."""

    target_branch = serializers.PrimaryKeyRelatedField(
        queryset=Branch.objects.all()
    )
    note = serializers.CharField(
        required=False, allow_blank=True, max_length=255
    )
    lines = BranchTransferSendLineSerializer(many=True)

    def validate(self, attrs):
        source = self.context.get("stock_branch")
        target = attrs["target_branch"]
        if source is not None and source.pk == target.pk:
            raise serializers.ValidationError(
                {"target_branch": "Pick a different destination branch."}
            )
        lines = attrs["lines"]
        if not lines:
            raise serializers.ValidationError(
                {"lines": "Add at least one item."}
            )
        scope_id = getattr(source, "pk", None)
        seen = set()
        errors = []
        for line in lines:
            item = line["item"]
            serials = [
                s.strip().upper()
                for s in (line.get("serials") or [])
                if s.strip()
            ]
            line["serials"] = serials
            if item.pk in seen:
                errors.append(f'"{item.name}" appears more than once.')
                continue
            seen.add(item.pk)
            if item.branch_id != scope_id:
                errors.append(
                    f'"{item.name}" is not in this branch\'s catalog.'
                )
                continue
            if item.is_suspended:
                errors.append(f'"{item.name}" is suspended.')
                continue
            if item.track_serials:
                if not serials:
                    errors.append(
                        f'"{item.name}" needs its serial numbers scanned.'
                    )
                    continue
                if len(set(serials)) != len(serials):
                    errors.append(
                        f'"{item.name}" has a duplicate serial number.'
                    )
                    continue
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
            else:
                qty = line.get("qty")
                if qty is None:
                    errors.append(f'Enter a quantity for "{item.name}".')
                    continue
                if item.track_stock and qty > (item.stock_qty or 0):
                    errors.append(
                        f'Not enough stock for "{item.name}" '
                        f"(available {item.stock_qty or 0})."
                    )
        if errors:
            raise serializers.ValidationError({"lines": errors})
        return attrs

    @transaction.atomic
    def create(self, validated_data):
        request = self.context["request"]
        source = self.context.get("stock_branch")
        # Till-side posts (branch token) pass the signature-code user as
        # `recorded_by`; request.user is anonymous there.
        sent_by = self.context.get("recorded_by")
        if sent_by is None:
            sent_by = (
                request.user if request.user.is_authenticated else None
            )
        transfer = BranchTransfer.objects.create(
            source_branch=source,
            target_branch=validated_data["target_branch"],
            send_note=(validated_data.get("note") or "").strip().upper(),
            sent_by=sent_by,
        )
        movements = []
        for line in validated_data["lines"]:
            item = line["item"]
            serials = line["serials"]
            qty = line["qty"]
            BranchTransferLine.objects.create(
                transfer=transfer,
                item=item,
                qty_sent=qty,
                serials_sent=serials,
            )
            if item.track_serials:
                item.serials.filter(
                    serial_number__in=serials, in_transit=False
                ).update(in_transit=True)
                item.stock_qty = item.serials.filter(
                    in_transit=False
                ).count()
            else:
                item.stock_qty = (item.stock_qty or Decimal("0")) - qty
            item.save(update_fields=["stock_qty"])
            movements.append(
                StockMovement.objects.create(
                    item=item,
                    kind=StockMovement.Kind.TRANSFER,
                    qty=qty,
                    serials=serials,
                    reason=f"TRANSFER OUT {transfer.reference}",
                    transfer=transfer,
                    created_by=sent_by,
                )
            )
        drop_item_caches()
        # The TRANSFER stock text — queued on commit; the receiving
        # branch's number(s) get it (send_to_branch_phone resolves
        # against the target branch).
        notify_stock(
            [m.pk for m in movements],
            transfer.target_branch_id,
            getattr(sent_by, "full_name", "") or "",
        )
        return transfer
