#!/usr/bin/env bash
# One-command cPanel deploy: pull latest main, refresh the frontend
# docroot from the committed frontend/dist.zip, restart Passenger.
# Usage (from the repo clone on the server): bash deploy.sh
set -e
cd "$(dirname "$0")"

echo "==> Pulling latest code..."
git pull origin main

echo "==> Updating frontend docroot..."
unzip -o frontend/dist.zip -d "$HOME/raya-hotel.gngrestaurant.com"

echo "==> Restarting backend (Passenger)..."
mkdir -p tmp
touch tmp/restart.txt

echo "==> Done. Hard-refresh the site (Ctrl+Shift+R) to see frontend changes."
