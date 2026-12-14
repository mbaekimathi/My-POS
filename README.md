# My Accountant

A modern bookkeeping system for your business — React + Vite + Tailwind CSS v4 frontend, Django REST API backend, MySQL via PyMySQL.

## Stack

| Layer    | Tech                                                        |
|----------|-------------------------------------------------------------|
| Frontend | React 19, Vite 8, Tailwind CSS v4, React Router 7, lucide   |
| Backend  | Django 5.0, DRF 3.15, Simple JWT, PyMySQL                   |
| Database | MySQL / MariaDB (`my_accountant`) — sqlite fallback          |

> Django is pinned to 5.0.x — the last release supporting MariaDB 10.4, which
> ships with this XAMPP install. If you upgrade MariaDB to 10.11+, you can
> move to a newer Django.

Responsive on PC, tablet and mobile, with a dark/light mode toggle everywhere.

## Auth flow

- **Sign up**: first + last name, email, phone, 6-digit login code, 6-digit password + confirm, optional profile photo.
- New accounts are created with **status = PENDING** and **role = PENDING**.
- An **Admin** approves the account and allocates a role: `ADMIN`, `IT_SUPPORT`, `MANAGER`, `CASHIER`, `STORE_KEEPER`.
- **Log in** with your 6-digit code + 6-digit password → routed to your role's dashboard.

## Backend setup

```bash
cd backend
python -m venv venv && venv/Scripts/activate   # or: source venv/Scripts/activate
pip install -r requirements.txt
```

Create the MySQL database (note: MySQL identifiers can't contain spaces, so the
database is `my_accountant`):

```sql
CREATE DATABASE my_accountant CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
```

Copy `.env.example` to `.env` and set your MySQL credentials (`DB_USER`, `DB_PASSWORD`, ...).
Set `DB_ENGINE=sqlite` if you just want to try the app without MySQL.

```bash
python manage.py migrate
python manage.py createsuperuser   # creates an ADMIN (asks for login_code, email, names, password)
python manage.py runserver         # http://127.0.0.1:8000
```

## Frontend setup

```bash
cd frontend
npm install
npm run dev        # http://127.0.0.1:5173
```

## Deployment

See [DEPLOYMENT.md](DEPLOYMENT.md) — the backend ships with WhiteNoise,
gunicorn/waitress and a `Procfile`; the frontend builds to `dist/` with SPA
rewrites for Vercel/Netlify included.

## API summary

| Method | Endpoint                    | Access        | Purpose                          |
|--------|-----------------------------|---------------|----------------------------------|
| POST   | `/api/auth/signup/`         | Public        | Create account (multipart ok)    |
| POST   | `/api/auth/login/`          | Public        | Code + password → JWT + profile  |
| POST   | `/api/auth/token/refresh/`  | Public        | Refresh access token             |
| GET    | `/api/auth/me/`             | Authenticated | Current user profile             |
| GET    | `/api/admin/users/`         | Admin         | List users (`?status=` filter)   |
| PATCH  | `/api/admin/users/<id>/`    | Admin         | Set `status` and/or `role`       |

Django admin panel: `/django-admin/`.

## Project layout

```
backend/
  config/        Django project (settings, urls)
  accounts/      Custom user model, auth & admin APIs
frontend/
  src/
    components/  UI kit, theme toggle, dashboard layout, guards
    context/     AuthContext, ThemeContext
    lib/         API client (JWT + auto-refresh)
    pages/       Landing, Login, Signup, Pending, dashboards
```
