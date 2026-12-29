from decimal import Decimal

from django.test import TestCase
from rest_framework.test import APIClient

from accounts.models import User
from inventory.models import (
    ItemCategory,
    ItemSerial,
    Section,
    StockMovement,
    StoreItem,
)

from .models import Branch, Sale, SalePayment
from .views import branch_token


class PartialCancelTest(TestCase):
    """POST /api/receipts/<id>/cancel/ with an `items` body — a partial
    cancel: the picked units come back, the receipt stays alive shrunk
    to what stayed sold, and over-collected money is refunded."""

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
        self.item2 = StoreItem.objects.create(
            branch=self.branch,
            section=Section.COUNTER,
            category=cat,
            name="Milk",
            unit_of_measure="pcs",
            for_sale=True,
            min_selling_price="80",
            track_stock=True,
            stock_qty="40",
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
        self.staff = APIClient()
        self.staff.force_authenticate(self.admin)
        self.till = APIClient()
        self.till.credentials(
            HTTP_AUTHORIZATION=f"Bearer {branch_token(self.branch)}"
        )

    def sell(self, lines, payments=None):
        body = {"kind": "SALE", "code": "000001", "lines": lines}
        if payments:
            body["payments"] = payments
        r = self.till.post(
            f"/api/branches/{self.branch.pk}/sales/", body, format="json"
        )
        self.assertEqual(r.status_code, 201, r.content)
        return Sale.objects.get(pk=r.data["id"])

    def cancel(self, sale, items=None):
        body = {"items": items} if items is not None else {}
        return self.staff.post(
            f"/api/receipts/{sale.pk}/cancel/", body, format="json"
        )

    # ---------- partial return ----------

    def test_partial_return_shrinks_line_and_refunds(self):
        sale = self.sell(
            [{"item": self.item.pk, "qty": "5", "serials": []}],
            payments=[{"mode": "CASH", "amount": "250"}],
        )
        self.item.refresh_from_db()
        self.assertEqual(self.item.stock_qty, Decimal("95"))
        line = sale.lines.get()

        r = self.cancel(sale, [{"line": line.pk, "qty": "2"}])
        self.assertEqual(r.status_code, 200, r.content)

        sale.refresh_from_db()
        line.refresh_from_db()
        self.item.refresh_from_db()
        # Receipt stays alive, shrunk to the 3 units that stayed sold.
        self.assertFalse(sale.is_cancelled)
        self.assertEqual(line.qty, Decimal("3"))
        self.assertEqual(sale.total, Decimal("150"))
        # The 100 over-collected is refunded as a negative payment.
        self.assertEqual(sale.amount_paid, Decimal("150"))
        self.assertEqual(sale.balance, Decimal("0"))
        refund = sale.payments.get(amount__lt=0)
        self.assertEqual(refund.amount, Decimal("-100"))
        self.assertEqual(refund.mode, "CASH")
        self.assertEqual(refund.created_by, self.admin)
        # The 2 units are back on the shelf with a RETURNED movement.
        self.assertEqual(self.item.stock_qty, Decimal("97"))
        move = StockMovement.objects.get(reason=f"RETURNED {sale.receipt_no}")
        self.assertEqual(move.kind, StockMovement.Kind.STOCK_IN)
        self.assertEqual(move.qty, Decimal("2"))
        self.assertEqual(move.created_by, self.admin)

    def test_returning_one_line_of_two_drops_it(self):
        sale = self.sell(
            [
                {"item": self.item.pk, "qty": "2", "serials": []},
                {"item": self.item2.pk, "qty": "1", "serials": []},
            ]
        )
        bread, milk = sale.lines.order_by("id")
        self.assertEqual(sale.total, Decimal("180"))  # 2×50 + 1×80

        r = self.cancel(sale, [{"line": bread.pk, "qty": "2"}])
        self.assertEqual(r.status_code, 200, r.content)

        sale.refresh_from_db()
        self.assertFalse(sale.is_cancelled)
        self.assertEqual(sale.total, Decimal("80"))
        self.assertEqual(
            list(sale.lines.values_list("item_name", flat=True)), ["Milk"]
        )
        self.item.refresh_from_db()
        self.assertEqual(self.item.stock_qty, Decimal("100"))

    def test_unpaid_receipt_refunds_nothing(self):
        sale = self.sell([{"item": self.item.pk, "qty": "4", "serials": []}])
        line = sale.lines.get()
        r = self.cancel(sale, [{"line": line.pk, "qty": "1"}])
        self.assertEqual(r.status_code, 200, r.content)
        sale.refresh_from_db()
        self.assertFalse(sale.payments.exists())
        self.assertEqual(sale.total, Decimal("150"))

    def test_returning_everything_is_a_full_cancel(self):
        sale = self.sell(
            [{"item": self.item.pk, "qty": "2", "serials": []}],
            payments=[{"mode": "CASH", "amount": "100"}],
        )
        line = sale.lines.get()
        r = self.cancel(sale, [{"line": line.pk, "qty": "2"}])
        self.assertEqual(r.status_code, 200, r.content)
        sale.refresh_from_db()
        self.assertTrue(sale.is_cancelled)
        self.assertEqual(sale.cancelled_by, self.admin)
        # Voided receipts keep their payments — reports read them as
        # returns; no compensating rows are written.
        self.assertFalse(sale.payments.filter(amount__lt=0).exists())
        self.item.refresh_from_db()
        self.assertEqual(self.item.stock_qty, Decimal("100"))

    # ---------- validation ----------

    def test_qty_above_line_qty_rejected(self):
        sale = self.sell([{"item": self.item.pk, "qty": "2", "serials": []}])
        line = sale.lines.get()
        r = self.cancel(sale, [{"line": line.pk, "qty": "5"}])
        self.assertEqual(r.status_code, 400)
        sale.refresh_from_db()
        self.assertEqual(sale.lines.get().qty, Decimal("2"))

    def test_foreign_line_rejected(self):
        sale = self.sell([{"item": self.item.pk, "qty": "2", "serials": []}])
        other = self.sell([{"item": self.item.pk, "qty": "1", "serials": []}])
        r = self.cancel(sale, [{"line": other.lines.get().pk, "qty": "1"}])
        self.assertEqual(r.status_code, 400)

    def test_empty_items_falls_back_to_full_cancel(self):
        sale = self.sell([{"item": self.item.pk, "qty": "2", "serials": []}])
        r = self.cancel(sale, [])
        self.assertEqual(r.status_code, 200, r.content)
        sale.refresh_from_db()
        self.assertTrue(sale.is_cancelled)


class SerialReturnTest(TestCase):
    """Serial-tracked lines return by scanned serial — the serials must
    match what the receipt sold, the scanned count is the qty, and a
    bare cancel is refused while serials remain on the receipt."""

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
            name="Phone",
            unit_of_measure="pcs",
            for_sale=True,
            min_selling_price="500",
            track_stock=True,
            track_serials=True,
            stock_qty="4",
        )
        for sn in ("SN1", "SN2", "SN3", "SN4"):
            ItemSerial.objects.create(item=self.item, serial_number=sn)
        self.admin = User.objects.create_user(
            login_code="000001",
            password="pass",
            first_name="Ad",
            last_name="Min",
            email="a@x.com",
            role=User.Role.ADMIN,
            status=User.Status.APPROVED,
        )
        self.staff = APIClient()
        self.staff.force_authenticate(self.admin)
        self.till = APIClient()
        self.till.credentials(
            HTTP_AUTHORIZATION=f"Bearer {branch_token(self.branch)}"
        )

    def sell(self, serials):
        r = self.till.post(
            f"/api/branches/{self.branch.pk}/sales/",
            {
                "kind": "SALE",
                "code": "000001",
                "lines": [{"item": self.item.pk, "serials": serials}],
            },
            format="json",
        )
        self.assertEqual(r.status_code, 201, r.content)
        return Sale.objects.get(pk=r.data["id"])

    def cancel(self, sale, items=None):
        body = {"items": items} if items is not None else {}
        return self.staff.post(
            f"/api/receipts/{sale.pk}/cancel/", body, format="json"
        )

    def pos_cancel(self, sale, items=None):
        body = {"code": "000001"}
        if items is not None:
            body["items"] = items
        return self.till.post(
            f"/api/branches/{self.branch.pk}/sales/{sale.pk}/cancel/",
            body,
            format="json",
        )

    def test_scanned_serials_return_and_restock(self):
        sale = self.sell(["SN1", "SN2", "SN3"])
        line = sale.lines.get()
        self.assertEqual(line.serials, ["SN1", "SN2", "SN3"])
        self.assertEqual(self.item.serials.count(), 1)  # SN4 stays

        r = self.cancel(
            sale, [{"line": line.pk, "serials": ["SN1", "SN3"]}]
        )
        self.assertEqual(r.status_code, 200, r.content)

        sale.refresh_from_db()
        line.refresh_from_db()
        self.assertFalse(sale.is_cancelled)
        self.assertEqual(line.qty, Decimal("1"))
        self.assertEqual(line.serials, ["SN2"])
        self.assertEqual(sale.total, Decimal("500"))
        # Exactly the scanned serials land back in the pool.
        self.assertEqual(
            set(
                self.item.serials.values_list("serial_number", flat=True)
            ),
            {"SN1", "SN3", "SN4"},
        )
        self.item.refresh_from_db()
        self.assertEqual(self.item.stock_qty, 3)
        move = StockMovement.objects.get(
            reason=f"RETURNED {sale.receipt_no}"
        )
        self.assertEqual(move.qty, Decimal("2"))
        self.assertEqual(set(move.serials), {"SN1", "SN3"})

    def test_serial_line_without_serials_rejected(self):
        sale = self.sell(["SN1", "SN2"])
        line = sale.lines.get()
        r = self.cancel(sale, [{"line": line.pk, "qty": "1"}])
        self.assertEqual(r.status_code, 400)
        sale.refresh_from_db()
        self.assertEqual(sale.lines.get().qty, Decimal("2"))

    def test_serial_not_sold_on_receipt_rejected(self):
        sale = self.sell(["SN1", "SN2"])
        line = sale.lines.get()
        r = self.cancel(
            sale, [{"line": line.pk, "serials": ["SN1", "SN9"]}]
        )
        self.assertEqual(r.status_code, 400)
        self.assertEqual(self.item.serials.count(), 2)

    def test_duplicate_serial_rejected(self):
        sale = self.sell(["SN1", "SN2"])
        line = sale.lines.get()
        r = self.cancel(
            sale, [{"line": line.pk, "serials": ["SN1", "SN1"]}]
        )
        self.assertEqual(r.status_code, 400)

    def test_bare_cancel_rejected_while_serials_held(self):
        sale = self.sell(["SN1"])
        r = self.cancel(sale)
        self.assertEqual(r.status_code, 400)
        sale.refresh_from_db()
        self.assertFalse(sale.is_cancelled)
        r = self.pos_cancel(sale)
        self.assertEqual(r.status_code, 400)
        sale.refresh_from_db()
        self.assertFalse(sale.is_cancelled)

    def test_all_serials_scanned_is_a_full_cancel(self):
        sale = self.sell(["SN1", "SN2"])
        line = sale.lines.get()
        r = self.cancel(
            sale, [{"line": line.pk, "serials": ["SN1", "SN2"]}]
        )
        self.assertEqual(r.status_code, 200, r.content)
        sale.refresh_from_db()
        self.assertTrue(sale.is_cancelled)
        self.assertEqual(self.item.serials.count(), 4)

    def test_pos_partial_serial_return(self):
        sale = self.sell(["SN1", "SN2", "SN3"])
        line = sale.lines.get()
        r = self.pos_cancel(sale, [{"line": line.pk, "serials": ["SN2"]}])
        self.assertEqual(r.status_code, 200, r.content)
        sale.refresh_from_db()
        line.refresh_from_db()
        self.assertFalse(sale.is_cancelled)
        self.assertEqual(line.qty, Decimal("2"))
        self.assertEqual(line.serials, ["SN1", "SN3"])
        self.assertEqual(
            set(
                self.item.serials.values_list("serial_number", flat=True)
            ),
            {"SN2", "SN4"},
        )

    def test_status_change_to_cancelled_blocked_by_serials(self):
        sale = self.sell(["SN1"])
        r = self.staff.post(
            f"/api/receipts/{sale.pk}/status/",
            {"status": "CANCELLED", "code": "000001"},
            format="json",
        )
        self.assertEqual(r.status_code, 400)
        sale.refresh_from_db()
        self.assertFalse(sale.is_cancelled)
