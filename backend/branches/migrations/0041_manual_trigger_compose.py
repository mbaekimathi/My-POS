from django.db import migrations, models


# The compose drafts — duplicated from branches.messaging's MANUAL
# entries (migrations stay self-contained; later edits to the defaults
# don't rewrite existing installs).
SEED_COMPOSE = [
    (
        "SALE",
        "Customer thank-you",
        "Dear {client}, thank you for shopping at {company}. We "
        "appreciate your business and look forward to serving you "
        "again — karibu tena!",
    ),
    (
        "SALE",
        "Item restock offer",
        "Dear {client}, good news from {company} — {item} is back in "
        "stock! Visit us soon or call to reserve yours. Thank you for "
        "shopping with us.",
    ),
    (
        "CREDIT",
        "Payment reminder",
        "Dear {client}, a friendly reminder from {company}: your "
        "credit balance of KES {balance} has been outstanding for "
        "{days} days. Kindly settle at your earliest convenience. "
        "Thank you.",
    ),
    (
        "CREDIT",
        "Credit account update",
        "Dear {client}, this is {company}. Your credit account stands "
        "at KES {balance} across {receipts} receipt(s). Reach us "
        "anytime — thank you for your business.",
    ),
    (
        "QUOTATION",
        "Quotation follow-up",
        "Dear {client}, thank you for your interest in {company}. Your "
        "quotation (KES {total}) is still open — we would be glad to "
        "serve you. Karibu!",
    ),
    (
        "GIFT",
        "Gift follow-up",
        "Dear {client}, we hope you enjoyed your gift from {company}. "
        "Thank you for being part of us — we look forward to serving "
        "you again.",
    ),
]


def seed_compose(apps, schema_editor):
    """Insert the manual-send drafts — get_or_create so a re-run never
    duplicates or clobbers edits."""
    CommunicationTemplate = apps.get_model(
        "branches", "CommunicationTemplate"
    )
    for event, name, message in SEED_COMPOSE:
        CommunicationTemplate.objects.get_or_create(
            trigger="MANUAL",
            event=event,
            name=name,
            defaults={
                "message": message,
                "status": "DRAFT",
                "send_to_client": False,
                "recipients": "",
            },
        )


TRIGGERS = [
    ("CHECKOUT", "Checkout"),
    ("DELIVERY", "Delivery"),
    ("STOCK", "Stock"),
    ("REPORT", "Report"),
    ("MANUAL", "Manual send"),
]


class Migration(migrations.Migration):

    dependencies = [
        ("branches", "0040_communications"),
    ]

    operations = [
        migrations.AlterField(
            model_name="communicationtemplate",
            name="trigger",
            field=models.CharField(choices=TRIGGERS, max_length=10),
        ),
        migrations.AlterField(
            model_name="communicationlog",
            name="trigger",
            field=models.CharField(choices=TRIGGERS, max_length=10),
        ),
        migrations.RunPython(seed_compose, migrations.RunPython.noop),
    ]
