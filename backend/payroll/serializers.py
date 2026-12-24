import secrets

from django.db import transaction
from django.db.models import Sum
from rest_framework import serializers

from accounts.models import User

from .models import (
    PAYMENT_METHODS,
    DeductionCategory,
    DeductionEntry,
    DeductionKind,
    EmployeePayItem,
    EmployeeProfile,
    PayeBand,
    PayItem,
    PayrollPayment,
    PayrollRun,
    Payslip,
    SalaryAdvance,
    StatutoryRate,
)


class EmployeeProfileSerializer(serializers.ModelSerializer):
    class Meta:
        model = EmployeeProfile
        fields = [
            "id_number", "kra_pin", "nssf_number", "sha_number",
            "contract_status", "contract_start", "contract_end",
            "basic_salary", "pay_date",
            "bank_name", "bank_branch", "bank_code", "bank_account",
            "account_name", "mpesa_phone", "payment_method", "updated_at",
        ]
        read_only_fields = ["updated_at"]


class PayrollEmployeeSerializer(serializers.ModelSerializer):
    """A payslip employee in the payroll directory — any user with a
    payroll profile (or, with ?all=1, every payroll-eligible account).
    `is_active=False` marks a payslip-only employee with no login."""

    full_name = serializers.CharField(read_only=True)
    profile_photo = serializers.SerializerMethodField()
    registered = serializers.SerializerMethodField()
    contract_status = serializers.SerializerMethodField()

    class Meta:
        model = User
        fields = [
            "id", "first_name", "last_name", "full_name", "login_code",
            "email", "phone", "profile_photo", "status", "role",
            "is_active", "registered", "contract_status",
        ]

    def get_profile_photo(self, obj):
        if not obj.profile_photo:
            return None
        request = self.context.get("request")
        url = obj.profile_photo.url
        return request.build_absolute_uri(url) if request else url

    def get_registered(self, obj):
        return getattr(obj, "payroll_profile", None) is not None

    def get_contract_status(self, obj):
        profile = getattr(obj, "payroll_profile", None)
        return profile.contract_status if profile else None


def _free_login_code():
    for _ in range(100):
        code = f"{secrets.randbelow(1_000_000):06d}"
        if not User.objects.filter(login_code=code).exists():
            return code
    raise serializers.ValidationError(
        {"login_code": "Could not allocate an employee code — supply one."}
    )


class PayrollEmployeeCreateSerializer(serializers.Serializer):
    """Register a payslip-only employee — a login-disabled user plus
    their payroll profile, created atomically. `login_code` doubles as
    the employee code printed on payslips; blank auto-generates one.
    A blank email is replaced by a unique placeholder (User.email is
    unique) — payslip employees are not expected to receive mail. An
    email already owned by another user is kept, tagged with the
    employee code (`local+code@domain`), so registration is never
    blocked by the uniqueness constraint."""

    first_name = serializers.CharField(max_length=150)
    last_name = serializers.CharField(max_length=150)
    phone = serializers.CharField(
        max_length=20, required=False, allow_blank=True
    )
    email = serializers.EmailField(required=False, allow_blank=True)
    login_code = serializers.CharField(
        max_length=6, required=False, allow_blank=True
    )
    id_number = serializers.CharField(
        max_length=20, required=False, allow_blank=True
    )
    kra_pin = serializers.CharField(
        max_length=20, required=False, allow_blank=True
    )
    nssf_number = serializers.CharField(
        max_length=30, required=False, allow_blank=True
    )
    sha_number = serializers.CharField(
        max_length=30, required=False, allow_blank=True
    )
    contract_status = serializers.ChoiceField(
        choices=EmployeeProfile.Contract.choices,
        default=EmployeeProfile.Contract.PERMANENT,
    )
    contract_start = serializers.DateField(required=False, allow_null=True)
    contract_end = serializers.DateField(required=False, allow_null=True)
    basic_salary = serializers.DecimalField(
        max_digits=12, decimal_places=2, required=False, default=0
    )
    bank_name = serializers.CharField(
        max_length=120, required=False, allow_blank=True
    )
    bank_branch = serializers.CharField(
        max_length=120, required=False, allow_blank=True
    )
    bank_code = serializers.CharField(
        max_length=20, required=False, allow_blank=True
    )
    bank_account = serializers.CharField(
        max_length=40, required=False, allow_blank=True
    )
    account_name = serializers.CharField(
        max_length=150, required=False, allow_blank=True
    )
    mpesa_phone = serializers.CharField(
        max_length=20, required=False, allow_blank=True
    )
    payment_method = serializers.ChoiceField(
        choices=PAYMENT_METHODS, required=False, allow_blank=True
    )

    def validate_login_code(self, value):
        if not value:
            return value
        if not value.isdigit() or len(value) != 6:
            raise serializers.ValidationError(
                "Employee code must be exactly 6 digits."
            )
        if User.objects.filter(login_code=value).exists():
            raise serializers.ValidationError("That code is already taken.")
        return value

    def validate(self, attrs):
        start = attrs.get("contract_start")
        end = attrs.get("contract_end")
        if start and end and end < start:
            raise serializers.ValidationError(
                {"contract_end": "Contract end is before the start date."}
            )
        return attrs

    @transaction.atomic
    def create(self, validated_data):
        profile_keys = {
            "id_number", "kra_pin", "nssf_number", "sha_number",
            "contract_status", "contract_start", "contract_end",
            "basic_salary", "pay_date",
            "bank_name", "bank_branch", "bank_code", "bank_account",
            "account_name", "mpesa_phone", "payment_method",
        }
        profile_data = {
            k: validated_data.pop(k) for k in profile_keys if k in validated_data
        }
        login_code = validated_data.pop("login_code", "") or _free_login_code()
        email = validated_data.pop("email", "")
        if email and User.objects.filter(email=email).exists():
            local, _, domain = email.partition("@")
            email = f"{local}+{login_code}@{domain}"
        if not email or User.objects.filter(email=email).exists():
            email = f"{login_code}@payroll.local"
        user = User(
            login_code=login_code,
            email=email,
            status=User.Status.APPROVED,
            role=User.Role.BRANCH_EMPLOYEE,
            is_active=False,
            **validated_data,
        )
        user.set_unusable_password()
        user.save()
        EmployeeProfile.objects.create(user=user, **profile_data)
        return user


class PayItemSerializer(serializers.ModelSerializer):
    class Meta:
        model = PayItem
        fields = ["id", "name", "kind", "category", "taxable", "is_active"]

    def validate(self, attrs):
        kind = attrs.get("kind", getattr(self.instance, "kind", None))
        category = attrs.get(
            "category", getattr(self.instance, "category", None)
        )
        if kind == "DEDUCTION" and attrs.get("taxable"):
            attrs["taxable"] = False
        if kind == "EARNING" and category in (
            PayItem.Category.LOAN,
            PayItem.Category.SACCO,
        ):
            raise serializers.ValidationError(
                {"category": "Loan and SACCO items are deductions."}
            )
        if kind == "DEDUCTION" and category in (
            PayItem.Category.BASIC,
            PayItem.Category.ALLOWANCE,
            PayItem.Category.OVERTIME,
        ):
            raise serializers.ValidationError(
                {"category": "Salary, allowance and overtime items are earnings."}
            )
        return attrs


class EmployeePayItemSerializer(serializers.ModelSerializer):
    pay_item = PayItemSerializer(read_only=True)
    pay_item_id = serializers.PrimaryKeyRelatedField(
        queryset=PayItem.objects.all(),
        source="pay_item",
        write_only=True,
    )

    class Meta:
        model = EmployeePayItem
        fields = [
            "id", "pay_item", "pay_item_id", "amount", "is_active",
            "after_advances",
        ]


class _DeductionOptionSerializer(serializers.ModelSerializer):
    """A name-only option in the deduction category/type catalogs."""

    class Meta:
        fields = ["id", "name"]

    def validate_name(self, value):
        value = value.strip()
        if not value:
            raise serializers.ValidationError("Name is required.")
        model = self.Meta.model
        clash = model.objects.filter(name__iexact=value)
        if self.instance:
            clash = clash.exclude(pk=self.instance.pk)
        if clash.exists():
            raise serializers.ValidationError(
                f'"{clash.first().name}" already exists.'
            )
        return value


class DeductionCategorySerializer(_DeductionOptionSerializer):
    class Meta(_DeductionOptionSerializer.Meta):
        model = DeductionCategory


class DeductionKindSerializer(_DeductionOptionSerializer):
    class Meta(_DeductionOptionSerializer.Meta):
        model = DeductionKind


def _deduction_option(model, value, label):
    value = value.strip()
    obj = model.objects.filter(name__iexact=value).first()
    if obj is None:
        raise serializers.ValidationError(
            f'Unknown {label} — add "{value}" to the list first.'
        )
    return obj.name


class DeductionEntrySerializer(serializers.ModelSerializer):
    """One row in an employee's deduction log — the incident's category,
    type, date and value, the amount to recover and where it landed.
    `applied` rows are queued for the next payroll run; `payslip` is
    stamped once a run actually deducts them."""

    applied = serializers.BooleanField(read_only=True)
    applied_by_name = serializers.CharField(
        source="applied_by.full_name", read_only=True, default=None
    )
    recorded_by_name = serializers.CharField(
        source="recorded_by.full_name", read_only=True, default=None
    )
    payslip_number = serializers.CharField(
        source="payslip.payslip_number", read_only=True, default=None
    )
    period = serializers.CharField(
        source="payslip.run.period_label", read_only=True, default=None
    )
    receipt_number = serializers.CharField(
        source="payment.receipt_number", read_only=True, default=None
    )

    class Meta:
        model = DeductionEntry
        fields = [
            "id", "category", "kind", "description", "incident_on",
            "activity_amount", "amount", "applied", "applied_at",
            "applied_by_name", "payslip_number", "period",
            "payment", "receipt_number",
            "recorded_by_name", "created_at",
        ]
        read_only_fields = ["applied_at", "payment"]

    def validate_category(self, value):
        return _deduction_option(DeductionCategory, value, "category")

    def validate_kind(self, value):
        return _deduction_option(DeductionKind, value, "deduction type")

    def validate_activity_amount(self, value):
        if value <= 0:
            raise serializers.ValidationError(
                "Activity amount must be positive."
            )
        return value

    def validate_amount(self, value):
        if value <= 0:
            raise serializers.ValidationError(
                "Deduction amount must be positive."
            )
        return value


class PayeBandSerializer(serializers.ModelSerializer):
    class Meta:
        model = PayeBand
        fields = ["lower", "upper", "rate"]


class PayrollRunSerializer(serializers.ModelSerializer):
    period_label = serializers.CharField(read_only=True)
    created_by_name = serializers.CharField(
        source="created_by.full_name", read_only=True, default=None
    )
    approved_by_name = serializers.CharField(
        source="approved_by.full_name", read_only=True, default=None
    )
    paid_by_name = serializers.CharField(
        source="paid_by.full_name", read_only=True, default=None
    )
    payslip_count = serializers.IntegerField(read_only=True, default=0)
    total_gross = serializers.DecimalField(
        max_digits=14, decimal_places=2, read_only=True, default=0
    )
    total_net = serializers.DecimalField(
        max_digits=14, decimal_places=2, read_only=True, default=0
    )

    class Meta:
        model = PayrollRun
        fields = [
            "id", "period_year", "period_month", "period_label", "status",
            "notes", "created_by_name", "approved_by_name", "paid_by_name",
            "created_at", "approved_at", "paid_at",
            "payslip_count", "total_gross", "total_net",
        ]

    def validate(self, attrs):
        year = attrs.get("period_year", getattr(self.instance, "period_year", None))
        month = attrs.get(
            "period_month", getattr(self.instance, "period_month", None)
        )
        if month and not 1 <= month <= 12:
            raise serializers.ValidationError(
                {"period_month": "Month must be 1–12."}
            )
        if year and month:
            clash = PayrollRun.objects.filter(
                period_year=year, period_month=month
            )
            if self.instance:
                clash = clash.exclude(pk=self.instance.pk)
            if clash.exists():
                raise serializers.ValidationError(
                    f"A payroll run already exists for {year}-{month:02d}."
                )
        return attrs


class PayslipSummarySerializer(serializers.ModelSerializer):
    """Slim payslip row for an employee's payroll history."""

    period = serializers.CharField(source="run.period_label", read_only=True)
    run_status = serializers.CharField(source="run.status", read_only=True)
    total_deductions = serializers.DecimalField(
        max_digits=12, decimal_places=2, read_only=True
    )
    # `paid` is a queryset annotation; balance derives from it.
    paid = serializers.DecimalField(
        max_digits=12, decimal_places=2, read_only=True, default=0
    )
    balance = serializers.SerializerMethodField()
    advance_recovery = serializers.SerializerMethodField()

    class Meta:
        model = Payslip
        fields = [
            "id", "payslip_number", "period", "run_status", "gross",
            "total_deductions", "net", "paid", "balance",
            "advance_recovery", "created_at",
        ]

    def get_balance(self, obj):
        manual = sum(
            r.amount
            for r in obj.advance_recoveries.filter(payment__isnull=False)
        )
        # Deduction entries recovered inside payments against this slip —
        # keyed via the payment so a draft-run recalculate (which clears
        # the entry's payslip stamp) can't lose the settlement.
        manual += (
            DeductionEntry.objects.filter(payment__payslip=obj).aggregate(
                s=Sum("amount")
            )["s"]
            or 0
        )
        return obj.net - (getattr(obj, "paid", None) or 0) - manual

    def get_advance_recovery(self, obj):
        return sum(r.amount for r in obj.advance_recoveries.all())


class SalaryAdvanceSerializer(serializers.ModelSerializer):
    outstanding = serializers.DecimalField(
        max_digits=12, decimal_places=2, read_only=True
    )
    status = serializers.CharField(read_only=True)
    issued_by_name = serializers.CharField(
        source="issued_by.full_name", read_only=True, default=None
    )

    class Meta:
        model = SalaryAdvance
        fields = [
            "id", "advance_number", "amount", "outstanding", "recovered",
            "monthly_recovery", "issued_on", "method", "reference",
            "reason", "status", "issued_by_name", "created_at",
        ]
        read_only_fields = ["advance_number", "recovered"]

    def validate_amount(self, value):
        if value <= 0:
            raise serializers.ValidationError("Amount must be positive.")
        return value


class PayrollPaymentSerializer(serializers.ModelSerializer):
    payslip = serializers.PrimaryKeyRelatedField(
        queryset=Payslip.objects.all(), required=False, allow_null=True
    )
    payslip_number = serializers.CharField(
        source="payslip.payslip_number", read_only=True, default=None
    )
    period = serializers.CharField(
        source="payslip.run.period_label", read_only=True, default=None
    )
    paid_by_name = serializers.CharField(
        source="paid_by.full_name", read_only=True, default=None
    )
    employee_name = serializers.CharField(
        source="employee.full_name", read_only=True
    )
    advance_recovery = serializers.SerializerMethodField()
    deduction_recovery = serializers.SerializerMethodField()

    class Meta:
        model = PayrollPayment
        fields = [
            "id", "receipt_number", "payslip", "payslip_number", "period",
            "employee", "employee_name",
            "amount", "paid_on", "method", "reference", "notes",
            "paid_by_name", "advance_recovery", "deduction_recovery",
            "created_at",
        ]
        # `employee` stays in list output but comes from the URL —
        # the create endpoint stamps it in perform_create.
        read_only_fields = ["receipt_number", "employee"]

    def get_advance_recovery(self, obj):
        r = obj.advance_recoveries.select_related("advance").first()
        if r is None:
            return None
        return {"advance_number": r.advance.advance_number, "amount": r.amount}

    def get_deduction_recovery(self, obj):
        entries = list(obj.deduction_recoveries.all())
        if not entries:
            return None
        return {
            "count": len(entries),
            "amount": sum(e.amount for e in entries),
            "entries": [
                {
                    "kind": e.kind,
                    "description": e.description,
                    "amount": e.amount,
                }
                for e in entries
            ],
        }

    def validate_amount(self, value):
        if value <= 0:
            raise serializers.ValidationError("Amount must be positive.")
        return value


class PayslipSerializer(serializers.ModelSerializer):
    employee_name = serializers.CharField(
        source="employee.full_name", read_only=True
    )
    employee_code = serializers.CharField(
        source="employee.login_code", read_only=True
    )
    total_deductions = serializers.DecimalField(
        max_digits=12, decimal_places=2, read_only=True
    )

    class Meta:
        model = Payslip
        fields = [
            "id", "payslip_number", "employee", "employee_name",
            "employee_code", "gross", "taxable", "paye", "nssf", "sha",
            "ahl", "other_deductions", "total_deductions", "net",
            "breakdown", "created_at",
        ]


class PayslipListSerializer(PayslipSerializer):
    """Payslip row for the KRA deductions listing — adds run context.
    `login_code` is a credential, so the listing never exposes it."""

    employee_code = None

    period = serializers.CharField(
        source="run.period_label", read_only=True
    )
    run_status = serializers.CharField(
        source="run.status", read_only=True
    )

    class Meta(PayslipSerializer.Meta):
        fields = [
            f
            for f in PayslipSerializer.Meta.fields
            if f != "employee_code"
        ] + ["period", "run_status"]

    def to_representation(self, instance):
        data = super().to_representation(instance)
        emp = (data.get("breakdown") or {}).get("employee")
        if isinstance(emp, dict):
            emp.pop("login_code", None)
        return data


class TaxConfigSerializer(serializers.Serializer):
    """Whole-config payload: the active band set + statutory params, saved
    as a new effective_from revision."""

    effective_from = serializers.DateField(required=False)
    bands = PayeBandSerializer(many=True)
    statutory = serializers.DictField(
        child=serializers.DictField(), allow_empty=True
    )

    def validate_bands(self, bands):
        if not bands:
            raise serializers.ValidationError("At least one PAYE band is required.")
        bands = sorted(bands, key=lambda b: b["lower"])
        for i, band in enumerate(bands):
            upper = band.get("upper")
            if upper is not None and upper <= band["lower"]:
                raise serializers.ValidationError(
                    "Each band's upper limit must exceed its lower limit."
                )
            if i + 1 < len(bands) and bands[i + 1]["lower"] <= band["lower"]:
                raise serializers.ValidationError("Overlapping PAYE bands.")
        return bands

    def validate_statutory(self, statutory):
        unknown = set(statutory) - set(StatutoryRate.Key.values)
        if unknown:
            raise serializers.ValidationError(
                f"Unknown statutory keys: {', '.join(sorted(unknown))}."
            )
        return statutory

    @transaction.atomic
    def create(self, validated_data):
        effective_from = validated_data.get("effective_from")
        if not effective_from:
            from django.utils import timezone

            effective_from = timezone.localdate()
        # One row-set per effective date — a same-day re-save replaces it.
        PayeBand.objects.filter(effective_from=effective_from).delete()
        PayeBand.objects.bulk_create(
            PayeBand(effective_from=effective_from, **band)
            for band in validated_data["bands"]
        )
        for key, params in validated_data["statutory"].items():
            StatutoryRate.objects.update_or_create(
                key=key,
                effective_from=effective_from,
                defaults={"params": params},
            )
        return {"effective_from": effective_from, **validated_data}
