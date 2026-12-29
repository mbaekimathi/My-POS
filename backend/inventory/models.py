from django.conf import settings
from django.db import models

from branches.models import SalePayment


class Section(models.TextChoices):
    COUNTER = "COUNTER", "Counter"
    SHELF = "SHELF", "Shelf"


class ItemCategory(models.Model):
    # NULL branch = the main (company) store catalog — the template new
    # branches clone from. Every real branch keeps its own rows so
    # branches always stand on their own.
    branch = models.ForeignKey(
        "branches.Branch",
        on_delete=models.CASCADE,
        null=True,
        blank=True,
        related_name="item_categories",
    )
    section = models.CharField(max_length=10, choices=Section.choices)
    name = models.CharField(max_length=100)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        constraints = [
            models.UniqueConstraint(
                fields=["branch", "section", "name"],
                name="unique_category_per_branch_section",
            )
        ]
        ordering = ["name"]
        verbose_name_plural = "item categories"

    def __str__(self):
        return f"{self.get_section_display()}: {self.name}"


class StoreItem(models.Model):
    # NULL branch = main store stock; otherwise the item belongs to that
    # branch's own catalog — the POS and every stock view are scoped to it.
    branch = models.ForeignKey(
        "branches.Branch",
        on_delete=models.CASCADE,
        null=True,
        blank=True,
        related_name="items",
    )
    section = models.CharField(max_length=10, choices=Section.choices)
    category = models.ForeignKey(
        ItemCategory, on_delete=models.PROTECT, related_name="items"
    )
    name = models.CharField(max_length=150)
    unit_of_measure = models.CharField(max_length=30)
    description = models.TextField(blank=True)
    image = models.ImageField(upload_to="items/", blank=True, null=True)
    for_sale = models.BooleanField(default=False)
    min_selling_price = models.DecimalField(
        max_digits=12, decimal_places=2, null=True, blank=True
    )
    last_buying_price = models.DecimalField(
        max_digits=12, decimal_places=2, null=True, blank=True
    )
    track_stock = models.BooleanField(default=False)
    track_serials = models.BooleanField(default=False)
    stock_qty = models.DecimalField(
        max_digits=12, decimal_places=6, null=True, blank=True
    )
    low_stock_alert = models.BooleanField(default=False)
    low_stock_level = models.DecimalField(
        max_digits=12, decimal_places=6, null=True, blank=True
    )
    is_suspended = models.BooleanField(default=False)
    created_by = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name="store_items",
    )
    updated_by = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name="store_items_updated",
    )
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ["category__name", "name"]
        indexes = [
            # The POS item grid filter (polled by every open till).
            models.Index(fields=["branch", "section", "for_sale", "is_suspended"]),
        ]

    def __str__(self):
        return f"{self.name} ({self.get_section_display()})"


class ItemComponent(models.Model):
    combo = models.ForeignKey(
        StoreItem, on_delete=models.CASCADE, related_name="components"
    )
    item = models.ForeignKey(
        StoreItem, on_delete=models.PROTECT, related_name="used_in_combos"
    )
    portions = models.DecimalField(max_digits=12, decimal_places=6)

    class Meta:
        constraints = [
            models.UniqueConstraint(
                fields=["combo", "item"], name="unique_item_per_combo"
            )
        ]
        ordering = ["item__name"]

    def __str__(self):
        return f"{self.combo.name} <- {self.item.name} x {self.portions}"


class ItemSerial(models.Model):
    item = models.ForeignKey(
        StoreItem, on_delete=models.CASCADE, related_name="serials"
    )
    serial_number = models.CharField(max_length=100)
    # Units physically dispatched on a pending BranchTransfer — they stay
    # on the source item's books until the receiver confirms, but must
    # not be sellable in the meantime.
    in_transit = models.BooleanField(default=False)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        constraints = [
            models.UniqueConstraint(
                fields=["item", "serial_number"],
                name="unique_serial_per_item",
            )
        ]
        ordering = ["serial_number"]
        verbose_name_plural = "item serials"

    def __str__(self):
        return f"{self.item.name} #{self.serial_number}"


class SerialEvent(models.Model):
    """One serial-number event the ledgers can't reconstruct later.

    Sales, transfers and receipt cancellations already record the serial
    numbers they moved (SaleLine.serials, BranchTransferLine.serials_*),
    and registrations live on ItemSerial.created_at — but a serial
    dropped from an item's list (manual stock-out, or serial tracking
    switched off) deletes its row leaving no trace. Those removals are
    logged here so the serial-history view shows the whole journey.
    """

    class Kind(models.TextChoices):
        STOCK_OUT = "STOCK_OUT", "Removed from stock"

    item = models.ForeignKey(
        StoreItem, on_delete=models.CASCADE, related_name="serial_events"
    )
    serial_number = models.CharField(max_length=100)
    kind = models.CharField(max_length=12, choices=Kind.choices)
    note = models.CharField(max_length=255, blank=True, default="")
    created_by = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name="serial_events",
    )
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ["-created_at"]
        indexes = [
            models.Index(fields=["item", "serial_number"]),
        ]

    def __str__(self):
        return f"{self.item.name} #{self.serial_number} {self.kind}"



class Supplier(models.Model):
    name = models.CharField(max_length=150)
    contact = models.CharField(max_length=100, blank=True, default="")
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ["name"]
        constraints = [
            models.UniqueConstraint(fields=["name"], name="unique_supplier_name")
        ]

    def __str__(self):
        return self.name


class TradeParty(models.Model):
    name = models.CharField(max_length=150)
    contact = models.CharField(max_length=100, blank=True, default="")
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ["name"]
        verbose_name_plural = "trade parties"
        constraints = [
            models.UniqueConstraint(
                fields=["name"], name="unique_trade_party_name"
            )
        ]

    def __str__(self):
        return self.name


class ProductionBatch(models.Model):
    """One production/stock-in session. Groups the shelf deduction and the
    PRODUCED movements it generated (movements carry the `batch` FK), and
    records the utilisation maths: `accounted_qty` is the shelf-unit
    equivalent of the declared output (Σ declared ÷ link yield) and
    `waste_qty` is `qty_used − accounted_qty` (negative = over-yield).
    `deducted_qty` is how much of `qty_used` this batch actually deducted
    from shelf stock now — the rest (`qty_used − deducted_qty`) was
    covered by earlier unaccounted trades (e.g. an approved store
    request), so it is not deducted again. Batches with no
    `shelf_item`/`qty_used` are plain product stock-ins."""

    shelf_item = models.ForeignKey(
        "StoreItem",
        on_delete=models.PROTECT,
        null=True,
        blank=True,
        related_name="production_batches",
    )
    # The stock scope the batch was recorded in (product stock-ins have
    # no shelf item to derive it from). NULL = main store.
    branch = models.ForeignKey(
        "branches.Branch",
        on_delete=models.PROTECT,
        null=True,
        blank=True,
        related_name="production_batches",
    )
    qty_used = models.DecimalField(
        max_digits=12, decimal_places=6, null=True, blank=True
    )
    accounted_qty = models.DecimalField(
        max_digits=12, decimal_places=6, null=True, blank=True
    )
    waste_qty = models.DecimalField(
        max_digits=12, decimal_places=6, null=True, blank=True
    )
    deducted_qty = models.DecimalField(
        max_digits=12, decimal_places=6, null=True, blank=True
    )
    waste_reason = models.CharField(max_length=255, blank=True, default="")
    note = models.CharField(max_length=200, blank=True, default="")
    created_by = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name="production_batches",
    )
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ["-created_at"]
        verbose_name_plural = "production batches"

    def __str__(self):
        if self.shelf_item_id:
            return (
                f"Batch #{self.pk}: {self.qty_used} "
                f"{self.shelf_item.unit_of_measure} {self.shelf_item.name}"
            )
        return f"Batch #{self.pk}: product stock in"


class StockMovement(models.Model):
    class Kind(models.TextChoices):
        STOCK_IN = "STOCK_IN", "Stock In"
        STOCK_OUT = "STOCK_OUT", "Stock Out"
        TRADE_OUT = "TRADE_OUT", "Trade Out"
        TRADE_IN = "TRADE_IN", "Trade In"
        TRANSFER = "TRANSFER", "Transfer"
        TRANSFER_IN = "TRANSFER_IN", "Transfer In"
        PRODUCED = "PRODUCED", "Produced"

    class TradeReason(models.TextChoices):
        PRODUCTION = "PRODUCTION", "Production"
        OTHER = "OTHER", "Other"

    item = models.ForeignKey(
        StoreItem, on_delete=models.PROTECT, related_name="movements"
    )
    kind = models.CharField(max_length=12, choices=Kind.choices)
    qty = models.DecimalField(max_digits=12, decimal_places=6)
    # Serial numbers this movement moved — serial-tracked items only;
    # the count always equals qty. Empty for rows recorded before the
    # field existed.
    serials = models.JSONField(default=list, blank=True)
    buying_price = models.DecimalField(
        max_digits=12, decimal_places=2, null=True, blank=True
    )
    supplier = models.ForeignKey(
        Supplier,
        on_delete=models.PROTECT,
        null=True,
        blank=True,
        related_name="stock_movements",
    )
    paid = models.BooleanField(null=True, blank=True)
    # How a paid delivery was settled — the payment channel, whether
    # the money left through the branch's open till (paid_from_till)
    # and the amount actually paid (defaults to the batch's cost when
    # blank). `expense` links the Expense row a till payment created —
    # it's what takes the cash out of the till's expected balance.
    payment_mode = models.CharField(
        max_length=16,
        choices=SalePayment.Mode.choices,
        null=True,
        blank=True,
    )
    paid_from_till = models.BooleanField(default=False)
    payment_amount = models.DecimalField(
        max_digits=14, decimal_places=2, null=True, blank=True
    )
    expense = models.ForeignKey(
        "branches.Expense",
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name="stock_movements",
    )
    reason = models.CharField(max_length=255, blank=True, default="")
    money_returned = models.BooleanField(null=True, blank=True)
    returned_amount = models.DecimalField(
        max_digits=12, decimal_places=2, null=True, blank=True
    )
    trade_reason = models.CharField(
        max_length=12, choices=TradeReason.choices, null=True, blank=True
    )
    trade_party = models.ForeignKey(
        TradeParty,
        on_delete=models.PROTECT,
        null=True,
        blank=True,
        related_name="trades",
    )
    created_by = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name="stock_movements",
    )
    edited_by = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name="edited_stock_movements",
    )
    edited_at = models.DateTimeField(null=True, blank=True)
    batch = models.ForeignKey(
        ProductionBatch,
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name="movements",
    )
    transfer = models.ForeignKey(
        "BranchTransfer",
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name="movements",
    )
    created_at = models.DateTimeField(auto_now_add=True)

    # Reason prefixes stamped automatically by the POS lifecycle — sale
    # stock-outs ("POS <kind> <receipt>") and receipt-cancellation
    # reversals ("CANCELLED <receipt>") — by store returns received
    # from production ("STORE RETURN <return>") and by branch transfers
    # ("TRANSFER OUT <ref>" / "TRANSFER IN <ref>"). These are records of
    # another document, not standalone movements.
    SYSTEM_REASON_PREFIXES = (
        "POS ",
        "CANCELLED ",
        "STORE RETURN ",
        "TRANSFER ",
    )

    @property
    def is_system(self):
        """Auto-recorded by a sale, receipt cancellation or store return
        — the row belongs to its document and must not be edited by
        hand."""
        return self.reason.startswith(self.SYSTEM_REASON_PREFIXES)

    @property
    def type(self):
        """Report category: sale-generated stock-outs report as SALE,
        cancellation reversals as RETURN, manual rows as their kind."""
        if self.reason.startswith("POS "):
            return "SALE"
        if self.reason.startswith("CANCELLED "):
            return "RETURN"
        return self.kind

    class Meta:
        ordering = ["-created_at"]
        indexes = [
            models.Index(fields=["-created_at"]),
            # Per-item/kind lookups — sale-cancel stock restores +
            # movement history.
            models.Index(fields=["item", "kind"]),
            # Supplier account deliveries.
            models.Index(fields=["supplier", "-created_at"]),
        ]

    def __str__(self):
        return f"{self.get_kind_display()} · {self.item.name} x {self.qty}"


class ProductionLink(models.Model):
    shelf_item = models.ForeignKey(
        StoreItem, on_delete=models.CASCADE, related_name="production_links"
    )
    counter_item = models.ForeignKey(
        StoreItem, on_delete=models.CASCADE, related_name="production_sources"
    )
    yield_qty = models.DecimalField(max_digits=12, decimal_places=6)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        constraints = [
            models.UniqueConstraint(
                fields=["shelf_item", "counter_item"],
                name="unique_shelf_counter_link",
            )
        ]
        ordering = ["shelf_item__name", "counter_item__name"]

    def __str__(self):
        return (
            f"1 {self.shelf_item.unit_of_measure} {self.shelf_item.name} -> "
            f"{self.yield_qty} {self.counter_item.unit_of_measure} "
            f"{self.counter_item.name}"
        )


class Requisition(models.Model):
    class Status(models.TextChoices):
        DRAFT = "DRAFT", "Draft"
        PENDING = "PENDING", "Pending"
        APPROVED = "APPROVED", "Approved"
        REJECTED = "REJECTED", "Rejected"

    status = models.CharField(
        max_length=10, choices=Status.choices, default=Status.PENDING
    )
    is_production = models.BooleanField(default=False)
    # The stock scope the requisition draws on — NULL = main store.
    branch = models.ForeignKey(
        "branches.Branch",
        on_delete=models.PROTECT,
        null=True,
        blank=True,
        related_name="requisitions",
    )
    department = models.CharField(max_length=100, blank=True, default="")
    supply_date = models.DateField(null=True, blank=True)
    notes = models.TextField(blank=True)
    requested_by = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name="requisitions",
    )
    approved_by = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name="requisitions_approved",
    )
    approved_at = models.DateTimeField(null=True, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ["-created_at"]
        indexes = [
            models.Index(fields=["-created_at"]),
        ]

    def __str__(self):
        return f"REQ-{self.pk:04d}"


class RequisitionLine(models.Model):
    requisition = models.ForeignKey(
        Requisition, on_delete=models.CASCADE, related_name="lines"
    )
    item = models.ForeignKey(
        StoreItem,
        on_delete=models.PROTECT,
        related_name="requisition_lines",
        null=True,
        blank=True,
    )
    custom_name = models.CharField(max_length=150, blank=True)
    unit_of_measure = models.CharField(max_length=30, blank=True, default="")
    qty = models.DecimalField(max_digits=12, decimal_places=6)
    buying_price = models.DecimalField(
        max_digits=12, decimal_places=2, null=True, blank=True
    )

    class Meta:
        constraints = [
            models.UniqueConstraint(
                fields=["requisition", "item"], name="unique_item_per_requisition"
            )
        ]

    def __str__(self):
        return f"{self.item.name} x {self.qty}"


class StoreRequest(models.Model):
    class Status(models.TextChoices):
        PENDING = "PENDING", "Pending"
        APPROVED = "APPROVED", "Approved"
        REJECTED = "REJECTED", "Rejected"

    # The stock scope the request is issued from — NULL = main store.
    branch = models.ForeignKey(
        "branches.Branch",
        on_delete=models.PROTECT,
        null=True,
        blank=True,
        related_name="store_requests",
    )
    status = models.CharField(
        max_length=10, choices=Status.choices, default=Status.PENDING
    )
    notes = models.TextField(blank=True)
    requested_by = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name="store_requests",
    )
    decided_by = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name="store_requests_decided",
    )
    decided_at = models.DateTimeField(null=True, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ["-created_at"]
        indexes = [
            models.Index(fields=["-created_at"]),
            # The pending-requests poll on every store-management session.
            models.Index(fields=["status", "-created_at"]),
        ]

    def __str__(self):
        return f"STR-{self.pk:04d}"


class StoreRequestLine(models.Model):
    request = models.ForeignKey(
        StoreRequest, on_delete=models.CASCADE, related_name="lines"
    )
    item = models.ForeignKey(
        StoreItem, on_delete=models.PROTECT, related_name="store_request_lines"
    )
    qty = models.DecimalField(max_digits=12, decimal_places=6)

    class Meta:
        constraints = [
            models.UniqueConstraint(
                fields=["request", "item"], name="unique_item_per_store_request"
            )
        ]

    def __str__(self):
        return f"{self.item.name} x {self.qty}"


class StoreReturn(models.Model):
    """Production sending items back to the store — the mirror of
    StoreRequest. The store receives (stocks the items back in) or
    rejects."""

    class Status(models.TextChoices):
        PENDING = "PENDING", "Pending"
        RECEIVED = "RECEIVED", "Received"
        REJECTED = "REJECTED", "Rejected"

    # The stock scope the return lands in — NULL = main store.
    branch = models.ForeignKey(
        "branches.Branch",
        on_delete=models.PROTECT,
        null=True,
        blank=True,
        related_name="store_returns",
    )
    status = models.CharField(
        max_length=10, choices=Status.choices, default=Status.PENDING
    )
    notes = models.TextField(blank=True)
    returned_by = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name="store_returns",
    )
    decided_by = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name="store_returns_decided",
    )
    decided_at = models.DateTimeField(null=True, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ["-created_at"]
        indexes = [
            models.Index(fields=["-created_at"]),
            # The pending-returns poll on every store-management session.
            models.Index(fields=["status", "-created_at"]),
        ]

    def __str__(self):
        return f"RTN-{self.pk:04d}"


class StoreReturnLine(models.Model):
    ret = models.ForeignKey(
        StoreReturn, on_delete=models.CASCADE, related_name="lines"
    )
    item = models.ForeignKey(
        StoreItem, on_delete=models.PROTECT, related_name="store_return_lines"
    )
    qty = models.DecimalField(max_digits=12, decimal_places=6)

    class Meta:
        constraints = [
            models.UniqueConstraint(
                fields=["ret", "item"], name="unique_item_per_store_return"
            )
        ]

    def __str__(self):
        return f"{self.item.name} x {self.qty}"


class StockSettings(models.Model):
    """Global per-section settings for the stock forms — whether each
    optional detail collected by Stock In / Stock Out / Trade is
    REQUIRED, shown but not required (OPTIONAL) or hidden (OFF)."""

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
        verbose_name = "stock settings"
        verbose_name_plural = "stock settings"

    @classmethod
    def get(cls):
        obj, _ = cls.objects.get_or_create(pk=1)
        return obj


STOCK_FIELD_MODES = ("REQUIRED", "OPTIONAL", "OFF")

STOCK_SETTINGS_DEFAULTS = {
    "supplier": "REQUIRED",
    "buying_price": "REQUIRED",
    "stock_out_reason": "REQUIRED",
    "trade_party": "OPTIONAL",
}


def stock_settings(section=None):
    """Effective stock-form settings, merged over the defaults. With a
    section returns that section's dict; otherwise {section: {...}}."""
    stored = StockSettings.get().data
    if not isinstance(stored, dict):
        stored = {}

    def for_section(sec):
        out = dict(STOCK_SETTINGS_DEFAULTS)
        saved = stored.get(sec)
        if isinstance(saved, dict):
            for key, value in saved.items():
                if key in out and value in STOCK_FIELD_MODES:
                    out[key] = value
        return out

    if section:
        return for_section(section)
    return {sec: for_section(sec) for sec in Section.values}


class StockTake(models.Model):
    item = models.ForeignKey(
        StoreItem, on_delete=models.PROTECT, related_name="stock_takes"
    )
    system_qty = models.DecimalField(max_digits=12, decimal_places=6)
    physical_qty = models.DecimalField(max_digits=12, decimal_places=6)
    variance = models.DecimalField(max_digits=12, decimal_places=6)
    counted_by = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name="stock_takes",
    )
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ["-created_at"]
        indexes = [
            models.Index(fields=["-created_at"]),
        ]

    def __str__(self):
        return f"{self.item.name} · counted {self.physical_qty}"


class BranchTransfer(models.Model):
    """Branch-to-branch stock movement.

    The source branch sends lines (qty + serials for serial-tracked
    items); stock is moved out of the source items immediately and the
    named serials flagged ``in_transit`` so they can't be sold while on
    the road. The target branch counts what actually arrived: each line
    whose count matches the dispatch lands a TRANSFER_IN stock-in on
    the target's own catalog (items are matched by SKU, falling back to
    name + section, and auto-created when missing so catalogs stay
    aligned) — lines can be confirmed one at a time and the transfer
    closes once they have all landed; a consignment that can't be
    reconciled is closed as CANCELLED with the receiver's note and the
    sender sees the outcome until they acknowledge it
    (``source_acknowledged``).
    """

    class Status(models.TextChoices):
        IN_TRANSIT = "IN_TRANSIT", "In Transit"
        RECEIVED = "RECEIVED", "Received"
        CANCELLED = "CANCELLED", "Cancelled"

    reference = models.CharField(max_length=20, unique=True, editable=False)
    # NULL = the main store sending stock out to a branch.
    source_branch = models.ForeignKey(
        "branches.Branch",
        on_delete=models.PROTECT,
        null=True,
        blank=True,
        related_name="transfers_out",
    )
    target_branch = models.ForeignKey(
        "branches.Branch",
        on_delete=models.PROTECT,
        related_name="transfers_in",
    )
    status = models.CharField(
        max_length=12, choices=Status.choices, default=Status.IN_TRANSIT
    )
    send_note = models.TextField(blank=True, default="")
    # The receiver's explanation when an arrival doesn't match — or why
    # they rejected the whole consignment.
    return_note = models.TextField(blank=True, default="")
    sent_by = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name="transfers_sent",
    )
    received_by = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name="transfers_received",
    )
    source_acknowledged = models.BooleanField(default=False)
    created_at = models.DateTimeField(auto_now_add=True)
    closed_at = models.DateTimeField(null=True, blank=True)

    class Meta:
        ordering = ["-created_at"]
        indexes = [
            models.Index(fields=["target_branch", "status"]),
            models.Index(fields=["source_branch", "status"]),
        ]

    def save(self, *args, **kwargs):
        if not self.reference:
            last = (
                BranchTransfer.objects.order_by("-id")
                .values_list("reference", flat=True)
                .first()
            )
            nxt = 1
            if last and last.startswith("TRF-"):
                try:
                    nxt = int(last[4:]) + 1
                except ValueError:
                    nxt = BranchTransfer.objects.count() + 1
            self.reference = f"TRF-{nxt:04d}"
        super().save(*args, **kwargs)

    def __str__(self):
        return f"{self.reference} {self.source_branch} → {self.target_branch}"


class BranchTransferLine(models.Model):
    transfer = models.ForeignKey(
        BranchTransfer, on_delete=models.CASCADE, related_name="lines"
    )
    # The item on the SOURCE branch's catalog.
    item = models.ForeignKey(
        StoreItem, on_delete=models.PROTECT, related_name="transfer_lines"
    )
    qty_sent = models.DecimalField(max_digits=12, decimal_places=6)
    qty_received = models.DecimalField(
        max_digits=12, decimal_places=6, null=True, blank=True
    )
    # Serial numbers scanned at dispatch / at arrival (serial-tracked
    # items only) — plain lists of strings.
    serials_sent = models.JSONField(default=list, blank=True)
    serials_received = models.JSONField(default=list, blank=True)

    class Meta:
        ordering = ["id"]

    def __str__(self):
        return f"{self.transfer.reference} · {self.item.name} × {self.qty_sent}"
