from django.core import signing
from django.core.exceptions import PermissionDenied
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


# Company roles with a limited section set — roles not listed stay
# unrestricted. The frontend mirrors this map (COMPANY_ROLE_SECTIONS
# in lib/api.js; route keys differ — "store" here vs
# "store-management" there).
COMPANY_ROLE_SECTIONS = {
    # The company store manager runs the store only: store management,
    # deliveries and analytics.
    "COMPANY_STORE_MANAGER": {"store", "deliveries", "analytics"},
}

# Roles whose analytics access is item analytics only — AnalyticsView
# trims its payload to the items block for them and the lazy
# revenue/employee detail endpoints stay off-limits.
ITEMS_ONLY_ANALYTICS = {"COMPANY_STORE_MANAGER"}


def section_allowed(user, section):
    """Whether the user's role may access a named app section — branch
    roles follow BRANCH_ROLE_SECTIONS, listed company roles
    COMPANY_ROLE_SECTIONS, everyone else is unrestricted."""
    if user.is_staff or user.is_superuser:
        return True
    if user.is_branch_role:
        return section in BRANCH_ROLE_SECTIONS.get(user.role, set())
    company = COMPANY_ROLE_SECTIONS.get(user.role)
    return company is None or section in company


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


EXPORT_GRANT_SALT = "my-accountant.report-export"
# One approval covers the report's whole open/share/download/print run —
# the grant outlives the client-side PDF cache (60 s) by a wide margin.
EXPORT_GRANT_MAX_AGE = 300


def export_allowed(user, branch=None):
    """The effective report-export permission — mirrors hasPerm() in the
    frontend. The can_export_reports flag authorises anyone (via
    User.can_authorize, so a branch manager also stays authorised at
    allocated branches with the toggle off); a branch manager on an
    unscoped report counts too — their data is always limited to their
    branches anyway."""
    if not user or not user.is_authenticated:
        return False
    if user.can_authorize("can_export_reports", branch):
        return True
    return (
        branch is None
        and user.is_branch_role
        and user.role == "BRANCH_MANAGER"
        and user.branches.exists()
    )


def issue_export_grant(user):
    """A short-lived signed token the user's report calls attach as
    ?export_grant= — minted when an authorised code approves the export."""
    return signing.dumps({"u": user.pk}, salt=EXPORT_GRANT_SALT)


def assert_report_export(request, branch=None):
    """Raise PermissionDenied unless the requester may export reports
    themselves or carries a fresh grant from the authorise endpoint."""
    if export_allowed(request.user, branch):
        return
    grant = request.query_params.get("export_grant")
    if grant:
        try:
            data = signing.loads(
                grant, salt=EXPORT_GRANT_SALT, max_age=EXPORT_GRANT_MAX_AGE
            )
        except signing.BadSignature:
            data = None
        if (
            data
            and request.user.is_authenticated
            and data.get("u") == request.user.pk
        ):
            return
    raise PermissionDenied(
        "Report exports need approval — an authorised employee must "
        "enter their 6-digit code."
    )
