#!/bin/sh
# Run database migrations for every service, or only one. Each runs in a
# one-off container of its own service, so it uses that service's image and env.
#   docker compose run --rm migrate          # API, then AI
#   docker compose run --rm migrate --api    # Laravel only
#   docker compose run --rm migrate --ai     # AI database only
set -eu

api() {
    docker compose run --rm api php artisan migrate --force
}

# drizzle-kit in development; the compiled migrator in production, where
# drizzle-kit (a dev dependency) is not installed.
ai() {
    docker compose run --rm ai sh -c \
        'if [ "$NODE_ENV" = production ]; then exec bun dist/database/migrate.js; else exec bun run db:migrate; fi'
}

case "${1:-}" in
    "") api; ai ;;
    --api) api ;;
    --ai) ai ;;
    *) echo "Usage: docker compose run --rm migrate [--api | --ai]" >&2; exit 64 ;;
esac
