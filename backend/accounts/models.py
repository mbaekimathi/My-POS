from django.contrib.auth.models import AbstractUser
from django.core.validators import RegexValidator
from django.db import models

from .managers import UserManager

six_digits = RegexValidator(r"^\d{6}$", "Must be exactly 6 digits.")


class User(AbstractUser):
    class Status(models.TextChoices):
        PENDING = "PENDING", "Pending Approval"
        APPROVED = "APPROVED", "Approved"
        REJECTED = "REJECTED", "Rejected"
        SUSPENDED = "SUSPENDED", "Suspended"

    class Role(models.TextChoices):
        PENDING = "PENDING", "Pending Allocation"
        ADMIN = "ADMIN", "Admin"
        IT_SUPPORT = "IT_SUPPORT", "IT Support"
        COMPANY_MANAGER = "COMPANY_MANAGER", "Company Manager"
        COMPANY_STORE_MANAGER = "COMPANY_STORE_MANAGER", "Company Store Manager"
        COMPANY_ACCOUNTANT = "COMPANY_ACCOUNTANT", "Company Accountant"
        BRANCH_MANAGER = "BRANCH_MANAGER", "Branch Manager"
        BRANCH_ACCOUNTANT = "BRANCH_ACCOUNTANT", "Branch Accountant"
        BRANCH_STORE_MANAGER = "BRANCH_STORE_MANAGER", "Branch Store Manager"
        BRANCH_EMPLOYEE = "BRANCH_EMPLOYEE", "Employee"
        BRANCH_PRODUCTION = "BRANCH_PRODUCTION", "Branch Production Team"
        BRANCH_RIDER = "BRANCH_RIDER", "Rider"

    username = None
    login_code = models.CharField(
        max_length=6, unique=True, validators=[six_digits],
        help_text="Unique 6-digit code used to sign in.",
    )
    email = models.EmailField(unique=True)
    phone = models.CharField(max_length=20, blank=True)
    profile_photo = models.ImageField(upload_to="profiles/", blank=True, null=True)
    status = models.CharField(
        max_length=20, choices=Status.choices, default=Status.PENDING
    )
    role = models.CharField(
        max_length=30, choices=Role.choices, default=Role.PENDING
    )
    branches = models.ManyToManyField(
        "branches.Branch", blank=True, related_name="members"
    )
    can_void_receipts = models.BooleanField(
        default=True,
        help_text="May void (cancel) receipts at the POS and in accounts.",
    )
    can_record_payments = models.BooleanField(
        default=True,
        help_text="May record payments on receipts and client credit balances.",
    )
    can_edit_till = models.BooleanField(
        default=True,
        help_text="May edit till sessions (floats, notes, counted amounts).",
    )
    can_reprint_receipts = models.BooleanField(
        default=True,
        help_text="May authorise receipt reprints at the POS.",
    )
    can_change_receipt_kind = models.BooleanField(
        default=True,
        help_text="May authorise changing a receipt's kind (sale/credit/gift).",
    )
    can_make_sales = models.BooleanField(
        default=True,
        help_text="May authorise sales at the POS.",
    )
    can_give_credit = models.BooleanField(
        default=True,
        help_text="May authorise credit sales at the POS.",
    )
    can_give_gifts = models.BooleanField(
        default=True,
        help_text="May authorise gift vouchers at the POS.",
    )
    can_export_reports = models.BooleanField(
        default=True,
        help_text=(
            "May export reports (open, share, download or print PDFs) "
            "and authorise report exports for others."
        ),
    )

    USERNAME_FIELD = "login_code"
    REQUIRED_FIELDS = ["email", "first_name", "last_name"]

    objects = UserManager()

    def can_authorize(self, flag, branch=None):
        """Effective value of a per-user permission flag at a branch.

        The flag alone authorises everyone else; a branch manager stays
        authorised at their allocated branches even with the flag off —
        the toggles only restrict them elsewhere."""
        if getattr(self, flag):
            return True
        if branch is None or self.role != self.Role.BRANCH_MANAGER:
            return False
        return self.branches.filter(pk=branch.pk).exists()

    @property
    def is_branch_role(self):
        return self.role.startswith("BRANCH_")

    @property
    def is_accountant(self):
        return self.role in (
            self.Role.COMPANY_ACCOUNTANT,
            self.Role.BRANCH_ACCOUNTANT,
        )

    @property
    def full_name(self):
        return f"{self.first_name} {self.last_name}".strip()

    @property
    def is_approved(self):
        return self.status == self.Status.APPROVED

    def __str__(self):
        return f"{self.full_name} ({self.login_code})"
