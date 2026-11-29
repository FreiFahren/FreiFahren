#!/usr/bin/env bash
set -euo pipefail

# Run once from packages/api-worker on the deploy checkout. Git tree IDs include
# every city's snapshots without reading the snapshot files into the runner again.
inputs=(src/db src/common/logger.ts drizzle package.json tsconfig.json wrangler.jsonc
        ../cities ../report-privacy ../worker-kit ../../package.json ../../bun.lock ../../bunfig.toml
        ../../.github/scripts/seed-input-fingerprint.sh)
{
    git ls-tree -z HEAD -- "${inputs[@]}"
    node --version
    bun --version
} | sha256sum | cut -d' ' -f1
