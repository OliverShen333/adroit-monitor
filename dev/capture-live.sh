#!/bin/sh
# Save the running server's /api/snapshot as a dev snapshot the web harness can render: plugin/.orca/live-snapshot.js (gitignored: it holds real netids).
# usage: dev/capture-live.sh   then open web.html?snap=live
D=$(cd "$(dirname "$0")/.." && pwd)/.orca; mkdir -p "$D"
T=$(cat "${ADROIT_MONITOR_TOKEN_FILE:-$HOME/.local/state/adroit-monitor/token}")
printf 'window.__ADROIT_SNAPSHOT = ' > "$D/live-snapshot.js"
curl -sf -H "Authorization: Bearer $T" http://127.0.0.1:8620/api/snapshot >> "$D/live-snapshot.js" && echo "saved $D/live-snapshot.js"
