from django.db import migrations, models


# The seeded checkout text gains the client-portal link ({portal}
# resolves to the recipient's own public account page). Only rows
# still carrying the old default message are rewritten — an edited
# template stays as the staff left it; the {portal} chip is available
# for them to add.
OLD_MESSAGE = (
    "Dear {client}, thank you for shopping at {company} ({branch}). "
    "Your receipt {receipt} of {date}: {items}. Total KES {total}; "
    "paid KES {paid} via {payment}; balance KES {balance}. We value "
    "your business — karibu tena!"
)

NEW_MESSAGE = (
    "Dear {client}, thank you for shopping at {company} ({branch}). "
    "Your receipt {receipt} of {date}: {items}. Total KES {total}; "
    "paid KES {paid} via {payment}; balance KES {balance}. View your "
    "account: {portal}. We value your business — karibu tena!"
)


def update_checkout_seed(apps, schema_editor):
    CommunicationTemplate = apps.get_model(
        "branches", "CommunicationTemplate"
    )
    CommunicationTemplate.objects.filter(
        trigger="CHECKOUT",
        event="",
        name="Checkout thank-you",
        message=OLD_MESSAGE,
    ).update(message=NEW_MESSAGE)


class Migration(migrations.Migration):

    dependencies = [
        ("branches", "0044_till_report_message"),
    ]

    operations = [
        migrations.AddField(
            model_name="client",
            name="portal_token",
            field=models.CharField(
                blank=True, max_length=64, null=True, unique=True
            ),
        ),
        migrations.RunPython(update_checkout_seed, migrations.RunPython.noop),
    ]
