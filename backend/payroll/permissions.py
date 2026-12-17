from rest_framework.permissions import SAFE_METHODS, BasePermission

from accounts.permissions import section_allowed

# Roles trusted to change payroll data — admin, IT and the company-level
# finance/management roles. Branch managers (the only branch role with the
# HR section) get read-only access.
WRITE_ROLES = {
    "ADMIN",
    "IT_SUPPORT",
    "COMPANY_MANAGER",
    "COMPANY_ACCOUNTANT",
}


class PayrollAccess(BasePermission):
    """Safe methods: anyone allowed into the HR section.
    Writes: company-level payroll managers only."""

    message = "Your role does not have access to payroll."

    def has_permission(self, request, view):
        user = request.user
        if not user or not user.is_authenticated:
            return False
        if user.is_staff or user.is_superuser:
            return True
        if not user.is_approved:
            return False
        if request.method in SAFE_METHODS:
            return section_allowed(user, "hr")
        return user.role in WRITE_ROLES
