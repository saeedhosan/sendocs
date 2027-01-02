#!/usr/bin/env bash
# Run CI's security checks. Needs only Docker, and covers the API, web, and AI.
#   ./scripts/scan.sh             # everything
#   ./scripts/scan.sh secrets     # only secrets, config, packages, or code
# CI runs the first three through this script, and the code check through
# GitHub's CodeQL action. Exceptions: "Security checks" in docs/development.md.
set -euo pipefail
cd "$(dirname "$0")/.."

# Pinned by digest, as a tag can be moved to a harmful image.
gitleaks=zricethezav/gitleaks:v8.30.1@sha256:c00b6bd0aeb3071cbcb79009cb16a60dd9e0a7c60e2be9ab65d25e6bc8abbb7f
trivy=aquasec/trivy:0.77.0@sha256:6c905f47039ccead7e05e9c452b9a880e02d5a410d7eb6b70fa71fd9f7f54a36

# Full history, as a secret removed in a later commit is still leaked. Reads
# only this branch, so a leak elsewhere does not fail it.
secrets() {
    docker run --rm -v "$PWD:/repo:ro" "$gitleaks" git /repo --log-opts=HEAD --redact --verbose --no-banner
}

# Dockerfiles and Terraform. Settings: trivy.yaml.
config() {
    docker run --rm -v "$PWD:/repo:ro" -w /repo "$trivy" config .
}

# Reads the lock files only. High and critical advisories fail.
packages() {
    local failed=0
    echo "API packages"
    docker run --rm -v "$PWD/api:/app:ro" -w /app composer:2 \
        composer audit --locked --abandoned=report --ignore-severity=low --ignore-severity=medium || failed=1
    for project in web ai; do
        echo "$project packages"
        docker run --rm -v "$PWD/$project:/app:ro" -w /app oven/bun:1 bun audit --audit-level=high || failed=1
    done
    return "$failed"
}

# TypeScript and the workflows. Uses the CodeQL version that CI's action uses,
# and keeps it in ~/.cache/sendocs (about 700 MB to download, once per version).
code() (
    version=$(curl -fsSL --retry 3 https://raw.githubusercontent.com/github/codeql-action/v4/src/defaults.json |
        sed -n 's/.*"bundleVersion": "\(.*\)".*/\1/p')
    cache="${XDG_CACHE_HOME:-$HOME/.cache}/sendocs"
    work=$(mktemp -d)
    trap 'rm -rf "$work"' EXIT

    if [ ! -d "$cache/$version" ]; then
        echo "Downloading $version"
        mkdir -p "$cache"
        rm -rf "$cache"/codeql-bundle-*
        mkdir "$cache/$version.part"
        curl -fL --retry 3 --progress-bar \
            "https://github.com/github/codeql-action/releases/download/$version/codeql-bundle-linux64.tar.gz" |
            tar -xzf - -C "$cache/$version.part"
        mv "$cache/$version.part" "$cache/$version"
    fi

    # Only files that Git would commit, so installed packages and builds stay out.
    mkdir "$work/source" "$work/results"
    git ls-files -z --cached --others --exclude-standard |
        while IFS= read -r -d '' file; do
            if [ -e "$file" ]; then printf '%s\0' "$file"; fi
        done | tar --null -T - -cf - | tar -xf - -C "$work/source"

    # CodeQL's own output is long, so it is shown only when CodeQL itself fails.
    # shellcheck disable=SC2016 # The variables belong to the container.
    docker run --rm --platform linux/amd64 --user "$(id -u):$(id -g)" -e HOME=/tmp \
        -v "$cache/$version/codeql:/opt/codeql:ro" -v "$work:/work" node:26-slim sh -euc '
            scan() {
                /opt/codeql/codeql database create /tmp/db --db-cluster --language=javascript,actions \
                    --codescanning-config=/work/source/.github/codeql.yml \
                    --source-root=/work/source --threads=0 &&
                    for language in javascript actions; do
                        /opt/codeql/codeql database analyze "/tmp/db/$language" --threads=0 \
                            --format=sarif-latest --output="/work/results/$language.sarif" || return 1
                    done
            }
            scan >/tmp/log 2>&1 || { cat /tmp/log; exit 1; }
            node /work/source/scripts/codeql-findings.mjs /work/results/*.sarif'
)

case "${1:-all}" in
    secrets | config | packages | code) "$1" ;;
    all)
        # Run every check, even after one fails.
        failed=""
        for check in secrets config packages code; do
            echo "== $check"
            ./scripts/scan.sh "$check" || failed="$failed $check"
        done
        if [ -n "$failed" ]; then
            echo "Failed:$failed" >&2
            exit 1
        fi
        echo "All checks passed"
        ;;
    *) echo "Usage: ./scripts/scan.sh [secrets | config | packages | code]" >&2; exit 64 ;;
esac
