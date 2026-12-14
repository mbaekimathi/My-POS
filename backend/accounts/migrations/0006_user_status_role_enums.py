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


class Migration(migrations.Migration):
    """Store status/role as native MySQL ENUMs so database tools
    (phpMyAdmin etc.) offer a dropdown of the valid values. The model
    stays a CharField — the ORM writes plain strings either way."""

    dependencies = [
        ("accounts", "0005_alter_user_role"),
    ]

    operations = [
        migrations.RunSQL(
            sql=f"ALTER TABLE accounts_user "
            f"MODIFY status {STATUS_ENUM}, "
            f"MODIFY role {ROLE_ENUM}",
            reverse_sql="ALTER TABLE accounts_user "
            "MODIFY status VARCHAR(20) NOT NULL, "
            "MODIFY role VARCHAR(30) NOT NULL",
        ),
    ]
