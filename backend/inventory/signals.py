"""Invalidate the serialized item-list caches on any item change.

`BranchItemsView` caches the per-branch serialized counter-item payload
under `pos-items-data:v<ver>:<branch>` and `StoreItemListCreateView`
caches the staff item list under `staff-items:v<ver>:<branch>:<section>`
— every open till polls the former every 10 s, and with ~200 items the
serializer costs ~0.3-0.9 s of pure Python per call. Every
stock/qty/serial/component mutation funnels through a save() on one of
these models (sales adjust `stock_qty` via `item.save(update_fields=`)`,
so save+delete signals cover all paths; `drop_item_caches()` bumps a
version stamp embedded in every key so stale entries are unreachable
(and expire on their 30 s TTL backstop).
"""
from uuid import uuid4

from django.core.cache import cache
from django.db.models.signals import post_delete, post_save
from django.dispatch import receiver

from .models import ItemComponent, ItemSerial, StoreItem
from .utils import scope_branch_token

CATALOG_VERSION_KEY = "stock-catalog-version"


def catalog_version():
    ver = cache.get(CATALOG_VERSION_KEY)
    if ver is None:
        ver = uuid4().hex[:12]
        cache.set(CATALOG_VERSION_KEY, ver, timeout=None)
    return ver


def pos_items_cache_key(branch):
    return (
        f"pos-items-data:v{catalog_version()}"
        f":{scope_branch_token(branch)}"
    )


def staff_items_cache_key(branch, section, include_suspended=False):
    key = (
        f"staff-items:v{catalog_version()}"
        f":{scope_branch_token(branch)}:{section or 'ALL'}"
    )
    return f"{key}:with-suspended" if include_suspended else key


def drop_item_caches():
    """Bump the catalog version — every cached item payload becomes
    unreachable. Called from the save/delete signals below AND directly
    by bulk `.update()` paths (e.g. `ItemTrackStockView`), which fire no
    signals."""
    cache.set(CATALOG_VERSION_KEY, uuid4().hex[:12], timeout=None)


@receiver(post_save, sender=StoreItem)
@receiver(post_delete, sender=StoreItem)
@receiver(post_save, sender=ItemSerial)
@receiver(post_delete, sender=ItemSerial)
@receiver(post_save, sender=ItemComponent)
@receiver(post_delete, sender=ItemComponent)
def _drop_pos_items_cache(**_kwargs):
    drop_item_caches()
