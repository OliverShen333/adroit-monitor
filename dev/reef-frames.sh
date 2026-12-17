#!/bin/sh
# Renders the scripted Reef demo (dev/reef-demo.html) frame by frame with headless Firefox and joins the PNGs with ffmpeg into a GIF and a WebM.
# usage: dev/reef-frames.sh <outdir> [theme=dark] [seconds=9] [fps=12] [jobs=4]     needs `python3 -m http.server 18765 --bind 127.0.0.1` in the repo root.
OUT=${1:?outdir}; THEME=${2:-dark}; SECS=${3:-9}; FPS=${4:-12}; JOBS=${5:-4}
mkdir -p "$OUT/frames-$THEME"; OUT=$(cd "$OUT" && pwd); N=$((SECS * FPS))
one() { # worker index
  P=/tmp/adroit-ff-reef-$1; mkdir -p "$P"; i=$1
  while [ "$i" -lt "$N" ]; do
    T=$(python3 -c "print($i/$FPS)")
    firefox --headless --no-remote --profile "$P" --window-size 340,400 --screenshot "$OUT/frames-$THEME/f$(printf %04d "$i").png" "http://127.0.0.1:18765/plugin/dev/reef-demo.html?snap=reef&panel=1&tank=1&reefstep=1&reefq=0&legend=0&theme=$THEME&T=$T" >/dev/null 2>&1
    i=$((i + JOBS))
  done
}
w=0; while [ "$w" -lt "$JOBS" ]; do one $w & w=$((w + 1)); done; wait
ffmpeg -y -loglevel error -framerate "$FPS" -i "$OUT/frames-$THEME/f%04d.png" -vf "split[a][b];[a]palettegen=max_colors=128[p];[b][p]paletteuse=dither=bayer:bayer_scale=3" "$OUT/reef-demo-$THEME.gif"
ffmpeg -y -loglevel error -framerate "$FPS" -i "$OUT/frames-$THEME/f%04d.png" -c:v libvpx-vp9 -b:v 0 -crf 34 -pix_fmt yuv420p "$OUT/reef-demo-$THEME.webm"
