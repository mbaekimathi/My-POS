import json
from decimal import Decimal

from django.test import TestCase
from django.test.client import BOUNDARY, encode_multipart
from rest_framework_simplejwt.tokens import RefreshToken

from accounts.models import User
from branches.models import Branch
from .models import ItemCategory, Section, StoreItem


class BranchSettingsTest(TestCase):
    """Main-store item form's per-branch price / low-stock grid: the
    submitted `branch_settings` JSON is pushed onto each branch's own
    copy of the item (matched by name+section, created when missing)."""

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
        self.b1 = Branch.objects.create(
            name="A BRANCH", location="x", email="a@x.com", password="p"
        )
        self.b2 = Branch.objects.create(
            name="B BRANCH", location="y", email="b@x.com", password="p"
        )
        ItemCategory.objects.create(section=Section.COUNTER, name="C")
        tok = str(RefreshToken.for_user(self.user).access_token)
        self.client.defaults["HTTP_AUTHORIZATION"] = f"Bearer {tok}"

    def post(self, data):
        return self.client.post("/api/items/?branch=main", data)

    def patch(self, pk, data):
        # PATCH isn't multipart-encoded by the test client on its own.
        return self.client.patch(
            f"/api/items/{pk}/?branch=main",
            encode_multipart(BOUNDARY, data),
            content_type=f"multipart/form-data; boundary={BOUNDARY}",
        )

    def copy(self, branch, name="ITEM X"):
        return StoreItem.objects.filter(
            branch=branch, section=Section.COUNTER, name__iexact=name
        ).first()

    def base(self, **extra):
        data = {
            "section": "COUNTER",
            "category_name": "C",
            "name": "ITEM X",
            "unit_of_measure": "PCS",
            "for_sale": "true",
            "min_selling_price": "100",
            "track_stock": "true",
            "low_stock_alert": "true",
            "low_stock_level": "5",
        }
        data.update(extra)
        return data

    def test_create_applies_per_branch_values(self):
        r = self.post(
            self.base(
                branch_settings=json.dumps(
                    [
                        {"branch": self.b1.pk, "price": "150",
                         "low_stock_level": "3"},
                        {"branch": self.b2.pk, "price": "200"},
                    ]
                )
            )
        )
        assert r.status_code == 201, r.content

        c1 = self.copy(self.b1)
        assert c1.min_selling_price == Decimal("150.00")
        assert c1.for_sale is True
        assert c1.low_stock_alert is True
        assert c1.low_stock_level == Decimal("3")

        c2 = self.copy(self.b2)
        assert c2.min_selling_price == Decimal("200.00")
        # No level submitted — the clone keeps the source item's.
        assert c2.low_stock_level == Decimal("5")

    def test_update_patches_copies_and_follows_rename(self):
        main = StoreItem.objects.create(
            section=Section.COUNTER,
            category=ItemCategory.objects.get(),
            name="ITEM X",
            unit_of_measure="PCS",
            for_sale=True,
            min_selling_price=Decimal("100"),
            track_stock=True,
            stock_qty=0,
        )
        # A branch that already carries the item and one that doesn't.
        StoreItem.objects.create(
            branch=self.b1,
            section=Section.COUNTER,
            category=ItemCategory.objects.create(
                branch=self.b1, section=Section.COUNTER, name="C"
            ),
            name="ITEM X",
            unit_of_measure="PCS",
            for_sale=True,
            min_selling_price=Decimal("120"),
            track_stock=True,
            stock_qty=0,
        )
        r = self.patch(
            main.pk,
            self.base(
                name="ITEM Y",
                code="123456",
                branch_settings=json.dumps(
                    [
                        {"branch": self.b1.pk, "price": "175"},
                        {"branch": self.b2.pk, "price": "180"},
                    ]
                ),
            ),
        )
        assert r.status_code == 200, r.content
        # The old-name copy is renamed, not duplicated.
        assert self.copy(self.b1, "ITEM X") is None
        c1 = self.copy(self.b1, "ITEM Y")
        assert c1.min_selling_price == Decimal("175.00")
        # A missing copy is created with the submitted price.
        c2 = self.copy(self.b2, "ITEM Y")
        assert c2.min_selling_price == Decimal("180.00")

    def test_branch_settings_need_the_code_on_update(self):
        main = StoreItem.objects.create(
            section=Section.COUNTER,
            category=ItemCategory.objects.get(),
            name="ITEM X",
            unit_of_measure="PCS",
            for_sale=True,
            min_selling_price=Decimal("100"),
        )
        r = self.patch(
            main.pk,
            self.base(
                branch_settings=json.dumps(
                    [{"branch": self.b1.pk, "price": "150"}]
                )
            ),
        )
        assert r.status_code == 400
        assert "code" in r.json()
        assert self.copy(self.b1) is None

    def test_branch_settings_endpoint_reports_copies(self):
        main = StoreItem.objects.create(
            section=Section.COUNTER,
            category=ItemCategory.objects.get(),
            name="ITEM X",
            unit_of_measure="PCS",
            for_sale=True,
            min_selling_price=Decimal("100"),
        )
        StoreItem.objects.create(
            branch=self.b1,
            section=Section.COUNTER,
            category=ItemCategory.objects.create(
                branch=self.b1, section=Section.COUNTER, name="C"
            ),
            name="ITEM X",
            unit_of_measure="PCS",
            for_sale=True,
            min_selling_price=Decimal("130"),
            low_stock_alert=True,
            low_stock_level=Decimal("4"),
        )
        r = self.client.get(f"/api/items/{main.pk}/branch-settings/")
        assert r.status_code == 200, r.content
        rows = {row["branch"]: row for row in r.json()["branches"]}
        assert set(rows) == {self.b1.pk, self.b2.pk}
        assert rows[self.b1.pk]["has_item"] is True
        assert rows[self.b1.pk]["price"] == "130.00"
        assert rows[self.b1.pk]["low_stock_level"] == "4.000000"
        assert rows[self.b2.pk]["has_item"] is False
        assert rows[self.b2.pk]["price"] is None

    def test_branch_item_rejected(self):
        cat = ItemCategory.objects.create(
            branch=self.b1, section=Section.COUNTER, name="C"
        )
        branch_item = StoreItem.objects.create(
            branch=self.b1,
            section=Section.COUNTER,
            category=cat,
            name="ITEM X",
            unit_of_measure="PCS",
        )
        r = self.client.get(
            f"/api/items/{branch_item.pk}/branch-settings/"
        )
        assert r.status_code == 400
