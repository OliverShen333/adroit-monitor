#!/bin/sh
# v0.9.0 shots into plugin/.orca/shots/v09/: Cluster and Agents views from the real snapshot (plugin/.orca/live-snapshot.js, refresh with dev/capture-live.sh) and from mock scenarios,
# panel layout 340 px and web 1280 px, dark and light. Needs `python3 -m http.server 18765 --bind 127.0.0.1` in the repo root; a fresh Firefox profile each run avoids stale cached modules.
cd "$(dirname "$0")"
export ADROIT_FF_PROFILE=$(mktemp -d)
for t in dark light; do
  for v in cluster agents; do
    sh shot.sh v09/live-$v-panel-$t 340 2300 "snap=live&panel=1&theme=$t&view=$v" web
    sh shot.sh v09/live-$v-web-$t 1280 1250 "snap=live&theme=$t&view=$v" web
    sh shot.sh v09/mock-$v-panel-$t 340 2300 "state=live2&theme=$t&view=$v"
    sh shot.sh v09/mock-$v-web-$t 1280 1250 "state=live2&theme=$t&view=$v" web
  done
done
sh shot.sh v09/mock-agents-panel-dark-gpufull 340 2300 "state=gpufull&theme=dark&view=agents"
sh shot.sh v09/mock-states-offline-agents-dark 340 1200 "state=offline&theme=dark&view=agents"
sh shot.sh v09/mock-agents-settings-panel-dark 340 900 "state=live2&theme=dark&view=agents&settings=1"
