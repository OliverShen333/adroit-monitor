#!/bin/sh
# Measures what the Reef tab costs: Firefox (headless, software rendering) runs dev/reef-perf.html for SECS seconds; CPU time of the whole Firefox process tree
# is sampled from /proc between second 10 and SECS, for the animating tab and for the same page frozen (?reeft, the reduced-motion path) as the baseline. Prints one line per run. Needs the http.server on 18765.
# usage: dev/reef-cpu.sh [theme=dark] [width=340] [height=400] [secs=26] [panel=1|0]
THEME=${1:-dark}; W=${2:-340}; H=${3:-400}; SECS=${4:-26}; PANEL=${5:-1}
cpu() { # total jiffies of pid $1 and all descendants
  all="$1"; todo="$1"
  while [ -n "$todo" ]; do next=""; for p in $todo; do c=$(pgrep -P "$p"); next="$next $c"; all="$all $c"; done; todo=$next; done
  for p in $all; do awk '{print $14+$15}' /proc/$p/stat 2>/dev/null; done | awk '{s+=$1} END{print s+0}'
}
run() { # url label
  PROF=/tmp/adroit-ff-cpu; rm -rf "$PROF"; mkdir -p "$PROF"
  firefox --headless --no-remote --profile "$PROF" --window-size "$W,$H" "$1" >/dev/null 2>&1 &
  FP=$!; sleep 10; A=$(cpu $FP); sleep $((SECS - 10)); B=$(cpu $FP); kill $FP 2>/dev/null; wait $FP 2>/dev/null
  python3 -c "print('$2: %.1f %% of one core over %d s' % (($B-$A)/100.0/($SECS-10)*100, $SECS-10))"
}
python3 - <<PY &
import http.server, json
class H(http.server.BaseHTTPRequestHandler):
    def do_POST(s):
        n = int(s.headers.get('Content-Length', 0)); print('frame stats:', s.rfile.read(n).decode(), flush=True); s.send_response(200); s.send_header('Access-Control-Allow-Origin','*'); s.end_headers()
    def do_OPTIONS(s):
        s.send_response(200); s.send_header('Access-Control-Allow-Origin','*'); s.send_header('Access-Control-Allow-Methods','POST'); s.send_header('Access-Control-Allow-Headers','*'); s.end_headers()
    def log_message(*a): pass
s = http.server.HTTPServer(('127.0.0.1', 18766), H); s.timeout = 400
while True: s.handle_request()
PY
SINK=$!
run "http://127.0.0.1:18765/plugin/dev/reef-perf.html?snap=reef&panel=1&tank=1&legend=0&theme=$THEME&secs=$((SECS - 6))&reeft=24&sink=http://127.0.0.1:18766/" "Reef tab frozen (reduced-motion still, no animation loop)"
run "http://127.0.0.1:18765/plugin/dev/reef-perf.html?snap=reef&panel=1&tank=1&legend=0&theme=$THEME&secs=$((SECS - 6))&sink=http://127.0.0.1:18766/" "Reef tab animating ($THEME, ${W}x${H})"
kill $SINK 2>/dev/null
