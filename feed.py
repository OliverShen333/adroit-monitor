# Adroit Monitor feed for the Orca plugin: runs on the cluster (inside a background Orca terminal),
# polls the local dashboard and prints compact, line-framed messages the plugin worker reads back
# with terminal.read.  Line: ADM|<session>|<seq>|<part>|<parts>|<chunk>   (chunks of zlib+base64 JSON).
import base64, hashlib, json, os, sys, time, urllib.request, zlib
PORT = os.environ.get("ADROIT_MONITOR_PORT", "8620")
TOKF = os.path.expanduser("~/.local/state/adroit-monitor/token")
SESS = "%x" % int(time.time()); SEQ = 0; W = 72
VOLATILE = ("elapsed", "elapsed_s", "remaining_s", "now", "polled", "changed", "tiers")
def strip(o):
    if isinstance(o, dict): return {k: strip(v) for k, v in o.items() if k not in VOLATILE}
    if isinstance(o, list): return [strip(v) for v in o]
    return o
def emit(msg):
    global SEQ
    SEQ += 1
    b = base64.b64encode(zlib.compress(json.dumps(msg, separators=(",", ":")).encode())).decode()
    parts = [b[i:i + W] for i in range(0, len(b), W)] or [""]
    for i, c in enumerate(parts): sys.stdout.write("ADM|%s|%d|%d|%d|%s\n" % (SESS, SEQ, i, len(parts), c))
    sys.stdout.flush()
def fetch():
    tok = open(TOKF).read().strip()
    rq = urllib.request.Request("http://127.0.0.1:%s/api/snapshot" % PORT, headers={"Authorization": "Bearer " + tok})
    return json.load(urllib.request.urlopen(rq, timeout=10))
last = None; last_full = 0
while True:
    try:
        d = fetch(); h = hashlib.md5(json.dumps(strip(d), sort_keys=True).encode()).hexdigest()
        if h != last or time.time() - last_full > 120: emit({"k": "S", "d": d}); last = h; last_full = time.time()
        else: emit({"k": "T", "now": d.get("now"), "polled": d.get("polled")})
    except urllib.error.HTTPError as e: emit({"k": "E", "code": e.code, "msg": str(e)})
    except Exception as e: emit({"k": "E", "code": 0, "msg": str(e)[:120]})
    time.sleep(2)
