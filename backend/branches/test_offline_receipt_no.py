import uuid
from decimal import Decimal

from django.test import TestCase
from django.utils import timezone
from rest_framework.test import APIClient

from accounts.models import User
from inventory.models import (
    ItemCategory,
    Section,
    StockMovement,
    StoreItem,
)

from .models import Branch, Sale
from .views import branch_token


class OfflineReceiptNumberTest(TestCase):
    """A receipt printed while offline keeps its number after sync —
    the OFF-… slip a customer holds is stored on the sale and shows in
    brackets after the generated number, replays never duplicate it,
    and it is findable by search."""

    OFF_NO = "OFF-K7Q2-0003"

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

    def payload(self, **overrides):
        body = {
            "kind": "SALE",
            "code": "123456",
            "lines": [{"item": self.item.pk, "qty": "2", "serials": []}],
        }
        body.update(overrides)
        return body

    def post(self, body):
        return self.till.post(
            f"/api/branches/{self.branch.pk}/sales/", body, format="json"
        )

    def test_offline_replay_keeps_the_printed_number(self):
        r = self.post(
            self.payload(
                client_ref=str(uuid.uuid4()),
                offline=True,
                offline_receipt_no=self.OFF_NO,
            )
        )
        self.assertEqual(r.status_code, 201, r.data)
        self.assertRegex(r.data["receipt_no"], r"^SALE-\d{5}$")
        self.assertEqual(r.data["offline_receipt_no"], self.OFF_NO)
        self.assertEqual(
            r.data["receipt_no"],
            f"SALE-{r.data['id']:05d}",
        )
        sale = Sale.objects.get()
        self.assertEqual(sale.offline_receipt_no, self.OFF_NO)
        self.assertEqual(
            sale.receipt_label, f"{sale.receipt_no} ({self.OFF_NO})"
        )
        self.assertIsNotNone(sale.synced_at)

    def test_replay_is_idempotent(self):
        ref = str(uuid.uuid4())
        body = self.payload(
            client_ref=ref,
            offline=True,
            offline_receipt_no=self.OFF_NO,
        )
        first = self.post(body)
        second = self.post(body)
        self.assertEqual(first.status_code, 201, first.data)
        self.assertEqual(second.status_code, 201, second.data)
        self.assertEqual(first.data["id"], second.data["id"])
        self.assertEqual(Sale.objects.count(), 1)

    def test_printed_number_backfills_a_timed_out_live_sale(self):
        # The live POST landed but the till timed out, queued the sale
        # and printed an OFF slip — the replay folds into the recorded
        # sale and stamps the printed number on it.
        ref = str(uuid.uuid4())
        live = self.post(self.payload(client_ref=ref))
        self.assertEqual(live.status_code, 201, live.data)
        self.assertRegex(live.data["receipt_no"], r"^SALE-\d{5}$")

        replay = self.post(
            self.payload(
                client_ref=ref,
                offline=True,
                offline_receipt_no=self.OFF_NO,
            )
        )
        self.assertEqual(replay.status_code, 201, replay.data)
        self.assertEqual(replay.data["id"], live.data["id"])
        self.assertEqual(
            replay.data["receipt_no"], live.data["receipt_no"]
        )
        self.assertEqual(replay.data["offline_receipt_no"], self.OFF_NO)
        sale = Sale.objects.get()
        self.assertEqual(sale.offline_receipt_no, self.OFF_NO)
        self.assertEqual(Sale.objects.count(), 1)

    def test_replay_merges_even_when_the_world_moved(self):
        # The live POST landed and the till queued a copy — by the time
        # the replay runs the signing code no longer resolves (the
        # employee was deactivated / codes rotated). The sale exists,
        # so the replay must still merge rather than park the queued
        # copy as a duplicate row.
        ref = str(uuid.uuid4())
        live = self.post(self.payload(client_ref=ref))
        self.assertEqual(live.status_code, 201, live.data)

        self.staff.login_code = "654321"
        self.staff.save(update_fields=["login_code"])

        replay = self.post(
            self.payload(
                client_ref=ref,
                offline=True,
                offline_receipt_no=self.OFF_NO,
            )
        )
        self.assertEqual(replay.status_code, 201, replay.data)
        self.assertEqual(replay.data["id"], live.data["id"])
        self.assertEqual(replay.data["offline_receipt_no"], self.OFF_NO)
        self.assertEqual(Sale.objects.count(), 1)

    def test_live_sale_cannot_set_an_offline_number(self):
        r = self.post(
            self.payload(
                client_ref=str(uuid.uuid4()),
                offline_receipt_no=self.OFF_NO,
            )
        )
        self.assertEqual(r.status_code, 201, r.data)
        self.assertRegex(r.data["receipt_no"], r"^SALE-\d{5}$")
        self.assertIsNone(Sale.objects.get().offline_receipt_no)

    def test_staff_search_finds_the_printed_number(self):
        ref = str(uuid.uuid4())
        self.post(
            self.payload(
                client_ref=ref,
                offline=True,
                offline_receipt_no=self.OFF_NO,
            )
        )
        other = Sale.objects.create(
            branch=self.branch, kind=Sale.Kind.SALE, total="10"
        )

        staff = APIClient()
        staff.force_authenticate(self.staff)
        r = staff.get("/api/receipts/", {"q": self.OFF_NO})
        self.assertEqual(r.status_code, 200, r.data)
        nums = {row["offline_receipt_no"] for row in r.data}
        self.assertIn(self.OFF_NO, nums)
        self.assertNotIn(other.pk, {row["id"] for row in r.data})

        # An OFF-… query must not fall through to pk digits — searching
        # the other sale's pk as an OFF number returns nothing.
        r = staff.get(
            "/api/receipts/", {"q": f"OFF-{other.pk:04d}"}
        )
        self.assertEqual(r.status_code, 200, r.data)
        self.assertNotIn(
            other.pk, {row["id"] for row in r.data}
        )

    def test_offline_numbers_report_backfills_old_syncs(self):
        # Simulates a pre-upgrade sync: the sale exists via client_ref
        # but has no offline_receipt_no stored.
        ref = str(uuid.uuid4())
        r = self.post(self.payload(client_ref=ref, offline=True))
        self.assertEqual(r.status_code, 201, r.data)
        sale = Sale.objects.get()
        self.assertIsNone(sale.offline_receipt_no)

        url = f"/api/branches/{self.branch.pk}/sales/offline-numbers/"
        r = self.till.post(
            url,
            {
                "mappings": [
                    {"client_ref": ref, "receipt_no": "OFF-0003"},
                    # Never rename a receipt to a live-looking number.
                    {"client_ref": ref, "receipt_no": "SALE-9999"},
                    # Unknown sale — ignored.
                    {
                        "client_ref": str(uuid.uuid4()),
                        "receipt_no": "OFF-0004",
                    },
                    # Malformed row — skipped, not fatal.
                    {"client_ref": "junk"},
                ]
            },
            format="json",
        )
        self.assertEqual(r.status_code, 200, r.data)
        self.assertEqual(r.data["updated"], [ref])
        sale.refresh_from_db()
        self.assertEqual(sale.offline_receipt_no, "OFF-0003")
        self.assertEqual(sale.receipt_no, f"SALE-{sale.pk:05d}")

        # A second report doesn't rename — the number is already kept.
        r = self.till.post(
            url,
            {
                "mappings": [
                    {"client_ref": ref, "receipt_no": "OFF-7777"}
                ]
            },
            format="json",
        )
        self.assertEqual(r.data["updated"], [])
        sale.refresh_from_db()
        self.assertEqual(sale.offline_receipt_no, "OFF-0003")

    def _cancel(self, sale_id):
        staff = APIClient()
        staff.force_authenticate(self.staff)
        return staff.post(f"/api/receipts/{sale_id}/cancel/")

    def test_cancel_restores_stock_and_returns_the_payment(self):
        r = self.post(
            self.payload(
                client_ref=str(uuid.uuid4()),
                payments=[{"mode": "CASH", "amount": "100"}],
            )
        )
        self.assertEqual(r.status_code, 201, r.data)
        sale_id = r.data["id"]
        self.item.refresh_from_db()
        self.assertEqual(self.item.stock_qty, Decimal("98"))

        r = self._cancel(sale_id)
        self.assertEqual(r.status_code, 200, r.data)
        self.item.refresh_from_db()
        self.assertEqual(self.item.stock_qty, Decimal("100"))
        self.assertTrue(
            StockMovement.objects.filter(
                item=self.item,
                kind=StockMovement.Kind.STOCK_IN,
                reason=f"CANCELLED {r.data['receipt_no']}",
            ).exists()
        )
        self.assertTrue(Sale.objects.get().is_cancelled)

        # The paid money counts as a return — paid back out of the
        # till on the cancellation day.
        staff = APIClient()
        staff.force_authenticate(self.staff)
        day = timezone.localdate().isoformat()
        rep = staff.get(f"/api/reports/daily/{day}/")
        self.assertEqual(rep.status_code, 200, rep.data)
        self.assertEqual(
            Decimal(str(rep.data["rows"]["returns"]["CASH"])),
            Decimal("100"),
        )
        self.assertEqual(
            Decimal(str(rep.data["rows"]["expected"]["CASH"])),
            Decimal("0"),
        )

    def test_cancel_restores_a_backfilled_receipt(self):
        # Live POST landed under the generated number, the replay
        # backfilled the OFF-… number — cancelling must still find the
        # stock-out movements written under the old number.
        ref = str(uuid.uuid4())
        live = self.post(self.payload(client_ref=ref))
        self.assertEqual(live.status_code, 201, live.data)
        sale_id = live.data["id"]
        self.post(
            self.payload(
                client_ref=ref,
                offline=True,
                offline_receipt_no=self.OFF_NO,
            )
        )
        self.assertEqual(
            StockMovement.objects.get(
                item=self.item, kind=StockMovement.Kind.STOCK_OUT
            ).reason,
            f"POS SALE SALE-{sale_id:05d}",
        )

        r = self._cancel(sale_id)
        self.assertEqual(r.status_code, 200, r.data)
        self.item.refresh_from_db()
        self.assertEqual(self.item.stock_qty, Decimal("100"))

    def test_cancel_restores_an_offline_synced_sale(self):
        r = self.post(
            self.payload(
                client_ref=str(uuid.uuid4()),
                offline=True,
                offline_receipt_no=self.OFF_NO,
            )
        )
        self.assertEqual(r.status_code, 201, r.data)
        self.item.refresh_from_db()
        self.assertEqual(self.item.stock_qty, Decimal("98"))

        r = self._cancel(r.data["id"])
        self.assertEqual(r.status_code, 200, r.data)
        self.item.refresh_from_db()
        self.assertEqual(self.item.stock_qty, Decimal("100"))

    def test_branch_search_finds_the_printed_number(self):
        self.post(
            self.payload(
                client_ref=str(uuid.uuid4()),
                offline=True,
                offline_receipt_no=self.OFF_NO,
            )
        )
        r = self.till.get(
            f"/api/branches/{self.branch.pk}/sales/",
            {"q": self.OFF_NO},
        )
        self.assertEqual(r.status_code, 200, r.data)
        nums = {row["offline_receipt_no"] for row in r.data}
        self.assertIn(self.OFF_NO, nums)
