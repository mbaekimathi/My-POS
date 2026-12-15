from decimal import Decimal

from django.conf import settings
from django.contrib.auth.hashers import check_password, make_password
from django.db import models


class Branch(models.Model):
    name = models.CharField(max_length=150)
    location = models.CharField(max_length=150)
    email = models.EmailField(unique=True)
    contact = models.CharField(max_length=100, blank=True, default="")
    password = models.CharField(max_length=128)
    pos_settings = models.JSONField(default=dict, blank=True)
    created_by = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name="created_branches",
    )
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ["name"]
        constraints = [
            models.UniqueConstraint(
                fields=["name", "location"], name="unique_branch_name_location"
            )
        ]

    def set_password(self, raw_password):
        self.password = make_password(raw_password)

    def check_password(self, raw_password):
        return check_password(raw_password, self.password)

    @property
    def payment_modes(self):
        """Payment modes enabled in this branch's POS settings — the
        global defaults until the branch configures its own list."""
        methods = merged_pos_settings(self).get("payment_methods")
        if not isinstance(methods, list) or not methods:
            return list(SalePayment.Mode.values)
        return [m for m in SalePayment.Mode.values if m in methods]

    def __str__(self):
        return f"{self.name} ({self.location})"


class PosDefaultSettings(models.Model):
    """Global POS defaults saved from the dashboard Settings tab — every
    branch inherits them until it saves its own pos_settings."""

    data = models.JSONField(default=dict, blank=True)
    updated_by = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name="+",
    )
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        verbose_name = "POS default settings"
        verbose_name_plural = "POS default settings"

    @classmethod
    def get(cls):
        obj, _ = cls.objects.get_or_create(pk=1)
        return obj


_POS_SETTING_GROUPS = ("time", "pos", "receipt", "nav", "cart", "printer")


def pos_defaults():
    """The global POS defaults — empty dict until staff save some."""
    data = PosDefaultSettings.get().data
    return data if isinstance(data, dict) else {}


def merged_pos_settings(branch, defaults=None):
    """A branch's effective POS settings: the global defaults merged
    under the branch's own pos_settings (custom settings win)."""
    if defaults is None:
        defaults = pos_defaults()
    stored = branch.pos_settings
    if not isinstance(stored, dict):
        stored = {}
    merged = {**defaults, **stored}
    for key in _POS_SETTING_GROUPS:
        merged[key] = {
            **(defaults.get(key) or {}),
            **(stored.get(key) or {}),
        }
    merged["printer"]["printers"] = {
        **(defaults.get("printer", {}).get("printers") or {}),
        **(stored.get("printer", {}).get("printers") or {}),
    }
    merged["receipt"]["copies"] = {
        **(defaults.get("receipt", {}).get("copies") or {}),
        **(stored.get("receipt", {}).get("copies") or {}),
    }
    return merged


class Client(models.Model):
    name = models.CharField(max_length=150)
    phone = models.CharField(max_length=30, unique=True)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ["name"]
        indexes = [
            models.Index(fields=["name"]),
        ]

    def __str__(self):
        return f"{self.name} ({self.phone})"


class Sale(models.Model):
    class Kind(models.TextChoices):
        SALE = "SALE", "Sale"
        CREDIT = "CREDIT", "Credit"
        QUOTATION = "QUOTATION", "Quotation"
        GIFT = "GIFT", "Gift"

    class PaymentStatus(models.TextChoices):
        PENDING = "PENDING", "Pending"
        PARTIAL = "PARTIAL", "Partial Payment"
        CONFIRMED = "CONFIRMED", "Confirmed"

    branch = models.ForeignKey(
        Branch, on_delete=models.CASCADE, related_name="sales"
    )
    kind = models.CharField(
        max_length=10, choices=Kind.choices, default=Kind.SALE
    )
    client = models.ForeignKey(
        Client,
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name="sales",
    )
    served_by = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name="branch_sales",
    )
    total = models.DecimalField(max_digits=14, decimal_places=2, default=0)
    cancelled_at = models.DateTimeField(null=True, blank=True)
    cancelled_by = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name="cancelled_sales",
    )
    confirmed_at = models.DateTimeField(null=True, blank=True)
    confirmed_by = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name="confirmed_sales",
    )
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ["-created_at"]
        indexes = [
            # Per-branch receipt lists (POS + receipts page) and the
            # global newest-first ordering.
            models.Index(fields=["branch", "-created_at"]),
            models.Index(fields=["-created_at"]),
        ]

    @property
    def receipt_no(self):
        return f"{self.kind[:4]}-{self.pk:05d}"

    @property
    def amount_paid(self):
        return sum(
            (p.amount for p in self.payments.all()), Decimal("0")
        )

    @property
    def balance(self):
        return max(self.total - self.amount_paid, Decimal("0"))

    @property
    def payment_status(self):
        paid = self.amount_paid
        if paid >= self.total and self.total > 0:
            return self.PaymentStatus.CONFIRMED
        if paid > 0:
            return self.PaymentStatus.PARTIAL
        return self.PaymentStatus.PENDING

    @property
    def is_cancelled(self):
        return self.cancelled_at is not None

    @property
    def is_confirmed(self):
        return self.confirmed_at is not None

    def __str__(self):
        return f"{self.receipt_no} · {self.branch.name}"


class SalePayment(models.Model):
    """One payment installment against a sale or credit receipt."""

    class Mode(models.TextChoices):
        CASH = "CASH", "Cash"
        MPESA = "MPESA", "M-Pesa"
        MPESA_TILL = "MPESA_TILL", "M-Pesa Till"
        MPESA_PAYBILL = "MPESA_PAYBILL", "M-Pesa Paybill"
        MPESA_POCHI = "MPESA_POCHI", "Pochi la Biashara"
        MPESA_PHONE = "MPESA_PHONE", "Phone Number"
        VISA = "VISA", "Visa"

    # Modes that ride on M-Pesa rails — a transaction code is recorded.
    MOBILE_MODES = frozenset(
        {
            Mode.MPESA,
            Mode.MPESA_TILL,
            Mode.MPESA_PAYBILL,
            Mode.MPESA_POCHI,
            Mode.MPESA_PHONE,
        }
    )

    sale = models.ForeignKey(
        Sale, on_delete=models.CASCADE, related_name="payments"
    )
    mode = models.CharField(max_length=16, choices=Mode.choices)
    amount = models.DecimalField(max_digits=14, decimal_places=2)
    mpesa_code = models.CharField(max_length=50, blank=True, default="")
    created_by = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name="sale_payments",
    )
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ["id"]
        indexes = [
            # Date-windowed payment aggregates (reports, analytics).
            models.Index(fields=["-created_at"]),
        ]

    def __str__(self):
        return f"{self.sale.receipt_no} · {self.mode} {self.amount}"


class Expense(models.Model):
    supplier = models.ForeignKey(
        "inventory.Supplier",
        on_delete=models.PROTECT,
        related_name="expenses",
    )
    branch = models.ForeignKey(
        Branch,
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name="expenses",
    )
    description = models.CharField(max_length=255, blank=True, default="")
    amount = models.DecimalField(max_digits=14, decimal_places=2)
    mode = models.CharField(
        max_length=16,
        choices=SalePayment.Mode.choices,
        default=SalePayment.Mode.CASH,
    )
    created_by = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name="expenses",
    )
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ["-created_at"]
        indexes = [
            models.Index(fields=["-created_at"]),
            models.Index(fields=["branch", "-created_at"]),
        ]

    def __str__(self):
        return f"{self.supplier.name} · {self.amount}"


class CustomerPrepayment(models.Model):
    client = models.ForeignKey(
        Client,
        on_delete=models.PROTECT,
        related_name="prepayments",
    )
    branch = models.ForeignKey(
        Branch,
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name="prepayments",
    )
    note = models.CharField(max_length=255, blank=True, default="")
    amount = models.DecimalField(max_digits=14, decimal_places=2)
    mode = models.CharField(
        max_length=16,
        choices=SalePayment.Mode.choices,
        default=SalePayment.Mode.CASH,
    )
    created_by = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name="customer_prepayments",
    )
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ["-created_at"]
        indexes = [
            models.Index(fields=["-created_at"]),
        ]

    def __str__(self):
        return f"{self.client.name} · {self.amount}"


class TillSession(models.Model):
    """An opened till (cash drawer) with its starting float per channel."""

    branch = models.ForeignKey(
        Branch,
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name="till_sessions",
    )
    floats = models.JSONField(default=dict, blank=True)
    expected_amounts = models.JSONField(default=dict, blank=True)
    closing_counts = models.JSONField(default=dict, blank=True)
    is_open = models.BooleanField(default=True)
    note = models.CharField(max_length=255, blank=True, default="")
    variance_reason = models.CharField(
        max_length=255, blank=True, default=""
    )
    opened_by = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name="opened_tills",
    )
    opened_at = models.DateTimeField(auto_now_add=True)
    closed_by = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name="closed_tills",
    )
    closed_at = models.DateTimeField(null=True, blank=True)

    class Meta:
        ordering = ["-opened_at"]
        indexes = [
            # Session lists + closed-session windows in reports.
            models.Index(fields=["-opened_at"]),
            models.Index(fields=["closed_at"]),
        ]

    @property
    def opening_float(self):
        return sum(
            (Decimal(str(v)) for v in self.floats.values()), Decimal("0")
        )

    @property
    def variance(self):
        if self.is_open or not self.closing_counts:
            return None
        expected = sum(
            (Decimal(str(v)) for v in self.expected_amounts.values()),
            Decimal("0"),
        )
        counted = sum(
            (Decimal(str(v)) for v in self.closing_counts.values()),
            Decimal("0"),
        )
        return counted - expected

    def __str__(self):
        branch = self.branch.name if self.branch else "GENERAL"
        return f"{branch} till · {self.opening_float}"


class TillDrawing(models.Model):
    """Money taken out of the till — banking or owner drawing."""

    class Kind(models.TextChoices):
        BANKING = "BANKING", "Banking"
        OWNER_DRAWING = "OWNER_DRAWING", "Owner Drawing"

    branch = models.ForeignKey(
        Branch,
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name="till_drawings",
    )
    kind = models.CharField(
        max_length=15, choices=Kind.choices, default=Kind.BANKING
    )
    mode = models.CharField(
        max_length=16,
        choices=SalePayment.Mode.choices,
        default=SalePayment.Mode.CASH,
    )
    # {MODE: "amount"} — the drawing spread across channels; empty on
    # older/single-channel rows where everything left through `mode`.
    splits = models.JSONField(default=dict, blank=True)
    amount = models.DecimalField(max_digits=14, decimal_places=2)
    transaction_cost = models.DecimalField(
        max_digits=14, decimal_places=2, default=0
    )
    # Channel the transaction cost came out of ("" → the drawing's mode).
    cost_mode = models.CharField(
        max_length=16,
        choices=SalePayment.Mode.choices,
        blank=True,
        default="",
    )
    note = models.CharField(max_length=255, blank=True, default="")
    created_by = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name="till_drawings",
    )
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ["-created_at"]
        indexes = [
            models.Index(fields=["-created_at"]),
        ]

    @property
    def total_deducted(self):
        return self.amount + self.transaction_cost

    @property
    def channel_amounts(self):
        """{MODE: amount} actually taken out of each channel — the
        splits (or `mode` for unsplit rows) plus the transaction cost
        on its own channel."""
        if self.splits:
            out = {
                m: Decimal(str(v)) for m, v in self.splits.items()
            }
            fallback = next(iter(out))
        else:
            out = {self.mode: self.amount}
            fallback = self.mode
        if self.transaction_cost:
            m = self.cost_mode or fallback
            out[m] = out.get(m, Decimal("0")) + self.transaction_cost
        return out

    def __str__(self):
        return f"{self.get_kind_display()} · {self.amount}"


class SaleLine(models.Model):
    sale = models.ForeignKey(
        Sale, on_delete=models.CASCADE, related_name="lines"
    )
    item = models.ForeignKey(
        "inventory.StoreItem",
        on_delete=models.PROTECT,
        related_name="sale_lines",
    )
    item_name = models.CharField(max_length=150)
    unit_of_measure = models.CharField(max_length=30)
    qty = models.DecimalField(max_digits=12, decimal_places=2)
    unit_price = models.DecimalField(max_digits=12, decimal_places=2)
    serials = models.JSONField(default=list, blank=True)
    components = models.JSONField(default=list, blank=True)

    class Meta:
        ordering = ["id"]

    @property
    def line_total(self):
        return self.qty * self.unit_price

    def __str__(self):
        return f"{self.item_name} x {self.qty}"
