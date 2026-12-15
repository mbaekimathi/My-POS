from django.db import migrations


STATUS_ENUM = (
    "ENUM('PENDING','APPROVED','REJECTED','SUSPENDED') NOT NULL "
    "DEFAULT 'PENDING'"
)
ROLE_ENUM = (
    "ENUM('PENDING','ADMIN','IT_SUPPORT','COMPANY_MANAGER',"
    "'COMPANY_STORE_MANAGER','COMPANY_ACCOUNTANT','BRANCH_MANAGER',"
    "'BRANCH_ACCOUNTANT','BRANCH_STORE_MANAGER','BRANCH_EMPLOYEE',"
    "'BRANCH_PRODUCTION') NOT NULL DEFAULT 'PENDING'"
)


def to_enum(apps, schema_editor):
    # Native ENUMs are a MySQL-only nicety — other engines keep the
    # CharField columns the state already declares.
    if schema_editor.connection.vendor != "mysql":
        return
    schema_editor.execute(
        f"ALTER TABLE accounts_user "
        f"MODIFY status {STATUS_ENUM}, "
        f"MODIFY role {ROLE_ENUM}"
    )


def to_varchar(apps, schema_editor):
    if schema_editor.connection.vendor != "mysql":
        return
    schema_editor.execute(
        "ALTER TABLE accounts_user "
        "MODIFY status VARCHAR(20) NOT NULL, "
        "MODIFY role VARCHAR(30) NOT NULL"
    )


class Migration(migrations.Migration):
    """Store status/role as native MySQL ENUMs so database tools
    (phpMyAdmin etc.) offer a dropdown of the valid values. The model
    stays a CharField — the ORM writes plain strings either way. On
    non-MySQL databases this is a no-op (the CharField columns are
    already correct)."""

    # MySQL can't run DDL inside a transaction (ALTER TABLE implicitly
    # commits), and Django forbids DDL in atomic migrations on backends
    # without transactional DDL — so this must run non-atomically.
    atomic = False

    dependencies = [
        ("accounts", "0005_alter_user_role"),
    ]

    operations = [
        migrations.RunPython(to_enum, to_varchar),
    ]
