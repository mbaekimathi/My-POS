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
# The subdomain's cPanel docroot has a doubled path (it was created with
# the relative path "home3/baunilaw/..." which resolves under $HOME).
DOCROOT="${DOCROOT:-$HOME/home3/baunilaw/raya-hotel.baunilawgroup.com}"
unzip -o frontend/dist.zip -d "$DOCROOT"

echo "==> Restarting backend (Passenger)..."
mkdir -p tmp
touch tmp/restart.txt

echo "==> Done. Hard-refresh the site (Ctrl+Shift+R) to see frontend changes."
