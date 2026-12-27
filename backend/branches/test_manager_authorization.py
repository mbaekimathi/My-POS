from django.test import TestCase
from django.utils import timezone
from rest_framework.test import APIClient

from accounts.models import User
from inventory.models import ItemCategory, Section, StoreItem

from .models import Branch, Sale, TillSession
from .views import branch_token


class ManagerAuthorizationTest(TestCase):
    """BRANCH_MANAGER bypasses the per-user permission flags at their
    allocated branches (User.can_authorize) — everywhere the reception's
    6-digit code authorises — but not at branches they don't belong to."""

    def setUp(self):
        self.branch = Branch.objects.create(
            name="Main", location="Town", email="m@x.com", password="x"
        )
        self.other = Branch.objects.create(
            name="Other", location="Town", email="o@x.com", password="x"
        )
        cat = ItemCategory.objects.create(
            branch=self.branch, section=Section.COUNTER, name="General"
        )
        self.item = StoreItem.objects.create(
            branch=self.branch,
            section=Section.COUNTER,
            category=cat,
            name="Bread",
            unit_of_measure="pcs",
            for_sale=True,
            min_selling_price="50",
            track_stock=True,
            stock_qty="100",
        )
        other_cat = ItemCategory.objects.create(
            branch=self.other, section=Section.COUNTER, name="General"
        )
        self.other_item = StoreItem.objects.create(
            branch=self.other,
            section=Section.COUNTER,
            category=other_cat,
            name="Bread",
            unit_of_measure="pcs",
            for_sale=True,
            min_selling_price="50",
            track_stock=True,
            stock_qty="100",
        )
        # Every flag off — the manager relies on the role bypass alone.
        self.manager = User.objects.create_user(
            login_code="111111",
            password="pass",
            first_name="Man",
            last_name="Ager",
            email="m1@x.com",
            role=User.Role.BRANCH_MANAGER,
            status=User.Status.APPROVED,
            can_make_sales=False,
            can_give_credit=False,
            can_give_gifts=False,
            can_record_payments=False,
            can_void_receipts=False,
            can_edit_till=False,
            can_reprint_receipts=False,
            can_change_receipt_kind=False,
        )
        self.manager.branches.add(self.branch)
        self.admin = User.objects.create_user(
            login_code="000001",
            password="pass",
            first_name="Ad",
            last_name="Min",
            email="a@x.com",
            role=User.Role.ADMIN,
            status=User.Status.APPROVED,
        )
        self.till = APIClient()
        self.till.credentials(
            HTTP_AUTHORIZATION=f"Bearer {branch_token(self.branch)}"
        )
        self.other_till = APIClient()
        self.other_till.credentials(
            HTTP_AUTHORIZATION=f"Bearer {branch_token(self.other)}"
        )
        self.staff = APIClient()
        self.staff.force_authenticate(self.manager)

    def sale_payload(self, item, **overrides):
        body = {
            "kind": "SALE",
            "code": "111111",
            "lines": [{"item": item.pk, "qty": "1", "serials": []}],
        }
        body.update(overrides)
        return body

    # ---------- POS sale ----------

    def test_manager_code_sells_at_own_branch(self):
        r = self.till.post(
            f"/api/branches/{self.branch.pk}/sales/",
            self.sale_payload(self.item),
            format="json",
        )
        self.assertEqual(r.status_code, 201, r.content)

    def test_manager_code_blocked_at_other_branch(self):
        r = self.other_till.post(
            f"/api/branches/{self.other.pk}/sales/",
            self.sale_payload(self.other_item),
            format="json",
        )
        self.assertEqual(r.status_code, 400)
        self.assertIn(b"not permitted", r.content)

    def test_verify_code_returns_effective_flags(self):
        r = self.till.post(
            f"/api/branches/{self.branch.pk}/verify-code/",
            {"code": "111111"},
            format="json",
        )
        self.assertEqual(r.status_code, 200)
        for key in (
            "can_make_sales",
            "can_give_credit",
            "can_give_gifts",
            "can_record_payments",
        ):
            self.assertTrue(r.data[key])
        r = self.other_till.post(
            f"/api/branches/{self.other.pk}/verify-code/",
            {"code": "111111"},
            format="json",
        )
        self.assertEqual(r.status_code, 200)
        for key in (
            "can_make_sales",
            "can_give_credit",
            "can_give_gifts",
            "can_record_payments",
        ):
            self.assertFalse(r.data[key])

    # ---------- POS receipt cancel / reprint ----------

    def test_manager_code_voids_at_own_branch(self):
        sale = Sale.objects.create(
            branch=self.branch, kind=Sale.Kind.SALE, total="100"
        )
        r = self.till.post(
            f"/api/branches/{self.branch.pk}/sales/{sale.pk}/cancel/",
            {"code": "111111"},
            format="json",
        )
        self.assertEqual(r.status_code, 200, r.content)
        sale.refresh_from_db()
        self.assertTrue(sale.is_cancelled)

    def test_manager_code_void_blocked_at_other_branch(self):
        sale = Sale.objects.create(
            branch=self.other, kind=Sale.Kind.SALE, total="100"
        )
        r = self.other_till.post(
            f"/api/branches/{self.other.pk}/sales/{sale.pk}/cancel/",
            {"code": "111111"},
            format="json",
        )
        self.assertEqual(r.status_code, 403)

    def test_manager_code_reprints_at_own_branch(self):
        sale = Sale.objects.create(
            branch=self.branch, kind=Sale.Kind.SALE, total="100"
        )
        r = self.till.post(
            f"/api/branches/{self.branch.pk}/sales/{sale.pk}/reprint/",
            {"code": "111111"},
            format="json",
        )
        self.assertEqual(r.status_code, 200, r.content)

    # ---------- staff-side receipts ----------

    def test_manager_cancels_receipt_in_accounts(self):
        sale = Sale.objects.create(
            branch=self.branch, kind=Sale.Kind.SALE, total="100"
        )
        r = self.staff.post(f"/api/receipts/{sale.pk}/cancel/")
        self.assertEqual(r.status_code, 200, r.content)
        sale.refresh_from_db()
        self.assertTrue(sale.is_cancelled)

    def test_manager_code_approves_status_change(self):
        sale = Sale.objects.create(
            branch=self.branch, kind=Sale.Kind.SALE, total="100"
        )
        r = self.staff.post(
            f"/api/receipts/{sale.pk}/status/",
            {"status": "CANCELLED", "code": "111111"},
            format="json",
        )
        self.assertEqual(r.status_code, 200, r.content)
        sale.refresh_from_db()
        self.assertTrue(sale.is_cancelled)

    def test_manager_code_approves_kind_change(self):
        sale = Sale.objects.create(
            branch=self.branch, kind=Sale.Kind.SALE, total="100"
        )
        r = self.staff.post(
            f"/api/receipts/{sale.pk}/kind/",
            {
                "kind": "CREDIT",
                "code": "111111",
                "client": {"name": "Bob", "phone": "0700000000"},
            },
            format="json",
        )
        self.assertEqual(r.status_code, 200, r.content)
        sale.refresh_from_db()
        self.assertEqual(sale.kind, Sale.Kind.CREDIT)

    # ---------- till edits ----------

    def test_manager_edits_own_branch_till(self):
        session = TillSession.objects.create(
            branch=self.branch,
            opened_by=self.admin,
            is_open=False,
            closed_at=timezone.now(),
        )
        r = self.staff.post(
            f"/api/till/sessions/{session.pk}/edit/",
            {"note": "corrected", "code": "000001"},
            format="json",
        )
        self.assertEqual(r.status_code, 200, r.content)

    def test_manager_code_verifies_target_change(self):
        session = TillSession.objects.create(
            branch=self.branch, opened_by=self.admin
        )
        admin_client = APIClient()
        admin_client.force_authenticate(self.admin)
        r = admin_client.post(
            f"/api/till/sessions/{session.pk}/edit/",
            {"target": "5000", "code": "111111"},
            format="json",
        )
        self.assertEqual(r.status_code, 200, r.content)
        session.refresh_from_db()
        self.assertEqual(str(session.target), "5000.00")

    # ---------- non-managers unchanged ----------

    def test_employee_flag_off_still_blocked(self):
        employee = User.objects.create_user(
            login_code="222222",
            password="pass",
            first_name="Emp",
            last_name="Loyee",
            email="e@x.com",
            role=User.Role.BRANCH_EMPLOYEE,
            status=User.Status.APPROVED,
            can_make_sales=False,
        )
        employee.branches.add(self.branch)
        r = self.till.post(
            f"/api/branches/{self.branch.pk}/sales/",
            self.sale_payload(self.item, code="222222"),
            format="json",
        )
        self.assertEqual(r.status_code, 400)
        self.assertIn(b"not permitted", r.content)
