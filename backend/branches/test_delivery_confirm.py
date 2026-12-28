from django.test import TestCase
from rest_framework.test import APIClient

from accounts.models import User

from .models import (
    Branch,
    Delivery,
    Sale,
    SalePayment,
    TillSession,
)


class DeliveryConfirmTest(TestCase):
    """Rider-collected payments wait at PENDING until a branch employee
    confirms the money with their 6-digit code —
    POST /api/deliveries/<id>/deliver/ then .../confirm/."""

    def setUp(self):
        self.branch = Branch.objects.create(
            name="Main", location="Town", email="m@x.com", password="x"
        )
        self.other_branch = Branch.objects.create(
            name="Side", location="Town", email="s@x.com", password="x"
        )
        self.staff = User.objects.create_user(
            login_code="000001",
            password="pass",
            first_name="Br",
            last_name="Manager",
            email="b@x.com",
            role=User.Role.BRANCH_MANAGER,
            status=User.Status.APPROVED,
        )
        self.staff.branches.add(self.branch)
        self.confirmer = User.objects.create_user(
            login_code="000002",
            password="pass",
            first_name="Co",
            last_name="Firmer",
            email="c@x.com",
            role=User.Role.BRANCH_EMPLOYEE,
            status=User.Status.APPROVED,
        )
        self.confirmer.branches.add(self.branch)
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
        self.sale = Sale.objects.create(
            branch=self.branch, kind=Sale.Kind.SALE, total="100"
        )
        self.delivery = Delivery.objects.create(
            sale=self.sale,
            branch=self.branch,
            rider=self.rider,
            status=Delivery.Status.EN_ROUTE,
            address="1 Main St",
        )
        TillSession.objects.create(branch=self.branch)

    def deliver(self, user=None, body=None, delivery=None):
        self.client.force_authenticate(user or self.rider)
        return self.client.post(
            f"/api/deliveries/{(delivery or self.delivery).pk}/deliver/",
            body if body is not None else {"pay_later": True},
            format="json",
        )

    def confirm(self, user=None, code="000002", delivery=None):
        self.client.force_authenticate(user or self.staff)
        return self.client.post(
            f"/api/deliveries/{(delivery or self.delivery).pk}/confirm/",
            {"code": code},
            format="json",
        )

    # ---------- completing the run ----------

    def test_rider_payment_waits_for_confirmation(self):
        r = self.deliver(
            body={"payments": [{"mode": "CASH", "amount": "100"}]}
        )
        self.assertEqual(r.status_code, 200)
        self.delivery.refresh_from_db()
        self.assertEqual(
            self.delivery.status, Delivery.Status.PENDING
        )
        self.assertIsNotNone(self.delivery.delivered_at)
        self.assertEqual(
            self.sale.payments.get().mode, SalePayment.Mode.CASH
        )
        self.assertIsNone(self.delivery.confirmed_by)

    def test_rider_partial_payment_pay_later_waits(self):
        r = self.deliver(
            body={
                "payments": [{"mode": "CASH", "amount": "40"}],
                "pay_later": True,
            }
        )
        self.assertEqual(r.status_code, 200)
        self.delivery.refresh_from_db()
        self.assertEqual(
            self.delivery.status, Delivery.Status.PENDING
        )

    def test_rider_pay_later_without_payment_delivers(self):
        r = self.deliver()
        self.assertEqual(r.status_code, 200)
        self.delivery.refresh_from_db()
        self.assertEqual(
            self.delivery.status, Delivery.Status.DELIVERED
        )

    def test_prepaid_receipt_delivers_straight(self):
        SalePayment.objects.create(
            sale=self.sale, mode="CASH", amount="100"
        )
        r = self.deliver()
        self.assertEqual(r.status_code, 200)
        self.delivery.refresh_from_db()
        self.assertEqual(
            self.delivery.status, Delivery.Status.DELIVERED
        )

    def test_staff_recorded_payment_delivers_straight(self):
        r = self.deliver(
            user=self.staff,
            body={"payments": [{"mode": "CASH", "amount": "100"}]},
        )
        self.assertEqual(r.status_code, 200)
        self.delivery.refresh_from_db()
        self.assertEqual(
            self.delivery.status, Delivery.Status.DELIVERED
        )

    # ---------- confirming ----------

    def make_pending(self):
        self.deliver(
            body={"payments": [{"mode": "CASH", "amount": "100"}]}
        )
        self.delivery.refresh_from_db()

    def test_confirm_stamps_the_code_owner(self):
        self.make_pending()
        r = self.confirm()
        self.assertEqual(r.status_code, 200)
        self.delivery.refresh_from_db()
        self.assertEqual(
            self.delivery.status, Delivery.Status.DELIVERED
        )
        self.assertEqual(self.delivery.confirmed_by, self.confirmer)
        self.assertIsNotNone(self.delivery.confirmed_at)
        self.assertEqual(
            r.data["confirmed_by_name"], self.confirmer.full_name
        )

    def test_confirm_invalid_code_rejected(self):
        self.make_pending()
        r = self.confirm(code="999999")
        self.assertEqual(r.status_code, 400)
        self.delivery.refresh_from_db()
        self.assertEqual(
            self.delivery.status, Delivery.Status.PENDING
        )

    def test_rider_code_cannot_confirm(self):
        self.make_pending()
        r = self.confirm(code="000003")
        self.assertEqual(r.status_code, 403)
        self.delivery.refresh_from_db()
        self.assertEqual(
            self.delivery.status, Delivery.Status.PENDING
        )

    def test_unallocated_branch_code_rejected(self):
        outsider = User.objects.create_user(
            login_code="000004",
            password="pass",
            first_name="Out",
            last_name="Sider",
            email="o@x.com",
            role=User.Role.BRANCH_EMPLOYEE,
            status=User.Status.APPROVED,
        )
        outsider.branches.add(self.other_branch)
        self.make_pending()
        r = self.confirm(code="000004")
        self.assertEqual(r.status_code, 403)
        self.delivery.refresh_from_db()
        self.assertEqual(
            self.delivery.status, Delivery.Status.PENDING
        )

    def test_confirm_needs_payment_permission(self):
        self.confirmer.can_record_payments = False
        self.confirmer.save(update_fields=["can_record_payments"])
        self.make_pending()
        r = self.confirm()
        self.assertEqual(r.status_code, 403)
        self.delivery.refresh_from_db()
        self.assertEqual(
            self.delivery.status, Delivery.Status.PENDING
        )

    def test_rider_cannot_hit_confirm_endpoint(self):
        self.make_pending()
        r = self.confirm(user=self.rider)
        self.assertEqual(r.status_code, 403)

    def test_confirm_non_pending_rejected(self):
        r = self.confirm()
        self.assertEqual(r.status_code, 400)

    def test_second_confirm_rejected(self):
        self.make_pending()
        self.assertEqual(self.confirm().status_code, 200)
        r = self.confirm()
        self.assertEqual(r.status_code, 400)

    def test_confirm_branch_scope_enforced(self):
        self.make_pending()
        # A branch manager allocated only to another branch is refused;
        # a company-level role (unscoped) may confirm.
        other_manager = User.objects.create_user(
            login_code="000006",
            password="pass",
            first_name="Om",
            last_name="Anager",
            email="om@x.com",
            role=User.Role.BRANCH_MANAGER,
            status=User.Status.APPROVED,
        )
        other_manager.branches.add(self.other_branch)
        r = self.confirm(user=other_manager)
        self.assertEqual(r.status_code, 403)
        admin = User.objects.create_user(
            login_code="000005",
            password="pass",
            first_name="Ad",
            last_name="Min",
            email="a@x.com",
            role=User.Role.ADMIN,
            status=User.Status.APPROVED,
        )
        r = self.confirm(user=admin)
        self.assertEqual(r.status_code, 200)

    # ---------- neighbours ----------

    def test_pending_delivery_cannot_be_cancelled(self):
        self.make_pending()
        self.client.force_authenticate(self.staff)
        r = self.client.post(
            f"/api/deliveries/{self.delivery.pk}/cancel/"
        )
        self.assertEqual(r.status_code, 400)
        self.delivery.refresh_from_db()
        self.assertEqual(
            self.delivery.status, Delivery.Status.PENDING
        )

    def test_pending_delivery_cannot_be_released(self):
        self.make_pending()
        self.client.force_authenticate(self.rider)
        r = self.client.post(
            f"/api/deliveries/{self.delivery.pk}/release/"
        )
        self.assertEqual(r.status_code, 400)
        self.delivery.refresh_from_db()
        self.assertEqual(
            self.delivery.status, Delivery.Status.PENDING
        )
