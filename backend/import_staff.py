"""One-off import of the RICHCOM staff/branch dump (import_data.json).

Usage:
    python import_staff.py --dry-run   # print the plan, write nothing
    python import_staff.py --write     # insert + print generated passwords

Matching (per the dump's instructions): branches by name, employees by
employee_id -> login_code. Re-running updates existing rows instead of
duplicating them.
"""
import argparse
import json
import os
import secrets
from datetime import datetime, timezone

os.environ.setdefault("DJANGO_SETTINGS_MODULE", "config.settings")

import django  # noqa: E402

django.setup()

from accounts.models import User  # noqa: E402
from branches.models import Branch, PosDefaultSettings  # noqa: E402

DATA_PATH = os.path.join(os.path.dirname(__file__), "import_data.json")

# Source role -> accounts.User.Role. The source system allowed multiple
# roles per user; this schema has one role + per-user permission flags
# (all default on), so extra_roles collapse into the primary role.
ROLE_MAP = {
    "super_admin": User.Role.ADMIN,
    "it_support": User.Role.IT_SUPPORT,
    "company_manager": User.Role.COMPANY_MANAGER,
    "company_store_manager": User.Role.COMPANY_STORE_MANAGER,
    "company_accountant": User.Role.COMPANY_ACCOUNTANT,
    "shop_manager": User.Role.BRANCH_MANAGER,
    "shop_cashier": User.Role.BRANCH_ACCOUNTANT,
    "shop_store_manager": User.Role.BRANCH_STORE_MANAGER,
    "employee": User.Role.BRANCH_EMPLOYEE,
    "rider": User.Role.BRANCH_RIDER,
}


def ts(value):
    """Parse a naive source timestamp as UTC."""
    if not value:
        return None
    return datetime.fromisoformat(value).replace(tzinfo=timezone.utc)


def unique_email(email, used):
    """Branch.email is unique; the dump reuses the company email. Keep it
    on the first branch, give later branches a +alias (Gmail still
    delivers these to the base inbox)."""
    if not email:
        return email
    if email not in used:
        used.add(email)
        return email
    local, domain = email.split("@", 1)
    n = 1
    while True:
        candidate = f"{local}+b{n}@{domain}"
        if candidate not in used:
            used.add(candidate)
            return candidate
        n += 1


def pin():
    return f"{secrets.randbelow(900000) + 100000}"


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--write", action="store_true")
    ap.add_argument("--dry-run", action="store_true")
    args = ap.parse_args()
    write = args.write and not args.dry_run

    src = json.load(open(DATA_PATH, encoding="utf-8"))
    report = {"branches": [], "employees": [], "notes": []}

    # --- company -> POS defaults `company` letterhead block ---
    c = src["company"]
    company_block = {
        "name": c["name"].strip(),
        "phone": c["phone_number"],
        "email": c["email"],
        "address": c["location"],
        "website": c["main_website_domain"],
    }
    report["company"] = company_block
    if write:
        obj = PosDefaultSettings.get()
        data = obj.data if isinstance(obj.data, dict) else {}
        data.setdefault("company", {}).update(company_block)
        obj.data = data
        obj.save()

    admin = User.objects.filter(is_superuser=True).first()

    # --- branches ---
    used_emails = set(
        Branch.objects.values_list("email", flat=True)
    )
    branch_id_map = {}
    for b in sorted(src["branches"], key=lambda x: x["id"]):
        email = unique_email((b["email"] or "").strip().lower(), used_emails)
        email_note = "" if email == b["email"].lower() else f"  (alias; source email shared)"
        pw = pin() if write else "******"
        defaults = dict(
            location=b["location"].strip().upper(),
            email=email,
            contact=(b["phone_number"] or "").strip(),
            created_by=admin,
        )
        if write:
            branch, created = Branch.objects.update_or_create(
                name=b["name"].strip().upper(), defaults=defaults
            )
            if created:
                branch.set_password(pw)
                branch.save(update_fields=["password"])
            branch_id_map[b["id"]] = branch.pk
            created_at = ts(b.get("created_at"))
            if created_at:
                Branch.objects.filter(pk=branch.pk).update(created_at=created_at)
            if b.get("is_suspended") and not branch.suspended_at:
                branch.suspended_at = ts(b.get("created_at"))
                branch.save(update_fields=["suspended_at"])
        else:
            branch_id_map[b["id"]] = b["id"]
        report["branches"].append(
            {
                "src_id": b["id"],
                "name": b["name"].strip().upper(),
                "location": defaults["location"],
                "email": email + email_note,
                "contact": defaults["contact"],
                "pos_password": pw,
            }
        )
        dropped = [
            k for k in ("receipt_phone_number", "latitude", "longitude",
                        "maps_url", "is_hidden") if b.get(k) not in (None, "")
        ]
        if dropped:
            report["notes"].append(
                f"{b['name']}: no target field for {', '.join(dropped)} — skipped"
            )

    # --- employees ---
    for e in sorted(src["employees"], key=lambda x: x["id"]):
        role = ROLE_MAP[e["role"]]
        pw = pin() if write else "******"
        fields = dict(
            first_name=e["first_name"],
            last_name=e["last_name"],
            email=e["email"].strip().lower(),
            phone=e["phone_number"] or "",
            role=role,
            status=User.Status.APPROVED if e["status"] == "active" else User.Status.PENDING,
            is_active=e["is_active"],
            date_joined=ts(e["date_joined"]),
        )
        if e["role"] == "super_admin":
            fields.update(is_staff=True, is_superuser=True)
        # Riders had no branches in the source; per the import decision
        # they are allocated to every imported branch.
        branch_pks = [branch_id_map[i] for i in e["branch_ids"] if i in branch_id_map]
        if role == User.Role.BRANCH_RIDER and not branch_pks:
            branch_pks = list(branch_id_map.values())
        if write:
            user, created = User.objects.update_or_create(
                login_code=e["employee_id"], defaults=fields
            )
            if created or not user.has_usable_password():
                user.set_password(pw)
                user.save(update_fields=["password"])
            user.branches.set(branch_pks)
        missing = [i for i in e["branch_ids"] if i not in branch_id_map]
        if missing:
            report["notes"].append(
                f"{e['employee_id']}: unknown source branch_ids {missing} — skipped"
            )
        report["employees"].append(
            {
                "login_code": e["employee_id"],
                "name": f"{e['first_name']} {e['last_name']}",
                "src_role": e["role"],
                "role": role,
                "branches": branch_pks if write else (
                    list(branch_id_map.values())
                    if role == User.Role.BRANCH_RIDER and not e["branch_ids"]
                    else e["branch_ids"]
                ),
                "password": pw,
            }
        )
        if e["extra_roles"]:
            report["notes"].append(
                f"{e['employee_id']} {e['first_name']}: extra_roles "
                f"{e['extra_roles']} -> covered by permission flags (all on)"
            )

    for row in report["employees"]:
        if row["role"].startswith("BRANCH_") and not row["branches"]:
            report["notes"].append(
                f"{row['login_code']} {row['name']}: {row['role']} with NO "
                "branch — allowed by the DB, but admin edits will require "
                "allocating one"
            )

    print(json.dumps(report, indent=2))
    if not write:
        print("\nDRY RUN — nothing written. Re-run with --write to import.")


if __name__ == "__main__":
    main()
