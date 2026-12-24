import django.db.models.deletion
from django.db import migrations, models


class Migration(migrations.Migration):

    dependencies = [
        ("payroll", "0008_deduction_options"),
    ]

    operations = [
        migrations.AddField(
            model_name="deductionentry",
            name="payment",
            field=models.ForeignKey(
                blank=True,
                help_text="Set when the entry was clawed back inside a manual payment — recovered entries are never re-picked by a payroll run.",
                null=True,
                on_delete=django.db.models.deletion.SET_NULL,
                related_name="deduction_recoveries",
                to="payroll.payrollpayment",
            ),
        ),
    ]
