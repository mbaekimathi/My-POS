from django.db import migrations, models


class Migration(migrations.Migration):

    dependencies = [
        (
            "branches",
            "0034_delivery_confirmed_at_delivery_confirmed_by_and_more",
        ),
    ]

    operations = [
        migrations.AddField(
            model_name="delivery",
            name="pay_later",
            field=models.BooleanField(default=False),
        ),
    ]
