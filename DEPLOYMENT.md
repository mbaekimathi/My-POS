# Deployment

The system deploys as **two services**: the Django REST API (`backend/`) and
the Vite/React static frontend (`frontend/`).

## Backend (Django API)

| Setting        | Value                                                        |
|----------------|--------------------------------------------------------------|
| Root directory | `backend`                                                    |
| Runtime        | Python 3.12 (`.python-version` / `PYTHON_VERSION=3.12`)       |
| Build command  | `pip install -r requirements.txt && python manage.py collectstatic --noinput` |
| Start command  | `gunicorn config.wsgi:application --bind 0.0.0.0:$PORT --workers 4` |
|                | Windows: `waitress-serve --listen=0.0.0.0:$PORT --threads=12 config.wsgi:application` |

**Concurrency**: the API is CPU-bound per request, so a single worker
process caps at roughly ~10 req/s regardless of hardware. Run multiple
gunicorn workers (`--workers 4`, roughly 2×CPU+1) for real concurrency;
SQLite deployments (`DB_ENGINE=sqlite`) additionally serialise writers —
use MySQL when several tills sell at once.

A `Procfile` is included for Heroku-style platforms (`release` runs
migrations, `web` starts gunicorn).

### Environment variables

| Var                            | Prod value                                   |
|--------------------------------|----------------------------------------------|
| `DJANGO_SECRET_KEY`            | long random string (**required**)            |
| `DJANGO_DEBUG`                 | `0`                                          |
| `DJANGO_ALLOWED_HOSTS`         | `api.example.com` (comma-separated)          |
| `DB_ENGINE`                    | `mysql` (or `sqlite`)                        |
| `SQLITE_PATH`                  | optional; overrides the sqlite file path   |
| `DB_NAME` / `DB_USER` / `DB_PASSWORD` / `DB_HOST` / `DB_PORT` | your MySQL/MariaDB credentials |
| `CORS_ALLOWED_ORIGINS`         | `https://app.example.com` (frontend origin)  |
| `CSRF_TRUSTED_ORIGINS`         | `https://api.example.com` (Django admin)     |
| `DJANGO_SECURE_PROXY_SSL_HEADER` | `1` when behind a TLS-terminating proxy    |
| `DJANGO_SECURE_SSL_REDIRECT`   | `1` to force HTTPS redirects (optional)    |
| `DJANGO_SECURE_HSTS_SECONDS`   | e.g. `31536000` — opt-in HSTS (optional)   |
| `DJANGO_STATIC_ROOT`           | optional; defaults to `backend/staticfiles`  |

### First-run

```bash
python manage.py migrate
python manage.py createsuperuser   # first ADMIN account
```

### Notes

- **Database**: expects MySQL/MariaDB (`utf8mb4`) or `DB_ENGINE=sqlite`.
  Provision a managed MySQL, or point `DB_*` at an existing server.
- **Media uploads** (`MEDIA_ROOT`, profile photos) are stored on local disk —
  attach a **persistent disk** on PaaS hosts or they are lost on redeploy.
- **Static files** are served by WhiteNoise (already in `MIDDLEWARE`); just
  run `collectstatic` in the build step.
- On Render/Railway set the service **root directory** to `backend` and paste
  the build/start commands above.
- **cPanel (CloudLinux Python App / Passenger)**: point the app root at the
  repo root and set "Application startup file" to
  **`backend/passenger_wsgi.py`** — never `passenger_wsgi.py`, because the
  Python Selector writes its own shim under that name which would then
  import itself (RecursionError). Set the
  app to the repo virtualenv, run the install/migrate steps above, then
  restart via the cPanel UI or `touch <app-root>/tmp/restart.txt`. To expose
  media uploads when the app root is `backend/`, run
  `mkdir -p backend/public && ln -sfn ../media backend/public/media`.

## Frontend (React SPA)

| Setting         | Value                                   |
|-----------------|-----------------------------------------|
| Root directory  | `frontend`                              |
| Build command   | `npm run build`                         |
| Output dir      | `dist`                                  |
| Env var         | `VITE_API_URL=https://api.example.com/api` |

Works on Vercel, Netlify, Cloudflare Pages, or any static host:

- `frontend/vercel.json` — SPA rewrite (Vercel)
- `frontend/public/_redirects` — SPA rewrite (Netlify/CF Pages)

`VITE_API_URL` must end in `/api` and point at the deployed backend. Local dev
can instead use `frontend/.env` (see `frontend/.env.example`).

## Checklist

- [ ] `DJANGO_DEBUG=0`, strong `DJANGO_SECRET_KEY`
- [ ] `DJANGO_ALLOWED_HOSTS` = API domain
- [ ] `CORS_ALLOWED_ORIGINS` = frontend origin (exact scheme+host, no path)
- [ ] `CSRF_TRUSTED_ORIGINS` = API domain (for `/django-admin/`)
- [ ] `DJANGO_SECURE_PROXY_SSL_HEADER=1` behind a proxy
- [ ] `VITE_API_URL` set on the frontend host
- [ ] `migrate` + `createsuperuser` run once
- [ ] Persistent disk mounted at `backend/media` (if uploads are used)
