from django.conf import settings
from django.db import models


class Section(models.TextChoices):
    COUNTER = "COUNTER", "Counter"
    SHELF = "SHELF", "Shelf"


class ItemCategory(models.Model):
    section = models.CharField(max_length=10, choices=Section.choices)
    name = models.CharField(max_length=100)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        constraints = [
            models.UniqueConstraint(
                fields=["section", "name"], name="unique_category_per_section"
            )
        ]
        ordering = ["name"]
        verbose_name_plural = "item categories"

    def __str__(self):
        return f"{self.get_section_display()}: {self.name}"


class StoreItem(models.Model):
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
        max_digits=12, decimal_places=2, null=True, blank=True
    )
    low_stock_alert = models.BooleanField(default=False)
    low_stock_level = models.DecimalField(
        max_digits=12, decimal_places=2, null=True, blank=True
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
            models.Index(fields=["section", "for_sale", "is_suspended"]),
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
    portions = models.DecimalField(max_digits=12, decimal_places=2)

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
    qty_used = models.DecimalField(
        max_digits=12, decimal_places=2, null=True, blank=True
    )
    accounted_qty = models.DecimalField(
        max_digits=12, decimal_places=2, null=True, blank=True
    )
    waste_qty = models.DecimalField(
        max_digits=12, decimal_places=2, null=True, blank=True
    )
    deducted_qty = models.DecimalField(
        max_digits=12, decimal_places=2, null=True, blank=True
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
        PRODUCED = "PRODUCED", "Produced"

    class TradeReason(models.TextChoices):
        PRODUCTION = "PRODUCTION", "Production"
        OTHER = "OTHER", "Other"

    item = models.ForeignKey(
        StoreItem, on_delete=models.PROTECT, related_name="movements"
    )
    kind = models.CharField(max_length=10, choices=Kind.choices)
    qty = models.DecimalField(max_digits=12, decimal_places=2)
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
    created_at = models.DateTimeField(auto_now_add=True)

    # Reason prefixes stamped automatically by the POS lifecycle — sale
    # stock-outs ("POS <kind> <receipt>") and receipt-cancellation
    # reversals ("CANCELLED <receipt>") — and by store returns received
    # from production ("STORE RETURN <return>"). These are records of
    # another document, not standalone movements.
    SYSTEM_REASON_PREFIXES = ("POS ", "CANCELLED ", "STORE RETURN ")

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
    yield_qty = models.DecimalField(max_digits=12, decimal_places=2)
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
    qty = models.DecimalField(max_digits=12, decimal_places=2)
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
    qty = models.DecimalField(max_digits=12, decimal_places=2)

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
    qty = models.DecimalField(max_digits=12, decimal_places=2)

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
    system_qty = models.DecimalField(max_digits=12, decimal_places=2)
    physical_qty = models.DecimalField(max_digits=12, decimal_places=2)
    variance = models.DecimalField(max_digits=12, decimal_places=2)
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
