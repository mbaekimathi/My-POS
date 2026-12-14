"""Seed items/categories/production links from the Raya portions sheet.

Run:  venv/Scripts/python.exe import_portions.py
Reads portions_extract.json (extracted via pymupdf find_tables).
"""
import json
import re
from decimal import Decimal

import django
import os

os.environ.setdefault("DJANGO_SETTINGS_MODULE", "config.settings")
django.setup()

from django.db import transaction
from inventory.models import (
    ItemCategory,
    ProductionLink,
    Section,
    StockMovement,
    StoreItem,
)

DATA = json.load(open("portions_extract.json"))

SHELF_CATEGORY = "RAW MATERIALS"
COUNTER_UOM = "PORTION"
OPENING_STOCK = Decimal("10")


def clean(s):
    return re.sub(r"\s+", " ", (s or "")).strip()


def up(s):
    return clean(s).upper()


def num(s):
    """Leading number from e.g. '0.62 kg', '1 whole chicken', '1.5'."""
    m = re.match(r"[\d,]*\.?\d+", (s or "").strip())
    return Decimal(m.group(0).replace(",", "")) if m else None


def money(s):
    return num(s)


def unit_of(qty_text):
    t = (qty_text or "").lower()
    if "kg" in t:
        return "KG"
    if "litre" in t:
        return "LITRE"
    if "chicken" in t:
        return "WHOLE CHICKEN"
    if "pack" in t:
        return "PACK"
    if "loaf" in t:
        return "LOAF"
    if "tray" in t:
        return "TRAY"
    return None


# ---- collect menu rows -------------------------------------------------
menu_rows = []          # (category, item, src1, qty1, src2, qty2, portions, min, shop)
shelf_units = {}        # shelf name -> unit

for page, rows in DATA.items():
    if page == "page1":
        continue
    for r in rows[1:]:
        cat, item, s1, q1, s2, q2, portions, pmin, pshop = r
        menu_rows.append([up(cat), up(item), up(s1), clean(q1),
                          up(s2), clean(q2), clean(portions),
                          money(pmin), money(pshop)])
        for src, qty in ((s1, q1), (s2, q2)):
            name = up(src)
            if not name:
                continue
            u = unit_of(qty)
            if u and name not in shelf_units:
                shelf_units[name] = u
            elif name not in shelf_units:
                shelf_units[name] = None

# page-1 yield-table items not already referenced by the menu
for r in DATA["page1"][1:]:
    name = up(r[0])
    if name.startswith("MINCED MEAT"):
        continue  # variants of MINCED MEAT — the menu uses the base item
    if name not in shelf_units:
        shelf_units[name] = unit_of(r[1]) or "KG"

for name, u in shelf_units.items():
    if u is None:
        shelf_units[name] = "KG"

# ---- build -------------------------------------------------------------
with transaction.atomic():
    cats = {}
    cat_shelf = ItemCategory.objects.create(
        section=Section.SHELF, name=SHELF_CATEGORY
    )
    for c in sorted({r[0] for r in menu_rows}):
        cats[c] = ItemCategory.objects.create(
            section=Section.COUNTER, name=c
        )

    shelf = {}
    for name, uom in sorted(shelf_units.items()):
        shelf[name] = StoreItem.objects.create(
            section=Section.SHELF,
            category=cat_shelf,
            name=name,
            unit_of_measure=uom,
            track_stock=True,
            stock_qty=OPENING_STOCK,
        )

    counter = {}
    links = []
    defaults = []
    for cat, item, s1, q1, s2, q2, portions, pmin, pshop in menu_rows:
        if item in counter:
            print("DUPLICATE ITEM:", item)
        desc = f"MIN PRICE {pmin}" if pmin is not None and pmin != pshop else ""
        ci = StoreItem.objects.create(
            section=Section.COUNTER,
            category=cats[cat],
            name=item,
            unit_of_measure=COUNTER_UOM,
            description=desc,
            for_sale=True,
            min_selling_price=pshop,
            track_stock=True,
            stock_qty=OPENING_STOCK,
        )
        counter[item] = ci
        p = Decimal(portions) if portions else Decimal("1")
        for src, qty in ((s1, q1), (s2, q2)):
            if not src:
                continue
            q = num(qty)
            if q is None:
                yield_qty = Decimal("1")
                defaults.append(f"{item} <- {src}: qty blank, yield=1")
            else:
                yield_qty = p / q
                if not portions:
                    defaults.append(f"{item} <- {src}: portions blank, yield={yield_qty}")
            links.append(
                ProductionLink(
                    shelf_item=shelf[src],
                    counter_item=ci,
                    yield_qty=yield_qty,
                )
            )
    ProductionLink.objects.bulk_create(links)

    movements = [
        StockMovement(
            item=i,
            kind=StockMovement.Kind.STOCK_IN,
            qty=OPENING_STOCK,
            reason="OPENING STOCK",
        )
        for i in list(shelf.values()) + list(counter.values())
    ]
    StockMovement.objects.bulk_create(movements)

print(f"categories: {ItemCategory.objects.count()}")
print(f"shelf items: {len(shelf)}")
print(f"counter items: {len(counter)}")
print(f"production links: {len(links)}")
print(f"stock movements: {len(movements)}")
print(f"\n--- {len(defaults)} links with defaulted yield ---")
for d in defaults:
    print(" ", d)
