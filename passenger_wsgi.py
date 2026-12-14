import os
import sys

# cPanel fallback: used when the Python app's root points at the REPO root
# (instead of backend/). It just hands off to the real Django app.
APP = os.path.join(os.path.dirname(os.path.abspath(__file__)), "backend")
sys.path.insert(0, APP)
os.chdir(APP)

from config.wsgi import application
