#!/usr/bin/env bash
# Generic cPanel deploy — works for any app dropped into a repo clone.
#
#   bash deploy.sh
#
# Everything is auto-detected from the script's own directory; nothing is
# hardcoded to this app. Steps that don't apply are skipped:
#
#   1. git pull origin main
#   2. backend deps + migrations  (if a manage.py exists)
#   3. frontend docroot refresh   (if frontend/dist.zip exists)
#   4. Passenger restart          (tmp/restart.txt at the app root(s))
#
# Overrides: DOCROOT=<path>  VENV=<path>  DEPLOY_SERVICE=<systemd unit>
# A .deploy-docroots file at the repo root (one docroot per line, ~
# allowed) overrides docroot auto-detection entirely.
set -e
cd "$(dirname "$0")"
REPO="$(pwd)"

echo "==> Pulling latest code..."
git pull origin main

# --- locate the Django backend (repo root or a backend/ subdir) ---
BACKEND=""
for d in "$REPO/backend" "$REPO"; do
  [ -f "$d/manage.py" ] && { BACKEND="$d"; break; }
done

if [ -n "$BACKEND" ]; then
  echo "==> Installing backend deps + running migrations..."
  # cPanel Python App venvs live at ~/virtualenv/<app-dir>/<py-version>/
  # — try the repo's dir name first, then a venv inside the clone, then
  # any venv on the account. (Don't `ls -d` these — ls re-sorts and
  # alphabetically-earlier apps steal the pick, e.g. CHAT-* < MY-*.)
  if [ -z "$VENV" ]; then
    for v in "$HOME"/virtualenv/"$(basename "$REPO")"/*/ \
             "$REPO"/venv "$REPO"/.venv "$BACKEND"/venv \
             "$HOME"/virtualenv/*/*/; do
      [ -f "$v/bin/activate" ] && { VENV="$v"; break; }
    done
  fi
  if [ -n "$VENV" ] && [ -f "${VENV}/bin/activate" ]; then
    source "${VENV}/bin/activate"
    REQ="$BACKEND/requirements.txt"; [ -f "$REQ" ] || REQ="$REPO/requirements.txt"
    [ -f "$REQ" ] && pip install -r "$REQ"
    (cd "$BACKEND" && python manage.py migrate --noinput)
    # Harmless when the app doesn't collect statics.
    (cd "$BACKEND" && python manage.py collectstatic --noinput 2>/dev/null) || true
  else
    echo "!! No virtualenv found — skipping pip install/migrate."
    echo "   Run: source ~/virtualenv/<app>/<py-ver>/bin/activate &&"
    echo "        pip install -r $BACKEND/requirements.txt &&"
    echo "        (cd $BACKEND && python manage.py migrate --noinput)"
  fi
fi

if [ -f "$REPO/frontend/dist.zip" ]; then
  echo "==> Updating frontend docroot..."
  # Resolve the app's docroot(s) from cPanel userdata (each domain file
  # has a "documentroot: <path>" line).
  # Certain picks first: our Passenger block names this repo as the app
  # root, so EVERY docroot whose .htaccess carries it is ours — the app
  # can sit on several domains, and stopping at the first match leaves
  # the rest serving a stale bundle. Then the heuristics — a docroot
  # already serving this bundle (index.html or assets/) — with
  # ~/public_html LAST (it's the main domain's root; deploying here by
  # accident overwrites the main site).
  DOCROOTS=""
  if [ -n "$DOCROOT" ]; then
    DOCROOTS=" $DOCROOT"
  elif [ -f "$REPO/.deploy-docroots" ]; then
    while IFS= read -r d; do
      case "$d" in ''|\#*) continue ;; esac
      case "$d" in ~*) d="$HOME${d#\~}" ;; esac
      DOCROOTS="$DOCROOTS $d"
    done < "$REPO/.deploy-docroots"
  fi
  if [ -z "$DOCROOT" ] && [ -z "$DOCROOTS" ]; then
    ROOTS="$(grep -h '^documentroot:' /var/cpanel/userdata/"$(whoami)"/* 2>/dev/null | awk '{print $2}')"
    # Normalise to absolute paths. userdata usually stores absolute
    # docroots; a relative value is relative to /, NOT $HOME — resolving
    # it under $HOME once produced a phantom $HOME/home3/<user>/... tree
    # and silently deployed there instead of the real docroot.
    DIRS=""
    for d in $ROOTS; do
      case "$d" in
        /*) DIRS="$DIRS $d" ;;
        *)
          if [ -d "/$d" ]; then DIRS="$DIRS /$d"
          elif [ -d "$HOME/$d" ]; then DIRS="$DIRS $HOME/$d"
          else DIRS="$DIRS /$d"; fi
          ;;
      esac
    done
    DIRS="$(printf '%s\n' $DIRS | sort -u)"
    for d in $DIRS; do
      grep -qsF "$REPO" "$d/.htaccess" 2>/dev/null && DOCROOTS="$DOCROOTS $d"
    done
    if [ -z "$DOCROOTS" ]; then
      for d in $DIRS; do
        case "$d" in */public_html) continue ;; esac
        # A Passenger block that names a DIFFERENT app root means this
        # docroot serves another app — never unzip into it. (Any block
        # naming THIS repo already matched above.)
        grep -qs "PassengerAppRoot" "$d/.htaccess" 2>/dev/null && continue
        if [ -f "$d/index.html" ] || [ -d "$d/assets" ]; then DOCROOTS=" $d"; break; fi
      done
    fi
    if [ -z "$DOCROOTS" ]; then
      for d in $DIRS; do
        case "$d" in */public_html) continue ;; esac
        grep -qs "PassengerAppRoot" "$d/.htaccess" 2>/dev/null && continue
        [ -d "$d" ] && { DOCROOTS=" $d"; break; }
      done
    fi
  fi
  if [ -z "$DOCROOTS" ]; then
    echo "!! Could not detect the docroot (userdata unreadable?)."
    echo "   Refusing to guess — run with DOCROOT=<path> bash deploy.sh"
    echo "   (check cPanel -> Domains -> <domain> -> Document Root)."
    exit 1
  fi
  for DOCROOT in $DOCROOTS; do
    echo "    docroot: $DOCROOT"
    mkdir -p "$DOCROOT"
    # The docroot .htaccess carries cPanel's CloudLinux Passenger block
    # (PassengerAppRoot/BaseURI/Python) — the bundle's .htaccess overwrites it
    # and /api stops reaching Django. Save it and re-attach after the unzip.
    HTACCESS_BLOCK=""
    if [ -f "$DOCROOT/.htaccess" ]; then
      HTACCESS_BLOCK="$(awk '/CLOUDLINUX PASSENGER CONFIGURATION BEGIN/,/CLOUDLINUX PASSENGER CONFIGURATION END/' "$DOCROOT/.htaccess")"
    fi
    # The block was already lost once (an unzip overwrote .htaccess and
    # the run died before restoring) — capture finds nothing then, and
    # /api 404s forever. Rebuild it from the detected app paths so a
    # missing block self-heals on the next deploy.
    if [ -z "$HTACCESS_BLOCK" ] && [ -n "$VENV" ]; then
      PYBIN=""
      for p in "${VENV%/}"/bin/python "${VENV%/}"/bin/python3 \
               "${VENV%/}"/bin/python3.*; do
        [ -f "$p" ] && [ -x "$p" ] && { PYBIN="$p"; break; }
      done
      WSGI="$(basename "$(find "$REPO" -maxdepth 2 -name passenger_wsgi.py 2>/dev/null | head -1)" 2>/dev/null)"
      if [ -n "$PYBIN" ] && [ -n "$WSGI" ]; then
        HTACCESS_BLOCK="# DO NOT REMOVE. CLOUDLINUX PASSENGER CONFIGURATION BEGIN
PassengerAppRoot \"$REPO\"
PassengerBaseURI \"/\"
PassengerPython \"$PYBIN\"
PassengerAppType wsgi
PassengerStartupFile $WSGI
# DO NOT REMOVE. CLOUDLINUX PASSENGER CONFIGURATION END"
        echo "    Passenger block missing — will re-create it"
      else
        echo "!!  $DOCROOT/.htaccess has no Passenger block and none"
        echo "    could be synthesized (venv python / passenger_wsgi.py"
        echo "    not found) — /api will 404 until it is restored."
      fi
    fi
    # unzip exits 1 on harmless warnings (e.g. "appears to use
    # backslashes as path separators" on a Windows-built zip) — under
    # `set -e` that would abort the deploy BEFORE the Passenger block
    # below is restored, leaving /api dead. Accept 0 and 1.
    unzip -o "$REPO/frontend/dist.zip" -d "$DOCROOT" \
      || [ $? -eq 1 ]
    # dist/ can be a site-dist git worktree on the build machine — never
    # leave a .git dir sitting in the public webroot.
    rm -rf "$DOCROOT/.git"
    if [ -n "$HTACCESS_BLOCK" ] && ! grep -q "CLOUDLINUX PASSENGER CONFIGURATION BEGIN" "$DOCROOT/.htaccess"; then
      printf '%s\n\n' "$HTACCESS_BLOCK" | cat - "$DOCROOT/.htaccess" > "$DOCROOT/.htaccess.new"
      mv "$DOCROOT/.htaccess.new" "$DOCROOT/.htaccess"
      echo "    restored Passenger block in $DOCROOT/.htaccess"
    fi
  done
fi

echo "==> Restarting app..."
# Passenger restarts on <app-root>/tmp/restart.txt — touch it at the repo
# root and wherever passenger_wsgi.py / manage.py live so any app-root
# layout is covered.
for d in "$REPO" "$BACKEND" $(dirname "$(find "$REPO" -maxdepth 2 -name passenger_wsgi.py 2>/dev/null | head -1)" 2>/dev/null); do
  [ -n "$d" ] && mkdir -p "$d/tmp" && touch "$d/tmp/restart.txt"
done
# Gunicorn/systemd hosts: DEPLOY_SERVICE=<unit> restarts the service too.
if [ -n "$DEPLOY_SERVICE" ]; then
  systemctl --user restart "$DEPLOY_SERVICE" 2>/dev/null \
    || sudo systemctl restart "$DEPLOY_SERVICE" 2>/dev/null \
    || echo "!! Could not restart $DEPLOY_SERVICE"
fi

echo "==> Done. Hard-refresh the site (Ctrl+Shift+R) to see frontend changes."
