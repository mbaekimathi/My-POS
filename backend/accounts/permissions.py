from rest_framework.permissions import SAFE_METHODS, BasePermission


class IsAdmin(BasePermission):
    """Allows access to staff/superusers or approved users with the ADMIN role."""

    def has_permission(self, request, view):
        user = request.user
        if not user or not user.is_authenticated:
            return False
        if user.is_staff or user.is_superuser:
            return True
        return user.is_approved and user.role == "ADMIN"


class IsAdminOrItSupport(BasePermission):
    """Allows access to staff/superusers or approved ADMIN / IT_SUPPORT users."""

    def has_permission(self, request, view):
        user = request.user
        if not user or not user.is_authenticated:
            return False
        if user.is_staff or user.is_superuser:
            return True
        return user.is_approved and user.role in ("ADMIN", "IT_SUPPORT")


class IsAdminItSupportOrBranchManager(BasePermission):
    """Admin / IT Support get full access; branch managers get read access
    to employees allocated to their own branches."""

    def has_permission(self, request, view):
        user = request.user
        if not user or not user.is_authenticated:
            return False
        if user.is_staff or user.is_superuser:
            return True
        return user.is_approved and user.role in (
            "ADMIN",
            "IT_SUPPORT",
            "BRANCH_MANAGER",
        )


# Sections each branch role may open. Non-branch roles are unrestricted.
# The frontend mirrors this map (BRANCH_ROLE_SECTIONS in lib/api.js).
BRANCH_ROLE_SECTIONS = {
    "BRANCH_MANAGER": {
        "my-branches",
        "hr",
        "store",
        "production",
        "accounts",
        "analytics",
        "deliveries",
    },
    "BRANCH_STORE_MANAGER": {"store", "production"},
    "BRANCH_ACCOUNTANT": {"accounts", "analytics"},
    "BRANCH_EMPLOYEE": {"analytics"},
    "BRANCH_PRODUCTION": {"production"},
    # Riders: dashboard (their portal) + the delivered history page.
    "BRANCH_RIDER": {"delivered"},
}


def section_allowed(user, section):
    """Whether the user's role may access a named app section. Only
    branch roles are restricted — company/admin roles see everything."""
    if user.is_staff or user.is_superuser:
        return True
    if not user.is_branch_role:
        return True
    return section in BRANCH_ROLE_SECTIONS.get(user.role, set())


def SectionAccess(*sections, read=()):
    """Permission class factory restricting branch-role users to the
    sections their role allows (any listed section grants access).
    Sections in `read` additionally grant safe-method access only.
    Other roles only need authentication."""

    class _SectionPermission(BasePermission):
        message = "Your role does not have access to this section."

        def has_permission(self, request, view):
            user = request.user
            if not user or not user.is_authenticated:
                return False
            allowed = set(sections)
            if request.method in SAFE_METHODS:
                allowed |= set(read)
            return any(section_allowed(user, s) for s in allowed)

    _SectionPermission.__name__ = (
        f"SectionAccess_{'_'.join(sections)}"
        + (f"_read_{'_'.join(read)}" if read else "")
    )
    return _SectionPermission
