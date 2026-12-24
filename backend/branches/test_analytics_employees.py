import datetime
from decimal import Decimal

from django.test import TestCase
from django.utils import timezone
from rest_framework.test import APIClient

from accounts.models import User

from .models import Branch, Sale, SalePayment, TillSession


def set_dt(obj, field, value):
    type(obj).objects.filter(pk=obj.pk).update(**{field: value})
    setattr(obj, field, value)


class EmpSessionsSmoke(TestCase):
    def setUp(self):
        self.branch = Branch.objects.create(
            name="Main", location="Town", email="m@x.com", password="x"
        )
        self.admin = User.objects.create_user(
            login_code="111111",
            password="pass",
            first_name="Ad",
            last_name="Min",
            email="a@x.com",
            role=User.Role.ADMIN,
            status=User.Status.APPROVED,
        )
        self.emp = User.objects.create_user(
            login_code="222222",
            password="pass",
            first_name="Jane",
            last_name="Doe",
            email="j@x.com",
            role=User.Role.COMPANY_MANAGER,
            status=User.Status.APPROVED,
        )
        self.api = APIClient()
        self.api.force_authenticate(self.admin)

    def sale(self, total="100", kind=Sale.Kind.SALE, served_by=None, branch=None):
        return Sale.objects.create(
            branch=branch or self.branch,
            kind=kind,
            total=total,
            served_by=served_by or self.emp,
        )

    def pay(self, sale, amount="100"):
        return SalePayment.objects.create(
            sale=sale, mode="CASH", amount=amount
        )

    def test_employees_block_and_sessions(self):
        sess = TillSession.objects.create(
            branch=self.branch, opened_by=self.admin, target="400"
        )
        s1 = self.sale("100")
        self.pay(s1, "100")
        self.sale("50", kind=Sale.Kind.CREDIT)          # unpaid credit
        self.sale("20", kind=Sale.Kind.GIFT)
        self.sale("30")                                  # unpaid sale
        # floating sale — before the till opened
        float_sale = self.sale("10")
        set_dt(
            float_sale,
            "created_at",
            sess.opened_at - datetime.timedelta(hours=2),
        )

        r = self.api.get("/api/analytics/")
        self.assertEqual(r.status_code, 200, r.data)
        [e] = r.data["employees"]
        self.assertEqual(e["receipts"], 5)
        self.assertEqual(Decimal(str(e["sales"])), Decimal("140"))
        self.assertEqual(e["sales_count"], 3)
        self.assertEqual(Decimal(str(e["credits"])), Decimal("50"))
        self.assertEqual(e["credits_count"], 1)
        self.assertEqual(Decimal(str(e["gifts"])), Decimal("20"))
        self.assertEqual(e["gifts_count"], 1)
        self.assertEqual(e["pending_count"], 3)
        self.assertEqual(Decimal(str(e["pending_value"])), Decimal("90"))
        self.assertEqual(Decimal(str(e["collected"])), Decimal("100"))
        self.assertEqual(Decimal(str(e["target_share"])), Decimal("400"))
        self.assertEqual(e["target_pct"], 52.5)

        r = self.api.get(
            f"/api/analytics/employee-sessions/?employee={self.emp.pk}"
        )
        self.assertEqual(r.status_code, 200, r.data)
        sessions = r.data["sessions"]
        self.assertEqual(len(sessions), 2)
        till = next(s for s in sessions if s["id"] == sess.pk)
        self.assertEqual(till["receipts"], 4)
        self.assertEqual(Decimal(str(till["sales"])), Decimal("130"))
        self.assertEqual(Decimal(str(till["credits"])), Decimal("50"))
        self.assertEqual(Decimal(str(till["gifts"])), Decimal("20"))
        self.assertEqual(till["pending_count"], 2)
        self.assertEqual(Decimal(str(till["pending_value"])), Decimal("80"))
        self.assertEqual(Decimal(str(till["collected"])), Decimal("100"))
        self.assertEqual(Decimal(str(till["target_share"])), Decimal("400"))
        self.assertEqual(till["target_pct"], 50.0)
        floating = next(s for s in sessions if s["id"] is None)
        self.assertEqual(floating["receipts"], 1)
        self.assertIsNone(floating["target_pct"])

        # Unknown employee filter → empty sessions.
        r = self.api.get("/api/analytics/employee-sessions/?employee=none")
        self.assertEqual(r.status_code, 200)
        self.assertEqual(r.data["sessions"], [])
        r = self.api.get("/api/analytics/employee-sessions/?employee=abc")
        self.assertEqual(r.status_code, 400)
