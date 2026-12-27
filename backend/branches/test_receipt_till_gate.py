from django.test import TestCase
from django.utils import timezone
from rest_framework.test import APIClient

from accounts.models import User

from .models import Branch, Sale, SaleStatusChange, TillSession
from .receipt_security import receipt_token
from .views import branch_token


class ReceiptConfirmTillGateTest(TestCase):
    """Confirming a receipt — recording a payment on it or stamping it
    via a scanned code — requires the receipt's branch till to be open."""

    def setUp(self):
        self.branch = Branch.objects.create(
            name="Main", location="Town", email="m@x.com", password="x"
        )
        self.user = User.objects.create_user(
            login_code="000001",
            password="pass",
            first_name="Ad",
            last_name="Min",
            email="a@x.com",
            role=User.Role.ADMIN,
            status=User.Status.APPROVED,
        )
        self.client = APIClient()
        self.client.force_authenticate(self.user)
        self.sale = Sale.objects.create(
            branch=self.branch, kind=Sale.Kind.SALE, total="100"
        )

    def open_till(self):
        return TillSession.objects.create(branch=self.branch)

    def pay(self):
        return self.client.post(
            f"/api/receipts/{self.sale.pk}/",
            {"payments": [{"mode": "CASH", "amount": "50"}]},
            format="json",
        )

    def scan_confirm(self):
        return self.client.post(
            "/api/receipts/scan-confirm/",
            {"code": receipt_token(self.sale)},
            format="json",
        )

    def test_payment_rejected_while_till_closed(self):
        r = self.pay()
        self.assertEqual(r.status_code, 400)
        self.sale.refresh_from_db()
        self.assertEqual(self.sale.amount_paid, 0)

    def test_payment_allowed_while_till_open(self):
        self.open_till()
        r = self.pay()
        self.assertEqual(r.status_code, 201)
        self.assertTrue(r.data["till_open"])

    def test_detail_reports_till_state(self):
        r = self.client.get(f"/api/receipts/{self.sale.pk}/")
        self.assertFalse(r.data["till_open"])
        self.open_till()
        r = self.client.get(f"/api/receipts/{self.sale.pk}/")
        self.assertTrue(r.data["till_open"])

    def test_scan_confirm_rejected_while_till_closed(self):
        r = self.scan_confirm()
        self.assertEqual(r.status_code, 400)
        self.sale.refresh_from_db()
        self.assertIsNone(self.sale.confirmed_at)

    def test_scan_confirm_allowed_while_till_open(self):
        self.open_till()
        r = self.scan_confirm()
        self.assertEqual(r.status_code, 200)
        self.assertFalse(r.data["already_confirmed"])

    def test_scan_already_confirmed_still_ok_while_till_closed(self):
        self.open_till()
        self.scan_confirm()
        TillSession.objects.filter(branch=self.branch).update(
            is_open=False
        )
        r = self.scan_confirm()
        self.assertEqual(r.status_code, 200)
        self.assertTrue(r.data["already_confirmed"])

    def test_other_branch_till_does_not_count(self):
        other = Branch.objects.create(
            name="Side", location="Town", email="s@x.com", password="x"
        )
        TillSession.objects.create(branch=other)
        r = self.pay()
        self.assertEqual(r.status_code, 400)


class BranchReceiptConfirmTest(TestCase):
    """The POS receipts page confirms a receipt through the branch-token
    wrapper for the staff CONFIRMED status change — the 6-digit code of
    an employee allowed to change receipt types authorises the stamp,
    and the branch till must be open."""

    def setUp(self):
        self.branch = Branch.objects.create(
            name="Main", location="Town", email="m@x.com", password="x"
        )
        self.admin = User.objects.create_user(
            login_code="000001",
            password="pass",
            first_name="Ad",
            last_name="Min",
            email="a@x.com",
            role=User.Role.ADMIN,
            status=User.Status.APPROVED,
        )
        self.clerk = User.objects.create_user(
            login_code="222222",
            password="pass",
            first_name="Em",
            last_name="Ployee",
            email="e@x.com",
            role=User.Role.BRANCH_EMPLOYEE,
            status=User.Status.APPROVED,
            can_change_receipt_kind=False,
        )
        self.clerk.branches.add(self.branch)
        self.sale = Sale.objects.create(
            branch=self.branch, kind=Sale.Kind.SALE, total="100"
        )
        self.till = APIClient()
        self.till.credentials(
            HTTP_AUTHORIZATION=f"Bearer {branch_token(self.branch)}"
        )

    def confirm(self, code="000001"):
        return self.till.post(
            f"/api/branches/{self.branch.pk}/sales/{self.sale.pk}/confirm/",
            {"code": code},
            format="json",
        )

    def test_confirm_rejected_while_till_closed(self):
        r = self.confirm()
        self.assertEqual(r.status_code, 400)
        self.sale.refresh_from_db()
        self.assertIsNone(self.sale.confirmed_at)

    def test_confirm_stamps_receipt_and_audits(self):
        TillSession.objects.create(branch=self.branch)
        r = self.confirm()
        self.assertEqual(r.status_code, 200, r.content)
        self.sale.refresh_from_db()
        self.assertTrue(self.sale.is_confirmed)
        self.assertEqual(self.sale.confirmed_by, self.admin)
        change = SaleStatusChange.objects.get(sale=self.sale)
        self.assertEqual(change.from_status, "PENDING")
        self.assertEqual(change.to_status, "CONFIRMED")
        self.assertEqual(change.approved_by, self.admin)
        self.assertTrue(r.data["till_open"])
        self.assertEqual(r.data["confirmed_by_name"], "Ad Min")

    def test_unauthorised_code_rejected(self):
        TillSession.objects.create(branch=self.branch)
        r = self.confirm("222222")
        self.assertEqual(r.status_code, 403)
        self.sale.refresh_from_db()
        self.assertIsNone(self.sale.confirmed_at)

    def test_bad_code_rejected(self):
        TillSession.objects.create(branch=self.branch)
        r = self.confirm("999999")
        self.assertEqual(r.status_code, 400)

    def test_already_confirmed_rejected(self):
        TillSession.objects.create(branch=self.branch)
        self.assertEqual(self.confirm().status_code, 200)
        r = self.confirm()
        self.assertEqual(r.status_code, 400)

    def test_cancelled_receipt_rejected(self):
        TillSession.objects.create(branch=self.branch)
        self.sale.cancelled_at = timezone.now()
        self.sale.save()
        r = self.confirm()
        self.assertEqual(r.status_code, 400)

    def test_quotation_rejected(self):
        TillSession.objects.create(branch=self.branch)
        self.sale.kind = Sale.Kind.QUOTATION
        self.sale.save()
        r = self.confirm()
        self.assertEqual(r.status_code, 400)

    def test_other_branch_sale_not_found(self):
        other = Branch.objects.create(
            name="Side", location="Town", email="s@x.com", password="x"
        )
        foreign = Sale.objects.create(
            branch=other, kind=Sale.Kind.SALE, total="5"
        )
        TillSession.objects.create(branch=self.branch)
        r = self.till.post(
            f"/api/branches/{self.branch.pk}/sales/{foreign.pk}/confirm/",
            {"code": "000001"},
            format="json",
        )
        self.assertEqual(r.status_code, 404)

    def test_detail_reports_till_state(self):
        r = self.till.get(
            f"/api/branches/{self.branch.pk}/sales/{self.sale.pk}/"
        )
        self.assertFalse(r.data["till_open"])
        TillSession.objects.create(branch=self.branch)
        r = self.till.get(
            f"/api/branches/{self.branch.pk}/sales/{self.sale.pk}/"
        )
        self.assertTrue(r.data["till_open"])


class BranchReceiptPaymentTest(TestCase):
    """The POS receipts page records payments through the branch-token
    wrapper for the staff receipts endpoint — same
    SalePaymentCreateSerializer gates (till open, payable kind, within
    the balance); the 6-digit code of an employee allowed to record
    payments authorises it and is stamped created_by."""

    def setUp(self):
        self.branch = Branch.objects.create(
            name="Main", location="Town", email="m@x.com", password="x"
        )
        self.admin = User.objects.create_user(
            login_code="000001",
            password="pass",
            first_name="Ad",
            last_name="Min",
            email="a@x.com",
            role=User.Role.ADMIN,
            status=User.Status.APPROVED,
        )
        self.clerk = User.objects.create_user(
            login_code="222222",
            password="pass",
            first_name="Em",
            last_name="Ployee",
            email="e@x.com",
            role=User.Role.BRANCH_EMPLOYEE,
            status=User.Status.APPROVED,
            can_record_payments=False,
        )
        self.clerk.branches.add(self.branch)
        self.sale = Sale.objects.create(
            branch=self.branch, kind=Sale.Kind.SALE, total="100"
        )
        self.till = APIClient()
        self.till.credentials(
            HTTP_AUTHORIZATION=f"Bearer {branch_token(self.branch)}"
        )

    def pay(self, code="000001", **overrides):
        body = {
            "code": code,
            "payments": [{"mode": "CASH", "amount": "100"}],
        }
        body.update(overrides)
        return self.till.post(
            f"/api/branches/{self.branch.pk}/sales/{self.sale.pk}/",
            body,
            format="json",
        )

    def test_payment_rejected_while_till_closed(self):
        r = self.pay()
        self.assertEqual(r.status_code, 400)
        self.assertEqual(self.sale.payments.count(), 0)

    def test_full_payment_records_and_confirms(self):
        TillSession.objects.create(branch=self.branch)
        r = self.pay()
        self.assertEqual(r.status_code, 201, r.content)
        self.sale.refresh_from_db()
        payment = self.sale.payments.get()
        self.assertEqual(payment.amount, 100)
        self.assertEqual(payment.created_by, self.admin)
        # Covering the balance stamps the receipt confirmed (same rule
        # as the staff endpoint).
        self.assertTrue(self.sale.is_confirmed)
        self.assertEqual(self.sale.confirmed_by, self.admin)
        self.assertTrue(r.data["till_open"])

    def test_partial_payment_leaves_balance(self):
        TillSession.objects.create(branch=self.branch)
        r = self.pay(payments=[{"mode": "CASH", "amount": "40"}])
        self.assertEqual(r.status_code, 201, r.content)
        self.assertEqual(str(r.data["balance"]), "60.00")
        self.assertEqual(r.data["payment_status"], "PARTIAL")
        self.sale.refresh_from_db()
        self.assertFalse(self.sale.is_confirmed)

    def test_split_payment(self):
        TillSession.objects.create(branch=self.branch)
        r = self.pay(
            payments=[
                {"mode": "CASH", "amount": "60"},
                {
                    "mode": "MPESA",
                    "amount": "40",
                    "mpesa_code": "SH12AB3CD4",
                },
            ]
        )
        self.assertEqual(r.status_code, 201, r.content)
        self.assertEqual(self.sale.payments.count(), 2)

    def test_unauthorised_code_rejected(self):
        TillSession.objects.create(branch=self.branch)
        r = self.pay("222222")
        self.assertEqual(r.status_code, 403)
        self.assertEqual(self.sale.payments.count(), 0)

    def test_over_balance_rejected(self):
        TillSession.objects.create(branch=self.branch)
        r = self.pay(payments=[{"mode": "CASH", "amount": "150"}])
        self.assertEqual(r.status_code, 400)

    def test_gift_rejected(self):
        TillSession.objects.create(branch=self.branch)
        self.sale.kind = Sale.Kind.GIFT
        self.sale.save()
        r = self.pay()
        self.assertEqual(r.status_code, 400)

    def test_mobile_mode_needs_code(self):
        TillSession.objects.create(branch=self.branch)
        r = self.pay(payments=[{"mode": "MPESA", "amount": "100"}])
        self.assertEqual(r.status_code, 400)

    def test_other_branch_sale_not_found(self):
        other = Branch.objects.create(
            name="Side", location="Town", email="s@x.com", password="x"
        )
        foreign = Sale.objects.create(
            branch=other, kind=Sale.Kind.SALE, total="5"
        )
        TillSession.objects.create(branch=self.branch)
        r = self.till.post(
            f"/api/branches/{self.branch.pk}/sales/{foreign.pk}/",
            {
                "code": "000001",
                "payments": [{"mode": "CASH", "amount": "5"}],
            },
            format="json",
        )
        self.assertEqual(r.status_code, 404)
