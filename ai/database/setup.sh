#!/bin/sh
# Create the AI database and its two roles on an existing PostgreSQL server.
# Safe to run again. Needs a role that can create roles and databases,
# given through the standard PGHOST, PGPORT, PGUSER, and PGPASSWORD variables.
#
# - AI_DB_MIGRATION_USERNAME owns the database and its tables; it runs migrations.
# - AI_DB_USERNAME is the service's runtime role: it can read and write rows only,
#   so it can never turn off row-level security.
set -eu

: "${AI_DB_DATABASE:?}" "${AI_DB_USERNAME:?}" "${AI_DB_PASSWORD:?}"
: "${AI_DB_MIGRATION_USERNAME:?}" "${AI_DB_MIGRATION_PASSWORD:?}"

psql -v ON_ERROR_STOP=1 -d postgres \
    -v db="$AI_DB_DATABASE" \
    -v app="$AI_DB_USERNAME" -v app_password="$AI_DB_PASSWORD" \
    -v migrator="$AI_DB_MIGRATION_USERNAME" -v migrator_password="$AI_DB_MIGRATION_PASSWORD" <<'SQL'
SELECT format('CREATE ROLE %I LOGIN', :'migrator')
WHERE NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = :'migrator') \gexec
SELECT format('CREATE ROLE %I LOGIN', :'app')
WHERE NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = :'app') \gexec

ALTER ROLE :"migrator" WITH LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS PASSWORD :'migrator_password';
ALTER ROLE :"app" WITH LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS PASSWORD :'app_password';

SELECT format('CREATE DATABASE %I OWNER %I', :'db', :'migrator')
WHERE NOT EXISTS (SELECT 1 FROM pg_database WHERE datname = :'db') \gexec

REVOKE ALL ON DATABASE :"db" FROM PUBLIC;
GRANT CONNECT ON DATABASE :"db" TO :"app";

\connect :"db"

ALTER SCHEMA public OWNER TO :"migrator";
REVOKE ALL ON SCHEMA public FROM PUBLIC;
GRANT USAGE ON SCHEMA public TO :"app";

ALTER DEFAULT PRIVILEGES FOR ROLE :"migrator" IN SCHEMA public
    GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO :"app";
ALTER DEFAULT PRIVILEGES FOR ROLE :"migrator" IN SCHEMA public
    GRANT USAGE, SELECT ON SEQUENCES TO :"app";
SQL

echo "AI database ready."
