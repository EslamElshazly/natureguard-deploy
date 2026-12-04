#!/bin/sh
# Runs once, the first time the local demo database starts (empty data volume).
# 1. applies the application's real migrations in order, 2. sets the password of the
# restricted role the API connects as, 3. loads the demonstration events.
set -e

for f in /migrations/*.sql; do
  echo "applying migration $(basename "$f")"
  psql -v ON_ERROR_STOP=1 -U "$POSTGRES_USER" -d "$POSTGRES_DB" -q -f "$f"
done

psql -v ON_ERROR_STOP=1 -U "$POSTGRES_USER" -d "$POSTGRES_DB" -q \
  -c "ALTER ROLE natureguard_app PASSWORD '${APP_DB_PASSWORD}';"

echo "loading demo data"
psql -v ON_ERROR_STOP=1 -U "$POSTGRES_USER" -d "$POSTGRES_DB" -q -f /seed/seed-demo.sql
