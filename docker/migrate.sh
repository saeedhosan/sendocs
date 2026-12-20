#!/bin/sh
# Run database migrations for every service, or only one.
#   docker compose run --rm migrate          # API, then AI
#   docker compose run --rm migrate --api    # Laravel only
#   docker compose run --rm migrate --ai     # AI database only (creates it if missing)
set -eu

api() { docker compose run --rm api-migrate; }
ai() { docker compose run --rm ai-migrate; }

case "${1:-}" in
    "") api; ai ;;
    --api) api ;;
    --ai) ai ;;
    *) echo "Usage: docker compose run --rm migrate [--api | --ai]" >&2; exit 64 ;;
esac
