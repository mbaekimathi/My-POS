from django.db import migrations, models


class Migration(migrations.Migration):

    dependencies = [
        ('branches', '0014_tilldrawing_cost_mode_tilldrawing_splits'),
    ]

    operations = [
        migrations.AddField(
            model_name='tillsession',
            name='variance_reason',
            field=models.CharField(blank=True, default='', max_length=255),
        ),
    ]
