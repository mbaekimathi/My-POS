from django.db import migrations, models


def populate_open_keys(apps, schema_editor):
    TillSession = apps.get_model("branches", "TillSession")
    taken = set()
    for session in TillSession.objects.filter(is_open=True).order_by(
        "-opened_at"
    ):
        key = session.branch_id or 0
        # A legacy duplicate open till (one per branch is the new
        # invariant) keeps a NULL key — the serializer check still
        # blocks new opens and it can still be closed.
        if key in taken:
            continue
        taken.add(key)
        session.open_branch_key = key
        session.save(update_fields=["open_branch_key"])


def clear_open_keys(apps, schema_editor):
    apps.get_model("branches", "TillSession").objects.update(
        open_branch_key=None
    )


class Migration(migrations.Migration):

    dependencies = [
        ("branches", "0018_tillsessionedit"),
    ]

    operations = [
        migrations.AddField(
            model_name="tillsession",
            name="open_branch_key",
            field=models.PositiveIntegerField(
                blank=True, editable=False, null=True, unique=True
            ),
        ),
        migrations.RunPython(populate_open_keys, clear_open_keys),
    ]
