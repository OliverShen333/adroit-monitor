# Adroit Monitor (Orca plugin)

Right-sidebar panel (`gauge` icon), status bar item (`Adroit: 1 running · 0 pending`) and desktop notifications for
my Slurm jobs on Princeton Adroit, fed by the `adroit-monitor` dashboard (`../server.py`, 127.0.0.1:8620 on the login node).

## What it shows (v0.8 "Machine room")
Pictures first; text is labels, one number per chart, and hover tooltips (design notes: `dev/design-0.8.md`; font: IBM Plex Sans, bundled in `src/panel/fonts/`, OFL).

* **Two numbers**: the biggest CPU job (cores on one node) and the number of GPUs you can start now, each over a bar of your limit (used, can start, cluster-free tick).
* **Cores**: partition all as one cell per core per node (yours orange, others grey, free outline, idle-but-no-memory hatched); the node that fits your biggest job is outlined.
  Below, the GPU nodes' cores ("GPU jobs only") and a muted "class (rules unconfirmed)" bar that is never counted in your numbers. Hover a node for free cores, free memory and who runs on it.
* **GPUs**: one tile per GPU by type (yours orange, busy grey, free outline, outlined orange when your limits allow it), waiting-jobs badge per type; hover a busy tile for the user and the time left.
* **Your jobs**: timeline of elapsed vs time limit with a now line, waiting jobs dashed from Slurm's estimated start, and a strip of jobs finished in the last 24 h (never lists running jobs).
* **Queue**, **People** (cores running per user with you highlighted, jobs waiting per user), **Your limits** (bullet per QOS; tooltips mark time bands as observed, not published), **Last hour**
  (free cores in partition all, waiting jobs, busy GPUs, your cores) from the server's ring buffer.

Only the orange segments of the bullets move (they ease; reduced motion turns that off). The last hour comes from the server (`trend` section of the snapshot, 30 s points, kept in memory and in `~/.local/state/adroit-monitor/trend.json`),
so panel and page show it on first load. Capabilities: `storage:own`, `settings:own`, `secrets:own`, `notifications:show`.

## Data path (runs on the desktop, data lives on adroit)
Orca plugin workers run on the desktop, so the worker picks:

| `transport` | How | Owner setup |
|---|---|---|
| `auto` (default) = `tunnel` | The plugin runs `ssh -N -L <port>:127.0.0.1:8620 <user>@<host>` itself (key + Duo, auto-reconnect with 2→60 s backoff) and reads the dashboard over HTTP. If something already answers `/healthz` on the local port (your own tunnel) it is reused. | SSH key accepted by adroit + dashboard token in the panel |
| `http` | SSE from `<url>/events` with `Authorization: Bearer <token>` | a reachable URL (a local forward of port 8620) + token pasted in the panel (secrets API) |

## Install
Orca → Settings → Plugins → add from a folder (this `plugin/` directory on the desktop), approve the requested access
(`orca plugin inspect`), enable it. Settings → Adroit Monitor holds transport, URL, ssh host/user/port/key, Duo options and the notification toggle.
Requires Orca ≥ 1.4.291 (`whenHidden` on HTML panels).

## Develop / test
`orca plugin validate .` and `orca plugin test .`. On a machine without the Orca desktop install, `dev/run-tests.sh` runs the same tests
(all but the worker test) with plain Node. Screenshots: run `python3 -m http.server 18765 --bind 127.0.0.1` in the repo root, then
`dev/shot.sh <name> <width> <height> "theme=dark|light&state=live2|nojobs|gpufull|near|duo|offline[&open=1][&settings=1]" [web]`
(headless Firefox; PNGs go to `.orca/shots/`, gitignored; `dev/shots-v07.sh` renders every state into `.orca/shots/v07/`; `dev/capture-live.sh` saves the running server's snapshot for `web.html?snap=live`). `dev/harness.html` mocks the panel↔worker messaging (`dev/mock.js`),
`dev/web.html` renders the web dashboard from `dev/mock-snapshot.js` (`dev/gen-mock-snapshot.py` rebuilds it from live Slurm data).

## Duo (v0.4)
Adroit takes the SSH key and then asks Duo (keyboard-interactive). The tunnel runs `ssh` without BatchMode and with
`SSH_ASKPASS=<helper>`, `SSH_ASKPASS_REQUIRE=force`, so every prompt goes to a tiny helper (`askpass/askpass.cmd` on Windows,
`askpass.sh` elsewhere; written to the temp dir at start) that answers `push` only to Duo prompts and exits non-zero for passwords
or passphrases. One push per connect; automatic reconnects are at least 10 min apart (setting), two unanswered pushes in a row pause
reconnecting until you press **Reconnect (send Duo push)**. `python3 gen-askpass.py` regenerates `src/askpassScript.ts`.
