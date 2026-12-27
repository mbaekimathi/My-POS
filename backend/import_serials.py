"""Bulk serial-number update from the stock export's serial columns
(import_serials.csv — same sheet as import_stock_levels.csv plus
`tracks_serial` and per-branch `serials` lists).

Mirrors StoreItemSerializer._sync_serials semantics: a serial-tracked
item's ItemSerial rows are replaced with the sheet's list (in_transit
rows are never removed) and stock_qty is derived from the serial count.
`tracks_serial=yes` also forces track_stock on (the form requires it);
`no` clears the flag and deletes existing serial rows. Serial cells on
`no` rows are ignored with a warning.

Usage:
    venv/Scripts/python.exe import_serials.py --dry-run
    venv/Scripts/python.exe import_serials.py --write
"""
import argparse
import csv
import os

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
from inventory.models import ItemSerial, StoreItem  # noqa: E402

DATA_PATH = os.path.join(os.path.dirname(__file__), "import_serials.csv")


def norm(name):
    return " ".join((name or "").split()).upper()


def serials_of(cell):
    return [
        s.strip() for s in (cell or "").split(",") if s.strip()
    ]


def branch_key(name):
    return name.replace(" BRANCH", "").strip()


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--write", action="store_true")
    ap.add_argument("--dry-run", action="store_true")
    args = ap.parse_args()
    write = args.write and not args.dry_run

    with open(DATA_PATH, encoding="utf-8-sig", newline="") as fh:
        rows = list(csv.DictReader(fh))

    branches = {branch_key(b.name): b for b in Branch.objects.all()}

    items_by_scope = {}
    for it in StoreItem.objects.all():
        items_by_scope.setdefault(it.branch_id, {}).setdefault(
            norm(it.name), it
        )
    serials_by_item = {}
    for s in ItemSerial.objects.all():
        serials_by_item.setdefault(s.item_id, set()).add(s.serial_number)

    plan = []  # (item, where, flag, wanted_serials or None)
    missing, stray_serials = [], []
    for row in rows:
        name = norm(row["item_name"])
        if not name:
            continue
        flag = (row.get("tracks_serial") or "").strip().lower() == "yes"

        main_item = items_by_scope.get(None, {}).get(name)
        if main_item:
            plan.append((main_item, "STORE", flag, [] if flag else None))
        else:
            missing.append(("STORE", row["item_name"]))

        for key, branch in branches.items():
            item = items_by_scope.get(branch.pk, {}).get(name)
            if item is None:
                missing.append((key, row["item_name"]))
                continue
            cell = row.get(f"{key} serials")
            wanted = serials_of(cell)
            if not flag and wanted:
                stray_serials.append((key, row["item_name"], wanted))
            plan.append(
                (item, key, flag, wanted if flag else None)
            )

    # Summarise.
    creates, deletes, flag_changes, qty_changes = 0, 0, 0, 0
    mismatches = []
    for item, where, flag, wanted in plan:
        if item.track_serials != flag:
            flag_changes += 1
        if wanted is None:
            deletes += len(serials_by_item.get(item.pk, ()))
        else:
            existing = serials_by_item.get(item.pk, set())
            creates += len([s for s in wanted if s not in existing])
            deletes += len(
                [s for s in existing if s not in set(wanted)]
            )
            if item.stock_qty != len(wanted):
                qty_changes += 1

    print(f"CSV rows:        {len(rows)}")
    print(f"Item-scope rows: {len(plan)}")
    print(f"Flag changes:    {flag_changes}")
    print(f"Serials to add:  {creates}")
    print(f"Serials to drop: {deletes}")
    print(f"stock_qty fixes: {qty_changes}")
    if missing:
        by = {}
        for where, n in missing:
            by.setdefault(where, []).append(n)
        for where, names in by.items():
            print(f"Missing in {where}: {len(names)} {names[:10]}")
    if stray_serials:
        print("Serials listed on non-tracked rows (ignored):")
        for where, n, sers in stray_serials:
            print(f"  [{where}] {n}: {sers}")

    print("\nSerial plan (tracked rows):")
    for item, where, flag, wanted in plan:
        if flag:
            print(f"  [{where}] {item.name}: {len(wanted)} serials")

    if not write:
        print("\nDRY RUN — nothing written. Re-run with --write to apply.")
        return

    with transaction.atomic():
        for item, where, flag, wanted in plan:
            fields = []
            if item.track_serials != flag:
                item.track_serials = flag
                fields.append("track_serials")
            if flag and not item.track_stock:
                item.track_stock = True
                fields.append("track_stock")
            if wanted is None:
                if flag:
                    item.stock_qty = 0
                    fields.append("stock_qty")
                ItemSerial.objects.filter(item=item).delete()
            else:
                qs = ItemSerial.objects.filter(item=item)
                qs.exclude(serial_number__in=wanted).filter(
                    in_transit=False
                ).delete()
                existing = set(
                    qs.values_list("serial_number", flat=True)
                )
                ItemSerial.objects.bulk_create(
                    ItemSerial(item=item, serial_number=n)
                    for n in dict.fromkeys(wanted)
                    if n not in existing
                )
                count = ItemSerial.objects.filter(item=item).count()
                if item.stock_qty != count:
                    item.stock_qty = count
                    fields.append("stock_qty")
            if fields:
                item.save(update_fields=fields)

    print(
        f"\nDone: {creates} serials added, {deletes} removed, "
        f"{flag_changes} flag changes."
    )


if __name__ == "__main__":
    main()
