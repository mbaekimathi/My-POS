from django.test import TestCase
from rest_framework.test import APIClient

from accounts.models import User

from .models import Branch, Sale, TillSession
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


class BranchReceiptDetailTest(TestCase):
    """The POS receipt detail payload annotates `till_open` — the
    receipt modal reads it to gate its payment form."""

    def setUp(self):
        self.branch = Branch.objects.create(
            name="Main", location="Town", email="m@x.com", password="x"
        )
        self.sale = Sale.objects.create(
            branch=self.branch, kind=Sale.Kind.SALE, total="100"
        )
        self.till = APIClient()
        self.till.credentials(
            HTTP_AUTHORIZATION=f"Bearer {branch_token(self.branch)}"
        )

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


class TillDisabledGateTest(TestCase):
    """A branch that switched till usage off in its POS settings
    (``till.enabled: false``) never opens a till — payments, receipt
    confirmations and expenses move without one. ``till_open`` still
    reports the real session state."""

    def setUp(self):
        self.branch = Branch.objects.create(
            name="Main",
            location="Town",
            email="m@x.com",
            password="x",
            pos_settings={"till": {"enabled": False}},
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

    def test_payment_allowed_without_open_till(self):
        r = self.client.post(
            f"/api/receipts/{self.sale.pk}/",
            {"payments": [{"mode": "CASH", "amount": "50"}]},
            format="json",
        )
        self.assertEqual(r.status_code, 201, r.content)
        self.assertFalse(r.data["till_open"])

    def test_scan_confirm_allowed_without_open_till(self):
        r = self.client.post(
            "/api/receipts/scan-confirm/",
            {"code": receipt_token(self.sale)},
            format="json",
        )
        self.assertEqual(r.status_code, 200, r.content)

    def test_status_confirm_allowed_without_open_till(self):
        r = self.client.post(
            f"/api/receipts/{self.sale.pk}/status/",
            {"status": "CONFIRMED", "code": "000001"},
            format="json",
        )
        self.assertEqual(r.status_code, 200, r.content)
        self.sale.refresh_from_db()
        self.assertIsNotNone(self.sale.confirmed_at)

    def test_branch_expense_allowed_without_open_till(self):
        r = self.client.post(
            "/api/expenses/",
            {
                "branch": self.branch.pk,
                "description": "Milk",
                "amount": "200",
                "mode": "CASH",
            },
            format="json",
        )
        self.assertEqual(r.status_code, 201, r.content)

    def test_general_expense_still_gated(self):
        r = self.client.post(
            "/api/expenses/",
            {"description": "Milk", "amount": "200", "mode": "CASH"},
            format="json",
        )
        self.assertEqual(r.status_code, 400)
