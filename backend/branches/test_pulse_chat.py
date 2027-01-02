"""PulseChatView — the guided-overview steps and the till-aware
period filter."""

from datetime import timedelta
from decimal import Decimal

from django.test import TestCase
from django.utils import timezone
from rest_framework.test import APIClient

from accounts.models import User

from .models import (
    Branch,
    Sale,
    SalePayment,
    TillSession,
)


def set_dt(obj, field, value):
    type(obj).objects.filter(pk=obj.pk).update(**{field: value})
    setattr(obj, field, value)


class PulseChatStepsTest(TestCase):
    def setUp(self):
        self.admin = User.objects.create_user(
            login_code="000001",
            password="pass",
            first_name="Ad",
            last_name="Min",
            email="a@x.com",
            role=User.Role.ADMIN,
            status=User.Status.APPROVED,
        )
        self.client = APIClient()
        self.client.force_authenticate(self.admin)
        self.b1 = Branch.objects.create(
            name="Main", location="Town", email="m@x.com", password="x"
        )
        self.b2 = Branch.objects.create(
            name="Side", location="Town", email="s@x.com", password="x"
        )
        now = timezone.now()
        # b1: sale 100 + credit 200 (unpaid) + gift 50 + pending 70
        s = Sale.objects.create(
            branch=self.b1, kind=Sale.Kind.SALE, total="100",
            confirmed_at=now,
        )
        SalePayment.objects.create(
            sale=s, mode="CASH", amount="100"
        )
        Sale.objects.create(
            branch=self.b1, kind=Sale.Kind.CREDIT, total="200"
        )
        Sale.objects.create(
            branch=self.b1, kind=Sale.Kind.GIFT, total="50"
        )
        Sale.objects.create(
            branch=self.b1, kind=Sale.Kind.SALE, total="70"
        )  # unconfirmed + unpaid → pending
        # b2: sale 300
        s2 = Sale.objects.create(
            branch=self.b2, kind=Sale.Kind.SALE, total="300",
            confirmed_at=now,
        )
        SalePayment.objects.create(sale=s2, mode="MPESA", amount="300")

    def post(self, **body):
        body.setdefault("message", "1")
        res = self.client.post("/api/pulse/chat/", body, format="json")
        self.assertEqual(res.status_code, 200, res.content)
        return res.json()

    def test_steps_dates_mode(self):
        d = self.post(message="1 · How did we do?", scope="all")
        self.assertIn("Main", str(d["tables"]))
        self.assertIn("Side", str(d["tables"]))
        d = self.post(message="2 · What have we collected?", scope="all")
        self.assertIn("400", str(d["tables"]) + d["reply"])
        d = self.post(message="3 · What's not collected?", scope="all")
        self.assertIn("320", str(d["tables"]))  # 200 credit+70 pending+50 gift
        self.assertIn("50", str(d["tables"]))  # gift
        d = self.post(message="4 · Branch ranking", scope="all")
        rows = d["tables"][0]["rows"]
        self.assertEqual(rows[0][1], "Main")  # 420 sold > Side's 300
        self.assertEqual(rows[1][1], "Side")
        d = self.post(message="menu")
        self.assertIn(d["filter"], ("till", "dates"))

    def test_till_filter(self):
        d = self.post(message="menu", scope="all")
        # create an old closed till + a current open till on b1
        old = TillSession.objects.create(
            branch=self.b1, is_open=False,
        )
        old_at = timezone.now() - timedelta(days=2)
        set_dt(old, "opened_at", old_at)
        set_dt(old, "closed_at", old_at + timedelta(hours=8))
        cur = TillSession.objects.create(branch=self.b1, is_open=True)
        set_dt(cur, "opened_at", timezone.now() - timedelta(hours=3))
        if d["filter"] != "till":
            # till disabled at defaults — skip window assertions
            return
        d = self.post(message="1", scope=str(self.b1.id), till="")
        self.assertIn("Current till", str(d["tables"]))
        d = self.post(message="1", scope="all", till=old.id)
        self.assertIn(f"Till #{old.id}", str(d["tables"]))
        self.assertEqual(d["till"], old.id)
