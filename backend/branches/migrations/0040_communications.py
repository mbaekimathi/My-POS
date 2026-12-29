import django.db.models.deletion
from django.conf import settings
from django.db import migrations, models


# The draft starter templates — duplicated from
# branches.messaging.DEFAULT_TEMPLATES (migrations stay self-contained;
# later edits to the defaults don't rewrite existing installs).
SEED_TEMPLATES = [
    (
        "CHECKOUT",
        "",
        "Checkout thank-you",
        True,
        "Dear {client}, thank you for shopping at {company} ({branch}). "
        "Your receipt {receipt} of {date}: {items}. Total KES {total}; "
        "paid KES {paid} via {payment}; balance KES {balance}. We value "
        "your business — karibu tena!",
    ),
    (
        "DELIVERY",
        "DISPATCHED",
        "Delivery booked",
        True,
        "Dear {client}, your order {receipt} from {company} ({branch}) "
        "worth KES {total} has been booked for delivery to {address}. "
        "We will let you know once {rider} is on the way. For enquiries "
        "contact {branch}. Thank you for choosing {company}.",
    ),
    (
        "DELIVERY",
        "EN_ROUTE",
        "Order on the way",
        True,
        "Dear {client}, good news — your {company} order {receipt} (KES "
        "{total}) is on the way to {address}. Rider: {rider}, arriving "
        "{eta}. Please have KES {balance} ready if not yet paid. "
        "Thank you!",
    ),
    (
        "DELIVERY",
        "DELIVERED",
        "Order delivered",
        True,
        "Dear {client}, your order {receipt} from {company} ({branch}) "
        "has been delivered to {address}. Total KES {total}; paid KES "
        "{paid}; balance KES {balance}. Thank you for shopping with us "
        "— we look forward to serving you again.",
    ),
    (
        "STOCK",
        "IN",
        "Stock received",
        False,
        "STOCK IN — {company} {branch}: {items} received on {date} at "
        "{time}, recorded by {served_by}. Stock levels updated in My "
        "Accountant.",
    ),
    (
        "STOCK",
        "OUT",
        "Stock issued",
        False,
        "STOCK OUT — {company} {branch}: {items} issued on {date} at "
        "{time}. Reason: {reason}. Recorded by {served_by}. Stock "
        "levels updated in My Accountant.",
    ),
    (
        "STOCK",
        "LOW",
        "Low stock alert",
        False,
        "LOW STOCK ALERT — {company} {branch}: {items} on {date} at "
        "{time}. Please restock soon to avoid running out. — My "
        "Accountant",
    ),
    (
        "REPORT",
        "TILL_CLOSE",
        "End-of-day till report",
        False,
        "{company} — {branch} daily report for {date}: collected KES "
        "{collected} (sales KES {sales}); expected in drawer KES "
        "{expected}; counted KES {counted}; variance KES {variance}. "
        "Till closed by {closed_by} at {time}.",
    ),
]


def seed_templates(apps, schema_editor):
    """Insert the draft defaults — get_or_create so a re-run, or an
    install where a template already exists, never duplicates or
    clobbers edits."""
    CommunicationTemplate = apps.get_model(
        "branches", "CommunicationTemplate"
    )
    for trigger, event, name, send_to_client, message in SEED_TEMPLATES:
        CommunicationTemplate.objects.get_or_create(
            trigger=trigger,
            event=event,
            name=name,
            defaults={
                "message": message,
                "status": "DRAFT",
                "send_to_client": send_to_client,
                "recipients": "",
            },
        )


class Migration(migrations.Migration):

    dependencies = [
        ("branches", "0039_branch_pos_settings_overrides"),
        migrations.swappable_dependency(settings.AUTH_USER_MODEL),
    ]

    operations = [
        migrations.CreateModel(
            name="CommunicationTemplate",
            fields=[
                ("id", models.BigAutoField(auto_created=True, primary_key=True, serialize=False, verbose_name="ID")),
                ("trigger", models.CharField(choices=[("CHECKOUT", "Checkout"), ("DELIVERY", "Delivery"), ("STOCK", "Stock"), ("REPORT", "Report")], max_length=10)),
                ("event", models.CharField(blank=True, default="", max_length=20)),
                ("name", models.CharField(max_length=120)),
                ("message", models.TextField()),
                ("status", models.CharField(choices=[("DRAFT", "Draft"), ("ACTIVE", "Active")], default="DRAFT", max_length=6)),
                ("send_to_client", models.BooleanField(default=False)),
                ("recipients", models.CharField(blank=True, default="", max_length=500)),
                ("created_at", models.DateTimeField(auto_now_add=True)),
                ("updated_at", models.DateTimeField(auto_now=True)),
                ("created_by", models.ForeignKey(blank=True, null=True, on_delete=django.db.models.deletion.SET_NULL, related_name="created_comm_templates", to=settings.AUTH_USER_MODEL)),
                ("updated_by", models.ForeignKey(blank=True, null=True, on_delete=django.db.models.deletion.SET_NULL, related_name="updated_comm_templates", to=settings.AUTH_USER_MODEL)),
            ],
            options={"ordering": ["trigger", "event", "id"]},
        ),
        migrations.CreateModel(
            name="CommunicationLog",
            fields=[
                ("id", models.BigAutoField(auto_created=True, primary_key=True, serialize=False, verbose_name="ID")),
                ("template_name", models.CharField(blank=True, default="", max_length=120)),
                ("trigger", models.CharField(choices=[("CHECKOUT", "Checkout"), ("DELIVERY", "Delivery"), ("STOCK", "Stock"), ("REPORT", "Report")], max_length=10)),
                ("event", models.CharField(blank=True, default="", max_length=20)),
                ("recipient", models.CharField(blank=True, default="", max_length=30)),
                ("message", models.TextField()),
                ("status", models.CharField(choices=[("SENT", "Sent"), ("FAILED", "Failed"), ("SKIPPED", "Skipped")], max_length=7)),
                ("detail", models.CharField(blank=True, default="", max_length=300)),
                ("dedupe_key", models.CharField(blank=True, default="", max_length=80)),
                ("created_at", models.DateTimeField(auto_now_add=True)),
                ("branch", models.ForeignKey(blank=True, null=True, on_delete=django.db.models.deletion.SET_NULL, related_name="communication_logs", to="branches.branch")),
                ("delivery", models.ForeignKey(blank=True, null=True, on_delete=django.db.models.deletion.SET_NULL, related_name="communication_logs", to="branches.delivery")),
                ("sale", models.ForeignKey(blank=True, null=True, on_delete=django.db.models.deletion.SET_NULL, related_name="communication_logs", to="branches.sale")),
                ("template", models.ForeignKey(blank=True, null=True, on_delete=django.db.models.deletion.SET_NULL, related_name="logs", to="branches.communicationtemplate")),
            ],
            options={"ordering": ["-created_at"]},
        ),
        migrations.AddIndex(
            model_name="communicationlog",
            index=models.Index(fields=["-created_at"], name="branches_co_created_a02769_idx"),
        ),
        migrations.AddIndex(
            model_name="communicationlog",
            index=models.Index(fields=["trigger", "-created_at"], name="branches_co_trigger_341632_idx"),
        ),
        migrations.RunPython(seed_templates, migrations.RunPython.noop),
    ]
