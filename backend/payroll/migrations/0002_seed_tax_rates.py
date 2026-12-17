import datetime

from django.db import migrations


def seed(apps, schema_editor):
    PayeBand = apps.get_model("payroll", "PayeBand")
    StatutoryRate = apps.get_model("payroll", "StatutoryRate")

    # Kenyan monthly PAYE bands — Finance Act 2023, in force 1 Jul 2023.
    paye_from = datetime.date(2023, 7, 1)
    PayeBand.objects.bulk_create(
        [
            PayeBand(
                effective_from=paye_from, lower=0, upper=24000, rate=10
            ),
            PayeBand(
                effective_from=paye_from,
                lower=24000,
                upper=32333,
                rate=25,
            ),
            PayeBand(
                effective_from=paye_from,
                lower=32333,
                upper=500000,
                rate=30,
            ),
            PayeBand(
                effective_from=paye_from,
                lower=500000,
                upper=800000,
                rate=32.5,
            ),
            PayeBand(
                effective_from=paye_from, lower=800000, upper=None, rate=35
            ),
        ]
    )

    StatutoryRate.objects.bulk_create(
        [
            # KSh 2,400 monthly personal relief.
            StatutoryRate(
                key="PERSONAL_RELIEF",
                effective_from=paye_from,
                params={"amount": 2400},
            ),
            # Affordable Housing Levy — 1.5% employee, 1.5% employer.
            StatutoryRate(
                key="AHL",
                effective_from=datetime.date(2024, 3, 19),
                params={"employee_rate": 1.5, "employer_rate": 1.5},
            ),
            # SHA — 2.75% of gross, KSh 300 minimum.
            StatutoryRate(
                key="SHA",
                effective_from=datetime.date(2024, 10, 1),
                params={"rate": 2.75, "min": 300},
            ),
            # NSSF Act 2013 year 3 (Feb 2025) — 6% of pensionable pay:
            # Tier I up to LEL 8,000, Tier II LEL–UEL 72,000.
            StatutoryRate(
                key="NSSF",
                effective_from=datetime.date(2025, 2, 1),
                params={"rate": 6, "lel": 8000, "uel": 72000},
            ),
        ]
    )


def unseed(apps, schema_editor):
    PayeBand = apps.get_model("payroll", "PayeBand")
    StatutoryRate = apps.get_model("payroll", "StatutoryRate")
    PayeBand.objects.all().delete()
    StatutoryRate.objects.all().delete()


class Migration(migrations.Migration):

    dependencies = [
        ("payroll", "0001_initial"),
    ]

    operations = [
        migrations.RunPython(seed, unseed),
    ]
