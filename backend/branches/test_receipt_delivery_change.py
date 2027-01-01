from django.test import TestCase
from django.utils import timezone
from rest_framework.test import APIClient

from accounts.models import User

from .models import Branch, Delivery, Sale


class ReceiptDeliveryChangeTest(TestCase):
    """POST /api/receipts/<id>/delivery/ — the receipt detail modal's
    authorised delivery toggle (attach / update / remove)."""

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
        self.rider = User.objects.create_user(
            login_code="000003",
            password="pass",
            first_name="Ri",
            last_name="Der",
            email="r@x.com",
            role=User.Role.BRANCH_RIDER,
            status=User.Status.APPROVED,
        )
        self.rider.branches.add(self.branch)
        self.client = APIClient()
        self.client.force_authenticate(self.user)
        self.sale = Sale.objects.create(
            branch=self.branch, kind=Sale.Kind.SALE, total="100"
        )

    def post(self, delivery, code="000002", sale=None):
        return self.client.post(
            f"/api/receipts/{(sale or self.sale).pk}/delivery/",
            {"delivery": delivery, "code": code},
            format="json",
        )

    def dispatch(self, **over):
        return {
            "address": "CBD, Nairobi",
            "lat": "-1.292100",
            "lng": "36.821900",
            "place_id": "plc1",
            "note": "Gate 2",
            **over,
        }

    def make_delivery(self, status=Delivery.Status.OPEN, **over):
        return Delivery.objects.create(
            sale=self.sale,
            branch=self.branch,
            status=status,
            address="Old address",
            **over,
        )

    # ---------- attach ----------

    def test_attach_dispatches_run(self):
        r = self.post(self.dispatch())
        self.assertEqual(r.status_code, 200)
        d = self.sale.delivery
        # Dispatching starts the run on the spot — a rider-less one
        # stays claimable (EN_ROUTE, rider null, clock already on).
        self.assertEqual(d.status, Delivery.Status.EN_ROUTE)
        self.assertIsNone(d.rider)
        self.assertIsNotNone(d.started_at)
        self.assertIsNone(d.accepted_at)
        self.assertEqual(d.address, "CBD, Nairobi")
        self.assertEqual(d.note, "Gate 2")
        self.assertEqual(d.created_by, self.approver)
        self.assertEqual(r.data["delivery"]["status"], "EN_ROUTE")

    def test_attach_with_rider_dispatches(self):
        r = self.post(self.dispatch(rider=self.rider.pk))
        self.assertEqual(r.status_code, 200)
        d = self.sale.delivery
        self.assertEqual(d.status, Delivery.Status.EN_ROUTE)
        self.assertEqual(d.rider, self.rider)
        self.assertIsNotNone(d.accepted_at)
        self.assertEqual(r.data["delivery"]["rider"], self.rider.pk)

    def test_attach_foreign_rider_rejected(self):
        other_branch = Branch.objects.create(
            name="Other", location="Town", email="o@x.com", password="x"
        )
        rider = User.objects.create_user(
            login_code="000004",
            password="pass",
            first_name="Out",
            last_name="Sider",
            email="os@x.com",
            role=User.Role.BRANCH_RIDER,
            status=User.Status.APPROVED,
        )
        rider.branches.add(other_branch)
        r = self.post(self.dispatch(rider=rider.pk))
        self.assertEqual(r.status_code, 400)
        self.assertFalse(Delivery.objects.filter(sale=self.sale).exists())

    def test_attach_rejected_when_delivery_disabled(self):
        self.branch.pos_settings = {"delivery": {"enabled": False}}
        self.branch.save(update_fields=["pos_settings"])
        r = self.post(self.dispatch())
        self.assertEqual(r.status_code, 400)
        self.assertFalse(Delivery.objects.filter(sale=self.sale).exists())

    # ---------- update ----------

    def test_update_pending_ticket(self):
        self.make_delivery()
        r = self.post(self.dispatch(rider=self.rider.pk))
        self.assertEqual(r.status_code, 200)
        self.sale.refresh_from_db()  # drop the cached delivery relation
        d = self.sale.delivery
        self.assertEqual(d.address, "CBD, Nairobi")
        # Naming the carrier dispatches the run — no rider click.
        self.assertEqual(d.status, Delivery.Status.EN_ROUTE)
        self.assertIsNotNone(d.started_at)
        self.assertEqual(d.rider, self.rider)

    def test_update_unclaimed_en_route(self):
        self.make_delivery(
            status=Delivery.Status.EN_ROUTE,
            started_at=timezone.now(),
        )
        r = self.post(self.dispatch())
        self.assertEqual(r.status_code, 200)
        self.sale.refresh_from_db()
        d = self.sale.delivery
        # A started run nobody carries yet stays editable.
        self.assertEqual(d.status, Delivery.Status.EN_ROUTE)
        self.assertEqual(d.address, "CBD, Nairobi")
        self.assertIsNone(d.rider)

    def test_reassign_back_to_open(self):
        self.make_delivery(
            status=Delivery.Status.ASSIGNED, rider=self.rider
        )
        r = self.post(self.dispatch(rider=None))
        self.assertEqual(r.status_code, 200)
        self.sale.refresh_from_db()
        d = self.sale.delivery
        self.assertEqual(d.status, Delivery.Status.OPEN)
        self.assertIsNone(d.rider)

    def test_update_started_run_rejected(self):
        self.make_delivery(
            status=Delivery.Status.EN_ROUTE, rider=self.rider
        )
        r = self.post(self.dispatch())
        self.assertEqual(r.status_code, 400)
        self.sale.delivery.refresh_from_db()
        self.assertEqual(
            self.sale.delivery.status, Delivery.Status.EN_ROUTE
        )
        self.assertEqual(self.sale.delivery.address, "Old address")

    # ---------- remove ----------

    def test_remove_cancels_ticket(self):
        self.make_delivery(status=Delivery.Status.ASSIGNED)
        r = self.post(None)
        self.assertEqual(r.status_code, 200)
        self.sale.delivery.refresh_from_db()
        self.assertEqual(
            self.sale.delivery.status, Delivery.Status.CANCELLED
        )
        self.assertIsNotNone(self.sale.delivery.cancelled_at)
        self.assertEqual(r.data["delivery"]["status"], "CANCELLED")

    def test_remove_en_route_cancels(self):
        self.make_delivery(status=Delivery.Status.EN_ROUTE)
        r = self.post(None)
        self.assertEqual(r.status_code, 200)
        self.sale.refresh_from_db()
        self.assertEqual(
            self.sale.delivery.status, Delivery.Status.CANCELLED
        )

    def test_remove_delivered_rejected(self):
        self.make_delivery(
            status=Delivery.Status.DELIVERED,
            delivered_at=timezone.now(),
        )
        r = self.post(None)
        self.assertEqual(r.status_code, 400)
        self.assertEqual(
            self.sale.delivery.status, Delivery.Status.DELIVERED
        )

    def test_remove_pending_confirmation_rejected(self):
        self.make_delivery(status=Delivery.Status.PENDING)
        r = self.post(None)
        self.assertEqual(r.status_code, 400)

    def test_remove_without_delivery_is_noop(self):
        r = self.post(None)
        self.assertEqual(r.status_code, 200)
        self.assertIsNone(r.data["delivery"])

    # ---------- re-open ----------

    def test_reopen_cancelled_ticket(self):
        self.make_delivery(status=Delivery.Status.CANCELLED)
        r = self.post(self.dispatch())
        self.assertEqual(r.status_code, 200)
        self.sale.refresh_from_db()
        d = self.sale.delivery
        self.assertEqual(d.status, Delivery.Status.EN_ROUTE)
        self.assertIsNotNone(d.started_at)
        self.assertIsNone(d.cancelled_at)
        self.assertEqual(d.address, "CBD, Nairobi")

    # ---------- guards ----------

    def test_requires_kind_change_permission(self):
        self.approver.can_change_receipt_kind = False
        self.approver.save(update_fields=["can_change_receipt_kind"])
        r = self.post(self.dispatch())
        self.assertEqual(r.status_code, 403)
        self.assertFalse(Delivery.objects.filter(sale=self.sale).exists())

    def test_cancelled_receipt_rejected(self):
        self.sale.cancelled_at = timezone.now()
        self.sale.save(update_fields=["cancelled_at"])
        r = self.post(self.dispatch())
        self.assertEqual(r.status_code, 400)

    def test_quotation_rejected(self):
        quote = Sale.objects.create(
            branch=self.branch, kind=Sale.Kind.QUOTATION, total="100"
        )
        r = self.post(self.dispatch(), sale=quote)
        self.assertEqual(r.status_code, 400)

    def test_invalid_code_rejected(self):
        r = self.post(self.dispatch(), code="999999")
        self.assertEqual(r.status_code, 400)
        self.assertFalse(Delivery.objects.filter(sale=self.sale).exists())

    def test_address_required(self):
        r = self.post(self.dispatch(address="  "))
        self.assertEqual(r.status_code, 400)
