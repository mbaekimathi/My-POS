from django.db import transaction
from rest_framework import serializers

from .models import (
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
            "kra_pin", "nssf_number", "sha_number", "contract_status",
            "contract_start", "contract_end",
            "bank_name", "bank_branch", "bank_code", "bank_account",
            "account_name", "mpesa_phone", "updated_at",
        ]
        read_only_fields = ["updated_at"]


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
        fields = ["id", "pay_item", "pay_item_id", "amount", "is_active"]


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
    advance_recovery = serializers.SerializerMethodField()

    class Meta:
        model = PayrollPayment
        fields = [
            "id", "receipt_number", "payslip", "payslip_number", "period",
            "amount", "paid_on", "method", "reference", "notes",
            "paid_by_name", "advance_recovery", "created_at",
        ]
        read_only_fields = ["receipt_number"]

    def get_advance_recovery(self, obj):
        r = obj.advance_recoveries.select_related("advance").first()
        if r is None:
            return None
        return {"advance_number": r.advance.advance_number, "amount": r.amount}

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
