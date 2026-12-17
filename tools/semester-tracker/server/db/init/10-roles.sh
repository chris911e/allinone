#!/bin/sh
# Runs once, when the database volume is created (docker-entrypoint-initdb.d). Creates the tracker roles.
set -eu
: "${TRACKER_OWNER_PASSWORD:?missing}" "${TRACKER_APP_PASSWORD:?missing}"
psql -v ON_ERROR_STOP=1 --no-psqlrc --username "$POSTGRES_USER" --dbname "$POSTGRES_DB" \
  -v dbname="$POSTGRES_DB" -v owner_pw="$TRACKER_OWNER_PASSWORD" -v app_pw="$TRACKER_APP_PASSWORD" \
  -f /docker-entrypoint-initdb.d/roles.sql.tpl
