from datetime import timedelta
from decimal import Decimal

from django.db import IntegrityError, transaction
from django.test import TestCase
from django.utils import timezone
from rest_framework.test import APIClient

from accounts.models import User

from .models import Branch, Sale, SalePayment, TillSession
from .views import _session_flow, _session_window_start


def t(offset_minutes):
    base = timezone.now() - timedelta(hours=2)
    return base + timedelta(minutes=offset_minutes)


def set_dt(obj, field, value):
    type(obj).objects.filter(pk=obj.pk).update(**{field: value})
    setattr(obj, field, value)


class OpenTillUniquenessTest(TestCase):
    """`open_branch_key` (branch_id or 0 while open, else NULL) is
    unique — one open till per branch incl. the general till is a DB
    invariant, not just the serializer's pre-insert check."""

    def setUp(self):
        self.branch = Branch.objects.create(
            name="Main", location="Town", email="m@x.com", password="x"
        )
        self.branch2 = Branch.objects.create(
            name="Side", location="Town", email="s@x.com", password="x"
        )

    def open_again(self, **kwargs):
        with transaction.atomic():
            TillSession.objects.create(**kwargs)

    def test_key_mirrors_branch_while_open(self):
        s = TillSession.objects.create(branch=self.branch)
        self.assertEqual(s.open_branch_key, self.branch.pk)
        g = TillSession.objects.create(branch=None)
        self.assertEqual(g.open_branch_key, 0)

    def test_second_open_till_same_branch_rejected(self):
        TillSession.objects.create(branch=self.branch)
        with self.assertRaises(IntegrityError):
            self.open_again(branch=self.branch)

    def test_second_open_general_till_rejected(self):
        TillSession.objects.create(branch=None)
        with self.assertRaises(IntegrityError):
            self.open_again(branch=None)

    def test_open_till_per_branch_allowed(self):
        TillSession.objects.create(branch=self.branch)
        TillSession.objects.create(branch=self.branch2)

    def test_closing_frees_the_branch(self):
        s = TillSession.objects.create(branch=self.branch)
        s.is_open = False
        s.save(update_fields=["is_open"])
        self.assertIsNone(s.open_branch_key)
        TillSession.objects.create(branch=self.branch)


class FloatingReceiptsTest(TestCase):
    def setUp(self):
        self.branch = Branch.objects.create(
            name="Main", location="Town", email="m@x.com", password="x"
        )

    def sale(self, minutes, total="100", kind=Sale.Kind.SALE):
        s = Sale.objects.create(
            branch=self.branch, kind=kind, total=total
        )
        set_dt(s, "created_at", t(minutes))
        return s

    def pay(self, sale, minutes, amount="100", mode="CASH"):
        p = SalePayment.objects.create(sale=sale, mode=mode, amount=amount)
        set_dt(p, "created_at", t(minutes))
        return p

    def till(self, opened_min, closed_min=None):
        s = TillSession.objects.create(branch=self.branch, floats={"CASH": "0"})
        set_dt(s, "opened_at", t(opened_min))
        if closed_min is not None:
            s.is_open = False
            s.closed_at = t(closed_min)
            s.save(update_fields=["is_open", "closed_at"])
        return s

    def test_gap_receipts_absorbed_by_next_till(self):
        # Session 1 covers receipts issued while it was open (t 0-10).
        s1 = self.till(0, 10)
        # Receipts issued while NO till was open (t 20, 30) — floating.
        sale_a = self.sale(20)
        self.pay(sale_a, 20)
        sale_b = self.sale(30)
        self.pay(sale_b, 30, mode="MPESA")
        # Next till opens at t 40.
        s2 = self.till(40)
        self.assertEqual(_session_window_start(s2), s1.closed_at)
        rows, tx, info, start, _ = _session_flow(s2)
        self.assertEqual(start, s1.closed_at)
        self.assertEqual(rows["sales"]["CASH"], Decimal("100"))
        self.assertEqual(rows["sales"]["MPESA"], Decimal("100"))
        self.assertEqual(info["sales_all"], Decimal("200"))
        # Both carried transactions flagged.
        self.assertEqual(len(tx), 2)
        self.assertTrue(all(x["carried"] for x in tx))
        # Session 1's flow is unchanged (does NOT include gap receipts).
        rows1, tx1, info1, *_ = _session_flow(s1)
        self.assertEqual(rows1["sales"]["CASH"], Decimal("0"))
        self.assertEqual(info1["sales_all"], Decimal("0"))

    def test_first_till_absorbs_all_earlier_activity(self):
        sale = self.sale(5)
        self.pay(sale, 5)
        s = self.till(10)
        self.assertIsNone(_session_window_start(s))
        rows, tx, info, start, _ = _session_flow(s)
        self.assertIsNone(start)
        self.assertEqual(rows["sales"]["CASH"], Decimal("100"))

    def test_payment_on_older_receipt_is_pending_collected(self):
        s1 = self.till(0, 10)
        # Receipt issued while till 1 was open, still unpaid.
        old = self.sale(5)
        # Paid during the gap (t 20).
        self.pay(old, 20)
        # Also a gap receipt paid during the gap.
        gap = self.sale(25)
        self.pay(gap, 25)
        s2 = self.till(30)
        rows, tx, info, *_ = _session_flow(s2)
        # Old receipt's payment lands in pending_collected, gap
        # receipt's payment counts as this till's own sale collection.
        self.assertEqual(rows["pending_collected"]["CASH"], Decimal("100"))
        self.assertEqual(rows["sales"]["CASH"], Decimal("100"))
        # The gap receipt is part of this till's issued values, while
        # the old receipt stays issued to till 1 — not re-issued here.
        self.assertEqual(info["sales_all"], Decimal("100"))
        self.assertEqual(len(tx), 2)

    def test_credit_payment_on_older_receipt_is_credits_collected(self):
        s1 = self.till(0, 10)
        # Credit receipt issued under till 1, settled under till 2 —
        # it splits out of pending_collected into its own money-in row.
        old = self.sale(5, kind=Sale.Kind.CREDIT)
        s2 = self.till(20)
        self.pay(old, 30)
        rows, tx, info, _, lists = _session_flow(s2)
        self.assertEqual(rows["credits_collected"]["CASH"], Decimal("100"))
        self.assertEqual(rows["pending_collected"]["CASH"], Decimal("0"))
        self.assertEqual(rows["credits"]["CASH"], Decimal("0"))
        # …and still lands in the credit side of the report lists +
        # the collected bottom line.
        [row] = lists["collected_credits"]
        self.assertEqual(row["sold_till"]["id"], s1.id)
        self.assertEqual(row["cleared_till"]["id"], s2.id)
        self.assertEqual(rows["collected"]["CASH"], Decimal("100"))

    def test_gap_sale_collected_by_later_till_is_own_sale(self):
        s1 = self.till(0, 10)
        # Issued while NO till was open — floating; till 2's coverage
        # absorbs it (window starts at till 1's close). When till 3
        # later collects the payment the receipt was billed outside
        # till 3's window, so it is an "earlier receipt" collection —
        # pending_collected, not this till's own sale.
        gap = self.sale(15)
        s2 = self.till(20, 30)
        s3 = self.till(40)
        self.pay(gap, 50)
        rows, tx, info, _, lists = _session_flow(s3)
        self.assertEqual(rows["sales"]["CASH"], Decimal("0"))
        self.assertEqual(rows["pending_collected"]["CASH"], Decimal("100"))
        [row] = lists["collected_pending"]
        # Floating at issue — no owner till — but cleared under till 3.
        self.assertIsNone(row["sold_till"])
        self.assertEqual(row["cleared_till"]["id"], s3.id)

    def test_open_till_pending_receipt_collected_by_next_till(self):
        s1 = self.till(0, 10)
        s2 = self.till(20, 30)
        # Issued while till 2 was open, left unpaid when it closed.
        old = self.sale(25)
        s3 = self.till(40)
        self.pay(old, 50)
        rows, tx, info, _, lists = _session_flow(s3)
        self.assertEqual(rows["pending_collected"]["CASH"], Decimal("100"))
        self.assertEqual(rows["sales"]["CASH"], Decimal("0"))
        [row] = lists["collected_pending"]
        self.assertEqual(row["sold_till"]["id"], s2.id)
        self.assertEqual(row["cleared_till"]["id"], s3.id)

    def test_unpaid_gap_receipt_collected_while_open(self):
        s1 = self.till(0, 10)
        gap = self.sale(20)  # issued in gap, unpaid
        s2 = self.till(30)
        # Still unpaid: shows as pending_receipts owed to till 2.
        rows, tx, info, *_ = _session_flow(s2)
        self.assertEqual(info["pending_receipts"], Decimal("100"))
        # Pay it after till 2 opened.
        self.pay(gap, 40)
        rows, tx, info, *_ = _session_flow(s2)
        self.assertEqual(rows["sales"]["CASH"], Decimal("100"))
        self.assertEqual(info["pending_receipts"], Decimal("0"))

    def test_window_unpaid_splits_only_count_window_receipts(self):
        s1 = self.till(0, 10)
        # Issued under till 1 and still unpaid — all-time owed, but NOT
        # part of till 2's window splits (not its issued receipt).
        self.sale(5)
        # Issued in the gap → inside till 2's coverage, unpaid.
        self.sale(20)
        # A window CREDIT receipt left unpaid too.
        self.sale(25, kind=Sale.Kind.CREDIT)
        s2 = self.till(30)
        rows, tx, info, *_ = _session_flow(s2)
        self.assertEqual(info["pending_receipts"], Decimal("200"))
        self.assertEqual(info["credits_balance"], Decimal("100"))
        self.assertEqual(info["pending_win"], Decimal("100"))
        self.assertEqual(info["credits_owed_win"], Decimal("100"))

    def test_window_unpaid_counts_receipts_paid_after_close(self):
        s1 = self.till(0, 10)
        s2 = self.till(20, 30)
        s3 = self.till(40)
        rec = self.sale(25)  # issued under till 2
        # Collected after till 2 closed — the payment is not part of
        # till 2's collected side, so the receipt must still count as
        # owed at that till's position for the row to add up.
        self.pay(rec, 45)
        rows, tx, info, _, lists = _session_flow(s2)
        self.assertEqual(info["pending_win"], Decimal("100"))
        self.assertEqual(
            sum(info["paid_by_mode"]["sold_win"].values()), 0
        )
        [row] = lists["pending"]
        self.assertEqual(row["id"], rec.id)
        self.assertEqual(row["balance"], Decimal("100"))


class LiveVarianceListTest(TestCase):
    """`GET /api/till/sessions/?live_variance=1` recomputes each closed
    session's difference against the live expected — the stored
    `variance` was frozen at close, so retro-window activity leaves it
    behind (the session report's live Difference row)."""

    def setUp(self):
        self.branch = Branch.objects.create(
            name="Main", location="Town", email="m@x.com", password="x"
        )
        self.user = User.objects.create_user(
            login_code="111111",
            email="u@x.com",
            password="pw",
            first_name="User",
            last_name="One",
            status=User.Status.APPROVED,
            role=User.Role.COMPANY_ACCOUNTANT,
        )
        self.client = APIClient()
        self.client.force_authenticate(self.user)

    def rows(self, qs=""):
        res = self.client.get(f"/api/till/sessions/{qs}")
        self.assertEqual(res.status_code, 200)
        return res.json()

    def test_live_variance_tracks_retro_activity(self):
        # The 100 collected inside the window is what the close froze
        # (expected 100, counted 100 → variance 0).
        sale1 = Sale.objects.create(
            branch=self.branch, kind=Sale.Kind.SALE, total="100"
        )
        set_dt(sale1, "created_at", t(4))
        pay1 = SalePayment.objects.create(
            sale=sale1, mode="CASH", amount="100"
        )
        set_dt(pay1, "created_at", t(5))
        s = TillSession.objects.create(
            branch=self.branch,
            floats={"CASH": "0"},
            closing_counts={"CASH": "100"},
            expected_amounts={"CASH": "100"},
        )
        set_dt(s, "opened_at", t(0))
        s.is_open = False
        s.closed_at = t(10)
        s.save(update_fields=["is_open", "closed_at"])
        # Balanced at close — the frozen variance is 0.
        self.assertEqual(s.variance, Decimal("0"))
        # A second in-window payment lands afterwards (backdated
        # sync) — the live expected moves to 200.
        sale2 = Sale.objects.create(
            branch=self.branch, kind=Sale.Kind.SALE, total="100"
        )
        set_dt(sale2, "created_at", t(6))
        pay2 = SalePayment.objects.create(
            sale=sale2, mode="CASH", amount="100"
        )
        set_dt(pay2, "created_at", t(7))

        [row] = self.rows()
        self.assertEqual(row["variance"], "0.00")
        self.assertNotIn("live_variance", row)
        [row] = self.rows("?live_variance=1")
        self.assertEqual(row["variance"], "0.00")
        self.assertEqual(row["live_variance"], "-100.00")
        self.assertEqual(row["variance_modes"], {"CASH": "-100.00"})

    def test_open_till_has_no_live_variance(self):
        TillSession.objects.create(
            branch=self.branch, floats={"CASH": "0"}
        )
        [row] = self.rows("?live_variance=1")
        self.assertIsNone(row["live_variance"])
        self.assertEqual(row["variance_modes"], {})
