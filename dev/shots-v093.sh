#!/bin/sh
# v0.9.3 shots into plugin/.orca/shots/v093/: real snapshot, panel 340 px, CPU and GPU tabs, dark and light.
# Needs `python3 -m http.server 18765 --bind 127.0.0.1` in the repo root; refresh the snapshot with dev/capture-live.sh.
cd "$(dirname "$0")"
export ADROIT_FF_PROFILE=$(mktemp -d)
for t in dark light; do
  for v in cpu gpu; do sh shot.sh v093/live-$v-panel-$t 340 1900 "snap=live&panel=1&theme=$t&view=$v" web; done
done
