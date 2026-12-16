from django.db import migrations, models


class Migration(migrations.Migration):

    dependencies = [
        ("branches", "0019_tillsession_open_branch_key"),
    ]

    operations = [
        migrations.AddField(
            model_name="tilldrawing",
            name="received_by",
            field=models.CharField(
                blank=True, default="", max_length=120
            ),
        ),
    ]
