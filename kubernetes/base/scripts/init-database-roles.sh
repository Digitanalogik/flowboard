#!/bin/sh
# BL-25: provision the least-privilege Flowboard application role on a fresh
# PostgreSQL cluster. The official postgres image invokes this script only
# after initdb creates the bootstrap administrator from POSTGRES_USER /
# POSTGRES_PASSWORD, so the application never connects as that superuser.
#
# Required environment (passed by Compose or the Kubernetes StatefulSet):
#   POSTGRES_USER            bootstrap administrator (superuser)
#   POSTGRES_DB              application database
#   FLOWBOARD_APP_USER       least-privilege application role (flowboard_app)
#   FLOWBOARD_APP_PASSWORD   application role password (from the app secret)
set -eu

app_user="${FLOWBOARD_APP_USER:-}"
app_password="${FLOWBOARD_APP_PASSWORD:-}"
db_name="${POSTGRES_DB:-}"
admin_user="${POSTGRES_USER:-}"

if [ -z "$app_user" ] || [ -z "$app_password" ] || [ -z "$db_name" ] || [ -z "$admin_user" ]; then
  echo "BL-25 init: POSTGRES_USER, POSTGRES_DB, FLOWBOARD_APP_USER, and FLOWBOARD_APP_PASSWORD are required" >&2
  exit 1
fi

if [ "$app_user" = "$admin_user" ]; then
  echo "BL-25 init: FLOWBOARD_APP_USER must differ from the bootstrap administrator POSTGRES_USER" >&2
  exit 1
fi

if [ -n "${POSTGRES_PASSWORD:-}" ] && [ "$app_password" = "$POSTGRES_PASSWORD" ]; then
  echo "BL-25 init: the application role password must differ from the bootstrap administrator password" >&2
  exit 1
fi

case "$app_user" in
  pg_*)
    echo "BL-25 init: refusing reserved PostgreSQL role name from FLOWBOARD_APP_USER: $app_user" >&2
    exit 1
    ;;
  *[!A-Za-z0-9_]* | '' | [0-9]*)
    echo "BL-25 init: FLOWBOARD_APP_USER must match [A-Za-z_][A-Za-z0-9_]*" >&2
    exit 1
    ;;
esac

# CREATE ROLE has no IF NOT EXISTS; a fresh initdb only contains the bootstrap
# administrator and built-in pg_* roles, so refuse an unexpected collision
# instead of silently reusing an existing role (which could be a superuser).
existing_role="$(psql --username="$admin_user" --dbname="$db_name" --tuples-only --no-align --set=ON_ERROR_STOP=1 --command="SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = '$app_user'")"
if [ "$existing_role" = "1" ]; then
  echo "BL-25 init: role $app_user already exists; refusing to reuse it" >&2
  exit 1
fi

psql --username="$admin_user" --dbname="$db_name" --set=ON_ERROR_STOP=1 \
  --variable=app_user="$app_user" \
  --variable=app_password="$app_password" \
  --variable=db_name="$db_name" <<'SQL'
CREATE ROLE :"app_user" LOGIN PASSWORD :'app_password'
  NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOREPLICATION NOBYPASSRLS;
REVOKE ALL ON DATABASE :"db_name" FROM PUBLIC;
GRANT CONNECT ON DATABASE :"db_name" TO :"app_user";
REVOKE ALL ON SCHEMA public FROM PUBLIC;
GRANT USAGE, CREATE ON SCHEMA public TO :"app_user";
SQL
