from django.db import migrations


def forwards(apps, schema_editor):
    StoreItem = apps.get_model("inventory", "StoreItem")
    ItemComponent = apps.get_model("inventory", "ItemComponent")
    combo_ids = ItemComponent.objects.values("combo_id")
    StoreItem.objects.filter(pk__in=combo_ids).update(
        track_stock=True, stock_qty=0
    )


def backwards(apps, schema_editor):
    StoreItem = apps.get_model("inventory", "StoreItem")
    ItemComponent = apps.get_model("inventory", "ItemComponent")
    combo_ids = ItemComponent.objects.values("combo_id")
    StoreItem.objects.filter(pk__in=combo_ids).update(
        track_stock=False, stock_qty=None
    )


class Migration(migrations.Migration):

    dependencies = [
        ("inventory", "0016_storeitem_updated_by"),
    ]

    operations = [
        migrations.RunPython(forwards, backwards),
    ]
