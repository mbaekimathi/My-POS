"""Combination decomposition helpers for sale-line tallies.

Every report shows the items INSIDE a combination, not the combo
itself: qty x portions counts toward each component item while the
money stays on the combination line (reported separately)."""

from decimal import Decimal, InvalidOperation

from django.db.models import Q

from .models import ItemComponent


def comp_parts(components):
    """Parse [{item, portions}] recipe entries -> (item_id, portions)."""
    for comp in components or []:
        try:
            yield int(comp["item"]), Decimal(str(comp["portions"]))
        except (KeyError, TypeError, ValueError, InvalidOperation):
            continue


def combo_item_ids():
    """Every item currently registered as a combination."""
    return set(ItemComponent.objects.values_list("combo_id", flat=True))


def combo_line_filter(item_ids=None):
    """Q matching SaleLines that decompose: snapshot present OR the
    item is a registered combination now (covers lines sold before
    the recipe existed, or written by a path that didn't snapshot)."""
    q = ~Q(components=[])
    if item_ids is None:
        item_ids = combo_item_ids()
    if item_ids:
        q |= Q(item__in=item_ids)
    return q


def effective_components(rows):
    """Per-row recipe for SaleLine values-rows ({item, components, ...}).

    Returns a list aligned with `rows`: the snapshot stored on the
    line when present, else the item's CURRENT recipe — so lines sold
    before the recipe existed still decompose into components."""
    missing = {r["item"] for r in rows if not r["components"]}
    recipes = {}
    if missing:
        for c in ItemComponent.objects.filter(
            combo_id__in=missing
        ).values("combo_id", "item_id", "portions"):
            recipes.setdefault(c["combo_id"], []).append(
                {"item": c["item_id"], "portions": str(c["portions"])}
            )
    return [r["components"] or recipes.get(r["item"], []) for r in rows]
