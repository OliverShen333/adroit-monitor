#!/bin/sh
# usage: shot.sh <name> <width> <height> "<query>" [page]   page = harness (Orca panel, default) | web
# Needs `python3 -m http.server 18765 --bind 127.0.0.1` running in the repo root. Screenshots land in plugin/.orca/shots (gitignored).
D=$(cd "$(dirname "$0")/.." && pwd)/.orca/shots; mkdir -p "$D/$(dirname "$1")"
PROFILE=${ADROIT_FF_PROFILE:-/tmp/adroit-ff-profile}; mkdir -p "$PROFILE"
firefox --headless --no-remote --profile "$PROFILE" --window-size "$2,$3" --screenshot "$D/$1.png" "http://127.0.0.1:18765/plugin/dev/${5:-harness}.html?still=1&$4" >/dev/null 2>&1
