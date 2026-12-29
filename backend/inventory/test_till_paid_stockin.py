from decimal import Decimal

from django.test import TestCase
from rest_framework_simplejwt.tokens import RefreshToken

from accounts.models import User
from branches.models import Expense, TillSession
from .models import (
    ItemCategory,
    Section,
    StockMovement,
    StoreItem,
)


class TillPaidStockInTest(TestCase):
    """A supplier delivery paid from the till records the payment mode
    on the movements and writes the Expense that takes the money out of
    the open till."""

    def setUp(self):
        self.user = User.objects.create_user(
            login_code="123456",
            password="x",
            role="ADMIN",
            status="APPROVED",
            first_name="T",
            last_name="U",
            email="t@x.com",
        )
        cat = ItemCategory.objects.create(section=Section.COUNTER, name="C")
        self.item = StoreItem.objects.create(
            name="SUGAR",
            section=Section.COUNTER,
            category=cat,
            unit_of_measure="KG",
            track_stock=True,
            stock_qty=0,
        )
        tok = str(RefreshToken.for_user(self.user).access_token)
        self.client.defaults["HTTP_AUTHORIZATION"] = f"Bearer {tok}"

    def post(self, **body):
        payload = {
            "kind": "STOCK_IN",
            "lines": [
                {
                    "item": self.item.id,
                    "qty": "2",
                    "buying_price": "50",
                }
            ],
            "supplier": {"name": "SUP", "contact": ""},
            **body,
        }
        return self.client.post(
            "/api/stock-movements/",
            payload,
            content_type="application/json",
        )

    def test_till_paid_creates_expense(self):
        TillSession.objects.create(branch=None, floats={"CASH": "1000"})
        r = self.post(
            paid=True, payment_mode="CASH", paid_from_till=True
        )
        assert r.status_code == 201, r.content
        row = r.json()[0]
        assert row["paid"] is True
        assert row["paid_from_till"] is True
        assert row["payment_mode"] == "CASH"
        # No explicit amount — the batch's purchase value (2 x 50).
        assert Decimal(str(row["payment_amount"])) == Decimal("100")
        exp = Expense.objects.get(pk=row["expense"])
        assert exp.branch_id is None  # main store → general till
        assert exp.mode == "CASH"
        assert exp.amount == Decimal("100")
        assert exp.supplier.name == "SUP"
        mv = StockMovement.objects.get(pk=row["id"])
        assert mv.expense_id == exp.id
        assert mv.paid_from_till is True

    def test_till_flow_reports_stock_purchase(self):
        from branches.views import _session_flow

        till = TillSession.objects.create(
            branch=None, floats={"CASH": "1000"}
        )
        r = self.post(
            paid=True, payment_mode="CASH", paid_from_till=True
        )
        assert r.status_code == 201, r.content
        rows, tx, info, start, lists = _session_flow(till)
        # The purchase leaves under its own Money out row, deducted
        # from the CASH channel — not lumped into Expenses paid.
        assert rows["stock_purchases"]["CASH"] == Decimal("100")
        assert rows["expenses"]["CASH"] == 0
        assert rows["revenue"]["CASH"] == Decimal("-100")
        assert rows["expected"]["CASH"] == Decimal("900")
        purchases = lists["stock_purchases"]
        assert len(purchases) == 1
        row = purchases[0]
        assert row["supplier"] == "SUP"
        assert row["mode"] == "CASH"
        assert Decimal(str(row["amount"])) == Decimal("100")
        assert row["items"][0]["name"] == "SUGAR"
        assert Decimal(str(row["items"][0]["qty"])) == Decimal("2")

    def test_external_purchase_stays_out_of_till_flow(self):
        from branches.views import _session_flow

        till = TillSession.objects.create(
            branch=None, floats={"CASH": "1000"}
        )
        r = self.post(paid=True, payment_mode="MPESA")
        assert r.status_code == 201, r.content
        rows, tx, info, start, lists = _session_flow(till)
        assert rows["stock_purchases"]["MPESA"] == 0
        assert rows["expected"]["CASH"] == Decimal("1000")
        assert lists["stock_purchases"] == []

    def test_custom_amount(self):
        TillSession.objects.create(branch=None)
        r = self.post(
            paid=True,
            payment_mode="MPESA",
            paid_from_till=True,
            payment_amount="80.00",
        )
        assert r.status_code == 201, r.content
        exp = Expense.objects.get()
        assert exp.amount == Decimal("80.00")
        assert exp.mode == "MPESA"

    def test_till_closed_rejected(self):
        r = self.post(
            paid=True, payment_mode="CASH", paid_from_till=True
        )
        assert r.status_code == 400, r.content
        assert StockMovement.objects.count() == 0
        assert Expense.objects.count() == 0
        self.item.refresh_from_db()
        assert self.item.stock_qty == 0

    def test_paid_requires_mode(self):
        TillSession.objects.create(branch=None)
        r = self.post(paid=True, paid_from_till=True)
        assert r.status_code == 400
        # The mode is only required for till money — a supplier paid
        # outside the till needs none (it's shared out via WhatsApp).
        r = self.post(paid=True)
        assert r.status_code == 201, r.content
        assert StockMovement.objects.count() == 1

    def test_external_payment_no_expense(self):
        r = self.post(paid=True, payment_mode="MPESA")
        assert r.status_code == 201, r.content
        row = r.json()[0]
        assert row["paid_from_till"] is False
        assert row["payment_mode"] == "MPESA"
        assert row["expense"] is None
        assert Expense.objects.count() == 0

    def test_pending_needs_no_mode(self):
        r = self.post(paid=False)
        assert r.status_code == 201, r.content
        row = r.json()[0]
        assert row["paid"] is False
        assert row["payment_mode"] is None
        assert Expense.objects.count() == 0

    def test_unpaid_cant_be_reverted_when_till_paid(self):
        TillSession.objects.create(branch=None)
        r = self.post(
            paid=True, payment_mode="CASH", paid_from_till=True
        )
        assert r.status_code == 201, r.content
        mv_id = r.json()[0]["id"]
        r = self.client.patch(
            f"/api/stock-movements/{mv_id}/",
            {"code": "123456", "paid": False},
            content_type="application/json",
        )
        assert r.status_code == 400
        mv = StockMovement.objects.get(pk=mv_id)
        assert mv.paid is True
