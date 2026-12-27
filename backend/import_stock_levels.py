"""Bulk stock + price update from a cross-branch stock export CSV
(import_stock_levels.csv).

The CSV's item_id column belongs to the source database — items are
matched by NAME (whitespace/case-normalised) within each scope, the
same key `find_or_create_counterpart` / the branch overview use.

Per row:
  - main-store copy (branch=NULL): stock_qty <- "COMPANY STORE stock",
    min_selling_price <- "min_selling_price"
  - each "<BRANCH> stock"/"<BRANCH> price" column pair updates that
    branch's copy (matched by branch_key() on the column prefix)

"total stock" is a report column and is ignored. Items not found in a
scope are reported, not created. Negative quantities are kept (the app
allows them on untracked items).

Usage:
    venv/Scripts/python.exe import_stock_levels.py --dry-run
    venv/Scripts/python.exe import_stock_levels.py --write
"""
import argparse
import csv
import os
from decimal import Decimal, InvalidOperation

os.environ.setdefault("DJANGO_SETTINGS_MODULE", "config.settings")

try:
    from dotenv import load_dotenv  # noqa: E402

    load_dotenv()
except Exception:  # noqa: BLE001
    pass

import django  # noqa: E402

django.setup()

from django.db import transaction  # noqa: E402
from branches.models import Branch  # noqa: E402
from inventory.models import StoreItem  # noqa: E402

DATA_PATH = os.path.join(
    os.path.dirname(__file__), "import_stock_levels.csv"
)


def norm(name):
    return " ".join((name or "").split()).upper()


def num(value):
    value = (value or "").strip()
    return Decimal(value) if value else None


def branch_key(name):
    """'PIPELINE BRANCH' -> 'PIPELINE' (CSV column prefix)."""
    return name.replace(" BRANCH", "").strip()


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--write", action="store_true")
    ap.add_argument("--dry-run", action="store_true")
    args = ap.parse_args()
    write = args.write and not args.dry_run

    with open(DATA_PATH, encoding="utf-8-sig", newline="") as fh:
        rows = list(csv.DictReader(fh))

    # Map "<X> stock"/"<X> price" column pairs to branches.
    branches = {branch_key(b.name): b for b in Branch.objects.all()}
    header = rows[0].keys() if rows else []
    col_pairs = {}  # branch -> (stock_col, price_col)
    for col in header:
        if col.endswith(" stock"):
            key = col[: -len(" stock")]
            if key in branches:
                col_pairs[branches[key]] = (col, f"{key} price")
    company_col = "COMPANY STORE stock"

    # name -> item, per scope (None = company store).
    items_by_scope = {}
    dupes = []
    for it in StoreItem.objects.all():
        scope = it.branch_id
        key = norm(it.name)
        bucket = items_by_scope.setdefault(scope, {})
        if key in bucket:
            dupes.append((scope, it.name))
            continue  # keep the lowest-id copy
        bucket[key] = it

    updates = []  # (item, new_stock or None, new_price or None, where)
    missing = []
    for row in rows:
        name = norm(row["item_name"])
        if not name:
            continue
        base_price = num(row.get("min_selling_price"))

        # Company store row.
        main_item = items_by_scope.get(None, {}).get(name)
        if main_item:
            updates.append(
                (main_item, num(row.get(company_col)), base_price, "STORE")
            )
        else:
            missing.append(("STORE", row["item_name"]))

        for branch, (stock_col, price_col) in col_pairs.items():
            item = items_by_scope.get(branch.pk, {}).get(name)
            if item is None:
                missing.append((branch_key(branch.name), row["item_name"]))
                continue
            updates.append(
                (item, num(row.get(stock_col)), num(row.get(price_col)),
                 branch_key(branch.name))
            )

    changed = []
    for item, new_stock, new_price, where in updates:
        fields = {}
        if new_stock is not None and item.stock_qty != new_stock:
            fields["stock_qty"] = (item.stock_qty, new_stock)
        if new_price is not None and item.min_selling_price != new_price:
            fields["min_selling_price"] = (
                item.min_selling_price, new_price
            )
        if fields:
            changed.append((item, where, fields))

    print(f"CSV rows:          {len(rows)}")
    print(f"Branch columns:    {[branch_key(b.name) for b in col_pairs]}")
    print(f"Rows resolved:     {len(updates)} item-scope pairs")
    print(f"To change:         {len(changed)}")
    print(f"Unchanged:         {len(updates) - len(changed)}")
    if dupes:
        print(f"Name dupes in DB (lowest id kept): {dupes}")
    miss_map = {}
    for where, name in missing:
        miss_map.setdefault(where, []).append(name)
    for where, names in miss_map.items():
        print(f"Missing in {where}: {len(names)} -> {names[:15]}")

    print("\nSample changes (first 30):")
    for item, where, fields in changed[:30]:
        parts = ", ".join(
            f"{k}: {old} -> {new}" for k, (old, new) in fields.items()
        )
        print(f"  [{where}] {item.name}: {parts}")

    if not write:
        print("\nDRY RUN — nothing written. Re-run with --write to apply.")
        return

    with transaction.atomic():
        for item, where, fields in changed:
            for k, (_, new) in fields.items():
                setattr(item, k, new)
            item.save(update_fields=list(fields.keys()))
    print(f"\nDone: {len(changed)} items updated.")


if __name__ == "__main__":
    main()
