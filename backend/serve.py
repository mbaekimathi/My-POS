"""Run the API with waitress — a real WSGI server with a thread pool.

`runserver --nothreading` serialises every request (one busy report
blocks every till); `runserver` with threads spawns a thread per TCP
connection, and Django DB connections are thread-local — so each new
connection paid the several-second MySQL handshake. Waitress keeps a
fixed thread pool: threads persist, `CONN_MAX_AGE` keeps each thread's
DB connection warm, and N tills get genuinely concurrent service.

Usage:  venv/Scripts/python.exe serve.py
Env:    BIND_HOST (default 0.0.0.0 — reachable by other LAN devices),
        PORT (default 8000), WAITRESS_THREADS (default 8).
"""

import os

os.environ.setdefault("DJANGO_SETTINGS_MODULE", "config.settings")

from django.core.wsgi import get_wsgi_application  # noqa: E402
from waitress import serve  # noqa: E402

if __name__ == "__main__":
    host = os.getenv("BIND_HOST", "0.0.0.0")
    port = int(os.getenv("PORT", "8000"))
    threads = int(os.getenv("WAITRESS_THREADS", "8"))
    print(f"Serving My Accountant API on {host}:{port} ({threads} threads)")
    serve(get_wsgi_application(), host=host, port=port, threads=threads)
