#!/bin/sh
# Render every v0.7 state: panel 340 px and web 1280 px, dark and light, into plugin/.orca/shots/v07/. Needs the http.server from shot.sh.
cd "$(dirname "$0")"
for t in dark light; do
  for s in live2 nojobs gpufull duo offline; do
    sh shot.sh v07/panel-$s-$t 340 1500 "state=$s&theme=$t&open=1"
    sh shot.sh v07/web-$s-$t 1280 1400 "state=$s&theme=$t" web
  done
  sh shot.sh v07/web-real-$t 1280 1500 "theme=$t&snap=live" web
  sh shot.sh v07/web-mocklive-$t 1280 1500 "theme=$t" web
done
