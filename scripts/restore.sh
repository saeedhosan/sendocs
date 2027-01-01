#!/usr/bin/env bash
# Restore both databases from the backup bucket.
#   scripts/restore.sh                  # list the backups
#   scripts/restore.sh --check <name>   # prove a backup restores; changes nothing
#   scripts/restore.sh --replace <name> # replace the live databases with it
set -euo pipefail
cd "$(dirname "$0")/.."

IMAGE_TAG=$(git rev-parse HEAD)
export IMAGE_TAG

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

postgres() {
    docker compose exec -T pgsql sh -euc "$@"
}

mode=${1:-}
name=${2:-}

if [[ -z $mode ]]; then
    # shellcheck disable=SC2016 # The variables belong to the container.
    storage 'aws --endpoint-url "$AWS_ENDPOINT" s3 ls "s3://$BACKUP_BUCKET/"'
    exit
fi

if [[ $mode != --check && $mode != --replace ]] || [[ ! $name =~ ^[0-9]{8}T[0-9]{6}Z$ ]]; then
    echo "Usage: scripts/restore.sh [--check | --replace] <name>" >&2
    exit 64
fi

dir=$(mktemp -d)
trap 'rm -rf "$dir"' EXIT

docker compose up -d --wait pgsql

# Restore next to the live databases first, so a bad backup never touches them.
for database in api ai; do
    # shellcheck disable=SC2016
    storage 'aws --endpoint-url "$AWS_ENDPOINT" s3 cp --only-show-errors "s3://$BACKUP_BUCKET/$1.dump" -' sh "$name/$database" >"$dir/$database.dump"

    # shellcheck disable=SC2016
    postgres '
        dropdb --if-exists -U "$POSTGRES_USER" "restore_$1"
        owner=$POSTGRES_USER
        if [ "$1" = ai ]; then owner=$AI_DB_USERNAME; fi
        createdb -U "$POSTGRES_USER" -O "$owner" "restore_$1"
        pg_restore --exit-on-error -U "$POSTGRES_USER" -d "restore_$1"
        tables=$(psql -qtAX -U "$POSTGRES_USER" -d "restore_$1" -c "SELECT count(*) FROM pg_stat_user_tables")
        echo "$1: $tables tables restored"
        [ "$tables" -gt 0 ]
    ' sh "$database" <"$dir/$database.dump"
done

if [[ $mode == --check ]]; then
    # shellcheck disable=SC2016
    postgres 'for name in api ai; do dropdb -U "$POSTGRES_USER" "restore_$name"; done'
    echo "Backup $name restores correctly"
    exit
fi

docker compose stop caddy api worker scheduler ai

# shellcheck disable=SC2016
postgres '
    swap() {
        dropdb --if-exists --force -U "$POSTGRES_USER" "$2"
        psql -qX -v ON_ERROR_STOP=1 -U "$POSTGRES_USER" -d postgres -c "ALTER DATABASE \"$1\" RENAME TO \"$2\""
    }
    swap restore_api "$POSTGRES_DB"
    swap restore_ai "$AI_DB_DATABASE"
    # Closes the AI database to every role but its owner again.
    sh /docker-entrypoint-initdb.d/ai-database.sh
'

docker compose up -d --no-build --no-deps ai api worker scheduler web caddy
curl -fsS --retry 30 --retry-delay 2 --retry-all-errors -o /dev/null http://127.0.0.1:3000/health
echo "Restored $name"
