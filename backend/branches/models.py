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
    # Google Maps pin for the shop — the origin riders' expected
    # distance/time estimates are priced from.
    place_id = models.CharField(max_length=120, blank=True, default="")
    lat = models.DecimalField(
        max_digits=9, decimal_places=6, null=True, blank=True
    )
    lng = models.DecimalField(
        max_digits=9, decimal_places=6, null=True, blank=True
    )
    pos_settings = models.JSONField(default=dict, blank=True)
    suspended_at = models.DateTimeField(
        null=True,
        blank=True,
        help_text="When set, the branch cannot sign in or use its POS.",
    )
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
        try:
            return check_password(raw_password, self.password)
        except (TypeError, ValueError):
            # Rows written outside the app (imports, schema repairs) can
            # carry a NULL/blank/non-hash password — a failed check is a
            # wrong password, not a 500.
            return False

    @property
    def is_suspended(self):
        return self.suspended_at is not None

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


_POS_SETTING_GROUPS = (
    "time",
    "pos",
    "receipt",
    "nav",
    "cart",
    "printer",
    "tax",
    "maps",
    "delivery",
    "till",
)


def pos_defaults():
    """The global POS defaults — empty dict until staff save some."""
    data = PosDefaultSettings.get().data
    return data if isinstance(data, dict) else {}


# Ancestor map for the company feature switches (the `sections` group in
# the POS defaults — mirrors SECTION_TREE in frontend lib/sections.js;
# keep the keys in sync). A node is off when itself or an ancestor is.
_SECTION_PARENT = {
    "my_branches_dashboard": "my_branches",
    "hr_payroll": "hr_management",
    "hr_permissions": "hr_management",
    "store_counter": "store_management",
    "counter_items": "store_counter",
    "counter_stock": "store_counter",
    "counter_suppliers": "store_counter",
    "counter_report": "store_counter",
    "store_shelf": "store_management",
    "shelf_items": "store_shelf",
    "shelf_stock": "store_shelf",
    "shelf_suppliers": "store_shelf",
    "shelf_report": "store_shelf",
    "store_requisitions": "store_management",
    "store_requests": "store_management",
    "store_returns": "store_management",
    "store_suppliers": "store_management",
    "store_reports": "store_management",
    "production_store": "production_management",
    "production_requests": "production_management",
    "production_returns": "production_management",
    "production_requisitions": "production_management",
    "production_analytics": "production_management",
    "production_report": "production_management",
    "production_settings": "production_management",
    "accounts_till": "accounts",
    "accounts_receipts": "accounts",
    "accounts_clients": "accounts",
    "accounts_suppliers": "accounts",
    "accounts_traders": "accounts",
    "accounts_credits": "accounts",
    "accounts_expenses": "accounts",
    "kra": "accounts",
    "kra_sales": "kra",
    "kra_revenue": "kra",
    "kra_receipts": "kra",
    "kra_expenses": "kra",
    "kra_employees": "kra",
    "kra_settings": "kra",
    "kra_data_settings": "kra",
    "analytics_sales": "analytics",
    "analytics_revenue": "analytics",
    "analytics_credits": "analytics",
    "analytics_expenses": "analytics",
    "analytics_items": "analytics",
    "analytics_employees": "analytics",
    "analytics_time": "analytics",
}

# Nodes that also depend on a sibling section — store requests/returns
# are raised exclusively by the production pages, so they're dead while
# production management is off (mirrors EXTRA_PARENT in
# frontend lib/sections.js).
_SECTION_EXTRA_PARENT = {
    "store_requests": "production_management",
    "store_returns": "production_management",
}


def section_enabled(key, defaults=None):
    """Whether a company feature switch is on — the `sections` group of
    the POS defaults, walked up through its ancestors (same rule as the
    frontend `featureEnabled()`). Missing group or key means on — the
    defaults are all-on."""
    cfg = (defaults if defaults is not None else pos_defaults()).get(
        "sections"
    )
    if not isinstance(cfg, dict):
        return True
    extra = _SECTION_EXTRA_PARENT.get(key)
    if extra and cfg.get(extra) is False:
        return False
    while key:
        if cfg.get(key) is False:
            return False
        key = _SECTION_PARENT.get(key)
    return True


# Company-level defaults blocks that are never part of a branch's
# effective settings — `etims`/`apis` carry write-only-style secrets and
# `automation` holds the cron key. Staff read them through
# /pos-defaults/ (secrets masked); the server reads pos_defaults()
# directly. Scrubbing here keeps them out of every serialized branch
# `settings` payload (incl. branch-token responses).
_BRANCH_PRIVATE_SETTINGS = ("etims", "automation", "apis")


def merged_pos_settings(branch, defaults=None):
    """A branch's effective POS settings: the global defaults merged
    under the branch's own pos_settings (custom settings win)."""
    if defaults is None:
        defaults = pos_defaults()
    stored = branch.pos_settings
    if not isinstance(stored, dict):
        stored = {}
    merged = {**defaults, **stored}
    for key in _BRANCH_PRIVATE_SETTINGS:
        merged.pop(key, None)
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
    # Per-mode pay-through details merge too — a branch that only saved
    # one mode's numbers (or saved settings before any existed) still
    # inherits the defaults' other modes; a saved "" blanks a field.
    d_pd = defaults.get("payment_details")
    s_pd = stored.get("payment_details")
    if not isinstance(d_pd, dict):
        d_pd = {}
    if not isinstance(s_pd, dict):
        s_pd = {}
    merged["payment_details"] = {
        mode: {
            **(d_pd.get(mode) if isinstance(d_pd.get(mode), dict) else {}),
            **(s_pd.get(mode) if isinstance(s_pd.get(mode), dict) else {}),
        }
        for mode in set(d_pd) | set(s_pd)
    }
    return merged


# Keys a branch may keep in pos_settings — the POS groups plus the
# top-level scalars/lists. Everything else in a defaults payload
# (`company`, `sections`, `apis`, `etims`, `automation`, `sample`, …) is
# company-level and is dropped when a branch saves, so a branch can't
# pin a stale copy over the shared one.
_BRANCH_SETTING_KEYS = frozenset(
    {*_POS_SETTING_GROUPS, "theme", "payment_methods", "payment_details"}
)

_MISSING = object()


def _settings_diff(default, value, depth):
    """The slice of `value` that differs from `default`. Dicts diff
    key-by-key down to `depth` — the levels `merged_pos_settings`
    unions (group members, then `receipt.copies`/`printer.printers`/
    `payment_details` modes one level deeper); deeper dicts compare
    atomically. `_MISSING` marks "same as the default"."""
    if depth > 0 and isinstance(default, dict) and isinstance(value, dict):
        out = {}
        for k, v in value.items():
            d = _settings_diff(default.get(k), v, depth - 1)
            if d is not _MISSING:
                out[k] = d
        return out if out else _MISSING
    return _MISSING if value == default else value


def clean_branch_settings(settings, defaults=None):
    """Reduce a submitted POS settings object to the branch's actual
    overrides: company-level blocks are dropped and values matching the
    global defaults are left out, so `pos_settings` only holds what the
    branch customised — every other key keeps tracking the defaults."""
    if defaults is None:
        defaults = pos_defaults()
    if not isinstance(settings, dict):
        return {}
    keep = {}
    for key, value in settings.items():
        if key not in _BRANCH_SETTING_KEYS:
            continue
        d = _settings_diff(defaults.get(key), value, 2)
        if d is not _MISSING:
            keep[key] = d
    return keep


def till_required(branch):
    """Whether this branch gates money movement on an open till session
    — the `till.enabled` POS setting, on by default. A branch with it
    switched off sells and confirms receipts without ever opening a
    till. Branchless records (no settings to read) always require one."""
    if branch is None:
        return True
    cfg = merged_pos_settings(branch).get("till")
    if not isinstance(cfg, dict):
        return True
    return bool(cfg.get("enabled", True))


def delivery_enabled(branch, defaults=None):
    """Whether this branch dispatches orders for delivery — the
    `delivery.enabled` POS setting, on by default. Off hides the till's
    Deliver tick, rejects new deliveries on sale create and drops the
    branch's deliveries from the board and rider open-ticket pool."""
    if branch is None:
        return True
    cfg = merged_pos_settings(branch, defaults).get("delivery")
    if not isinstance(cfg, dict):
        return True
    return bool(cfg.get("enabled", True))


def sale_kinds(branch=None, defaults=None):
    """The transaction kinds a branch's POS may issue — the `cart.kinds`
    POS setting (some subset of Sale.Kind). Kinds switched off drop out
    of the reports entirely: the analytics and till-session pages treat
    a disabled type as absent, not zeroed. An empty/unsaved list means
    all kinds (the settings modal never lets the last tick come off);
    without a branch the company defaults alone decide, and without
    either the full kind list is the baseline."""
    if branch is not None:
        cfg = merged_pos_settings(branch, defaults).get("cart")
    else:
        cfg = (defaults or {}).get("cart")
    if not isinstance(cfg, dict):
        cfg = {}
    kinds = [k for k in cfg.get("kinds") or [] if k in Sale.Kind.values]
    return kinds or list(Sale.Kind.values)


def scope_sale_kinds(branches, defaults=None, branch=None):
    """The kinds a report scope can show — a single branch's own list, or
    the union across a branch set: on a multi-branch page a kind stays
    visible while any included branch still offers it (the figures
    themselves stay per-branch via `sale_kinds_q`)."""
    if branch is not None:
        return sale_kinds(branch, defaults)
    if defaults is None:
        defaults = pos_defaults()
    seen = set()
    for b in branches:
        seen.update(sale_kinds(b, defaults))
    return [k for k in Sale.Kind.values if k in seen] or list(
        Sale.Kind.values
    )


def sale_kinds_q(branches, defaults=None, prefix=""):
    """Q() keeping only sales whose kind is still enabled on their own
    branch — `prefix` adjusts for querysets reached through a FK
    (SalePayment/SaleLine → "sale__"). Analytics and till flows filter
    through this so a disabled transaction type vanishes rather than
    merely zeroing."""
    cond = models.Q()
    for b in branches:
        cond |= models.Q(
            **{
                f"{prefix}branch": b,
                f"{prefix}kind__in": sale_kinds(b, defaults),
            }
        )
    return cond


class Client(models.Model):
    name = models.CharField(max_length=150)
    # Nullable — a sale can register a client by name alone; multiple
    # NULLs sit fine under the unique index (MySQL + SQLite).
    phone = models.CharField(
        max_length=30, unique=True, null=True, blank=True
    )
    # Secret behind the public client portal link ({portal} in SMS
    # templates) — a 192-bit random token minted lazily the first time
    # a link renders (portal.portal_token_for). Nullable like phone;
    # unique so /portal/<token>/ resolves one client.
    portal_token = models.CharField(
        max_length=64, unique=True, null=True, blank=True
    )
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ["name"]
        indexes = [
            models.Index(fields=["name"]),
        ]

    def __str__(self):
        return f"{self.name} ({self.phone or 'no number'})"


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

    class ReceiptStatus(models.TextChoices):
        PENDING = "PENDING", "Pending"
        CONFIRMED = "CONFIRMED", "Confirmed"
        CANCELLED = "CANCELLED", "Cancelled"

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
    # Offline POS sync: the till generates a client_ref before queueing a
    # sale; replayed uploads carry it so retries never duplicate the sale.
    client_ref = models.UUIDField(
        null=True,
        blank=True,
        unique=True,
        help_text="Idempotency key assigned by the till for offline-synced sales.",
    )
    synced_at = models.DateTimeField(
        null=True,
        blank=True,
        help_text="When an offline-queued sale reached the server.",
    )
    # The receipt number printed on the till's provisional slip while
    # offline. The sale keeps its generated `receipt_no` — the OFF-…
    # number is stored here so the printed slip stays findable (`?q=`
    # searches match it) and displays in brackets after the number:
    # `receipt_label` → "SALE-00123 (OFF-AB12-0001)".
    offline_receipt_no = models.CharField(
        max_length=32,
        null=True,
        blank=True,
        db_index=True,
        help_text="Provisional receipt number printed offline; kept as the sale's receipt number.",
    )
    stock_conflict = models.BooleanField(
        default=False,
        help_text="Synced sale exceeded stock or used serials already gone — needs review.",
    )
    # KRA eTIMS submission result (rcptSign, intrlData, sdcDateTime…)
    # — set once an OSCU saveTrnsSalesOsdc call returns resultCd 000.
    etims_invoice = models.JSONField(null=True, blank=True)
    # POS tax at sale time — stamped from the branch's merged
    # `tax.enabled`/`tax.rate` settings so receipts keep the tax split
    # even if the branch toggles it later.
    tax_applied = models.BooleanField(default=False)
    tax_rate = models.DecimalField(
        max_digits=5, decimal_places=2, null=True, blank=True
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
    def receipt_label(self):
        # Display number for synced offline sales — "SALE-00123
        # (OFF-AB12-0001)": the generated number leads and the number
        # the till printed rides in brackets so the slip a customer
        # holds still resolves to this sale.
        if self.offline_receipt_no:
            return f"{self.receipt_no} ({self.offline_receipt_no})"
        return self.receipt_no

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

    @property
    def receipt_status(self):
        """Confirmation status — confirmed once stamped (scan-confirm or
        full payment) or while it carries recorded money; pending
        otherwise. Reverting to PENDING refunds the payments and clears
        the stamp."""
        if self.is_cancelled:
            return self.ReceiptStatus.CANCELLED
        if self.is_confirmed or self.amount_paid > 0:
            return self.ReceiptStatus.CONFIRMED
        return self.ReceiptStatus.PENDING

    def __str__(self):
        return f"{self.receipt_label} · {self.branch.name}"


class SaleKindChange(models.Model):
    """Audit record of one receipt-kind change (sale ↔ credit ↔ gift) —
    the staff member who made it, the authorised employee whose 6-digit
    code approved it, and the from/to kinds."""

    sale = models.ForeignKey(
        Sale, on_delete=models.CASCADE, related_name="kind_changes"
    )
    from_kind = models.CharField(max_length=10, choices=Sale.Kind.choices)
    to_kind = models.CharField(max_length=10, choices=Sale.Kind.choices)
    changed_by = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name="sale_kind_changes",
    )
    approved_by = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name="approved_sale_kind_changes",
    )
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ["-created_at"]

    def __str__(self):
        return (
            f"{self.sale.receipt_no}: "
            f"{self.from_kind} → {self.to_kind}"
        )


class SaleStatusChange(models.Model):
    """Audit record of one receipt-status change (confirmed ↔ pending ↔
    cancelled) — the staff member who made it, the authorised employee
    whose 6-digit code approved it, and the from/to statuses. A change
    to PENDING refunds the recorded payments; CANCELLED runs the normal
    void (stock restored, payments become returns)."""

    sale = models.ForeignKey(
        Sale, on_delete=models.CASCADE, related_name="status_changes"
    )
    from_status = models.CharField(
        max_length=10, choices=Sale.ReceiptStatus.choices
    )
    to_status = models.CharField(
        max_length=10, choices=Sale.ReceiptStatus.choices
    )
    changed_by = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name="sale_status_changes",
    )
    approved_by = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name="approved_sale_status_changes",
    )
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ["-created_at"]

    def __str__(self):
        return (
            f"{self.sale.receipt_no}: "
            f"{self.from_status} → {self.to_status}"
        )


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
    # Money collected on a delivery run — set by the delivery endpoints
    # (including their reversal rows) so a pending collection can be
    # corrected without touching payments recorded at the till.
    delivery = models.ForeignKey(
        "Delivery",
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name="collected_payments",
    )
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
        null=True,
        blank=True,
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
        party = self.supplier.name if self.supplier_id else "EXPENSE"
        return f"{party} · {self.amount}"


class FixedExpense(models.Model):
    """A recurring expense registered in the expenses settings —
    rent, electricity, water, fuel, garbage… — with the day of the
    month it falls due. Paying one is a normal `Expense` record."""

    name = models.CharField(max_length=120)
    supplier = models.ForeignKey(
        "inventory.Supplier",
        on_delete=models.PROTECT,
        null=True,
        blank=True,
        related_name="fixed_expenses",
    )
    branch = models.ForeignKey(
        Branch,
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name="fixed_expenses",
    )
    amount = models.DecimalField(max_digits=14, decimal_places=2)
    due_day = models.PositiveSmallIntegerField()
    note = models.CharField(max_length=255, blank=True, default="")
    active = models.BooleanField(default=True)
    created_by = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name="fixed_expenses",
    )
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ["due_day", "name"]

    def __str__(self):
        return f"{self.name} · {self.amount} · day {self.due_day}"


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


class TradePayment(models.Model):
    """Money received from a trader settling stock they took on trade.
    Paid into a branch till it's converted into a real `Sale` receipt
    (`sale` links it); the row itself stays the trader-ledger record —
    `lines` snapshots what the payment covers
    ({item, item_name, qty, unit_price, amount, serials}) so the
    trader's outstanding units drop by the paid qty."""

    trade_party = models.ForeignKey(
        "inventory.TradeParty",
        on_delete=models.PROTECT,
        related_name="payments",
    )
    branch = models.ForeignKey(
        Branch,
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name="trade_payments",
    )
    # The sale the payment was converted into — a real receipt on the
    # till's branch carrying the settled items + the money. Stock is
    # untouched: the units left at TRADE_OUT. A payment booked to the
    # general till (no branch) can never carry one.
    sale = models.OneToOneField(
        Sale,
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name="trade_payment",
    )
    note = models.CharField(max_length=255, blank=True, default="")
    amount = models.DecimalField(max_digits=14, decimal_places=2)
    mode = models.CharField(
        max_length=16,
        choices=SalePayment.Mode.choices,
        default=SalePayment.Mode.CASH,
    )
    mpesa_code = models.CharField(max_length=50, blank=True, default="")
    lines = models.JSONField(default=list, blank=True)
    created_by = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name="trade_payments",
    )
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ["-created_at"]
        indexes = [
            models.Index(
                fields=["-created_at"], name="tradepayment_created_idx"
            ),
        ]

    def __str__(self):
        return f"{self.trade_party.name} · {self.amount}"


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
    # Daily sales target for this till — set at open, later changes go
    # through the edit endpoint with a second authorised employee's
    # 6-digit code (recorded on TillSessionEdit like every edit).
    target = models.DecimalField(
        max_digits=14, decimal_places=2, null=True, blank=True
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
    # `branch_id or 0` while open, else NULL — the unique index turns
    # "one open till per branch (incl. the general till)" into a DB
    # invariant on MySQL and SQLite alike; a partial unique index
    # can't (MariaDB 10.4 lacks them). Maintained in save() below.
    open_branch_key = models.PositiveIntegerField(
        null=True, blank=True, unique=True, editable=False
    )

    class Meta:
        ordering = ["-opened_at"]
        indexes = [
            # Session lists + closed-session windows in reports.
            models.Index(fields=["-opened_at"]),
            models.Index(fields=["closed_at"]),
        ]

    def save(self, *args, **kwargs):
        self.open_branch_key = (
            (self.branch_id or 0) if self.is_open else None
        )
        update_fields = kwargs.get("update_fields")
        if (
            update_fields is not None
            and "open_branch_key" not in update_fields
        ):
            kwargs["update_fields"] = [
                *update_fields,
                "open_branch_key",
            ]
        super().save(*args, **kwargs)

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


class TillSessionEdit(models.Model):
    """Audit record of one edit saved on a till session — who edited,
    who verified (post-close edits need a second employee's 6-digit
    code) and the per-field from/to diff shown by the EDITED popup."""

    session = models.ForeignKey(
        TillSession,
        on_delete=models.CASCADE,
        related_name="edits",
    )
    edited_by = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name="till_edits",
    )
    verified_by = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name="verified_till_edits",
    )
    # [{field, channel?, from, to}] — channel set for per-mode amounts.
    changes = models.JSONField(default=list, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ["-created_at"]

    def __str__(self):
        return f"Edit on till #{self.session_id} · {self.created_at:%d %b %H:%M}"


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
    # Free-text name of who physically received the withdrawal —
    # required on new drawings; blank only on pre-0020 rows.
    received_by = models.CharField(max_length=120, blank=True, default="")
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


class Delivery(models.Model):
    """A dispatched order — created from a POS sale ticked "Deliver".

    The run starts at sale: it is born EN_ROUTE with the journey clock
    (``started_at``) stamped on the sale's timestamp — no rider click.
    ``rider`` names the carrier; a null rider is an unclaimed run any
    rider allocated to the branch may take (or staff assign). OPEN and
    ASSIGNED remain for tickets written before instant dispatch; PENDING
    means the rider finished and collected money the selling branch
    hasn't confirmed yet; DELIVERED is completed (any collected payment
    confirmed by the branch, or the balance deferred to pay-later).
    """

    class Status(models.TextChoices):
        OPEN = "OPEN", "Open ticket"
        ASSIGNED = "ASSIGNED", "Assigned"
        EN_ROUTE = "EN_ROUTE", "En route"
        PENDING = "PENDING", "Pending confirmation"
        DELIVERED = "DELIVERED", "Delivered"
        CANCELLED = "CANCELLED", "Cancelled"

    sale = models.OneToOneField(
        Sale, on_delete=models.CASCADE, related_name="delivery"
    )
    branch = models.ForeignKey(
        Branch, on_delete=models.CASCADE, related_name="deliveries"
    )
    rider = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name="deliveries",
    )
    status = models.CharField(
        max_length=10, choices=Status.choices, default=Status.EN_ROUTE
    )
    address = models.CharField(max_length=255)
    # Google Places reference + coordinates picked at the till.
    place_id = models.CharField(max_length=120, blank=True, default="")
    lat = models.DecimalField(
        max_digits=9, decimal_places=6, null=True, blank=True
    )
    lng = models.DecimalField(
        max_digits=9, decimal_places=6, null=True, blank=True
    )
    note = models.CharField(max_length=255, blank=True, default="")
    # Google Maps estimate captured when the journey started, vs the
    # actual started→delivered span — both feed rider analytics.
    eta_seconds = models.PositiveIntegerField(null=True, blank=True)
    distance_meters = models.PositiveIntegerField(null=True, blank=True)
    created_by = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name="created_deliveries",
    )
    accepted_at = models.DateTimeField(null=True, blank=True)
    started_at = models.DateTimeField(null=True, blank=True)
    delivered_at = models.DateTimeField(null=True, blank=True)
    cancelled_at = models.DateTimeField(null=True, blank=True)
    # The branch employee whose 6-digit code signed off a rider-collected
    # payment (PENDING → DELIVERED).
    confirmed_by = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name="confirmed_deliveries",
    )
    confirmed_at = models.DateTimeField(null=True, blank=True)
    # The run was closed with the balance deferred — "customer pays
    # later" leaves the money on the receipt and clears the rider of
    # collecting it.
    pay_later = models.BooleanField(default=False)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ["-created_at"]
        indexes = [
            models.Index(fields=["status", "-created_at"]),
            models.Index(fields=["branch", "-created_at"]),
        ]

    @property
    def actual_seconds(self):
        if not self.started_at or not self.delivered_at:
            return None
        return int((self.delivered_at - self.started_at).total_seconds())

    @property
    def eta_delta_seconds(self):
        """actual − estimate: positive means the run took longer than
        Google Maps predicted."""
        actual = self.actual_seconds
        if actual is None or self.eta_seconds is None:
            return None
        return actual - self.eta_seconds

    def __str__(self):
        return f"{self.sale.receipt_no} → {self.address}"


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
    qty = models.DecimalField(max_digits=12, decimal_places=6)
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


class GeneratedReceipt(models.Model):
    """Automation-generated receipt for the KRA "Generated data" views.

    Never a real Sale — it lives on its own table so the actual books,
    stock, till sessions and analytics never see it. The automation
    runner (`kra/automation/run/` or the lazy catch-up in
    `KraSampleView`) fills `slot`s for each `gen_date`, spread across
    the configured daily window so a day's quota accumulates through
    the day's hours.
    """

    class Kind(models.TextChoices):
        SALE = "SALE", "Sale"
        CREDIT = "CREDIT", "Credit"
        GIFT = "GIFT", "Gift"

    branch = models.ForeignKey(
        Branch, on_delete=models.CASCADE, related_name="generated_receipts"
    )
    # The business day the receipt belongs to + its quota slot
    # (0..receipts_per_day-1) — the pair is unique so a repeated run is
    # idempotent.
    gen_date = models.DateField()
    slot = models.PositiveIntegerField()
    kind = models.CharField(
        max_length=10, choices=Kind.choices, default=Kind.SALE
    )
    # The real client whose purchase history the receipt cloned —
    # nullable for walk-ins; name/phone are snapshots so the row stays
    # complete even if the client is removed.
    client = models.ForeignKey(
        Client,
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name="+",
    )
    client_name = models.CharField(max_length=150, blank=True, default="")
    client_phone = models.CharField(max_length=30, blank=True, default="")
    served_by_name = models.CharField(max_length=150, blank=True, default="")
    total = models.DecimalField(max_digits=14, decimal_places=2, default=0)
    # SaleLine/SalePayment-shaped rows kept as JSON — the detail payload
    # is built from them so the receipts modal renders unchanged.
    lines = models.JSONField(default=list, blank=True)
    payments = models.JSONField(default=list, blank=True)
    tax_applied = models.BooleanField(default=False)
    tax_rate = models.DecimalField(
        max_digits=5, decimal_places=2, null=True, blank=True
    )
    # The stamped time inside the generation window — writable on
    # purpose (a slot generated at 3pm can carry a 10am timestamp).
    created_at = models.DateTimeField()
    generated_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ["-created_at"]
        constraints = [
            models.UniqueConstraint(
                fields=["gen_date", "slot"], name="unique_generated_slot"
            )
        ]
        indexes = [
            models.Index(fields=["gen_date"]),
            models.Index(fields=["-created_at"]),
            models.Index(fields=["branch", "-created_at"]),
        ]

    @property
    def receipt_no(self):
        return f"S{self.pk:02d}"

    @property
    def amount_paid(self):
        return sum(
            (Decimal(str(p.get("amount", 0))) for p in self.payments),
            Decimal("0"),
        )

    @property
    def balance(self):
        return max(self.total - self.amount_paid, Decimal("0"))

    def __str__(self):
        return f"{self.receipt_no} · {self.branch.name} (generated)"


class CommunicationTemplate(models.Model):
    """An SMS template bound to a system trigger — checkout, delivery,
    stock or report — managed on the Communication Settings page.

    Only ACTIVE templates send when their trigger fires; DRAFT keeps
    the text saved but silent. `event` narrows the trigger to one
    happening (e.g. DISPATCHED under DELIVERY, LOW under STOCK) — an
    empty event matches every event the trigger fires. The message is
    a template: `{client}`, `{receipt}`, `{total}`… placeholders are
    filled from the firing record (see messaging.PLACEHOLDERS).
    """

    class Trigger(models.TextChoices):
        CHECKOUT = "CHECKOUT", "Checkout"
        DELIVERY = "DELIVERY", "Delivery"
        STOCK = "STOCK", "Stock"
        REPORT = "REPORT", "Report"
        # Never fires on its own — MANUAL rows are the Compose popup's
        # message drafts; `event` carries the audience kind (SALE…GIFT).
        MANUAL = "MANUAL", "Manual send"

    class Status(models.TextChoices):
        DRAFT = "DRAFT", "Draft"
        ACTIVE = "ACTIVE", "Active"

    trigger = models.CharField(max_length=10, choices=Trigger.choices)
    event = models.CharField(max_length=20, blank=True, default="")
    name = models.CharField(max_length=120)
    message = models.TextField()
    status = models.CharField(
        max_length=6, choices=Status.choices, default=Status.DRAFT
    )
    # Client-bearing triggers (checkout/delivery) text the sale's
    # client while this is on; `recipients` always applies — a
    # comma-separated list of extra numbers (staff phones for the
    # stock and report alerts, which have no client).
    send_to_client = models.BooleanField(default=False)
    # Structured staff recipients, resolved from the firing record's
    # branch: the shop's own contact number(s), the branch's managers
    # + store managers (e.g. the low-stock alert), or every approved
    # admin (e.g. the end-of-day till report).
    send_to_branch_phone = models.BooleanField(default=False)
    send_to_branch_staff = models.BooleanField(default=False)
    send_to_admin = models.BooleanField(default=False)
    recipients = models.CharField(max_length=500, blank=True, default="")
    # MANUAL rows only: the Compose popup's full setup — audience
    # scope, offer rows, period/branch/credit filters and the
    # per-client marks — so a saved draft resumes the exact send it
    # was drafted with instead of just the message text.
    compose = models.JSONField(default=dict, blank=True)
    created_by = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name="created_comm_templates",
    )
    updated_by = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name="updated_comm_templates",
    )
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        ordering = ["trigger", "event", "id"]

    def __str__(self):
        return f"{self.name} ({self.get_trigger_display()})"


class CommunicationLog(models.Model):
    """One outbound message attempt — what the Communications page
    lists: the rendered text, the recipient it went to and the
    gateway's verdict (SENT / FAILED / SKIPPED with the reason)."""

    class Status(models.TextChoices):
        # QUEUED rows are written the moment a broadcast is accepted,
        # then flipped to SENT/FAILED as each text goes out — a batch
        # shows in the log right away instead of appearing send-by-send.
        # SENDING is the worker's claim on a row — an atomic flip that
        # keeps two drivers (or a resumed batch) from double-sending.
        SENT = "SENT", "Sent"
        FAILED = "FAILED", "Failed"
        SKIPPED = "SKIPPED", "Skipped"
        QUEUED = "QUEUED", "Queued"
        SENDING = "SENDING", "Sending"

    template = models.ForeignKey(
        CommunicationTemplate,
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name="logs",
    )
    # Snapshots — a log row still reads correctly after its template
    # is renamed or deleted.
    template_name = models.CharField(max_length=120, blank=True, default="")
    trigger = models.CharField(
        max_length=10, choices=CommunicationTemplate.Trigger.choices
    )
    event = models.CharField(max_length=20, blank=True, default="")
    recipient = models.CharField(max_length=30, blank=True, default="")
    message = models.TextField()
    status = models.CharField(max_length=7, choices=Status.choices)
    detail = models.CharField(max_length=300, blank=True, default="")
    branch = models.ForeignKey(
        Branch,
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name="communication_logs",
    )
    sale = models.ForeignKey(
        Sale,
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name="communication_logs",
    )
    delivery = models.ForeignKey(
        Delivery,
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name="communication_logs",
    )
    # Idempotency marker — e.g. "sale:42:checkout" — so an offline
    # replay or a retried request can't text the customer twice.
    dedupe_key = models.CharField(max_length=80, blank=True, default="")
    created_at = models.DateTimeField(auto_now_add=True)
    # .update() doesn't touch auto_now — the send drivers set it
    # explicitly on claim/verdict so a stale SENDING claim (a worker
    # killed mid-text) can be detected and re-driven.
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        ordering = ["-created_at"]
        indexes = [
            models.Index(fields=["-created_at"]),
            models.Index(fields=["trigger", "-created_at"]),
            # Batch lookups — the list's group paging, the detail
            # popup's ?dedupe= fetch and the live ?poll= all key on it.
            models.Index(fields=["dedupe_key"]),
        ]

    def __str__(self):
        return f"{self.get_trigger_display()} → {self.recipient} ({self.status})"
