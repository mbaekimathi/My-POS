import re

from django.db import migrations


def _normalized(value):
    """'+254XXXXXXXXX' for a complete Kenyan number, else None —
    mirrors inventory.utils.normalize_phone. Non-phone contacts
    (emails, notes) resolve to None and are left as they are."""
    d = re.sub(r"\D", "", value or "").lstrip("0")
    if d.startswith("254"):
        d = d[3:].lstrip("0")
    return f"+254{d}" if len(d) == 9 else None


def forwards(apps, schema_editor):
    for name in ("Supplier", "TradeParty"):
        model = apps.get_model("inventory", name)
        for party in model.objects.exclude(contact="").iterator():
            contact = _normalized(party.contact)
            if contact and contact != party.contact:
                party.contact = contact
                party.save(update_fields=["contact"])


class Migration(migrations.Migration):

    dependencies = [
        ("inventory", "0030_serialevent"),
    ]

    operations = [
        migrations.RunPython(forwards, migrations.RunPython.noop),
    ]
