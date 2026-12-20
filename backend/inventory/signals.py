"""Invalidate the serialized POS item-list cache on any item change.

`BranchItemsView` caches the serialized counter-item payload under
`pos-items-data` — every open till polls it every 10 s, and with ~200
items the serializer costs ~0.3-0.9 s of pure Python per call. Every
stock/qty/serial/component mutation funnels through a save() on one of
these models (sales adjust `stock_qty` via `item.save(update_fields=`)`,
so save+delete signals cover all paths. The cache key also has a 30 s
TTL as a backstop.
"""
from django.core.cache import cache
from django.db.models.signals import post_delete, post_save
from django.dispatch import receiver

from .models import ItemComponent, ItemSerial, Section, StoreItem

POS_ITEMS_CACHE_KEY = "pos-items-data"


def staff_items_cache_key(section, include_suspended=False):
    key = f"staff-items:{section or 'ALL'}"
    return f"{key}:with-suspended" if include_suspended else key


STAFF_ITEMS_KEYS = [
    staff_items_cache_key(s, inc)
    for s in Section.values
    for inc in (False, True)
]


def drop_item_caches():
    """Drop the POS + staff item-list caches. Called from the save/delete
    signals below AND directly by bulk `.update()` paths (e.g.
    `ItemTrackStockView`), which fire no signals."""
    cache.delete_many([POS_ITEMS_CACHE_KEY, *STAFF_ITEMS_KEYS])


@receiver(post_save, sender=StoreItem)
@receiver(post_delete, sender=StoreItem)
@receiver(post_save, sender=ItemSerial)
@receiver(post_delete, sender=ItemSerial)
@receiver(post_save, sender=ItemComponent)
@receiver(post_delete, sender=ItemComponent)
def _drop_pos_items_cache(**_kwargs):
    drop_item_caches()
