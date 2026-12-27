import re

from django.db import migrations


def _normalized(value):
    """'+254XXXXXXXXX' for a complete Kenyan number, else None —
    mirrors inventory.utils.normalize_phone."""
    d = re.sub(r"\D", "", value or "").lstrip("0")
    if d.startswith("254"):
        d = d[3:].lstrip("0")
    return f"+254{d}" if len(d) == 9 else None


def forwards(apps, schema_editor):
    Client = apps.get_model("branches", "Client")
    for client in Client.objects.all().iterator():
        phone = _normalized(client.phone)
        if not phone or phone == client.phone:
            continue
        if Client.objects.filter(phone=phone).exists():
            # Another client already owns the normalized number —
            # leave this row untouched rather than break uniqueness.
            continue
        client.phone = phone
        client.save(update_fields=["phone"])


class Migration(migrations.Migration):

    dependencies = [
        ("branches", "0031_generatedreceipt"),
    ]

    operations = [
        migrations.RunPython(forwards, migrations.RunPython.noop),
    ]
