#!/usr/bin/env bash
# Copy both databases to the backup bucket. Cron runs it daily, and every
# deploy runs it before migrating.
set -euo pipefail
cd "$(dirname "$0")/.."

# Run a command in the AWS CLI container, which works with any S3-compatible
# storage. Without keys in .env it uses the server's own cloud role.
storage() {
    docker compose run --rm -T --no-deps \
        -e BACKUP_BUCKET="$(sed -n 's/^BACKUP_BUCKET=//p' .env | tail -n 1)" \
        -e AWS_EC2_METADATA_DISABLED=false \
        -e AWS_REQUEST_CHECKSUM_CALCULATION=when_required \
        -e AWS_RESPONSE_CHECKSUM_VALIDATION=when_required \
        --entrypoint sh buckets -c "$@"
}

name=$(date -u +%Y%m%dT%H%M%SZ)
dir=$(mktemp -d)
trap 'rm -rf "$dir"' EXIT

# Dump to a file first, so a dump that fails halfway is never uploaded.
# shellcheck disable=SC2016 # The variables belong to the container.
docker compose exec -T pgsql sh -c 'pg_dump -Fc -U "$POSTGRES_USER" "$POSTGRES_DB"' >"$dir/api.dump"
# shellcheck disable=SC2016
docker compose exec -T pgsql sh -c 'pg_dump -Fc -U "$POSTGRES_USER" "$AI_DB_DATABASE"' >"$dir/ai.dump"

for database in api ai; do
    # shellcheck disable=SC2016
    storage 'aws --endpoint-url "$AWS_ENDPOINT" s3 cp --only-show-errors - "s3://$BACKUP_BUCKET/$1.dump"' \
        sh "$name/$database" <"$dir/$database.dump"
done

echo "Backup $name saved"
