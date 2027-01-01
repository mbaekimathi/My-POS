# Convert the database and every table to utf8mb4 — deployments whose
# database was created with MySQL's default charset (utf8mb3/latin1)
# crash with "Incorrect string value" (HTTP 500) the moment a write
# carries a 4-byte character: an emoji in a broadcast message, a client
# name, an item name… utf8mb4 stores the whole Unicode range.

from django.db import connection, migrations


def convert_to_utf8mb4(apps, schema_editor):
    if connection.vendor != "mysql":
        return
    with connection.cursor() as c:
        c.execute("SELECT DATABASE()")
        db = c.fetchone()[0]
        c.execute(
            "ALTER DATABASE `"
            + db.replace("`", "``")
            + "` CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci"
        )
        c.execute(
            """
            SELECT T.table_name
            FROM information_schema.TABLES T
            JOIN information_schema.COLLATION_CHARACTER_SET_APPLICABILITY CCSA
              ON CCSA.collation_name = T.table_collation
            WHERE T.table_schema = %s
              AND T.table_type = 'BASE TABLE'
              AND CCSA.character_set_name <> 'utf8mb4'
            """,
            [db],
        )
        tables = [r[0] for r in c.fetchall()]
        for name in tables:
            c.execute(
                "ALTER TABLE `"
                + name.replace("`", "``")
                + "` CONVERT TO CHARACTER SET utf8mb4 "
                  "COLLATE utf8mb4_unicode_ci"
            )


class Migration(migrations.Migration):
    # DDL auto-commits on MySQL; keep the ops out of a transaction.
    atomic = False

    dependencies = [
        ("branches", "0048_alter_communicationlog_status"),
    ]

    operations = [
        migrations.RunPython(convert_to_utf8mb4, migrations.RunPython.noop),
    ]
