import django.db.models.deletion
from django.db import migrations, models


def tag_pending_collections(apps, schema_editor):
    """Backfill the tag on deliveries still awaiting confirmation —
    the rider's post-start payment rows are the pending collection."""
    Delivery = apps.get_model("branches", "Delivery")
    SalePayment = apps.get_model("branches", "SalePayment")
    for d in Delivery.objects.filter(
        status="PENDING", rider__isnull=False
    ).iterator():
        SalePayment.objects.filter(
            sale_id=d.sale_id,
            created_by_id=d.rider_id,
            created_at__gte=d.started_at or d.created_at,
        ).update(delivery_id=d.pk)


class Migration(migrations.Migration):

    dependencies = [
        ("branches", "0036_generatedreceipt_client_and_more"),
    ]

    operations = [
        migrations.AddField(
            model_name="salepayment",
            name="delivery",
            field=models.ForeignKey(
                blank=True,
                null=True,
                on_delete=django.db.models.deletion.SET_NULL,
                related_name="collected_payments",
                to="branches.delivery",
            ),
        ),
        migrations.RunPython(
            tag_pending_collections, migrations.RunPython.noop
        ),
    ]
