import datetime
from decimal import Decimal

from django.test import TestCase
from django.utils import timezone
from rest_framework.test import APIClient

from accounts.models import User

from .models import Branch, Sale, SalePayment


def set_dt(obj, field, value):
    """auto_now/auto_now_add ignore the value on save — force it."""
    type(obj).objects.filter(pk=obj.pk).update(**{field: value})
    setattr(obj, field, value)


class AnalyticsVoidedTest(TestCase):
    """Voided receipts in the analytics revenue block — a receipt that
    collected money and was later voided must show BOTH legs (money in
    on the payment day, the refund under returns on the cancellation
    day); a pending receipt voided without payments moves no money but
    still features in the cancelled count."""

    def setUp(self):
        self.branch = Branch.objects.create(
            name="Main", location="Town", email="m@x.com", password="x"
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
        self.api = APIClient()
        self.api.force_authenticate(self.staff)

    def sale(self, days_ago=0, total="100", kind=Sale.Kind.SALE):
        s = Sale.objects.create(
            branch=self.branch,
            kind=kind,
            total=total,
            served_by=self.staff,
        )
        if days_ago:
            set_dt(
                s,
                "created_at",
                timezone.now() - datetime.timedelta(days=days_ago),
            )
        return s

    def pay(self, sale, days_ago=0, amount="100", mode="CASH"):
        p = SalePayment.objects.create(
            sale=sale, mode=mode, amount=amount
        )
        if days_ago:
            set_dt(
                p,
                "created_at",
                timezone.now() - datetime.timedelta(days=days_ago),
            )
        return p

    def cancel(self, sale):
        r = self.api.post(f"/api/receipts/{sale.pk}/cancel/")
        self.assertEqual(r.status_code, 200, r.data)
        sale.refresh_from_db()
        return sale

    def analytics(self, **params):
        q = "&".join(f"{k}={v}" for k, v in params.items())
        return self.api.get(f"/api/analytics/?{q}")

    def test_paid_then_voided_shows_both_money_legs(self):
        sale = self.sale()
        self.pay(sale)
        self.cancel(sale)

        r = self.analytics()
        self.assertEqual(r.status_code, 200, r.data)
        revenue = r.data["revenue"]
        # Money in counted on the payment day, money back out under
        # returns on the cancellation day — the two net to zero.
        self.assertEqual(Decimal(str(revenue["collected"])), Decimal("100"))
        self.assertEqual(Decimal(str(revenue["returns"])), Decimal("100"))
        self.assertEqual(Decimal(str(revenue["revenue"])), Decimal("0"))
        # The voided receipt still features on the paper side.
        self.assertEqual(r.data["sales"]["cancelled"]["count"], 1)
        self.assertEqual(
            Decimal(str(r.data["sales"]["cancelled"]["total"])),
            Decimal("100"),
        )
        # The daily row carries the return on the cancellation day.
        day = str(timezone.localdate())
        [row] = [d for d in revenue["daily"] if d["date"] == day]
        self.assertEqual(Decimal(str(row["returns"])), Decimal("100"))

    def test_pending_voided_moves_no_money_but_is_counted(self):
        sale = self.sale()  # never paid
        self.cancel(sale)

        r = self.analytics()
        self.assertEqual(r.status_code, 200, r.data)
        revenue = r.data["revenue"]
        self.assertEqual(Decimal(str(revenue["collected"])), Decimal("0"))
        self.assertEqual(Decimal(str(revenue["returns"])), Decimal("0"))
        self.assertEqual(Decimal(str(revenue["revenue"])), Decimal("0"))
        self.assertEqual(r.data["sales"]["cancelled"]["count"], 1)
        self.assertEqual(
            Decimal(str(r.data["sales"]["cancelled"]["total"])),
            Decimal("100"),
        )

    def test_receipt_voided_after_the_range_still_collected(self):
        # Paid inside the window, voided AFTER it — the money did come
        # in during the window, so collections keep it; the return
        # belongs to the voiding period, not this one.
        sale = self.sale(days_ago=10)
        self.pay(sale, days_ago=10)
        self.cancel(sale)

        r = self.analytics(
            **{
                "from": (timezone.localdate() - datetime.timedelta(days=11)).isoformat(),
                "to": (timezone.localdate() - datetime.timedelta(days=9)).isoformat(),
            }
        )
        self.assertEqual(r.status_code, 200, r.data)
        revenue = r.data["revenue"]
        self.assertEqual(Decimal(str(revenue["collected"])), Decimal("100"))
        self.assertEqual(Decimal(str(revenue["returns"])), Decimal("0"))

    def test_old_receipt_voided_in_window_features(self):
        # Issued (and paid) before the range, voided inside it — the
        # void features in the cancelled count and the money comes
        # back out under returns for that day.
        sale = self.sale(days_ago=10)
        self.pay(sale, days_ago=10)
        self.cancel(sale)

        today = timezone.localdate().isoformat()
        r = self.analytics(**{"from": today, "to": today})
        self.assertEqual(r.status_code, 200, r.data)
        self.assertEqual(r.data["sales"]["cancelled"]["count"], 1)
        revenue = r.data["revenue"]
        self.assertEqual(Decimal(str(revenue["returns"])), Decimal("100"))
        self.assertEqual(Decimal(str(revenue["revenue"])), Decimal("-100"))
