"""Create catalog items that exist in import_stock_levels.csv but are
missing from this database (main store + every branch), then let
import_stock_levels.py apply the exact stock/price values.

Follows the import_items.py layout: COUNTER section, for_sale,
track_stock on, "PER M*" names sold by the metre. Names are matched
whitespace/case-normalised; CSV rows with a repeated name produce one
item (the updater's later row wins on values).

Usage:
    venv/Scripts/python.exe import_missing_items.py --dry-run
    venv/Scripts/python.exe import_missing_items.py --write
"""
import argparse
import csv
import os
from decimal import Decimal

os.environ.setdefault("DJANGO_SETTINGS_MODULE", "config.settings")

try:
    from dotenv import load_dotenv  # noqa: E402

    load_dotenv()
except Exception:  # noqa: BLE001
    pass

import django  # noqa: E402

django.setup()

from django.db import transaction  # noqa: E402
from accounts.models import User  # noqa: E402
from branches.models import Branch  # noqa: E402
from inventory.models import ItemCategory, Section, StoreItem  # noqa: E402

DATA_PATH = os.path.join(
    os.path.dirname(__file__), "import_stock_levels.csv"
)


def norm(name):
    return " ".join((name or "").split()).upper()


def uom(name):
    return "METRE" if "PER M" in name.upper() else "PCS"


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--write", action="store_true")
    ap.add_argument("--dry-run", action="store_true")
    args = ap.parse_args()
    write = args.write and not args.dry_run

    with open(DATA_PATH, encoding="utf-8-sig", newline="") as fh:
        rows = list(csv.DictReader(fh))

    existing = {
        (it.branch_id, norm(it.name))
        for it in StoreItem.objects.all()
    }

    # One entry per unique name (first row wins for catalog fields).
    to_create = {}
    for row in rows:
        key = norm(row["item_name"])
        if not key:
            continue
        if key in to_create:
            continue
        needs_main = (None, key) not in existing
        needs_branch = any(
            (b.pk, key) not in existing for b in Branch.objects.all()
        )
        if needs_main or needs_branch:
            to_create[key] = row

    print(f"CSV rows: {len(rows)}, missing items to create: {len(to_create)}")
    for row in to_create.values():
        print(
            f"  + {row['item_name'].strip()} [{row['category'].strip()}]"
        )
    if not write:
        print("\nDRY RUN — nothing written. Re-run with --write to apply.")
        return

    admin = User.objects.filter(is_superuser=True).first()
    branches = list(Branch.objects.order_by("id"))

    def category(branch, name):
        cat, _ = ItemCategory.objects.get_or_create(
            branch=branch, section=Section.COUNTER, name=name.strip()
        )
        return cat

    with transaction.atomic():
        for row in to_create.values():
            name = row["item_name"].strip()
            cat_name = row["category"].strip()
            try:
                price = Decimal(row["min_selling_price"].strip() or "0")
            except Exception:  # noqa: BLE001
                price = None
            for scope in [None, *branches]:
                if (getattr(scope, "pk", None), norm(name)) in existing:
                    continue
                StoreItem.objects.create(
                    branch=scope,
                    section=Section.COUNTER,
                    category=category(scope, cat_name),
                    name=name,
                    unit_of_measure=uom(name),
                    for_sale=True,
                    min_selling_price=price,
                    track_stock=True,
                    stock_qty=0,
                    created_by=admin,
                )

    print(f"\nDone: {len(to_create)} items created in each missing scope.")
    print("Run: venv/Scripts/python.exe import_stock_levels.py --write")


if __name__ == "__main__":
    main()
