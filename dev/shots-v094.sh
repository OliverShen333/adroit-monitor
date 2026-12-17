#!/bin/sh
# v0.9.4 shots into plugin/.orca/shots/v094/: real snapshot, panel 340 px, CPU and GPU tabs, dark and light. Needs the http.server on 18765 (see shot.sh).
cd "$(dirname "$0")"
export ADROIT_FF_PROFILE=$(mktemp -d)
for t in dark light; do
  for v in cpu gpu; do sh shot.sh v094/live-$v-panel-$t 340 2000 "snap=live&panel=1&theme=$t&view=$v" web; done
done
