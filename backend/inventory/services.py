"""Branch-catalog helpers.

The main store catalog (`branch=NULL` ItemCategory / StoreItem rows) is
the template: registering a branch with "use same stock" for a section
clones that section's rows — categories, items, combos and production
links — into the branch's own catalog at qty 0 (no serials, no
movements), so the branch always stands on its own.
"""

from django.db import transaction

from .models import (
    ItemCategory,
    ItemComponent,
    ProductionLink,
    Section,
    StoreItem,
)


@transaction.atomic
def clone_catalog_to_branch(branch, sections=None, user=None):
    """Copy main-store catalog rows for `sections` (default: all) into
    `branch`'s catalog. Returns {section: {"categories": n, "items": n}}.
    Sections the branch already has items in are skipped, so calling it
    twice (or on an existing branch) is safe.
    """
    sections = list(sections) if sections else list(Section.values)
    stats = {}
    item_map = {}

    for section in sections:
        if StoreItem.objects.filter(branch=branch, section=section).exists():
            stats[section] = {"categories": 0, "items": 0}
            continue

        cat_map = {}
        for cat in ItemCategory.objects.filter(
            branch__isnull=True, section=section
        ):
            new_cat = ItemCategory.objects.create(
                branch=branch, section=section, name=cat.name
            )
            cat_map[cat.pk] = new_cat

        count = 0
        for item in StoreItem.objects.filter(
            branch__isnull=True, section=section
        ).select_related("category"):
            category = cat_map.get(item.category_id)
            if category is None:
                # Category rows are per-branch; if the item's category
                # wasn't cloned (e.g. inconsistent source data) make it.
                category = ItemCategory.objects.create(
                    branch=branch,
                    section=section,
                    name=item.category.name,
                )
                cat_map[item.category_id] = category
            clone = StoreItem.objects.create(
                branch=branch,
                section=item.section,
                category=category,
                name=item.name,
                unit_of_measure=item.unit_of_measure,
                description=item.description,
                image=item.image,
                for_sale=item.for_sale,
                min_selling_price=item.min_selling_price,
                last_buying_price=item.last_buying_price,
                track_stock=item.track_stock,
                track_serials=item.track_serials,
                stock_qty=0,
                low_stock_alert=item.low_stock_alert,
                low_stock_level=item.low_stock_level,
                is_suspended=item.is_suspended,
                created_by=user,
            )
            item_map[item.pk] = clone
            count += 1

        stats[section] = {"categories": len(cat_map), "items": count}

    # Combos + production links whose endpoints were all cloned get
    # remapped copies — they may span sections (shelf -> counter).
    for comp in ItemComponent.objects.filter(
        combo__branch__isnull=True
    ).select_related("combo", "item"):
        combo = item_map.get(comp.combo_id)
        item = item_map.get(comp.item_id)
        if combo and item:
            ItemComponent.objects.create(
                combo=combo, item=item, portions=comp.portions
            )

    for link in ProductionLink.objects.filter(
        shelf_item__branch__isnull=True
    ).select_related("shelf_item", "counter_item"):
        shelf = item_map.get(link.shelf_item_id)
        counter = item_map.get(link.counter_item_id)
        if shelf and counter:
            ProductionLink.objects.create(
                shelf_item=shelf, counter_item=counter,
                yield_qty=link.yield_qty,
            )

    return stats


def find_or_create_counterpart(item, branch, user=None):
    """The item on `branch`'s catalog matching `item` (a source-branch
    item in a transfer) — matched by name + section, auto-created
    (category included) when missing so receiving branches' catalogs
    stay aligned with what physically arrives."""
    match = StoreItem.objects.filter(
        branch=branch, section=item.section, name__iexact=item.name
    ).first()
    if match is not None:
        return match
    category = ItemCategory.objects.filter(
        branch=branch,
        section=item.category.section,
        name__iexact=item.category.name,
    ).first()
    if category is None:
        category = ItemCategory.objects.create(
            branch=branch,
            section=item.category.section,
            name=item.category.name,
        )
    return StoreItem.objects.create(
        branch=branch,
        section=item.section,
        category=category,
        name=item.name,
        unit_of_measure=item.unit_of_measure,
        description=item.description,
        image=item.image,
        for_sale=item.for_sale,
        min_selling_price=item.min_selling_price,
        last_buying_price=item.last_buying_price,
        track_stock=item.track_stock,
        track_serials=item.track_serials,
        stock_qty=0,
        low_stock_alert=item.low_stock_alert,
        low_stock_level=item.low_stock_level,
        created_by=user,
    )
