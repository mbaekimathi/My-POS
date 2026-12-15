from django.test import TestCase
from rest_framework_simplejwt.tokens import RefreshToken

from accounts.models import User
from .models import (
    ItemCategory,
    Section,
    StockMovement,
    StoreItem,
    Supplier,
)


class PayDeliveriesTest(TestCase):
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
        self.sup = Supplier.objects.create(name="SUP", contact="c")
        cat = ItemCategory.objects.create(section=Section.COUNTER, name="C")
        self.item = StoreItem.objects.create(
            name="I",
            section=Section.COUNTER,
            category=cat,
            unit_of_measure="PCS",
            track_stock=True,
            stock_qty=0,
        )
        self.m1 = StockMovement.objects.create(
            item=self.item, kind="STOCK_IN", qty=2, buying_price=10,
            supplier=self.sup, paid=False,
        )
        self.m2 = StockMovement.objects.create(
            item=self.item, kind="STOCK_IN", qty=3, buying_price=5,
            supplier=self.sup, paid=False,
        )
        self.m3 = StockMovement.objects.create(
            item=self.item, kind="STOCK_IN", qty=1, buying_price=1,
            supplier=self.sup, paid=True,
        )
        tok = str(RefreshToken.for_user(self.user).access_token)
        self.client.defaults["HTTP_AUTHORIZATION"] = f"Bearer {tok}"

    def pay(self, ids, code="123456"):
        return self.client.post(
            "/api/stock-movements/pay/",
            {"code": code, "ids": ids},
            content_type="application/json",
        )

    def test_bulk_pay(self):
        r = self.pay([self.m1.id, self.m2.id])
        assert r.status_code == 200, r.content
        self.m1.refresh_from_db()
        self.m2.refresh_from_db()
        self.m3.refresh_from_db()
        assert self.m1.paid is True and self.m1.edited_by_id == self.user.id
        assert self.m1.edited_at is not None
        assert self.m2.paid is True
        # Already-paid deliveries are untouched (no edit stamp).
        assert self.m3.paid is True and self.m3.edited_by_id is None
        assert all(m["paid"] for m in r.json())

    def test_bad_code(self):
        assert self.pay([self.m1.id], code="999999").status_code == 400
        self.m1.refresh_from_db()
        assert self.m1.paid is False

    def test_no_supplier(self):
        m = StockMovement.objects.create(
            item=self.item, kind="STOCK_IN", qty=1, paid=False
        )
        assert self.pay([m.id]).status_code == 400

    def test_empty(self):
        assert self.pay([]).status_code == 400

    def test_missing_id(self):
        assert self.pay([self.m1.id, 999999]).status_code == 400
        self.m1.refresh_from_db()
        assert self.m1.paid is False
