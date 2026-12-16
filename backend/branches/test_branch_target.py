import datetime
from decimal import Decimal

from django.test import TestCase
from django.utils import timezone
from rest_framework.test import APIClient

from accounts.models import User
from accounts.utils import day_start

from .models import Branch, Sale, TillSession
from .views import branch_token


def make_user(code, **kwargs):
    return User.objects.create_user(
        login_code=code,
        email=f"u{code}@x.com",
        password="pw",
        first_name="User",
        last_name=code,
        status=User.Status.APPROVED,
        role=User.Role.COMPANY_ACCOUNTANT,
        **kwargs,
    )


class BranchTargetTest(TestCase):
    """The POS's floating target widget polls this endpoint — branch
    token only — for the day's issued-vs-target %, the pace check and
    the per-employee share split."""

    def setUp(self):
        self.branch = Branch.objects.create(
            name="Main", location="Town", email="m@x.com", password="x"
        )
        self.opener = make_user("111111")
        self.other = make_user("222222")
        self.client = APIClient()
        self.client.credentials(
            HTTP_AUTHORIZATION=f"Bearer {branch_token(self.branch)}"
        )
        self.url = f"/api/branches/{self.branch.pk}/target/"

    def open_till(self, opened_at=None, **kwargs):
        session = TillSession.objects.create(
            branch=self.branch, opened_by=self.opener, **kwargs
        )
        if opened_at is not None:
            TillSession.objects.filter(pk=session.pk).update(
                opened_at=opened_at
            )
            session.opened_at = opened_at
        return session

    def sell(self, total, when=None, **kwargs):
        sale = Sale.objects.create(
            branch=self.branch,
            kind=Sale.Kind.SALE,
            total=Decimal(str(total)),
            served_by=kwargs.pop("served_by", self.opener),
            **kwargs,
        )
        if when is not None:
            Sale.objects.filter(pk=sale.pk).update(created_at=when)
        return sale

    def test_requires_branch_token(self):
        self.client.credentials()
        assert self.client.get(self.url).status_code == 403

    def test_wrong_branch_token_rejected(self):
        other = Branch.objects.create(
            name="Two", location="Else", email="t@x.com", password="x"
        )
        self.client.credentials(
            HTTP_AUTHORIZATION=f"Bearer {branch_token(other)}"
        )
        assert self.client.get(self.url).status_code == 403

    def test_no_target_day(self):
        self.open_till()
        res = self.client.get(self.url)
        assert res.status_code == 200
        data = res.json()
        assert data["has_target"] is False
        assert data["pct"] is None
        assert data["mood"] is None
        assert data["employees"] == []

    def test_today_progress_and_employee_shares(self):
        self.open_till(target=Decimal("10000"))
        self.sell(4000, served_by=self.opener)
        self.sell(2000, served_by=self.other)
        res = self.client.get(self.url)
        data = res.json()
        assert data["has_target"] is True
        assert data["target"] == 10000.0
        assert data["issued"] == 6000.0
        assert data["pct"] == 60.0
        emps = {e["name"]: e for e in data["employees"]}
        # Shares are weighted by sales (6000 issued): 4000 → 2/3 of
        # the 10000 target, 2000 → 1/3; pct is each seller's
        # contribution to the whole target.
        assert round(emps["User 111111"]["share"], 2) == 6666.67
        assert emps["User 111111"]["pct"] == 40.0
        assert round(emps["User 222222"]["share"], 2) == 3333.33
        assert emps["User 222222"]["pct"] == 20.0

    def test_cancelled_and_gift_sales_do_not_count(self):
        self.open_till(target=Decimal("10000"))
        self.sell(5000)
        Sale.objects.create(
            branch=self.branch,
            kind=Sale.Kind.GIFT,
            served_by=self.opener,
            total=Decimal("9000"),
        )
        Sale.objects.create(
            branch=self.branch,
            kind=Sale.Kind.SALE,
            served_by=self.opener,
            total=Decimal("7000"),
            cancelled_at=timezone.now(),
        )
        data = self.client.get(self.url).json()
        assert data["issued"] == 5000.0
        assert data["pct"] == 50.0

    def test_previous_days_same_time_average(self):
        today = timezone.localdate()
        yesterday = today - datetime.timedelta(days=1)
        # A previous target day: 10000 target, 4000 sold by "now" time.
        self.open_till(
            opened_at=day_start(yesterday),
            target=Decimal("10000"),
            is_open=False,
            closed_at=day_start(today),
        )
        self.sell(
            4000,
            when=day_start(yesterday) + datetime.timedelta(minutes=1),
        )
        # A sale timestamped today can never count in yesterday's
        # same-time sum regardless of the test's run time.
        self.sell(6000)
        self.open_till(target=Decimal("10000"))
        data = self.client.get(self.url).json()
        assert data["prev_days"] == 1
        assert data["prev_same_time_pct"] == 40.0

    def test_mood_smashed_and_behind(self):
        self.open_till(
            opened_at=day_start(timezone.localdate()),
            target=Decimal("5000"),
        )
        self.sell(6000)
        assert self.client.get(self.url).json()["mood"] == "smashed"
        # A till open since day start with nothing issued yet is behind
        # pace once any of the trading day has elapsed.
        Sale.objects.all().update(cancelled_at=timezone.now())
        if timezone.localtime().time() > datetime.time(0, 5):
            assert self.client.get(self.url).json()["mood"] == "behind"
