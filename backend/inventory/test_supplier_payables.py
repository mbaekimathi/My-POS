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


class SupplierPayablesAllocationsTest(TestCase):
    """/api/supplier-payables/ `allocations` — per-delivery FIFO share of
    issued stock drawn from unpaid supplier deliveries."""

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
        cat = ItemCategory.objects.create(section=Section.SHELF, name="C")
        self.item = StoreItem.objects.create(
            name="I",
            section=Section.SHELF,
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

    def get(self, query=""):
        r = self.client.get(f"/api/supplier-payables/{query}")
        assert r.status_code == 200, r.content
        return r.json()

    def test_allocations_fifo(self):
        StockMovement.objects.create(
            item=self.item, kind="STOCK_OUT", qty=4, reason="shelf"
        )
        data = self.get()
        allocs = data["allocations"]
        # 4 out: drains m1 fully (2 @ 10) then 2 of m2 (2 @ 5).
        assert allocs[str(self.m1.id)] == {"qty": 2, "cost": 20}
        assert allocs[str(self.m2.id)] == {"qty": 2, "cost": 10}
        assert str(self.m3.id) not in allocs  # paid deliveries never owe
        sup = data["suppliers"][str(self.sup.id)]
        assert float(sup["payable"]) == 30
        assert float(sup["balance"]) == 35  # 2*10 + 3*5 unpaid
        items = data["items"][str(self.item.id)]
        assert float(items["suppliers"][str(self.sup.id)]) == 30

    def test_allocations_accumulate_across_outflows(self):
        StockMovement.objects.create(
            item=self.item, kind="STOCK_OUT", qty=4, reason="a"
        )
        StockMovement.objects.create(
            item=self.item, kind="STOCK_OUT", qty=1, reason="b"
        )
        allocs = self.get()["allocations"]
        assert allocs[str(self.m1.id)] == {"qty": 2, "cost": 20}
        assert allocs[str(self.m2.id)] == {"qty": 3, "cost": 15}

    def test_section_filter(self):
        StockMovement.objects.create(
            item=self.item, kind="STOCK_OUT", qty=4, reason="a"
        )
        data = self.get("?section=COUNTER")
        assert data["allocations"] == {}
        assert data["suppliers"] == {}
