from django.db import migrations


# The seeded end-of-day text gains the paper-side split (collected +
# credits + gifts + pending = total sales, expenses, stock bought).
# Only rows still carrying the old default message are rewritten —
# an edited template stays as the staff left it.
OLD_MESSAGE = (
    "{company} — {branch} daily report for {date}: collected "
    "KES {collected} (sales KES {sales}); expected in drawer "
    "KES {expected}; counted KES {counted}; variance KES "
    "{variance}. Till closed by {closed_by} at {time}."
)

NEW_MESSAGE = (
    "{company} — {branch} daily report for {date}: collected "
    "KES {sales_collected} + credits KES {credits} + gifts "
    "KES {gifts} + pending KES {pending} = total sales KES "
    "{total_sales}. Expenses KES {expenses}; stock bought "
    "KES {stock_bought}. Expected in drawer KES {expected}; "
    "counted KES {counted}; variance KES {variance}. Till "
    "closed by {closed_by} at {time}."
)


def update_till_report(apps, schema_editor):
    CommunicationTemplate = apps.get_model(
        "branches", "CommunicationTemplate"
    )
    CommunicationTemplate.objects.filter(
        trigger="REPORT",
        event="TILL_CLOSE",
        name="End-of-day till report",
        message=OLD_MESSAGE,
    ).update(message=NEW_MESSAGE)


class Migration(migrations.Migration):

    dependencies = [
        ("branches", "0043_branch_lat_branch_lng_branch_place_id"),
    ]

    operations = [
        migrations.RunPython(update_till_report, migrations.RunPython.noop),
    ]
