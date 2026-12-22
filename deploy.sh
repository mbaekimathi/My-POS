#!/usr/bin/env bash
# One-command cPanel deploy: pull latest main, refresh the frontend
# docroot from the committed frontend/dist.zip, restart Passenger.
# Usage (from the repo clone on the server): bash deploy.sh
set -e
cd "$(dirname "$0")"

echo "==> Pulling latest code..."
git pull origin main

echo "==> Installing backend deps + running migrations..."
# Point VENV at the app's cPanel virtualenv
# (~/virtualenv/<app-dir>/<python-version>). Defaults to a venv named after
# this repo directory.
VENV="${VENV:-$(ls -d "$HOME"/virtualenv/"$(basename "$PWD")"/*/ "$HOME"/virtualenv/*/*/ 2>/dev/null | head -1)}"
if [ -n "$VENV" ] && [ -f "${VENV}bin/activate" ]; then
  source "${VENV}bin/activate"
  pip install -r backend/requirements.txt
  (cd backend && python manage.py migrate --noinput)
else
  echo "!! No virtualenv found — skipping pip install/migrate."
  echo "   Run: source ~/virtualenv/<app>/<py-ver>/bin/activate &&"
  echo "        pip install -r backend/requirements.txt &&"
  echo "        (cd backend && python manage.py migrate --noinput)"
fi

echo "==> Updating frontend docroot..."
# Resolve the subdomain's docroot from cPanel userdata (each domain file
# has a "documentroot: <path>" line; relative paths resolve under $HOME).
# Prefer the docroot already serving this app (index.html or assets/),
# else the first non-public_html docroot, else ~/public_html.
# DOCROOT=<path> env var still overrides.
if [ -z "$DOCROOT" ]; then
  ROOTS="$(grep -h '^documentroot:' /var/cpanel/userdata/"$(whoami)"/* 2>/dev/null | awk '{print $2}' | sort -u)"
  for d in $ROOTS; do
    case "$d" in /*) ;; *) d="$HOME/$d" ;; esac
    if [ -f "$d/index.html" ] || [ -d "$d/assets" ]; then DOCROOT="$d"; break; fi
  done
  if [ -z "$DOCROOT" ]; then
    for d in $ROOTS; do
      case "$d" in
        /*) ;;
        *) d="$HOME/$d" ;;
      esac
      case "$d" in */public_html) continue ;; esac
      [ -d "$d" ] && { DOCROOT="$d"; break; }
    done
  fi
  DOCROOT="${DOCROOT:-}"
fi
if [ -z "$DOCROOT" ]; then
  echo "!! Could not detect the docroot (userdata unreadable?)."
  echo "   Refusing to guess — run with DOCROOT=<path> bash deploy.sh"
  echo "   (check cPanel -> Domains -> <domain> -> Document Root)."
  exit 1
fi
echo "    docroot: $DOCROOT"
mkdir -p "$DOCROOT"
# The docroot .htaccess carries cPanel's CloudLinux Passenger block
# (PassengerAppRoot/BaseURI/Python) — the bundle's .htaccess overwrites it
# and /api stops reaching Django. Save it and re-attach after the unzip.
HTACCESS_BLOCK=""
if [ -f "$DOCROOT/.htaccess" ]; then
  HTACCESS_BLOCK="$(awk '/CLOUDLINUX PASSENGER CONFIGURATION BEGIN/,/CLOUDLINUX PASSENGER CONFIGURATION END/' "$DOCROOT/.htaccess")"
fi
unzip -o frontend/dist.zip -d "$DOCROOT"
if [ -n "$HTACCESS_BLOCK" ] && ! grep -q "CLOUDLINUX PASSENGER CONFIGURATION BEGIN" "$DOCROOT/.htaccess"; then
  printf '%s\n\n' "$HTACCESS_BLOCK" | cat - "$DOCROOT/.htaccess" > "$DOCROOT/.htaccess.new"
  mv "$DOCROOT/.htaccess.new" "$DOCROOT/.htaccess"
  echo "    restored Passenger block in $DOCROOT/.htaccess"
fi

echo "==> Restarting backend (Passenger)..."
mkdir -p tmp
touch tmp/restart.txt

echo "==> Done. Hard-refresh the site (Ctrl+Shift+R) to see frontend changes."
