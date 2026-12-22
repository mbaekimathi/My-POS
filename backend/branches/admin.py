from django.contrib import admin

from .models import Branch, Client, Sale, SaleLine


@admin.register(Branch)
class BranchAdmin(admin.ModelAdmin):
    list_display = (
        "name",
        "location",
        "email",
        "contact",
        "is_suspended",
        "created_at",
    )
    search_fields = ("name", "location", "email")
    ordering = ("name",)


@admin.register(Client)
class ClientAdmin(admin.ModelAdmin):
    list_display = ("name", "phone", "created_at")
    search_fields = ("name", "phone")
    ordering = ("name",)


class SaleLineInline(admin.TabularInline):
    model = SaleLine
    extra = 0
    readonly_fields = (
        "item",
        "item_name",
        "unit_of_measure",
        "qty",
        "unit_price",
        "serials",
    )
    can_delete = False


@admin.register(Sale)
class SaleAdmin(admin.ModelAdmin):
    list_display = (
        "receipt_no",
        "branch",
        "kind",
        "client",
        "served_by",
        "total",
        "created_at",
    )
    list_filter = ("kind", "branch")
    search_fields = ("client__name", "client__phone", "lines__item_name")
    readonly_fields = ("branch", "kind", "client", "served_by", "total")
    inlines = [SaleLineInline]
