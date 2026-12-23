from decimal import Decimal

from django.test import TestCase
from django.utils import timezone
from rest_framework.test import APIClient

from accounts.models import User

from .models import (
    Branch,
    Sale,
    SalePayment,
    SaleStatusChange,
    TillSession,
)


class ReceiptStatusChangeTest(TestCase):
    """POST /api/receipts/<id>/status/ — the receipt detail modal's
    authorised status change (confirmed ↔ pending ↔ cancelled)."""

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
        self.approver = User.objects.create_user(
            login_code="000002",
            password="pass",
            first_name="Ap",
            last_name="Prover",
            email="p@x.com",
            role=User.Role.ADMIN,
            status=User.Status.APPROVED,
        )
        self.client = APIClient()
        self.client.force_authenticate(self.user)
        self.sale = Sale.objects.create(
            branch=self.branch, kind=Sale.Kind.SALE, total="100"
        )

    def post(self, status, code="000002", sale=None):
        return self.client.post(
            f"/api/receipts/{(sale or self.sale).pk}/status/",
            {"status": status, "code": code},
            format="json",
        )

    def pay(self, amount="100", mode="CASH"):
        return SalePayment.objects.create(
            sale=self.sale, mode=mode, amount=amount
        )

    def stamp_confirmed(self):
        self.sale.confirmed_at = timezone.now()
        self.sale.confirmed_by = self.approver
        self.sale.save(update_fields=["confirmed_at", "confirmed_by"])

    # ---------- confirmed → pending ----------

    def test_confirmed_to_pending_refunds_payments(self):
        self.pay()
        self.stamp_confirmed()
        r = self.post("PENDING")
        self.assertEqual(r.status_code, 200)
        self.sale.refresh_from_db()
        amounts = sorted(
            p.amount for p in self.sale.payments.all()
        )
        self.assertEqual(amounts, [Decimal("-100"), Decimal("100")])
        self.assertEqual(self.sale.amount_paid, 0)
        self.assertEqual(
            self.sale.payment_status, Sale.PaymentStatus.PENDING
        )
        self.assertFalse(self.sale.is_confirmed)
        change = self.sale.status_changes.get()
        self.assertEqual(change.from_status, "CONFIRMED")
        self.assertEqual(change.to_status, "PENDING")
        self.assertEqual(change.changed_by, self.user)
        self.assertEqual(change.approved_by, self.approver)

    def test_partial_payment_also_refunds_to_pending(self):
        self.pay("40")
        r = self.post("PENDING")
        self.assertEqual(r.status_code, 200)
        self.sale.refresh_from_db()
        self.assertEqual(self.sale.amount_paid, 0)
        self.assertEqual(self.sale.balance, Decimal("100"))

    def test_pending_refund_splits_per_channel(self):
        self.pay("60", "CASH")
        self.pay("40", "MPESA")
        r = self.post("PENDING")
        self.assertEqual(r.status_code, 200)
        refunds = {
            p.mode: p.amount
            for p in self.sale.payments.filter(amount__lt=0)
        }
        self.assertEqual(
            refunds, {"CASH": Decimal("-60"), "MPESA": Decimal("-40")}
        )

    def test_pending_revert_does_not_refund_twice(self):
        self.pay()
        self.assertEqual(self.post("PENDING").status_code, 200)
        # A repeat request is rejected as already-pending — and even if
        # it raced through validation, the locked re-check returns
        # before writing a second refund row.
        r = self.post("PENDING")
        self.assertEqual(r.status_code, 400)
        self.assertEqual(
            self.sale.payments.filter(amount__lt=0).count(), 1
        )

    # ---------- → confirmed ----------

    def test_pending_to_confirmed_stamps_approver(self):
        TillSession.objects.create(branch=self.branch)
        r = self.post("CONFIRMED")
        self.assertEqual(r.status_code, 200)
        self.sale.refresh_from_db()
        self.assertTrue(self.sale.is_confirmed)
        self.assertEqual(self.sale.confirmed_by, self.approver)

    def test_confirm_requires_open_till(self):
        r = self.post("CONFIRMED")
        self.assertEqual(r.status_code, 400)
        self.sale.refresh_from_db()
        self.assertFalse(self.sale.is_confirmed)

    def test_confirm_requires_kind_change_permission(self):
        TillSession.objects.create(branch=self.branch)
        self.approver.can_change_receipt_kind = False
        self.approver.save(update_fields=["can_change_receipt_kind"])
        r = self.post("CONFIRMED")
        self.assertEqual(r.status_code, 403)

    # ---------- → cancelled ----------

    def test_confirmed_to_cancelled_runs_void(self):
        self.pay()
        self.stamp_confirmed()
        r = self.post("CANCELLED")
        self.assertEqual(r.status_code, 200)
        self.sale.refresh_from_db()
        self.assertTrue(self.sale.is_cancelled)
        self.assertEqual(self.sale.cancelled_by, self.approver)
        change = self.sale.status_changes.get()
        self.assertEqual(change.to_status, "CANCELLED")

    def test_cancelled_requires_void_permission(self):
        self.approver.can_void_receipts = False
        self.approver.save(update_fields=["can_void_receipts"])
        r = self.post("CANCELLED")
        self.assertEqual(r.status_code, 403)
        self.sale.refresh_from_db()
        self.assertFalse(self.sale.is_cancelled)

    def test_pending_refund_requires_void_permission(self):
        self.pay()
        self.approver.can_void_receipts = False
        self.approver.save(update_fields=["can_void_receipts"])
        r = self.post("PENDING")
        self.assertEqual(r.status_code, 403)
        self.assertEqual(self.sale.amount_paid, Decimal("100"))

    # ---------- guards ----------

    def test_already_pending_rejected(self):
        r = self.post("PENDING")
        self.assertEqual(r.status_code, 400)

    def test_cancelled_receipt_rejected(self):
        self.sale.cancelled_at = timezone.now()
        self.sale.save(update_fields=["cancelled_at"])
        r = self.post("PENDING")
        self.assertEqual(r.status_code, 400)

    def test_quotation_rejected(self):
        quote = Sale.objects.create(
            branch=self.branch, kind=Sale.Kind.QUOTATION, total="100"
        )
        r = self.post("PENDING", sale=quote)
        self.assertEqual(r.status_code, 400)

    def test_invalid_code_rejected(self):
        self.pay()
        r = self.post("PENDING", code="999999")
        self.assertEqual(r.status_code, 400)
        self.assertEqual(self.sale.amount_paid, Decimal("100"))

    def test_audit_rows_accumulate(self):
        self.pay()
        self.stamp_confirmed()
        self.post("PENDING")
        TillSession.objects.create(branch=self.branch)
        self.post("CONFIRMED")
        self.assertEqual(
            SaleStatusChange.objects.filter(sale=self.sale).count(), 2
        )
