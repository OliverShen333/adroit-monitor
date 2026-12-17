#!/bin/sh
# v0.9.1 shots into plugin/.orca/shots/v091/: real snapshot (refresh with dev/capture-live.sh), panel layout 340 px, Cluster and Agents, dark and light.
# Needs `python3 -m http.server 18765 --bind 127.0.0.1` in the repo root; a fresh Firefox profile each run avoids stale cached modules.
cd "$(dirname "$0")"
export ADROIT_FF_PROFILE=$(mktemp -d)
for t in dark light; do
  for v in cluster agents; do sh shot.sh v091/live-$v-panel-$t 340 2300 "snap=live&panel=1&theme=$t&view=$v" web; done
done
