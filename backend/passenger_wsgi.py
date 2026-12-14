import os
import sys

# cPanel / Phusion Passenger entrypoint — "Application startup file" =
# passenger_wsgi.py with the app root pointed at this directory.
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

from config.wsgi import application
