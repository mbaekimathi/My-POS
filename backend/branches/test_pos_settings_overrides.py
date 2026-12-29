from django.test import TestCase
from rest_framework.test import APIClient

from accounts.models import User

from .models import (
    Branch,
    PosDefaultSettings,
    clean_branch_settings,
    merged_pos_settings,
)
from .views import branch_token

DEFAULTS = {
    "theme": "indigo",
    "payment_methods": ["CASH", "MPESA"],
    "payment_details": {"MPESA": {"phone": "0700 000 000"}},
    "till": {"enabled": True},
    "receipt": {
        "footer": "Thank you!",
        "copies": {"customer": True, "cashier": False, "staff": False},
    },
    "company": {"name": "ACME", "kra_pin": "P000"},
    "sections": {"accounts": True},
}


class PosSettingsInheritanceTest(TestCase):
    """pos_settings holds only the branch's real overrides — every key
    matching the global defaults keeps inheriting them, and company
    blocks never get pinned into branch storage."""

    def setUp(self):
        self.branch = Branch.objects.create(
            name="Main", location="Town", email="m@x.com", password="x"
        )
        self.defaults = PosDefaultSettings.get()
        self.defaults.data = dict(DEFAULTS)
        self.defaults.save()
        self.till = APIClient()
        self.till.credentials(
            HTTP_AUTHORIZATION=f"Bearer {branch_token(self.branch)}"
        )
        self.staff = User.objects.create_user(
            login_code="654321",
            password="pass",
            first_name="It",
            last_name="Support",
            email="it@x.com",
            role=User.Role.ADMIN,
            status=User.Status.APPROVED,
        )
        self.staff_client = APIClient()
        self.staff_client.force_authenticate(self.staff)

    def patch_settings(self, settings):
        return self.till.patch(
            f"/api/branches/{self.branch.pk}/settings/",
            {"settings": settings},
            format="json",
        )

    def test_branch_with_no_settings_inherits_defaults(self):
        r = self.till.get(f"/api/branches/{self.branch.pk}/settings/")
        self.assertEqual(r.status_code, 200, r.content)
        s = r.json()["settings"]
        self.assertEqual(s["theme"], "indigo")
        self.assertTrue(s["till"]["enabled"])
        self.assertEqual(s["company"]["name"], "ACME")

    def test_save_stores_only_overrides(self):
        r = self.patch_settings(
            {
                "theme": "indigo",  # same as the default — not stored
                "payment_methods": ["CASH", "MPESA"],  # same — not stored
                "till": {"enabled": False},  # the actual override
                "receipt": {
                    "footer": "Thank you!",  # same — dropped
                    "copies": {"staff": True},  # override — kept
                },
                # company-level blocks can never be pinned per-branch
                "company": {"name": "Forged"},
                "sections": {"accounts": False},
                "apis": {"sms_api_key": "x"},
                "sample": {"target": 1},
            }
        )
        self.assertEqual(r.status_code, 200, r.content)
        self.branch.refresh_from_db()
        self.assertEqual(
            self.branch.pos_settings,
            {"till": {"enabled": False}, "receipt": {"copies": {"staff": True}}},
        )
        merged = r.json()["settings"]
        self.assertFalse(merged["till"]["enabled"])
        self.assertTrue(merged["receipt"]["copies"]["staff"])
        self.assertTrue(merged["receipt"]["copies"]["customer"])
        # Company blocks still report the shared values.
        self.assertEqual(merged["company"]["name"], "ACME")

    def test_defaults_change_reaches_untouched_keys(self):
        self.patch_settings({"till": {"enabled": False}})
        self.defaults.data = {**DEFAULTS, "theme": "emerald"}
        self.defaults.save()
        self.branch.refresh_from_db()
        merged = merged_pos_settings(self.branch)
        # The untouched theme follows the new default…
        self.assertEqual(merged["theme"], "emerald")
        # …while the customised till setting stays.
        self.assertFalse(merged["till"]["enabled"])

    def test_setting_back_to_default_restores_inheritance(self):
        self.patch_settings({"theme": "rose"})
        self.branch.refresh_from_db()
        self.assertEqual(self.branch.pos_settings, {"theme": "rose"})
        # Saving the default value again drops the override.
        self.patch_settings({"theme": "indigo"})
        self.branch.refresh_from_db()
        self.assertEqual(self.branch.pos_settings, {})

    def test_payment_details_diff_per_mode(self):
        self.patch_settings(
            {
                "payment_details": {
                    "MPESA": {"phone": "0700 000 000"},  # same — dropped
                    "MPESA_TILL": {"till": "555000"},  # new — kept
                }
            }
        )
        self.branch.refresh_from_db()
        self.assertEqual(
            self.branch.pos_settings,
            {"payment_details": {"MPESA_TILL": {"till": "555000"}}},
        )
        merged = merged_pos_settings(self.branch)
        self.assertEqual(
            merged["payment_details"]["MPESA"]["phone"], "0700 000 000"
        )

    def test_defaults_save_recleans_branch_overrides(self):
        self.branch.pos_settings = {
            "theme": "rose",
            "till": {"enabled": False},
            "company": {"name": "Stale"},
        }
        self.branch.save(update_fields=["pos_settings"])
        # New defaults pick rose — the stored rose is no longer an
        # override; the stale company block drops out too.
        self.staff_client.patch(
            "/api/branches/pos-defaults/",
            {"settings": {**DEFAULTS, "theme": "rose"}},
            format="json",
        )
        self.branch.refresh_from_db()
        self.assertEqual(
            self.branch.pos_settings, {"till": {"enabled": False}}
        )


class CleanBranchSettingsTest(TestCase):
    """Unit-level checks on the diff helper."""

    def test_non_dict_input(self):
        self.assertEqual(clean_branch_settings(None, {}), {})
        self.assertEqual(clean_branch_settings("x", {}), {})

    def test_empty_defaults_keep_everything_branch_keyed(self):
        out = clean_branch_settings(
            {"theme": "violet", "till": {"enabled": False}}, {}
        )
        self.assertEqual(
            out, {"theme": "violet", "till": {"enabled": False}}
        )

    def test_equal_values_drop_recursively(self):
        out = clean_branch_settings(
            {
                "receipt": {
                    "footer": "Hi",  # differs
                    "copies": {"customer": True, "staff": False},  # same
                }
            },
            {
                "receipt": {
                    "footer": "Bye",
                    "copies": {"customer": True, "staff": False},
                }
            },
        )
        self.assertEqual(out, {"receipt": {"footer": "Hi"}})

    def test_unknown_and_company_keys_dropped(self):
        out = clean_branch_settings(
            {"etims": {"x": 1}, "automation": {}, "nope": 1, "theme": "slate"},
            {},
        )
        self.assertEqual(out, {"theme": "slate"})
