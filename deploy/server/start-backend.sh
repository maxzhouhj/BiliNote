#!/bin/sh
set -eu
mkdir -p config uploads static/screenshots note_results data vector_db logs \
  /srv/bilinote/tmp /srv/bilinote/models /srv/bilinote/cache
exec python /opt/bilinote/backend/main.py
