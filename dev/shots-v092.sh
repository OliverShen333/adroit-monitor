#!/bin/sh
# v0.9.2 shots into plugin/.orca/shots/v092/: real snapshot, panel 340 px, Cluster with People and Your limits folded, dark and light (Agents with Bots/Outside folded too).
# Needs `python3 -m http.server 18765 --bind 127.0.0.1` in the repo root; refresh the snapshot with dev/capture-live.sh.
cd "$(dirname "$0")"
export ADROIT_FF_PROFILE=$(mktemp -d)
for t in dark light; do
  sh shot.sh v092/live-cluster-folded-panel-$t 340 1900 "snap=live&panel=1&theme=$t&view=cluster&fold=people,lim" web
  sh shot.sh v092/live-agents-folded-panel-$t 340 1500 "snap=live&panel=1&theme=$t&view=agents&fold=bots,outside" web
done
