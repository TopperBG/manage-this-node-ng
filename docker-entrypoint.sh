#!/bin/sh
set -e

# Runs as root by default, like the original image, so an existing /config volume keeps working.
# Set PUID/PGID to run as that user instead; /config is then made writable for it.
if [ "$(id -u)" = "0" ] && [ -n "$PUID" ]; then
  PGID="${PGID:-$PUID}"
  mkdir -p "$(dirname "$CONFIG_FILE")"
  chown -R "$PUID:$PGID" "$(dirname "$CONFIG_FILE")"
  exec su-exec "$PUID:$PGID" "$@"
fi

exec "$@"
