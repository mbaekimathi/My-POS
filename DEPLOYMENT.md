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
use MySQL when several tills sell at once. Keep `--timeout` generous
(120s) — daily-report PDFs can exceed gunicorn's 30s default and would
otherwise get the worker killed mid-request.

A `Procfile` is included for Heroku-style platforms (`release` runs
migrations, `web` starts gunicorn with `--workers 4 --timeout 120`).

### Concurrent tills + offline sync

The POS is designed for several till devices selling at once, including
through connection drops:

- **Worker sizing**: budget ≈10 req/s per worker. The POS polls items
  every 10 s per till — 4 workers comfortably cover ~10 active tills;
  add a worker per ~5 extra tills or if report generation coincides
  with selling.
- **Offline resilience** (no server config needed): the POS caches
  items/settings/clients in IndexedDB and queues sales with a
  `client_ref` idempotency key; on reconnect it replays them in order
  (`offline:true` replays are flagged `stock_conflict` when they
  oversell, never dropped). Requirements are only that migration
  `branches/0017` has run (handled by `release`) and the frontend
  build includes the offline code — branch tokens last 24 h so a
  till-day of queued sales still syncs.
- **Throttles are per worker, per client-IP**: `verify_code` 600/min,
  `branch_signin` 60/min are sized so all tills behind the shop's
  public IP share the budget without 429s (4 workers ≈ 4× the budget).
- **CORS**: `CORS_ALLOW_ALL_ORIGINS` defaults on only under
  `DJANGO_DEBUG=1` — in production keep it `0` and set
  `CORS_ALLOWED_ORIGINS` to the real frontend origin.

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
| `CORS_ALLOW_ALL_ORIGINS`       | `0` (defaults `1` only when `DJANGO_DEBUG=1`) |
| `DB_CONN_MAX_AGE`              | optional; pooled-connection lifetime secs (default 300) |
| `BIND_HOST` / `PORT` / `WAITRESS_THREADS` | serve.py/waitress bind + pool (defaults `0.0.0.0`/`8000`/`8`) |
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
  restart via the cPanel UI or `touch <app-root>/tmp/restart.txt`. Media
  uploads (`/media/*`) are served by the Django app itself — the docroot
  `.htaccess` excludes `/media/` from the SPA fallback so those requests
  reach Passenger.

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
