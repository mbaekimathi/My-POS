from django.test import TestCase
from django.utils import timezone
from rest_framework.test import APIClient

from .models import Branch, Sale, SalePayment
from .views import branch_token


class BranchSalesModeFilterTest(TestCase):
    """`?mode=` on the branch sales list keeps receipts carrying a
    payment in that mode — plus still-payable receipts with nothing
    recorded yet, so the till's bulk cash confirm can find them."""

    def setUp(self):
        self.branch = Branch.objects.create(
            name="Main", location="Town", email="m@x.com", password="x"
        )
        self.client = APIClient()
        self.client.credentials(
            HTTP_AUTHORIZATION=f"Bearer {branch_token(self.branch)}"
        )
        self.cash_sale = Sale.objects.create(
            branch=self.branch, kind=Sale.Kind.SALE, total="100"
        )
        SalePayment.objects.create(
            sale=self.cash_sale, mode="CASH", amount="100"
        )
        self.mpesa_sale = Sale.objects.create(
            branch=self.branch, kind=Sale.Kind.SALE, total="80"
        )
        SalePayment.objects.create(
            sale=self.mpesa_sale, mode="MPESA", amount="80"
        )
        self.unpaid = Sale.objects.create(
            branch=self.branch, kind=Sale.Kind.SALE, total="50"
        )
        self.gift = Sale.objects.create(
            branch=self.branch, kind=Sale.Kind.GIFT, total="30"
        )
        self.cancelled = Sale.objects.create(
            branch=self.branch,
            kind=Sale.Kind.SALE,
            total="20",
            cancelled_at=timezone.now(),
        )

    def ids(self, **params):
        qs = "&".join(f"{k}={v}" for k, v in params.items())
        r = self.client.get(
            f"/api/branches/{self.branch.pk}/sales/{'?' + qs if qs else ''}"
        )
        self.assertEqual(r.status_code, 200)
        return {row["id"] for row in r.json()}

    def test_no_filter_returns_everything(self):
        ids = self.ids()
        self.assertEqual(
            ids,
            {
                self.cash_sale.pk,
                self.mpesa_sale.pk,
                self.unpaid.pk,
                self.gift.pk,
                self.cancelled.pk,
            },
        )

    def test_cash_filter(self):
        ids = self.ids(mode="CASH")
        self.assertIn(self.cash_sale.pk, ids)
        self.assertIn(self.unpaid.pk, ids)
        self.assertNotIn(self.mpesa_sale.pk, ids)
        self.assertNotIn(self.gift.pk, ids)
        self.assertNotIn(self.cancelled.pk, ids)

    def test_mpesa_filter_keeps_unpaid(self):
        ids = self.ids(mode="MPESA")
        self.assertIn(self.mpesa_sale.pk, ids)
        # Unpaid payable receipts list under every mode — the pick is
        # the "confirm as" method for their still-undecided payment.
        self.assertIn(self.unpaid.pk, ids)
        self.assertNotIn(self.cash_sale.pk, ids)
        self.assertNotIn(self.gift.pk, ids)

    def test_partial_paid_receipt_keeps_its_recorded_mode(self):
        partial = Sale.objects.create(
            branch=self.branch, kind=Sale.Kind.CREDIT, total="200"
        )
        SalePayment.objects.create(
            sale=partial, mode="MPESA_TILL", amount="50"
        )
        self.assertIn(partial.pk, self.ids(mode="MPESA_TILL"))
        # Its remaining balance isn't re-listed under other modes — a
        # mixed-method receipt stays one-at-a-time by design.
        self.assertNotIn(partial.pk, self.ids(mode="CASH"))
