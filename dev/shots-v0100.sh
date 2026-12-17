#!/bin/sh
# Reef screenshots from the real cluster snapshot (dev/gen-reef-snapshot.js first), panel 340 px and web 1280 px, dark and light, into .orca/shots/v0100/.
# Needs `python3 -m http.server 18765 --bind 127.0.0.1` in the repo root.
cd "$(dirname "$0")"
for t in dark light; do
  sh shot.sh v0100/reef-panel-$t-340 340 620 "snap=reef&panel=1&theme=$t&view=reef&reefq=0&reeft=62&legend=0" web
  sh shot.sh v0100/reef-panel-legend-$t-340 340 620 "snap=reef&panel=1&theme=$t&view=reef&reefq=0&reeft=62&legend=1" web
  sh shot.sh v0100/reef-card-$t-340 340 620 "snap=reef&panel=1&theme=$t&view=reef&reefq=0&reeft=62&legend=0&pick=4120001" web
  sh shot.sh v0100/reef-web-$t-1280 1280 820 "snap=reef&theme=$t&view=reef&reefq=0&reeft=62&legend=0" web
done
