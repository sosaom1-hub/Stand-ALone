#!/bin/sh
# Bring the database to the current schema, make the first admin once, then run the given command.
set -e
if [ "${RUN_MIGRATIONS:-1}" = "1" ]; then
  alembic upgrade head
  if [ -n "${ADMIN_PASSWORD:-}" ]; then
    SEED_PASSWORD="$ADMIN_PASSWORD" python -m app.seed admin --password >/dev/null 2>&1 \
      && echo "created the admin account (user: admin)" || true   # already there: nothing to do
  fi
  [ "${LOAD_DEMO:-0}" = "1" ] && python -m app.seed demo || true
fi
exec "$@"
