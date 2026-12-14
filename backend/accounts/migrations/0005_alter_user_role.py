from django.db import migrations, models


class Migration(migrations.Migration):

    dependencies = [
        ("accounts", "0004_alter_user_role"),
    ]

    operations = [
        migrations.AlterField(
            model_name="user",
            name="role",
            field=models.CharField(
                choices=[
                    ("PENDING", "Pending Allocation"),
                    ("ADMIN", "Admin"),
                    ("IT_SUPPORT", "IT Support"),
                    ("COMPANY_MANAGER", "Company Manager"),
                    ("COMPANY_STORE_MANAGER", "Company Store Manager"),
                    ("COMPANY_ACCOUNTANT", "Company Accountant"),
                    ("BRANCH_MANAGER", "Branch Manager"),
                    ("BRANCH_ACCOUNTANT", "Branch Accountant"),
                    ("BRANCH_STORE_MANAGER", "Branch Store Manager"),
                    ("BRANCH_EMPLOYEE", "Employee"),
                    ("BRANCH_PRODUCTION", "Branch Production Team"),
                ],
                default="PENDING",
                max_length=30,
            ),
        ),
    ]
