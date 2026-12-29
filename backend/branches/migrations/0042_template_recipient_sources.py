from django.db import migrations, models


# Seed flags matching the seeded rows — the stock texts go to the
# shop's own numbers, the low-stock alert to the branch's staff plus
# the admins, and the till report to the admins. Updating flags only:
# edited messages are left untouched.
SEED_FLAGS = [
    ("STOCK", "IN", "Stock received", {"send_to_branch_phone": True}),
    ("STOCK", "OUT", "Stock issued", {"send_to_branch_phone": True}),
    (
        "STOCK",
        "LOW",
        "Low stock alert",
        {"send_to_branch_staff": True, "send_to_admin": True},
    ),
    (
        "REPORT",
        "TILL_CLOSE",
        "End-of-day till report",
        {"send_to_admin": True},
    ),
]

# New defaults — the trade and transfer texts to the shop's numbers.
SEED_NEW = [
    (
        "TRADE",
        "Stock traded",
        "STOCK TRADE — {company} {branch}: {items} traded out on "
        "{date} at {time} by {served_by}. {reason}. Stock levels "
        "updated in My Accountant.",
    ),
    (
        "TRANSFER",
        "Stock transferred",
        "STOCK TRANSFER — {company} {branch}: {items} transferred on "
        "{date} at {time} by {served_by}. {reason}. Stock levels "
        "updated in My Accountant.",
    ),
]


def apply_seed_flags(apps, schema_editor):
    CommunicationTemplate = apps.get_model(
        "branches", "CommunicationTemplate"
    )
    for trigger, event, name, flags in SEED_FLAGS:
        CommunicationTemplate.objects.filter(
            trigger=trigger, event=event, name=name
        ).update(**flags)
    for event, name, message in SEED_NEW:
        CommunicationTemplate.objects.get_or_create(
            trigger="STOCK",
            event=event,
            name=name,
            defaults={
                "message": message,
                "status": "DRAFT",
                "send_to_branch_phone": True,
            },
        )


class Migration(migrations.Migration):

    dependencies = [
        ("branches", "0041_manual_trigger_compose"),
    ]

    operations = [
        migrations.AddField(
            model_name="communicationtemplate",
            name="send_to_branch_phone",
            field=models.BooleanField(default=False),
        ),
        migrations.AddField(
            model_name="communicationtemplate",
            name="send_to_branch_staff",
            field=models.BooleanField(default=False),
        ),
        migrations.AddField(
            model_name="communicationtemplate",
            name="send_to_admin",
            field=models.BooleanField(default=False),
        ),
        migrations.RunPython(apply_seed_flags, migrations.RunPython.noop),
    ]
