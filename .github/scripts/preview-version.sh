#!/usr/bin/env bash
# Run in either package. A live marker also handles reverting to older inputs
# and redeploying a preview removed by cleanup.
set -euo pipefail
component=$1
workflow=${GITHUB_WORKFLOW_REF#"$GITHUB_REPOSITORY/"}
workflow=${workflow%@*}
shared=(../cities ../contracts ../../package.json ../../bun.lock ../../bunfig.toml ../../.github/scripts)
case "$component" in
    frontend)
        inputs=(../ui)
        url=$APP_URL
        ;;
    api)
        inputs=(../api-worker ../worker-kit ../report-privacy)
        url=$PREVIEW_URL
        ;;
    *) exit 2 ;;
esac
version=$(
    {
        git rev-parse "HEAD:$workflow"
        git ls-tree -z HEAD -- "${inputs[@]}" "${shared[@]}"
        if [[ $component == frontend ]]; then
            # E2E inputs affect the checks, but are never bundled in the deployed app.
            git ls-files -s -z -- . ':(exclude)e2e/**' ':(exclude)playwright.preview.config.ts'
        else
            # Replacing a database changes the Worker bindings even with identical code.
            jq -cS '.previews' "$PREVIEW_CONFIG"
        fi
    } | sha256sum | cut -d' ' -f1
)
echo "version=$version" >> "$GITHUB_OUTPUT"
if live=$(curl -fsS --max-time 4 "$url/preview-version.txt?run=$GITHUB_RUN_ID-$GITHUB_RUN_ATTEMPT" 2>/dev/null) &&
    [[ $live == "$version" ]]; then
    echo "Reusing deployed $component"
    echo "reuse=true" >> "$GITHUB_OUTPUT"
else
    echo "reuse=false" >> "$GITHUB_OUTPUT"
fi
