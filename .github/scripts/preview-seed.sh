#!/usr/bin/env bash
# Run from packages/api-worker. Only main publishes, and only local reference data.
set -euo pipefail
mode=$1
city=$2
[[ $city =~ ^[a-z0-9-]+$ ]]
dir="$RUNNER_TEMP/seed/$city"
mkdir -p "$dir"
file="$dir/reference.sql"

build() {
    PREVIEW_DUMP="$file" bun run seed --city "$city" --persist-to "$dir"
    [[ -s $file ]]
}

if [[ $mode == build ]]; then
    build
    gzip -n -c "$file" > "$file.gz"
    exit 0
fi

# Keep paths relative to this workspace so the exported and nested trees agree.
# Include shared code, but only the snapshots for this city.
key=$(git ls-files -s -z -- src/db src/common/logger.ts drizzle package.json tsconfig.json wrangler.jsonc \
    ../cities ../contracts ../report-privacy ../worker-kit ../../package.json ../../bun.lock ../../bunfig.toml \
    ../../.github/scripts/preview-seed.sh ':(exclude)src/db/seed/snapshots/**' | sha256sum | cut -d' ' -f1)
snapshots=$(git rev-parse "HEAD:$(git rev-parse --show-prefix)src/db/seed/snapshots/$city")
object="v1/$key/$city-$snapshots.sql.gz"

case "$mode" in
    publish)
        [[ ${CLOUDFLARE_ACCOUNT_ID:?} =~ ^[0-9a-f]{32}$ ]]
        : "${AWS_ACCESS_KEY_ID:?}" "${AWS_SECRET_ACCESS_KEY:?}"
        # Serve the gzip bytes unchanged. The preview loader decompresses them itself.
        aws s3api put-object --region auto \
            --endpoint-url "https://$CLOUDFLARE_ACCOUNT_ID.r2.cloudflarestorage.com" \
            --bucket "${PREVIEW_SEED_BUCKET:?}" --key "$object" \
            --body "$file.gz" --content-type application/gzip
        echo "Published $object"
        ;;
    load)
        # Only the main publisher can write this bucket. A miss or corrupt
        # download falls back to the same local build used by the publisher.
        if [[ ${PREVIEW_SEED_URL:-} == https://* ]] &&
            curl --fail --silent --show-error --max-time 12 "${PREVIEW_SEED_URL%/}/$object" -o "$file.gz" &&
            gzip -dc "$file.gz" > "$file" && [[ -s $file ]]; then
            echo "Reusing $city reference data"
        else
            build
        fi
        binding=$(bun -e 'import { getCity } from "@freifahren/cities"; console.log(getCity(process.argv[1]).dbBinding)' "$city")
        jq -e --arg b "$binding" --arg suffix "-pr-$PR_NUMBER" \
            'any(.d1_databases[]; .binding == $b and (.database_name | endswith($suffix)))' "$PREVIEW_CONFIG" >/dev/null
        bun run wrangler d1 execute "$binding" --remote --config "$PREVIEW_CONFIG" --file "$file"
        ;;
    *) exit 2 ;;
esac
