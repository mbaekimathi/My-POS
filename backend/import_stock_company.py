"""One-off import of COMPANY STORE stock-ins (import_stock_company.json).

Every items[].stock_ins[] entry becomes one StockMovement(kind=STOCK_IN)
on the main-store catalog item (branch=NULL = COMPANY STORE), with the
source quantity / buying_price / supplier / timestamp preserved.
transfers[] is history only and is ignored. No payments are recorded
(paid stays NULL). Item.stock_qty is incremented per entry and
last_buying_price is taken from the entry with the latest stocked_in_at.

Usage:
    venv/Scripts/python.exe import_stock_company.py --dry-run
    venv/Scripts/python.exe import_stock_company.py --write
"""
import argparse
import json
import os
from datetime import datetime, timezone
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
from django.db.models import Q  # noqa: E402
from accounts.models import User  # noqa: E402
from inventory.models import (  # noqa: E402
    ItemSerial,
    StockMovement,
    StoreItem,
    Supplier,
)

DATA_PATH = os.path.join(
    os.path.dirname(__file__), "import_stock_company.json"
)

# "COMPANY STORE" is the main store — StoreItem.branch = NULL.
BRANCH = None


def parse_ts(value):
    """'2026-11-12 14:24:32.897819' -> aware datetime, stored verbatim.

    The dump values are the raw DB column values (Django writes UTC to
    MySQL under USE_TZ), so they are interpreted as UTC."""
    return datetime.strptime(value, "%Y-%m-%d %H:%M:%S.%f").replace(
        tzinfo=timezone.utc
    )


def find_user(full_name):
    first, _, last = full_name.strip().partition(" ")
    user = User.objects.filter(
        first_name__iexact=first, last_name__iexact=last
    ).first()
    if user is None:
        raise SystemExit(f"User not found: {full_name!r}")
    return user


def find_item(name, category):
    matches = StoreItem.objects.filter(
        branch=BRANCH, name__iexact=name, category__name__iexact=category
    )
    if matches.count() != 1:
        # Retry name-only to show a useful diagnostic.
        loose = StoreItem.objects.filter(branch=BRANCH, name__iexact=name)
        raise SystemExit(
            f"Item match failed for {name!r} in {category!r}: "
            f"{matches.count()} exact matches "
            f"(name-only matches: "
            f"{[(i.pk, i.category.name) for i in loose]})"
        )
    return matches.get()


def get_supplier(payload):
    """payload: {'name':..,'phone':..} or None -> Supplier or None."""
    if payload is None:
        return None
    supplier, created = Supplier.objects.get_or_create(
        name=payload["name"].strip(),
        defaults={"contact": (payload.get("phone") or "").strip()},
    )
    return supplier


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--write", action="store_true")
    ap.add_argument("--dry-run", action="store_true")
    args = ap.parse_args()
    write = args.write and not args.dry_run

    data = json.load(open(DATA_PATH, encoding="utf-8"))
    if data["branch"] != "COMPANY STORE":
        raise SystemExit(f"Unexpected branch: {data['branch']!r}")

    # ---- Plan ----------------------------------------------------------
    plan = []  # (item, [entry dicts])
    problems = []
    users = {}
    for it in data["items"]:
        item = find_item(it["item_name"], it["category"])
        entries = []
        total = Decimal("0")
        for e in it["stock_ins"]:
            qty = Decimal(str(e["quantity"]))
            total += qty
            by = e["stocked_in_by"].strip().upper()
            users.setdefault(by, find_user(by))
            serials = e.get("serial_numbers") or []
            if len(serials) != int(qty) and serials:
                problems.append(
                    f"{it['item_name']}: {len(serials)} serials vs qty {qty}"
                )
            entries.append(
                {
                    "qty": qty,
                    "price": (
                        Decimal(str(e["buying_price"]))
                        if e.get("buying_price") is not None
                        else None
                    ),
                    "supplier": e.get("supplier"),
                    "at": parse_ts(e["stocked_in_at"]),
                    "by": users[by],
                    "serials": serials,
                    "note": e.get("note", ""),
                }
            )
        if total != Decimal(str(it["stock_quantity"])):
            problems.append(
                f"{it['item_name']}: entries sum {total} "
                f"!= stock_quantity {it['stock_quantity']}"
            )
        plan.append((item, entries))

    if problems:
        for p in problems:
            print("PROBLEM:", p)
        raise SystemExit("Fix the payload before importing.")

    # ---- Dry-run report -------------------------------------------------
    grand_qty = Decimal("0")
    grand_val = Decimal("0")
    n_movements = 0
    n_serials = 0
    supplier_names = {}
    for item, entries in plan:
        sub_qty = sum(e["qty"] for e in entries)
        sub_val = sum(
            e["qty"] * e["price"] for e in entries if e["price"] is not None
        )
        grand_qty += sub_qty
        grand_val += sub_val
        n_movements += len(entries)
        n_serials += sum(len(e["serials"]) for e in entries)
        for e in entries:
            if e["supplier"]:
                supplier_names[e["supplier"]["name"]] = e["supplier"].get(
                    "phone"
                )
        latest = max(e["at"] for e in entries)
        lbp = next(
            (e["price"] for e in entries if e["at"] == latest), None
        )
        print(
            f"  #{item.pk:<4} {item.name:<32} "
            f"[{item.category.name}] {len(entries)} movement(s) "
            f"+{sub_qty} -> qty {item.stock_qty + sub_qty} "
            f"value {sub_val}  last_buying_price -> {lbp}"
        )
        for e in entries:
            sup = (
                f"{e['supplier']['name']} {e['supplier'].get('phone') or ''}"
                if e["supplier"]
                else "(no supplier)"
            )
            est = " [estimated]" if "estimated" in e["note"] else ""
            print(
                f"      {e['at']:%Y-%m-%d %H:%M}  qty {e['qty']:<8} "
                f"@ {e['price']}  {sup}  by {e['by'].first_name} "
                f"{e['by'].last_name}{est}"
            )
    print(
        f"\n{len(plan)} items, {n_movements} STOCK_IN movements, "
        f"{n_serials} serials, {grand_qty} units, "
        f"KES {grand_val} total"
    )
    print(f"Suppliers touched: {sorted(supplier_names)}")

    if not write:
        print("\nDRY RUN — pass --write to apply.")
        return

    # ---- Apply -----------------------------------------------------------
    with transaction.atomic():
        for item, entries in plan:
            add = Decimal("0")
            for e in sorted(entries, key=lambda x: x["at"]):
                supplier = get_supplier(e["supplier"])
                add += e["qty"]
                mv = StockMovement.objects.create(
                    item=item,
                    kind=StockMovement.Kind.STOCK_IN,
                    qty=e["qty"],
                    serials=e["serials"],
                    buying_price=e["price"],
                    supplier=supplier,
                    paid=None,
                    created_by=e["by"],
                )
                # created_at is auto_now_add — overwrite with the source
                # timestamp post-insert.
                StockMovement.objects.filter(pk=mv.pk).update(
                    created_at=e["at"]
                )
                for sn in e["serials"]:
                    ItemSerial.objects.get_or_create(
                        item=item, serial_number=sn
                    )
            item.stock_qty = (item.stock_qty or Decimal("0")) + add
            update_fields = ["stock_qty"]
            latest = max(e["at"] for e in entries)
            lbp = next(
                e["price"] for e in entries if e["at"] == latest
            )
            if lbp is not None:
                item.last_buying_price = lbp
                update_fields.append("last_buying_price")
            item.save(update_fields=update_fields)
    print("WROTE stock-ins.")


if __name__ == "__main__":
    main()
