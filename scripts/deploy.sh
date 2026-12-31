#!/usr/bin/env bash
# Deploy the checked-out commit on this server. Its images must already be in
# the registry, tagged with the commit SHA; .github/workflows/cloud.yml builds
# them. To go back, check out an older commit and run this again.
set -euo pipefail
cd "$(dirname "$0")/.."

IMAGE_TAG=$(git rev-parse HEAD)
export IMAGE_TAG

if [[ ! -f .env ]]; then
    echo "No .env on this server; see docs/production.md" >&2
    exit 1
fi

for name in APP_KEY DB_PASSWORD POSTGRES_PASSWORD AI_DB_PASSWORD AI_SERVICE_TOKEN AI_ENCRYPTION_KEY \
    DOMAIN S3_ENDPOINT BACKUP_BUCKET; do
    value=$(sed -n "s/^$name=//p" .env | tail -n 1)
    case "$value" in
        "" | sendocs | sendocs_ai)
            echo "$name in .env is empty or still the local default" >&2
            exit 1
            ;;
    esac
done

# `--no-deps` leaves out RustFS: files live in the cloud provider's storage.
app=(ai api worker scheduler web caddy)

docker compose pull --quiet "${app[@]}" pgsql redis buckets
docker compose up -d --wait pgsql redis

# Migrations cannot be undone, so keep a copy from just before them.
scripts/backup.sh
docker compose run --rm --no-deps api php artisan migrate --force
docker compose run --rm --no-deps ai bun dist/database/migrate.js

docker compose up -d --no-build --no-deps "${app[@]}"

# Compose does not restart Caddy when only its Caddyfile changed.
docker compose exec -T caddy caddy reload --config /etc/caddy/Caddyfile

curl -fsS --retry 30 --retry-delay 2 --retry-all-errors -o /dev/null http://127.0.0.1:3000/health

# Keep a week of old images for a quick way back.
docker image prune --all --force --filter until=168h >/dev/null

echo "Deployed $IMAGE_TAG"
