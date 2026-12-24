#!/bin/sh
# Create the private documents bucket and keep it private. Runs once per
# `docker compose up` in the buckets service (amazon/aws-cli image).
set -eu

s3api() {
    aws --endpoint-url "$AWS_ENDPOINT" s3api "$@"
}

attempt=0
until s3api list-buckets >/dev/null 2>&1; do
    attempt=$((attempt + 1))
    if [ "$attempt" -ge 60 ]; then
        echo "RustFS did not become ready" >&2
        exit 1
    fi
    sleep 2
done

if ! s3api head-bucket --bucket "$AWS_BUCKET" >/dev/null 2>&1; then
    s3api create-bucket --bucket "$AWS_BUCKET" --acl private
fi

# This bucket is dedicated to private client documents. Reset its ACL
# and remove bucket policies so objects cannot be made public by policy.
s3api put-bucket-acl --bucket "$AWS_BUCKET" --acl private

if ! policy_error=$(s3api delete-bucket-policy --bucket "$AWS_BUCKET" 2>&1); then
    case "$policy_error" in
        *NoSuchBucketPolicy*|*"The bucket policy does not exist"*) ;;
        *) echo "$policy_error" >&2; exit 1 ;;
    esac
fi

echo "Bucket $AWS_BUCKET ready."
