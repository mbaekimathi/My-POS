"""Zip frontend/dist into frontend/dist.zip, excluding the .git dir.

dist/ doubles as the site-dist deployment worktree, so a plain
make_archive would ship the whole git repo into the public docroot.
"""
import os
import zipfile

HERE = os.path.dirname(os.path.abspath(__file__))
DIST = os.path.normpath(os.path.join(HERE, "..", "dist"))
OUT = os.path.normpath(os.path.join(HERE, "..", "dist.zip"))

with zipfile.ZipFile(OUT, "w", zipfile.ZIP_DEFLATED) as z:
    for base, dirs, files in os.walk(DIST):
        dirs[:] = [d for d in dirs if d != ".git"]
        for name in files:
            if name == ".git":
                continue
            path = os.path.join(base, name)
            z.write(path, os.path.relpath(path, DIST))
