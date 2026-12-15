"""Seed a stress-test dataset into the DB pointed at by SQLITE_PATH."""
import os, random, sys
os.environ.setdefault("DJANGO_SETTINGS_MODULE", "config.settings")
os.environ.setdefault("DB_ENGINE", "sqlite")

import django
django.setup()

from decimal import Decimal
from django.db import connection
from django.utils import timezone
from accounts.models import User
from branches.models import Branch, Client, Sale, SaleLine, SalePayment, Expense, TillSession, CustomerPrepayment
from inventory.models import ItemCategory, StoreItem, StockMovement, Supplier

random.seed(42)
N_SALES = int(sys.argv[1]) if len(sys.argv) > 1 else 3000

with connection.cursor() as cur:
    cur.execute("PRAGMA journal_mode=WAL")

admin = User.objects.filter(is_superuser=True).first() or User.objects.create_superuser(
    login_code="000001", email="admin@stress.test", password="pass1234",
    first_name="Stress", last_name="Admin",
)
if admin.status != "APPROVED":
    admin.status = "APPROVED"; admin.role = "ADMIN"; admin.save()

acct = User.objects.filter(login_code="000002").first() or User.objects.create_user(
    login_code="000002", email="acct@stress.test", password="pass1234",
    first_name="Stress", last_name="Accountant", role="COMPANY_ACCOUNTANT",
    status="APPROVED",
)

branch, _ = Branch.objects.get_or_create(
    name="HQ", location="NAIROBI",
    defaults=dict(email="hq@stress.test", contact="0700", created_by=admin),
)
branch.set_password("branch123"); branch.save()

cat, _ = ItemCategory.objects.get_or_create(section="COUNTER", name="GENERAL")
cat2, _ = ItemCategory.objects.get_or_create(section="SHELF", name="RAW")
sup, _ = Supplier.objects.get_or_create(name="STRESS SUPPLIER")

items = []
for i in range(120):
    it, _ = StoreItem.objects.get_or_create(
        section="COUNTER", category=cat, name=f"ITEM {i:03d}",
        defaults=dict(unit_of_measure="PC", for_sale=True, track_stock=True,
                      stock_qty=Decimal("10000"), min_selling_price=Decimal("100"),
                      created_by=admin),
    )
    items.append(it)

clients = []
for i in range(80):
    c, _ = Client.objects.get_or_create(name=f"CLIENT {i:03d}", phone=f"0700{i:06d}")
    clients.append(c)

if Sale.objects.count() < N_SALES:
    sales, lines, pays = [], [], []
    for i in range(N_SALES):
        s = Sale(branch=branch, kind="SALE", client=random.choice(clients),
                 served_by=acct, total=Decimal("0"))
        sales.append(s)
    Sale.objects.bulk_create(sales, batch_size=500)
    print("created sales", Sale.objects.count())
    for s in Sale.objects.all():
        total = Decimal("0")
        for _ in range(random.randint(1, 4)):
            it = random.choice(items)
            qty = Decimal(random.randint(1, 5))
            total += qty * it.min_selling_price
            lines.append(SaleLine(sale=s, item=it, item_name=it.name,
                                  unit_of_measure="PC", qty=qty,
                                  unit_price=it.min_selling_price))
        s.total = total
        pays.append(SalePayment(sale=s, mode="CASH", amount=total, created_by=acct))
    SaleLine.objects.bulk_create(lines, batch_size=500)
    SalePayment.objects.bulk_create(pays, batch_size=500)
    Sale.objects.bulk_update(sales, ["total"], batch_size=500)

if Expense.objects.count() < 500:
    Expense.objects.bulk_create(
        [Expense(supplier=sup, branch=branch, description="STRESS",
                 amount=Decimal("500"), created_by=acct) for _ in range(500)],
        batch_size=500)
if StockMovement.objects.count() < 2000:
    StockMovement.objects.bulk_create(
        [StockMovement(item=random.choice(items), kind="STOCK_IN",
                       qty=Decimal("10"), created_by=admin) for _ in range(2000)],
        batch_size=500)

print("sales", Sale.objects.count(), "lines", SaleLine.objects.count(),
      "payments", SalePayment.objects.count(), "items", StoreItem.objects.count())
