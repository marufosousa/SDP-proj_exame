#!/bin/sh
set -eu
mkdir -p /var/lib/postgresql/ssl
cp /certs/db-server.crt /var/lib/postgresql/ssl/server.crt
cp /certs/db-server.key /var/lib/postgresql/ssl/server.key
chown postgres:postgres /var/lib/postgresql/ssl/server.crt /var/lib/postgresql/ssl/server.key
chmod 600 /var/lib/postgresql/ssl/server.key
exec /usr/local/bin/docker-entrypoint.sh "$@"
