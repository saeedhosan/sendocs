#!/bin/sh
# Create the AI database and its role on a PostgreSQL server. Safe to run again.
# The pgsql service runs it from /docker-entrypoint-initdb.d when its volume is
# first created. Elsewhere, run it as a role that can create roles and databases,
# given through the standard PGHOST, PGPORT, PGUSER, and PGPASSWORD variables.
# The AI role owns only its own database and has no access to the API's.
set -eu

# Inside the postgres image, connect as the superuser it created.
export PGUSER="${PGUSER:-${POSTGRES_USER:-postgres}}"

: "${AI_DB_DATABASE:?}" "${AI_DB_USERNAME:?}" "${AI_DB_PASSWORD:?}"

psql -v ON_ERROR_STOP=1 -d postgres \
    -v db="$AI_DB_DATABASE" -v role="$AI_DB_USERNAME" -v password="$AI_DB_PASSWORD" <<'SQL'
SELECT format('CREATE ROLE %I LOGIN', :'role')
WHERE NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = :'role') \gexec

ALTER ROLE :"role" WITH LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE PASSWORD :'password';

SELECT format('CREATE DATABASE %I OWNER %I', :'db', :'role')
WHERE NOT EXISTS (SELECT 1 FROM pg_database WHERE datname = :'db') \gexec

REVOKE ALL ON DATABASE :"db" FROM PUBLIC;

\connect :"db"

ALTER SCHEMA public OWNER TO :"role";
REVOKE ALL ON SCHEMA public FROM PUBLIC;
SQL

echo "AI database ready."
