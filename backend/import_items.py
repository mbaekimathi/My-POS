"""One-off import of the RICHCOM item catalog (import_items.json).

Usage:
    python import_items.py --dry-run   # print the plan, write nothing
    python import_items.py --write     # insert items + clone to branches

Layout: every item is registered once in the main store catalog
(branch=NULL, section=COUNTER), then `clone_catalog_to_branch` copies it
into each of the 4 branch catalogs; per-branch selling prices from
`branch_prices` are applied to the branch copies afterwards.
"""
import argparse
import json
import os
from collections import Counter
from decimal import Decimal

os.environ.setdefault("DJANGO_SETTINGS_MODULE", "config.settings")

import django  # noqa: E402

django.setup()

from django.db import transaction  # noqa: E402
from accounts.models import User  # noqa: E402
from branches.models import Branch  # noqa: E402
from inventory.models import ItemCategory, Section, StoreItem  # noqa: E402
from inventory.services import clone_catalog_to_branch  # noqa: E402

DATA_PATH = os.path.join(os.path.dirname(__file__), "import_items.json")

# No unit of measure in the dump — "PER M"/"PER MTR"/"PER METRE" names
# are sold by length, everything else by the piece.
def uom(name):
    n = name.upper()
    return "METRE" if "PER M" in n else "PCS"


def branch_key(name):
    """'PIPELINE BRANCH' -> 'PIPELINE' (branch_prices key)."""
    return name.replace(" BRANCH", "").strip()


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--write", action="store_true")
    ap.add_argument("--dry-run", action="store_true")
    args = ap.parse_args()
    write = args.write and not args.dry_run

    items = json.load(open(DATA_PATH, encoding="utf-8"))
    admin = User.objects.filter(is_superuser=True).first()
    branches = list(Branch.objects.order_by("id"))

    # Skip rule: name already exists in that category (per dump
    # instructions). The catalog is fresh so this only catches
    # intra-dump duplicates.
    seen, plan, skipped = set(), [], []
    for it in items:
        if it["is_suspended"]:  # user choice: suspended items left out
            skipped.append(it["name"])
            continue
        key = (it["category"].strip().upper(), it["name"].strip().upper())
        if key in seen or StoreItem.objects.filter(
            branch__isnull=True,
            section=Section.COUNTER,
            name__iexact=it["name"].strip(),
            category__name__iexact=it["category"].strip(),
        ).exists():
            skipped.append(it["name"])
            continue
        seen.add(key)
        plan.append(it)

    cat_names = sorted({it["category"].strip().upper() for it in plan})
    price_overrides = sum(
        len([k for k in it["branch_prices"] if k]) for it in plan
    )
    print(f"Items in dump:   {len(items)}")
    print(f"Skipped (dup):   {len(skipped)} {skipped if skipped else ''}")
    print(f"To import:       {len(plan)}")
    print(f"Categories:      {len(cat_names)}")
    print(f"Branch prices:   {price_overrides} cell overrides across {len(branches)} branches")
    print(f"Suspended:       {sum(1 for it in plan if it['is_suspended'])}")
    print(f"Serial-tracked:  {sum(1 for it in plan if it['track_serial_number'])}")
    print(f"Metre-priced:    {[it['name'] for it in plan if uom(it['name']) == 'METRE']}")
    print(f"Price <= 1:      {[it['name'] for it in plan if it['shop_price'] <= 1]}")
    print("\nPer category:")
    for name, n in sorted(Counter(it["category"].upper() for it in plan).items()):
        print(f"  {name}: {n}")

    if not write:
        print("\nDRY RUN — nothing written. Re-run with --write to import.")
        return

    with transaction.atomic():
        cats = {}
        for name in cat_names:
            cats[name] = ItemCategory.objects.create(
                section=Section.COUNTER, name=name
            )

        for it in plan:
            shop = Decimal(str(it["shop_price"]))
            floor = it.get("minimum_selling_price")
            # Project convention (see import_portions.py): the source's
            # lower price floor is kept as "MIN PRICE x" in the
            # description — StoreItem has only the single sell price.
            desc = (it.get("description") or "").strip()
            if floor is not None and Decimal(str(floor)) != shop:
                amt = f"{Decimal(str(floor)):f}".rstrip("0").rstrip(".")
                note = f"MIN PRICE {amt}"
                desc = f"{desc} · {note}" if desc else note
            StoreItem.objects.create(
                section=Section.COUNTER,
                category=cats[it["category"].strip().upper()],
                name=it["name"].strip(),
                unit_of_measure=uom(it["name"]),
                description=desc,
                for_sale=True,
                min_selling_price=shop,
                track_stock=bool(it["deduct_stock_on_sale"]),
                track_serials=bool(it["track_serial_number"]),
                stock_qty=0,
                low_stock_alert=bool(it["low_stock_notify"]),
                low_stock_level=it["low_stock_threshold"] or 0,
                is_suspended=bool(it["is_suspended"]),
                created_by=admin,
            )

    # Clone the new COUNTER catalog into every branch, then apply the
    # per-branch prices from branch_prices onto the clones.
    for branch in branches:
        stats = clone_catalog_to_branch(branch, sections=[Section.COUNTER], user=admin)
        print(f"{branch.name}: cloned {stats}")

    by_name = {it["name"].strip(): it for it in plan}
    for branch in branches:
        key = branch_key(branch.name)
        updates = 0
        for b_item in StoreItem.objects.filter(branch=branch, section=Section.COUNTER):
            src = by_name.get(b_item.name)
            if not src:
                continue
            price = src["branch_prices"].get(key)
            if price is not None and Decimal(str(price)) != b_item.min_selling_price:
                b_item.min_selling_price = Decimal(str(price))
                b_item.save(update_fields=["min_selling_price"])
                updates += 1
        print(f"{branch.name}: {updates} branch-price overrides applied")

    print(
        f"\nDone: {StoreItem.objects.filter(branch__isnull=True).count()} main items, "
        f"{StoreItem.objects.exclude(branch__isnull=True).count()} branch copies."
    )


if __name__ == "__main__":
    main()
