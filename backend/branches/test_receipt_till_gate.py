from django.test import TestCase
from rest_framework.test import APIClient

from accounts.models import User

from .models import Branch, Sale, TillSession
from .receipt_security import receipt_token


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
