from django.test import TestCase
from rest_framework.test import APIClient

from accounts.models import User

from .models import Branch


class BranchLoginTest(TestCase):
    """The staff-side branch unlock (`/branches/<id>/login/`): a wrong or
    unreadable stored password is a 400 the login popup can show — never
    a 500."""

    def setUp(self):
        self.branch = Branch.objects.create(
            name="Main", location="Town", email="m@x.com", password="x"
        )
        self.branch.set_password("123456")
        self.branch.save(update_fields=["password"])
        self.admin = User.objects.create_user(
            login_code="111111",
            password="pass",
            first_name="Ad",
            last_name="Min",
            email="a@x.com",
            role=User.Role.ADMIN,
            status=User.Status.APPROVED,
        )
        self.client = APIClient()
        self.client.force_authenticate(self.admin)
        self.url = f"/api/branches/{self.branch.pk}/login/"

    def test_wrong_password_is_a_field_error_not_a_500(self):
        res = self.client.post(self.url, {"password": "999999"}, format="json")
        assert res.status_code == 400
        assert res.json()["password"] == ["Incorrect branch password."]

    def test_correct_password_logs_in(self):
        res = self.client.post(self.url, {"password": "123456"}, format="json")
        assert res.status_code == 200
        assert res.json()["branch"]["id"] == self.branch.pk
        assert res.json()["token"]

    def test_member_skips_password(self):
        self.admin.branches.add(self.branch)
        res = self.client.post(self.url, {}, format="json")
        assert res.status_code == 200

    def test_suspended_branch_is_refused(self):
        Branch.objects.filter(pk=self.branch.pk).update(
            suspended_at="2026-01-01T00:00:00Z"
        )
        res = self.client.post(self.url, {"password": "123456"}, format="json")
        assert res.status_code == 403
        assert res.json()["password"] == ["This branch is suspended."]

    def test_blank_stored_password_behaves_like_a_wrong_one(self):
        Branch.objects.filter(pk=self.branch.pk).update(password="")
        res = self.client.post(self.url, {"password": "999999"}, format="json")
        assert res.status_code == 400
        assert res.json()["password"] == ["Incorrect branch password."]

    def test_unusable_stored_values_never_raise(self):
        # Imported/repaired rows can hold NULL or non-hash values —
        # check_password must report a mismatch, not crash the view.
        for stored in (None, "", "123456", "!unusable"):
            self.branch.password = stored
            assert self.branch.check_password("999999") is False
