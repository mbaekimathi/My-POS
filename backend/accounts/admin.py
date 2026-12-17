from django.contrib import admin
from django.contrib.auth.admin import UserAdmin as BaseUserAdmin

from .models import User


@admin.register(User)
class UserAdmin(BaseUserAdmin):
    list_display = ("login_code", "full_name", "email", "status", "role", "date_joined")
    list_filter = ("status", "role")
    search_fields = ("login_code", "first_name", "last_name", "email")
    ordering = ("-date_joined",)

    fieldsets = (
        (None, {"fields": ("login_code", "password")}),
        ("Personal info", {"fields": ("first_name", "last_name", "email", "phone", "profile_photo")}),
        ("Access", {"fields": ("status", "role", "can_make_sales", "can_give_credit", "can_give_gifts", "can_void_receipts", "can_record_payments", "can_edit_till", "can_reprint_receipts", "can_change_receipt_kind")}),
        ("Permissions", {"fields": ("is_active", "is_staff", "is_superuser", "groups", "user_permissions")}),
        ("Important dates", {"fields": ("last_login", "date_joined")}),
    )
    add_fieldsets = (
        (None, {
            "classes": ("wide",),
            "fields": ("login_code", "first_name", "last_name", "email", "password1", "password2"),
        }),
    )
