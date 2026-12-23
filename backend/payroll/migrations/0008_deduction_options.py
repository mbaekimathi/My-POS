# Seed the deduction category/type catalogs and convert existing
# DeductionEntry rows from choice keys to catalog names.

from django.db import migrations, models


CATEGORIES = ["Stock & items", "Cash & till", "Equipment & assets", "Other"]
KINDS = ["Breakage", "Loss", "Deficit", "Other"]

CATEGORY_MAP = {
    "STOCK": "Stock & items",
    "CASH": "Cash & till",
    "EQUIPMENT": "Equipment & assets",
    "OTHER": "Other",
}
KIND_MAP = {
    "BREAKAGE": "Breakage",
    "LOSS": "Loss",
    "DEFICIT": "Deficit",
    "OTHER": "Other",
}


def seed_options(apps, schema_editor):
    DeductionCategory = apps.get_model("payroll", "DeductionCategory")
    DeductionKind = apps.get_model("payroll", "DeductionKind")
    DeductionCategory.objects.bulk_create(
        DeductionCategory(name=name) for name in CATEGORIES
    )
    DeductionKind.objects.bulk_create(
        DeductionKind(name=name) for name in KINDS
    )


def entries_to_names(apps, schema_editor):
    DeductionEntry = apps.get_model("payroll", "DeductionEntry")
    for entry in DeductionEntry.objects.all():
        entry.category = CATEGORY_MAP.get(entry.category, entry.category)
        entry.kind = KIND_MAP.get(entry.kind, entry.kind)
        entry.save(update_fields=["category", "kind"])


def unseed_options(apps, schema_editor):
    DeductionCategory = apps.get_model("payroll", "DeductionCategory")
    DeductionKind = apps.get_model("payroll", "DeductionKind")
    DeductionCategory.objects.filter(name__in=CATEGORIES).delete()
    DeductionKind.objects.filter(name__in=KINDS).delete()


def entries_to_keys(apps, schema_editor):
    DeductionEntry = apps.get_model("payroll", "DeductionEntry")
    rev_cat = {v: k for k, v in CATEGORY_MAP.items()}
    rev_kind = {v: k for k, v in KIND_MAP.items()}
    for entry in DeductionEntry.objects.all():
        entry.category = rev_cat.get(entry.category, "OTHER")
        entry.kind = rev_kind.get(entry.kind, "OTHER")
        entry.save(update_fields=["category", "kind"])


class Migration(migrations.Migration):

    dependencies = [
        ("payroll", "0007_deductionentry"),
    ]

    operations = [
        migrations.CreateModel(
            name="DeductionCategory",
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
                ("name", models.CharField(max_length=60, unique=True)),
                ("created_at", models.DateTimeField(auto_now_add=True)),
            ],
            options={
                "ordering": ["name"],
                "verbose_name_plural": "deduction categories",
            },
        ),
        migrations.CreateModel(
            name="DeductionKind",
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
                ("name", models.CharField(max_length=60, unique=True)),
                ("created_at", models.DateTimeField(auto_now_add=True)),
            ],
            options={
                "ordering": ["name"],
            },
        ),
        migrations.RunPython(seed_options, unseed_options),
        migrations.RunPython(entries_to_names, entries_to_keys),
        migrations.AlterField(
            model_name="deductionentry",
            name="category",
            field=models.CharField(
                help_text="A DeductionCategory name.", max_length=60
            ),
        ),
        migrations.AlterField(
            model_name="deductionentry",
            name="kind",
            field=models.CharField(
                help_text="A DeductionKind name — the deduction type.",
                max_length=60,
            ),
        ),
    ]
