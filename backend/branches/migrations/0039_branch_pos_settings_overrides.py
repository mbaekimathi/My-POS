from django.db import migrations

from branches.models import clean_branch_settings


def clean_pos_settings(apps, schema_editor):
    """Reduce every stored pos_settings snapshot to the branch's real
    overrides — keys equal to the global defaults and company-level
    blocks drop out so the defaults keep reaching those keys."""
    Branch = apps.get_model("branches", "Branch")
    for b in Branch.objects.exclude(pos_settings={}):
        cleaned = clean_branch_settings(b.pos_settings)
        if cleaned != b.pos_settings:
            b.pos_settings = cleaned
            b.save(update_fields=["pos_settings"])


class Migration(migrations.Migration):

    dependencies = [
        ("branches", "0038_alter_client_phone"),
    ]

    operations = [
        migrations.RunPython(clean_pos_settings, migrations.RunPython.noop),
    ]
