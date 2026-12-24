from decimal import Decimal

from django.conf import settings
from django.db import models


PAYMENT_METHODS = [
    ("BANK", "Bank transfer"),
    ("MPESA", "M-Pesa"),
    ("CASH", "Cash"),
    ("CHEQUE", "Cheque"),
]


class EmployeeProfile(models.Model):
    """Payroll details for one staff member — statutory numbers, contract
    status and payment destinations (bank for EFT / M-Pesa for B2C)."""

    class Contract(models.TextChoices):
        PERMANENT = "PERMANENT", "Permanent"
        CONTRACT = "CONTRACT", "Fixed-term Contract"
        CASUAL = "CASUAL", "Casual"
        PROBATION = "PROBATION", "Probation"

    user = models.OneToOneField(
        settings.AUTH_USER_MODEL,
        on_delete=models.CASCADE,
        related_name="payroll_profile",
    )
    id_number = models.CharField("ID number", max_length=20, blank=True)
    kra_pin = models.CharField("KRA PIN", max_length=20, blank=True)
    nssf_number = models.CharField("NSSF number", max_length=30, blank=True)
    sha_number = models.CharField("SHA number", max_length=30, blank=True)
    contract_status = models.CharField(
        max_length=20, choices=Contract.choices, default=Contract.PERMANENT
    )
    contract_start = models.DateField(
        null=True, blank=True, help_text="Employment/hire date — prorates the first payslip."
    )
    contract_end = models.DateField(
        null=True, blank=True, help_text="Exit date — prorates the last payslip."
    )
    basic_salary = models.DecimalField(
        max_digits=12,
        decimal_places=2,
        default=0,
        help_text="Monthly gross pay before deductions — taxed, and "
        "prorated for mid-month hires/exits.",
    )
    pay_date = models.DateField(
        null=True, blank=True, help_text="Date the employee is to be paid."
    )
    bank_name = models.CharField(max_length=120, blank=True)
    bank_branch = models.CharField(max_length=120, blank=True)
    bank_code = models.CharField(
        max_length=20, blank=True, help_text="Bank/branch code used on EFT bulk files."
    )
    bank_account = models.CharField(max_length=40, blank=True)
    account_name = models.CharField(
        max_length=150, blank=True, help_text="Account holder name — defaults to full name."
    )
    mpesa_phone = models.CharField(
        max_length=20, blank=True, help_text="M-Pesa number for B2C payment (defaults to phone)."
    )
    payment_method = models.CharField(
        max_length=10,
        choices=PAYMENT_METHODS,
        blank=True,
        help_text="Preferred pay channel — blank falls back to whichever "
        "of bank/M-Pesa details are filled.",
    )
    updated_at = models.DateTimeField(auto_now=True)

    @property
    def effective_account_name(self):
        return self.account_name or self.user.full_name

    @property
    def effective_mpesa_phone(self):
        return self.mpesa_phone or self.user.phone

    def __str__(self):
        return f"Payroll profile — {self.user.full_name}"


class PayItem(models.Model):
    """A reusable pay item — basic salary, allowance, overtime, loan or
    SACCO deduction — assignable to any employee with its own amount."""

    class Kind(models.TextChoices):
        EARNING = "EARNING", "Earning"
        DEDUCTION = "DEDUCTION", "Deduction"

    class Category(models.TextChoices):
        BASIC = "BASIC", "Basic salary"
        ALLOWANCE = "ALLOWANCE", "Allowance"
        OVERTIME = "OVERTIME", "Overtime"
        LOAN = "LOAN", "Loan repayment"
        SACCO = "SACCO", "SACCO deduction"
        OTHER = "OTHER", "Other"

    name = models.CharField(max_length=120)
    kind = models.CharField(max_length=10, choices=Kind.choices)
    category = models.CharField(
        max_length=15, choices=Category.choices, default=Category.OTHER
    )
    taxable = models.BooleanField(
        default=True,
        help_text="Earnings that count toward taxable pay (PAYE base).",
    )
    is_active = models.BooleanField(default=True)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ["kind", "name"]

    def __str__(self):
        return f"{self.name} ({self.get_kind_display()})"


class EmployeePayItem(models.Model):
    """An employee's assigned pay item with its amount."""

    user = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.CASCADE,
        related_name="pay_items",
    )
    pay_item = models.ForeignKey(
        PayItem, on_delete=models.CASCADE, related_name="assignments"
    )
    amount = models.DecimalField(max_digits=12, decimal_places=2)
    is_active = models.BooleanField(default=True)
    after_advances = models.BooleanField(
        default=False,
        help_text="Deductions flagged this way hold while the employee has "
        "an outstanding salary advance, then resume once it clears.",
    )

    class Meta:
        ordering = ["pay_item__kind", "pay_item__name"]
        constraints = [
            models.UniqueConstraint(
                fields=["user", "pay_item"], name="unique_employee_pay_item"
            )
        ]

    def __str__(self):
        return f"{self.user.full_name} · {self.pay_item.name} = {self.amount}"


class DeductionCategory(models.Model):
    """A selectable category for the deduction log — what the incident
    affected. Seeded with the defaults; managers can add their own.
    Entries store the NAME (labels denormalize onto the row) so log
    history survives option renames/deletes."""

    name = models.CharField(max_length=60, unique=True)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ["name"]
        verbose_name_plural = "deduction categories"

    def __str__(self):
        return self.name


class DeductionKind(models.Model):
    """A selectable deduction type — breakage, loss, deficit, or any
    custom type a manager adds. Stored as a name like the category."""

    name = models.CharField(max_length=60, unique=True)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ["name"]

    def __str__(self):
        return self.name


class DeductionEntry(models.Model):
    """A one-off incident deduction logged against an employee — a
    breakage, loss or deficit with the incident's date and value and the
    amount to recover. Entries stay PENDING until applied from the
    employee's deduction log; applied entries are picked up by the next
    payroll run, which stamps `payslip` on them. Deleting a run releases
    its entries back to applied-but-unstamped so a rebuilt run can pick
    them up again."""

    employee = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.CASCADE,
        related_name="deduction_entries",
    )
    category = models.CharField(
        max_length=60, help_text="A DeductionCategory name."
    )
    kind = models.CharField(
        max_length=60, help_text="A DeductionKind name — the deduction type."
    )
    description = models.CharField(max_length=255, blank=True)
    incident_on = models.DateField("date of the incident")
    activity_amount = models.DecimalField(
        max_digits=12,
        decimal_places=2,
        help_text="Value of the incident — what the breakage/loss/deficit cost.",
    )
    amount = models.DecimalField(
        max_digits=12,
        decimal_places=2,
        help_text="Amount actually deducted from the employee's pay.",
    )
    applied_at = models.DateTimeField(null=True, blank=True)
    applied_by = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name="deduction_entries_applied",
    )
    payslip = models.ForeignKey(
        "Payslip",
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name="deduction_entries",
    )
    payment = models.ForeignKey(
        "PayrollPayment",
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name="deduction_recoveries",
        help_text=(
            "Set when the entry was clawed back inside a manual payment "
            "— recovered entries are never re-picked by a payroll run."
        ),
    )
    recorded_by = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.SET_NULL,
        null=True,
        related_name="deduction_entries_recorded",
    )
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ["-incident_on", "-id"]

    @property
    def applied(self):
        return self.applied_at is not None

    def __str__(self):
        return f"{self.kind} · {self.employee.full_name} · {self.amount}"


class PayeBand(models.Model):
    """One PAYE tax band. Bands are database-driven and versioned by
    effective_from — the engine always uses the newest set on/before the
    payroll period."""

    effective_from = models.DateField()
    lower = models.DecimalField(max_digits=12, decimal_places=2, default=0)
    upper = models.DecimalField(
        max_digits=12, decimal_places=2, null=True, blank=True,
        help_text="Blank = no upper limit (top band).",
    )
    rate = models.DecimalField(
        max_digits=5, decimal_places=2, help_text="Marginal rate, e.g. 30 = 30%."
    )

    class Meta:
        ordering = ["effective_from", "lower"]

    def __str__(self):
        upper = f"–{self.upper}" if self.upper is not None else "+"
        return f"{self.lower}{upper} @ {self.rate}%"


class StatutoryRate(models.Model):
    """A versioned statutory rate keyed by scheme. `params` holds the
    scheme-specific numbers — the engine reads them, so rates are never
    hardcoded:

      PERSONAL_RELIEF — {"amount": 2400}                    (monthly credit)
      NSSF            — {"rate": 6, "lel": 8000, "uel": 72000}
      SHA             — {"rate": 2.75, "min": 300}
      AHL             — {"employee_rate": 1.5, "employer_rate": 1.5}
    """

    class Key(models.TextChoices):
        PERSONAL_RELIEF = "PERSONAL_RELIEF", "Personal relief"
        NSSF = "NSSF", "NSSF"
        SHA = "SHA", "SHA"
        AHL = "AHL", "Affordable Housing Levy"

    key = models.CharField(max_length=20, choices=Key.choices)
    effective_from = models.DateField()
    params = models.JSONField(default=dict)

    class Meta:
        ordering = ["key", "-effective_from"]

    def __str__(self):
        return f"{self.get_key_display()} from {self.effective_from}"


class PayrollRun(models.Model):
    """One payroll run for a month. Draft payslips can be recalculated;
    once approved the payslips (and their numbers) are locked forever."""

    class Status(models.TextChoices):
        DRAFT = "DRAFT", "Draft"
        APPROVED = "APPROVED", "Approved"
        PAID = "PAID", "Paid"

    period_year = models.PositiveSmallIntegerField()
    period_month = models.PositiveSmallIntegerField()
    status = models.CharField(
        max_length=10, choices=Status.choices, default=Status.DRAFT
    )
    notes = models.CharField(max_length=255, blank=True)
    created_by = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.SET_NULL,
        null=True,
        related_name="payroll_runs_created",
    )
    approved_by = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name="payroll_runs_approved",
    )
    paid_by = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name="payroll_runs_paid",
    )
    created_at = models.DateTimeField(auto_now_add=True)
    approved_at = models.DateTimeField(null=True, blank=True)
    paid_at = models.DateTimeField(null=True, blank=True)

    class Meta:
        ordering = ["-period_year", "-period_month"]
        constraints = [
            models.UniqueConstraint(
                fields=["period_year", "period_month"],
                name="unique_payroll_period",
            )
        ]

    @property
    def period_label(self):
        return f"{self.period_year}-{self.period_month:02d}"

    def __str__(self):
        return f"Payroll {self.period_label} ({self.get_status_display()})"


class Payslip(models.Model):
    """A locked snapshot of one employee's pay in a run. `breakdown` holds
    the full computation (earnings, deductions, statutory figures, rates
    used, proration) so later salary/rate changes never alter history."""

    run = models.ForeignKey(
        PayrollRun, on_delete=models.CASCADE, related_name="payslips"
    )
    employee = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.PROTECT,
        related_name="payslips",
    )
    payslip_number = models.CharField(max_length=30, unique=True)
    gross = models.DecimalField(max_digits=12, decimal_places=2, default=0)
    taxable = models.DecimalField(max_digits=12, decimal_places=2, default=0)
    paye = models.DecimalField(max_digits=12, decimal_places=2, default=0)
    nssf = models.DecimalField(max_digits=12, decimal_places=2, default=0)
    sha = models.DecimalField(max_digits=12, decimal_places=2, default=0)
    ahl = models.DecimalField(max_digits=12, decimal_places=2, default=0)
    other_deductions = models.DecimalField(
        max_digits=12, decimal_places=2, default=0
    )
    net = models.DecimalField(max_digits=12, decimal_places=2, default=0)
    breakdown = models.JSONField(default=dict)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ["employee__first_name", "employee__last_name"]

    @property
    def total_deductions(self):
        return self.paye + self.nssf + self.sha + self.ahl + self.other_deductions

    def __str__(self):
        return f"{self.payslip_number} · {self.employee.full_name}"


class SalaryAdvance(models.Model):
    """Money paid to an employee ahead of payroll. `recovered` tracks how
    much has been clawed back through payslip deductions; `monthly_recovery`
    caps the installment per run (0 = recover the full balance at once)."""

    class Status(models.TextChoices):
        OUTSTANDING = "OUTSTANDING", "Outstanding"
        RECOVERING = "RECOVERING", "Recovering"
        RECOVERED = "RECOVERED", "Recovered"

    employee = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.CASCADE,
        related_name="salary_advances",
    )
    advance_number = models.CharField(max_length=20, unique=True)
    amount = models.DecimalField(max_digits=12, decimal_places=2)
    issued_on = models.DateField()
    method = models.CharField(
        max_length=10, choices=PAYMENT_METHODS, default="MPESA"
    )
    reference = models.CharField(max_length=60, blank=True)
    reason = models.CharField(max_length=255, blank=True)
    monthly_recovery = models.DecimalField(
        max_digits=12,
        decimal_places=2,
        default=0,
        help_text="Max recovered per payroll run — 0 recovers the full balance.",
    )
    recovered = models.DecimalField(
        max_digits=12, decimal_places=2, default=0
    )
    issued_by = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.SET_NULL,
        null=True,
        related_name="advances_issued",
    )
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ["-issued_on", "-id"]

    @property
    def outstanding(self):
        return self.amount - self.recovered

    @property
    def status(self):
        if self.recovered >= self.amount:
            return self.Status.RECOVERED
        if self.recovered > 0:
            return self.Status.RECOVERING
        return self.Status.OUTSTANDING

    def __str__(self):
        return f"{self.advance_number} · {self.employee.full_name} · {self.amount}"


class AdvanceRecovery(models.Model):
    """The slice of an advance one payslip recovered. Engine rows (no
    `payment`) are recreated whenever a draft run recalculates; rows linked
    to a `payment` are manual recoveries taken at pay time — they survive
    recalculates and count toward settling that slip."""

    advance = models.ForeignKey(
        SalaryAdvance, on_delete=models.CASCADE, related_name="recoveries"
    )
    payslip = models.ForeignKey(
        Payslip,
        on_delete=models.CASCADE,
        related_name="advance_recoveries",
        null=True,
        blank=True,
    )
    payment = models.ForeignKey(
        "PayrollPayment",
        on_delete=models.SET_NULL,
        related_name="advance_recoveries",
        null=True,
        blank=True,
    )
    amount = models.DecimalField(max_digits=12, decimal_places=2)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        constraints = [
            models.UniqueConstraint(
                fields=["advance", "payslip"],
                name="unique_advance_payslip_recovery",
            )
        ]

    def __str__(self):
        return f"{self.advance.advance_number} → {self.payslip.payslip_number} · {self.amount}"


class PayrollPayment(models.Model):
    """A salary disbursement against a payslip (or ad-hoc, when `payslip`
    is blank). Partial payments are allowed — the payslip's `paid` total
    is the sum of its payments."""

    employee = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.CASCADE,
        related_name="payroll_payments",
    )
    payslip = models.ForeignKey(
        Payslip,
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name="payments",
    )
    receipt_number = models.CharField(max_length=20, unique=True)
    amount = models.DecimalField(max_digits=12, decimal_places=2)
    paid_on = models.DateField()
    method = models.CharField(
        max_length=10, choices=PAYMENT_METHODS, default="BANK"
    )
    reference = models.CharField(max_length=60, blank=True)
    notes = models.CharField(max_length=255, blank=True)
    paid_by = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.SET_NULL,
        null=True,
        related_name="payroll_payments_made",
    )
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ["-paid_on", "-id"]

    def __str__(self):
        return f"{self.receipt_number} · {self.employee.full_name} · {self.amount}"
