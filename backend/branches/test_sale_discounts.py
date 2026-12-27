import uuid
from decimal import Decimal

from django.test import TestCase
from rest_framework.test import APIClient

from accounts.models import User
from inventory.models import ItemCategory, Section, StoreItem

from .models import Branch, Sale
from .views import branch_token


class SaleDiscountTest(TestCase):
    """Per-line price overrides — the POS `discounts` setting gates
    them server-side, a discount can only lower the selling price, and
    the payment cap follows the discounted total."""

    def setUp(self):
        self.branch = Branch.objects.create(
            name="Main", location="Town", email="m@x.com", password="x"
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
        self.staff = User.objects.create_user(
            login_code="123456",
            password="pass",
            first_name="Till",
            last_name="Op",
            email="t@x.com",
            role=User.Role.ADMIN,
            status=User.Status.APPROVED,
        )
        self.till = APIClient()
        self.till.credentials(
            HTTP_AUTHORIZATION=f"Bearer {branch_token(self.branch)}"
        )

    def enable_discounts(self):
        self.branch.pos_settings = {"pos": {"discounts": True}}
        self.branch.save(update_fields=["pos_settings"])

    def payload(self, **overrides):
        body = {
            "kind": "SALE",
            "code": "123456",
            "client_ref": str(uuid.uuid4()),
            "lines": [
                {"item": self.item.pk, "qty": "2", "serials": []}
            ],
        }
        body.update(overrides)
        return body

    def post(self, body):
        return self.till.post(
            f"/api/branches/{self.branch.pk}/sales/", body, format="json"
        )

    def test_price_override_rejected_when_discounts_off(self):
        body = self.payload()
        body["lines"][0]["price"] = "40"
        r = self.post(body)
        self.assertEqual(r.status_code, 400)
        self.assertIn("discounts", str(r.json()["lines"]).lower())
        self.assertEqual(Sale.objects.count(), 0)

    def test_price_override_applies_when_discounts_on(self):
        self.enable_discounts()
        body = self.payload()
        body["lines"][0]["price"] = "40"
        r = self.post(body)
        self.assertEqual(r.status_code, 201, r.content)
        sale = Sale.objects.get()
        line = sale.lines.get()
        self.assertEqual(line.unit_price, Decimal("40"))
        self.assertEqual(sale.total, Decimal("80.00"))

    def test_price_above_selling_price_rejected(self):
        self.enable_discounts()
        body = self.payload()
        body["lines"][0]["price"] = "60"
        r = self.post(body)
        self.assertEqual(r.status_code, 400)
        self.assertIn("selling price", str(r.json()["lines"]))
        self.assertEqual(Sale.objects.count(), 0)

    def test_no_override_keeps_list_price(self):
        self.enable_discounts()
        r = self.post(self.payload())
        self.assertEqual(r.status_code, 201, r.content)
        self.assertEqual(
            Sale.objects.get().lines.get().unit_price, Decimal("50")
        )

    def test_payment_cap_follows_discounted_total(self):
        self.enable_discounts()
        body = self.payload(
            payments=[{"mode": "CASH", "amount": "90"}]
        )
        body["lines"][0]["price"] = "40"  # discounted total = 80
        r = self.post(body)
        self.assertEqual(r.status_code, 400)
        self.assertIn("80.00", str(r.json()["payments"]))
        body["payments"][0]["amount"] = "80"
        r = self.post(body)
        self.assertEqual(r.status_code, 201, r.content)
