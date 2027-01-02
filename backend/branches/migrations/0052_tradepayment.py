import django.db.models.deletion
from django.conf import settings
from django.db import migrations, models


class Migration(migrations.Migration):

    dependencies = [
        ("branches", "0051_communicationlog_updated_at_and_more"),
        ("inventory", "0033_stockmovement_serials"),
        migrations.swappable_dependency(settings.AUTH_USER_MODEL),
    ]

    operations = [
        migrations.CreateModel(
            name="TradePayment",
            fields=[
                (
                    "id",
                    models.BigAutoField(
                        auto_created=True,
                        primary_key=True,
                        serialize=False,
                        verbose_name="ID",
                    ),
                ),
                (
                    "note",
                    models.CharField(
                        blank=True, default="", max_length=255
                    ),
                ),
                (
                    "amount",
                    models.DecimalField(decimal_places=2, max_digits=14),
                ),
                (
                    "mode",
                    models.CharField(
                        choices=[
                            ("CASH", "Cash"),
                            ("MPESA", "M-Pesa"),
                            ("MPESA_TILL", "M-Pesa Till"),
                            ("MPESA_PAYBILL", "M-Pesa Paybill"),
                            ("MPESA_POCHI", "Pochi la Biashara"),
                            ("MPESA_PHONE", "Phone Number"),
                            ("VISA", "Visa"),
                        ],
                        default="CASH",
                        max_length=16,
                    ),
                ),
                (
                    "mpesa_code",
                    models.CharField(
                        blank=True, default="", max_length=50
                    ),
                ),
                ("lines", models.JSONField(blank=True, default=list)),
                (
                    "created_at",
                    models.DateTimeField(auto_now_add=True),
                ),
                (
                    "branch",
                    models.ForeignKey(
                        blank=True,
                        null=True,
                        on_delete=django.db.models.deletion.SET_NULL,
                        related_name="trade_payments",
                        to="branches.branch",
                    ),
                ),
                (
                    "created_by",
                    models.ForeignKey(
                        blank=True,
                        null=True,
                        on_delete=django.db.models.deletion.SET_NULL,
                        related_name="trade_payments",
                        to=settings.AUTH_USER_MODEL,
                    ),
                ),
                (
                    "trade_party",
                    models.ForeignKey(
                        on_delete=django.db.models.deletion.PROTECT,
                        related_name="payments",
                        to="inventory.tradeparty",
                    ),
                ),
            ],
            options={
                "ordering": ["-created_at"],
                "indexes": [
                    models.Index(
                        fields=["-created_at"],
                        name="tradepayment_created_idx",
                    ),
                ],
            },
        ),
    ]
