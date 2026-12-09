#!/usr/bin/env bash
set -euo pipefail
D=/opt/gexabit/backups
mkdir -p "$D"
F="$D/gexabit-$(date +%Y%m%d-%H%M).tar.gz"
tar -czf "$F" -C /opt/gexabit db.json .env
chmod 600 "$F"
ls -1t "$D"/gexabit-*.tar.gz | tail -n +15 | xargs -r rm -f