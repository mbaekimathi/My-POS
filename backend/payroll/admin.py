from django.contrib import admin

from .models import (
    AdvanceRecovery,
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


@admin.register(EmployeeProfile)
class EmployeeProfileAdmin(admin.ModelAdmin):
    list_display = ("user", "kra_pin", "nssf_number", "contract_status")
    search_fields = ("user__first_name", "user__last_name", "kra_pin")


@admin.register(PayItem)
class PayItemAdmin(admin.ModelAdmin):
    list_display = ("name", "kind", "category", "taxable", "is_active")
    list_filter = ("kind", "category", "is_active")


@admin.register(EmployeePayItem)
class EmployeePayItemAdmin(admin.ModelAdmin):
    list_display = ("user", "pay_item", "amount", "is_active")
    list_filter = ("is_active",)


@admin.register(DeductionCategory)
class DeductionCategoryAdmin(admin.ModelAdmin):
    list_display = ("name",)


@admin.register(DeductionKind)
class DeductionKindAdmin(admin.ModelAdmin):
    list_display = ("name",)


@admin.register(DeductionEntry)
class DeductionEntryAdmin(admin.ModelAdmin):
    list_display = (
        "employee", "kind", "category", "incident_on",
        "activity_amount", "amount", "applied_at", "payslip",
    )
    search_fields = (
        "employee__first_name", "employee__last_name", "kind", "category",
    )


@admin.register(PayeBand)
class PayeBandAdmin(admin.ModelAdmin):
    list_display = ("effective_from", "lower", "upper", "rate")
    list_filter = ("effective_from",)


@admin.register(StatutoryRate)
class StatutoryRateAdmin(admin.ModelAdmin):
    list_display = ("key", "effective_from", "params")
    list_filter = ("key",)


@admin.register(PayrollRun)
class PayrollRunAdmin(admin.ModelAdmin):
    list_display = ("period_label", "status", "created_by", "created_at")
    list_filter = ("status",)


@admin.register(Payslip)
class PayslipAdmin(admin.ModelAdmin):
    list_display = ("payslip_number", "employee", "gross", "net")
    search_fields = ("payslip_number", "employee__first_name", "employee__last_name")


@admin.register(SalaryAdvance)
class SalaryAdvanceAdmin(admin.ModelAdmin):
    list_display = (
        "advance_number", "employee", "amount", "recovered",
        "monthly_recovery", "issued_on",
    )
    search_fields = ("advance_number", "employee__first_name", "employee__last_name")


@admin.register(AdvanceRecovery)
class AdvanceRecoveryAdmin(admin.ModelAdmin):
    list_display = ("advance", "payslip", "amount")


@admin.register(PayrollPayment)
class PayrollPaymentAdmin(admin.ModelAdmin):
    list_display = (
        "receipt_number", "employee", "payslip", "amount",
        "method", "paid_on",
    )
    search_fields = ("receipt_number", "employee__first_name", "employee__last_name")
