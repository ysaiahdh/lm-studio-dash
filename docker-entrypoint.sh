#!/bin/sh
set -e
if [ "$(id -u)" = "0" ]; then
  mkdir -p /app/data
  chown -R dash:dash /app/data
  exec runuser -u dash -g dash -- /usr/bin/tini -s -- "$@"
fi
exec /usr/bin/tini -s -- "$@"
