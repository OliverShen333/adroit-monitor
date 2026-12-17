#!/bin/sh
# v0.9.6 shots into plugin/.orca/shots/v096/: real snapshot, panel 340 px, Class tab, dark and light. Needs the http.server on 18765 (see shot.sh) and dev/capture-live.sh run first.
cd "$(dirname "$0")"
export ADROIT_FF_PROFILE=$(mktemp -d)
for t in dark light; do sh shot.sh v096/live-class-panel-$t 340 2200 "snap=live&panel=1&theme=$t&view=class" web; done
