# Data spec — register employees + counter items (MySQL / Django app)

Feed this whole file to an AI to generate INSERT statements. Every rule below
comes from the live schema (Django models + MySQL DDL) — deviating breaks the
app.

## General rules

- Engine: MySQL, InnoDB, utf8mb4. Booleans are `tinyint(1)` → use `1`/`0`.
- Datetimes are `datetime(6)` → use `NOW(6)`. Dates → `'YYYY-MM-DD'`.
- `id` columns are AUTO_INCREMENT — never insert them.
- Passwords are NOT plaintext: `password` holds a Django PBKDF2 hash
  (`pbkdf2_sha256$720000$<salt>$<hash>`). Generate one per password with:
  `python manage.py shell -c "from django.contrib.auth.hashers import make_password; print(make_password('THE_PASSWORD'))"`
  Reusing one hash for many users is fine (they'd all share that password).
- The app keeps a **main store catalog** (`branch_id IS NULL`) plus a
  **separate copy inside every branch** (`branch_id = branches_branch.id`).
  A branch POS only sells rows carrying its own `branch_id`.

## 1) Employees — `accounts_user` + `accounts_user_branches`

### `accounts_user` (one row per employee)

| Column                | Rule |
|-----------------------|------|
| `password`            | Django PBKDF2 hash (see above). `'!'` + random string = login disabled |
| `last_login`          | `NULL` |
| `is_superuser`        | `0` (`1` only for system admins) |
| `first_name`          | varchar(150) |
| `last_name`           | varchar(150) |
| `is_staff`            | `0` (`1` only for ADMIN role — Django admin access) |
| `is_active`           | `1` |
| `date_joined`         | `NOW(6)` |
| `login_code`          | UNIQUE, exactly 6 digits `'123456'` — this is the username |
| `email`               | UNIQUE varchar(254) |
| `phone`               | varchar(20), `''` allowed |
| `profile_photo`       | `NULL` |
| `status`              | ENUM → `'APPROVED'` (PENDING/APPROVED/REJECTED/SUSPENDED). Only APPROVED can log in |
| `role`                | ENUM → one of: `ADMIN`, `IT_SUPPORT`, `COMPANY_MANAGER`, `COMPANY_STORE_MANAGER`, `COMPANY_ACCOUNTANT`, `BRANCH_MANAGER`, `BRANCH_ACCOUNTANT`, `BRANCH_STORE_MANAGER`, `BRANCH_EMPLOYEE`, `BRANCH_PRODUCTION`, `BRANCH_RIDER` (also `PENDING` = unallocated). Ordinary counter staff = `BRANCH_EMPLOYEE` |
| `can_void_receipts`   | 1/0 — may cancel receipts |
| `can_record_payments` | 1/0 — may take payments / credit payments |
| `can_edit_till`       | 1/0 — may edit till sessions/floats |
| `can_reprint_receipts`| 1/0 — may authorise reprints |
| `can_make_sales`      | 1/0 — may sell at POS (counter staff need `1`) |
| `can_change_receipt_kind` | 1/0 — may authorise sale↔credit↔gift changes |
| `can_give_credit`     | 1/0 — may authorise credit sales |
| `can_give_gifts`      | 1/0 — may authorise gift vouchers |
| `can_export_reports`  | 1/0 — may export/print/share PDF reports |

### `accounts_user_branches` (branch allocation, M2M)

- Columns: `user_id` → accounts_user.id, `branch_id` → branches_branch.id.
- UNIQUE (`user_id`,`branch_id`). Resolve ids with subqueries on
  `login_code` / branch `name`.
- **Every `BRANCH_*` role needs ≥1 row** — the admin UI enforces it even
  though the DB doesn't. Company roles need none.

### Optional — `payroll_employeeprofile` (payslip/statutory details)

Only needed if the employee goes on payroll now; can be added later in HR.
`user_id` UNIQUE FK; all text columns NOT NULL (`''` allowed):
`id_number`, `kra_pin`, `nssf_number`, `sha_number`,
`contract_status` ENUM-ish string: PERMANENT/CONTRACT/CASUAL/PROBATION,
`contract_start`/`contract_end` dates or NULL, `basic_salary` decimal,
`pay_date` date or NULL, `bank_name`, `bank_branch`, `bank_code`,
`bank_account`, `account_name`, `mpesa_phone`,
`payment_method`: BANK/MPESA/CASH/CHEQUE/`''`, `updated_at` = NOW(6).

## 2) Counter items — `inventory_itemcategory` + `inventory_storeitem`

### `inventory_itemcategory` (the category must exist first, per scope)

- `section` = `'COUNTER'`, `name` varchar(100), `created_at` NOW(6),
  `branch_id` — NULL = main store catalog, else a branch id.
- UNIQUE (`branch_id`,`section`,`name`) — BUT MySQL treats NULLs as
  distinct, so guard main-store inserts with `WHERE NOT EXISTS`.
- The item's `category_id` must point at a category **in the same
  branch scope** as the item.

### `inventory_storeitem` (one row per item PER catalog)

| Column              | Rule |
|---------------------|------|
| `section`           | `'COUNTER'` |
| `name`              | varchar(150) |
| `unit_of_measure`   | e.g. `'PCS'`, `'METRE'`, `'KG'` |
| `description`       | `''` allowed (app convention: `MIN PRICE x` note goes here) |
| `image`             | `NULL` |
| `created_at`        | `NOW(6)` |
| `category_id`       | FK → `inventory_itemcategory.id` of the same branch scope |
| `created_by_id`     | `NULL` or an admin's `accounts_user.id` |
| `updated_by_id`     | `NULL` |
| `is_suspended`      | `0` (1 hides it from sale) |
| `for_sale`          | **`1` — required for the POS grid** |
| `min_selling_price` | THE selling price (decimal 12,2) |
| `stock_qty`         | opening qty (decimal 12,6) — `0` if stocked via stock-ins |
| `track_stock`       | `1` deducts stock on each sale |
| `track_serials`     | `0` unless serial numbers per unit |
| `last_buying_price` | `NULL` |
| `low_stock_alert`   | 1/0 |
| `low_stock_level`   | threshold decimal or `0` |
| `branch_id`         | NULL = main store; else the branch's id — **insert one row per branch** to sell the item there |

### Pattern used by the app (`import_items.py` / `clone_catalog_to_branch`)

1. Insert each category + item once in the main store (`branch_id NULL`).
2. Insert the same category + item again for EVERY branch
   (`branch_id = each branches_branch.id`), optionally with a different
   `min_selling_price` per branch.
3. Per-branch prices override the main-store price — the main catalog is
   the template, branches sell their own copies.
