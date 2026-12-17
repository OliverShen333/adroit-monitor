#!/bin/sh
# v0.8.0 shots into plugin/.orca/shots/v080/: real snapshot (plugin/.orca/live-snapshot.js, refresh with dev/capture-live.sh) at 340 px (panel layout) and 1280 px (web),
# dark and light; mock states (gpufull, nojobs, duo, offline) at 340 px through the Orca panel harness.
# Needs `python3 -m http.server 18765 --bind 127.0.0.1` in the repo root. A fresh Firefox profile each run avoids stale cached modules.
cd "$(dirname "$0")"
export ADROIT_FF_PROFILE=$(mktemp -d)
for t in dark light; do
  sh shot.sh v080/panel-$t 340 2150 "snap=live&panel=1&theme=$t" web
  sh shot.sh v080/web-$t 1280 1150 "snap=live&theme=$t" web
done
for s in gpufull nojobs duo offline; do sh shot.sh v080/panel-$s-dark 340 2150 "state=$s&theme=dark"; done
sh shot.sh v080/panel-gpufull-light 340 2150 "state=gpufull&theme=light"
