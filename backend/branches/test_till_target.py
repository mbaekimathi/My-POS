from decimal import Decimal

from django.test import TestCase
from django.utils import timezone
from rest_framework.test import APIClient

from accounts.models import User

from .models import Branch, Sale, TillSession, TillSessionEdit


def make_user(code, can_edit_till=True, **kwargs):
    return User.objects.create_user(
        login_code=code,
        email=f"u{code}@x.com",
        password="pw",
        first_name="User",
        last_name=code,
        status=User.Status.APPROVED,
        role=User.Role.COMPANY_ACCOUNTANT,
        can_edit_till=can_edit_till,
        **kwargs,
    )


class TillTargetTest(TestCase):
    """The daily target is set at till-open and changed through the edit
    endpoint — always with a second authorised employee's code."""

    def setUp(self):
        self.branch = Branch.objects.create(
            name="Main", location="Town", email="m@x.com", password="x"
        )
        self.opener = make_user("111111")
        self.authoriser = make_user("222222")
        self.unauthorised = make_user("333333", can_edit_till=False)
        self.other = make_user("444444")
        self.client = APIClient()

    def open_till(self, **kwargs):
        return TillSession.objects.create(
            branch=self.branch, opened_by=self.opener, **kwargs
        )

    def edit(self, user, session, body):
        self.client.force_authenticate(user)
        return self.client.post(
            f"/api/till/sessions/{session.pk}/edit/", body, format="json"
        )

    def test_open_till_with_target(self):
        self.client.force_authenticate(self.opener)
        res = self.client.post(
            "/api/till/sessions/",
            {
                "branch": self.branch.pk,
                "floats": {"CASH": "1000"},
                "target": "8000",
            },
            format="json",
        )
        assert res.status_code == 201, res.json()
        assert res.json()["target"] == "8000.00"
        assert TillSession.objects.get().target == Decimal("8000")

    def test_target_change_requires_second_authorised_code(self):
        session = self.open_till()
        # No code → rejected.
        res = self.edit(self.opener, session, {"target": "5000"})
        assert res.status_code == 400
        # Own code → rejected.
        res = self.edit(
            self.opener, session, {"target": "5000", "code": "111111"}
        )
        assert res.status_code == 400
        # Verifier without till-edit permission → rejected.
        res = self.edit(
            self.opener, session, {"target": "5000", "code": "333333"}
        )
        assert res.status_code == 400
        # Another authorised employee's code → accepted and audited.
        res = self.edit(
            self.opener, session, {"target": "5000", "code": "222222"}
        )
        assert res.status_code == 200, res.json()
        session.refresh_from_db()
        assert session.target == Decimal("5000")
        record = TillSessionEdit.objects.get()
        assert record.verified_by == self.authoriser
        assert record.changes[0]["field"] == "target"
        assert record.changes[0]["to"] == "5000.00"

    def test_non_opener_may_change_only_the_target(self):
        session = self.open_till()
        # Target-only change by a non-opener: allowed once an authorised
        # employee confirms.
        res = self.edit(
            self.other, session, {"target": "7000", "code": "222222"}
        )
        assert res.status_code == 200, res.json()
        session.refresh_from_db()
        assert session.target == Decimal("7000")
        # Anything else still belongs to the opener while open.
        res = self.edit(
            self.other,
            session,
            {"floats": {"CASH": "500"}, "code": "222222"},
        )
        assert res.status_code == 403

    def test_closed_till_target_change_needs_authorised_code(self):
        session = self.open_till(
            is_open=False, closed_at=timezone.now()
        )
        res = self.edit(self.opener, session, {"target": "3000"})
        assert res.status_code == 400
        res = self.edit(
            self.opener, session, {"target": "3000", "code": "222222"}
        )
        assert res.status_code == 200, res.json()
        session.refresh_from_db()
        assert session.target == Decimal("3000")

    def test_daily_report_splits_target_across_sellers(self):
        self.open_till(target=Decimal("10000"))
        Sale.objects.create(
            branch=self.branch,
            kind=Sale.Kind.SALE,
            served_by=self.opener,
            total=Decimal("4000"),
        )
        Sale.objects.create(
            branch=self.branch,
            kind=Sale.Kind.SALE,
            served_by=self.other,
            total=Decimal("2000"),
        )
        self.client.force_authenticate(self.opener)
        day = timezone.localdate().isoformat()
        res = self.client.get(
            f"/api/reports/daily/{day}/?branch={self.branch.pk}"
        )
        assert res.status_code == 200, res.json()
        data = res.json()
        assert data["target"] == 10000.0
        emps = {e["name"]: e for e in data["employees"]}
        assert emps["User 111111"]["target_share"] == 5000.0
        assert emps["User 111111"]["target_pct"] == 80.0
        assert emps["User 444444"]["target_share"] == 5000.0
        assert emps["User 444444"]["target_pct"] == 40.0

    def test_daily_report_without_target(self):
        self.open_till()
        Sale.objects.create(
            branch=self.branch,
            kind=Sale.Kind.SALE,
            served_by=self.opener,
            total=Decimal("4000"),
        )
        self.client.force_authenticate(self.opener)
        day = timezone.localdate().isoformat()
        res = self.client.get(
            f"/api/reports/daily/{day}/?branch={self.branch.pk}"
        )
        assert res.status_code == 200
        data = res.json()
        assert data["target"] is None
        assert data["employees"][0]["target_share"] is None
        assert data["employees"][0]["target_pct"] is None
