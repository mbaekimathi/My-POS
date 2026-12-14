from django.contrib import admin

from .models import (
    ItemCategory,
    ItemComponent,
    ItemSerial,
    Requisition,
    RequisitionLine,
    StockMovement,
    StoreItem,
    Supplier,
    TradeParty,
)


@admin.register(ItemCategory)
class ItemCategoryAdmin(admin.ModelAdmin):
    list_display = ("name", "section", "created_at")
    list_filter = ("section",)
    search_fields = ("name",)


class ItemSerialInline(admin.TabularInline):
    model = ItemSerial
    extra = 0


class ItemComponentInline(admin.TabularInline):
    model = ItemComponent
    fk_name = "combo"
    extra = 0


@admin.register(StoreItem)
class StoreItemAdmin(admin.ModelAdmin):
    list_display = ("name", "section", "category", "unit_of_measure", "created_at")
    list_filter = ("section", "category")
    search_fields = ("name", "description")
    inlines = [ItemSerialInline, ItemComponentInline]


class RequisitionLineInline(admin.TabularInline):
    model = RequisitionLine
    extra = 0


@admin.register(Requisition)
class RequisitionAdmin(admin.ModelAdmin):
    list_display = ("id", "status", "requested_by", "created_at")
    list_filter = ("status",)
    inlines = [RequisitionLineInline]


@admin.register(Supplier)
class SupplierAdmin(admin.ModelAdmin):
    list_display = ("name", "contact", "created_at")
    search_fields = ("name", "contact")


@admin.register(TradeParty)
class TradePartyAdmin(admin.ModelAdmin):
    list_display = ("name", "contact", "created_at")
    search_fields = ("name", "contact")


@admin.register(StockMovement)
class StockMovementAdmin(admin.ModelAdmin):
    list_display = (
        "kind",
        "item",
        "qty",
        "supplier",
        "trade_party",
        "created_by",
        "created_at",
    )
    list_filter = ("kind", "trade_reason")
    search_fields = (
        "item__name",
        "supplier__name",
        "trade_party__name",
        "reason",
    )
