# Offline POS sync: client_ref makes queued-sale uploads idempotent,
# synced_at records when the upload arrived, stock_conflict flags
# synced sales that oversold stock or reused serials.
from django.db import migrations, models


class Migration(migrations.Migration):

    dependencies = [
        ("branches", "0016_client_branches_cl_name_6ee80a_idx_and_more"),
    ]

    operations = [
        migrations.AddField(
            model_name="sale",
            name="client_ref",
            field=models.UUIDField(
                blank=True,
                help_text="Idempotency key assigned by the till for offline-synced sales.",
                null=True,
                unique=True,
            ),
        ),
        migrations.AddField(
            model_name="sale",
            name="stock_conflict",
            field=models.BooleanField(
                default=False,
                help_text="Synced sale exceeded stock or used serials already gone — needs review.",
            ),
        ),
        migrations.AddField(
            model_name="sale",
            name="synced_at",
            field=models.DateTimeField(
                blank=True,
                help_text="When an offline-queued sale reached the server.",
                null=True,
            ),
        ),
    ]
