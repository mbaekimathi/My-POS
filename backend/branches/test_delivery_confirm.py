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

    def amend(self, user=None, body=None, delivery=None):
        self.client.force_authenticate(user or self.rider)
        return self.client.post(
            f"/api/deliveries/{(delivery or self.delivery).pk}/amend/",
            body if body is not None else {"pay_later": True},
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

    # ---------- amending a pending collection ----------

    def test_amend_swaps_mode_and_ref_stays_pending(self):
        self.make_pending()
        r = self.amend(
            body={
                "payments": [
                    {
                        "mode": "MPESA",
                        "amount": "100",
                        "mpesa_code": "QWE123",
                    }
                ]
            }
        )
        self.assertEqual(r.status_code, 200)
        self.delivery.refresh_from_db()
        self.assertEqual(
            self.delivery.status, Delivery.Status.PENDING
        )
        # Cash reversed out, M-Pesa recorded — net 100 stands.
        self.assertEqual(self.sale.amount_paid, 100)
        net = {}
        for p in self.sale.payments.all():
            net[p.mode] = net.get(p.mode, 0) + p.amount
        self.assertEqual(net["CASH"], 0)
        self.assertEqual(net["MPESA"], 100)
        self.assertEqual(
            r.data["pending_payments"],
            [{"mode": "MPESA", "mpesa_code": "QWE123", "amount": "100.00"}],
        )
        self.assertEqual(r.data["paid_modes"], ["MPESA"])

    def test_amend_to_pay_later_closes_run(self):
        self.make_pending()
        r = self.amend()
        self.assertEqual(r.status_code, 200)
        self.delivery.refresh_from_db()
        self.assertEqual(
            self.delivery.status, Delivery.Status.DELIVERED
        )
        self.assertTrue(self.delivery.pay_later)
        self.assertEqual(self.sale.amount_paid, 0)

    def test_amend_partial_plus_pay_later_stays_pending(self):
        self.make_pending()
        r = self.amend(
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
        self.assertTrue(self.delivery.pay_later)
        self.assertEqual(self.sale.amount_paid, 40)

    def test_amend_partial_without_pay_later_rejected(self):
        self.make_pending()
        r = self.amend(
            body={"payments": [{"mode": "CASH", "amount": "40"}]}
        )
        self.assertEqual(r.status_code, 400)
        self.assertEqual(self.sale.amount_paid, 100)

    def test_amend_overpayment_rejected(self):
        self.make_pending()
        r = self.amend(
            body={"payments": [{"mode": "CASH", "amount": "150"}]}
        )
        self.assertEqual(r.status_code, 400)
        self.assertEqual(self.sale.amount_paid, 100)

    def test_amend_nothing_recorded_rejected(self):
        self.make_pending()
        r = self.amend(body={})
        self.assertEqual(r.status_code, 400)
        self.assertEqual(self.sale.amount_paid, 100)

    def test_amend_drops_receipt_stamp_when_uncovered(self):
        # A fully-paid collection stamps the receipt confirmed —
        # correcting it to pay-later must pull the stamp back.
        self.make_pending()
        self.sale.refresh_from_db()
        self.assertEqual(self.sale.confirmed_by, self.rider)
        r = self.amend()
        self.assertEqual(r.status_code, 200)
        self.sale.refresh_from_db()
        self.assertIsNone(self.sale.confirmed_at)
        self.assertIsNone(self.sale.confirmed_by)

    def test_amend_leaves_till_payments_untouched(self):
        SalePayment.objects.create(
            sale=self.sale,
            mode="CASH",
            amount="60",
            created_by=self.staff,
        )
        self.deliver(
            body={"payments": [{"mode": "CASH", "amount": "40"}]}
        )
        self.delivery.refresh_from_db()
        r = self.amend(
            body={
                "payments": [
                    {
                        "mode": "MPESA",
                        "amount": "40",
                        "mpesa_code": "ABC789",
                    }
                ]
            }
        )
        self.assertEqual(r.status_code, 200)
        net = {}
        for p in self.sale.payments.all():
            net[p.mode] = net.get(p.mode, 0) + p.amount
        self.assertEqual(net["CASH"], 60)  # till payment stands
        self.assertEqual(net["MPESA"], 40)
        self.assertEqual(self.sale.amount_paid, 100)

    def test_amend_second_correction_only_reverses_balance(self):
        self.make_pending()
        self.amend(
            body={
                "payments": [
                    {"mode": "MPESA", "amount": "100", "mpesa_code": "A1"}
                ]
            }
        )
        self.amend(
            body={"payments": [{"mode": "VISA", "amount": "100"}]}
        )
        net = {}
        for p in self.sale.payments.all():
            net[p.mode] = net.get(p.mode, 0) + p.amount
        self.assertEqual(net.get("CASH", 0), 0)
        self.assertEqual(net.get("MPESA", 0), 0)
        self.assertEqual(net["VISA"], 100)
        self.assertEqual(self.sale.amount_paid, 100)

    def test_amend_after_confirm_rejected(self):
        self.make_pending()
        self.assertEqual(self.confirm().status_code, 200)
        r = self.amend(
            body={"payments": [{"mode": "CASH", "amount": "100"}]}
        )
        self.assertEqual(r.status_code, 400)
        self.assertEqual(self.sale.amount_paid, 100)

    def test_amend_non_pending_rejected(self):
        r = self.amend()
        self.assertEqual(r.status_code, 400)

    def test_amend_other_rider_rejected(self):
        other = User.objects.create_user(
            login_code="000007",
            password="pass",
            first_name="Ot",
            last_name="Her",
            email="ot@x.com",
            role=User.Role.BRANCH_RIDER,
            status=User.Status.APPROVED,
        )
        other.branches.add(self.branch)
        self.make_pending()
        r = self.amend(user=other)
        self.assertEqual(r.status_code, 403)
        self.assertEqual(self.sale.amount_paid, 100)

    def test_staff_amend_closes_run(self):
        self.make_pending()
        r = self.amend(
            user=self.staff,
            body={"payments": [{"mode": "CASH", "amount": "100"}]},
        )
        self.assertEqual(r.status_code, 200)
        self.delivery.refresh_from_db()
        self.assertEqual(
            self.delivery.status, Delivery.Status.DELIVERED
        )
        self.assertEqual(self.sale.amount_paid, 100)

    def test_pending_payments_listed_then_cleared_on_confirm(self):
        self.deliver(
            body={
                "payments": [
                    {
                        "mode": "MPESA",
                        "amount": "100",
                        "mpesa_code": "ZZZ999",
                    }
                ]
            }
        )
        self.client.force_authenticate(self.staff)
        data = self.client.get("/api/deliveries/").data
        row = next(d for d in data["deliveries"] if d["id"] == self.delivery.pk)
        self.assertEqual(
            row["pending_payments"],
            [{"mode": "MPESA", "mpesa_code": "ZZZ999", "amount": "100.00"}],
        )
        self.confirm()
        data = self.client.get("/api/deliveries/").data
        row = next(d for d in data["deliveries"] if d["id"] == self.delivery.pk)
        self.assertEqual(row["pending_payments"], [])
