from django.db import migrations, models


class Migration(migrations.Migration):

    dependencies = [
        ("branches", "0037_salepayment_delivery"),
    ]

    operations = [
        migrations.AlterField(
            model_name="client",
            name="phone",
            field=models.CharField(
                blank=True, max_length=30, null=True, unique=True
            ),
        ),
    ]
