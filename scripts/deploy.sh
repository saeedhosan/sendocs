#!/usr/bin/env bash
# Deploy the checked-out commit on this server. Its images must already be in
# the registry, tagged with the commit SHA; .github/workflows/cloud.yml builds
# them. To go back, check out an older commit and run this again.
set -euo pipefail
cd "$(dirname "$0")/.."

COMPOSE_FILE=compose.yaml:scripts/compose.production.yaml
IMAGE_TAG=$(git rev-parse HEAD)
export COMPOSE_FILE IMAGE_TAG

if [[ ! -f .env ]]; then
    echo "No .env on this server; see docs/production.md" >&2
    exit 1
fi

for name in APP_KEY DB_PASSWORD POSTGRES_PASSWORD AI_DB_PASSWORD AI_SERVICE_TOKEN AI_ENCRYPTION_KEY; do
    value=$(sed -n "s/^$name=//p" .env | tail -n 1)
    case "$value" in
        "" | sendocs | sendocs_ai)
            echo "$name in .env is empty or still the local default" >&2
            exit 1
            ;;
    esac
done

docker compose pull --quiet
docker compose up -d --wait pgsql redis

# Migrations cannot be undone, so keep a copy from just before them.
scripts/backup.sh
sh scripts/migrate.sh

docker compose up -d --wait --wait-timeout 300 --remove-orphans

# Compose does not restart Caddy when only its Caddyfile changed.
docker compose exec -T caddy caddy reload --config /etc/caddy/Caddyfile

# Keep a week of old images for a quick way back.
docker image prune --all --force --filter until=168h >/dev/null

echo "Deployed $IMAGE_TAG"
