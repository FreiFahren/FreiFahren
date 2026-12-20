#!/usr/bin/env bash
# Run from packages/frontend-next. Share the deployment runner so setup overlaps
# the preview build without billing a second job while the Workers become ready.
set -euo pipefail
dir="$RUNNER_TEMP/preview-e2e"
case "$1" in
    setup)
        mkdir -p "$dir"
        nohup bash -c '
            bunx playwright install --with-deps --only-shell chromium webkit
            result=$?
            echo "Browser setup took ${SECONDS}s"
            echo "$result" > "$1/setup.status"
        ' bash "$dir" > "$dir/setup.log" 2>&1 < /dev/null &
        ;;
    test)
        : "${PREVIEW_URL:?Missing preview API URL}" "${APP_URL:?Missing preview frontend URL}"
        for attempt in {1..300}; do
            [[ -s "$dir/setup.status" ]] && break
            sleep 1
        done
        if [[ $(cat "$dir/setup.status" 2>/dev/null) != 0 ]]; then
            cat "$dir/setup.log"
            echo "::error::Playwright browser setup failed or timed out"
            exit 1
        fi
        tail -1 "$dir/setup.log"
        PREVIEW_API_URL="$PREVIEW_URL" PREVIEW_URL="$APP_URL" bunx playwright test -c playwright.preview.config.ts 2>&1 | tee "$dir/tests.log"
        ;;
    *) exit 2 ;;
esac
