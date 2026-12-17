# Adroit Monitor (Orca plugin)

Right-sidebar panel (`gauge` icon), status bar item (`Adroit: 1 running · 0 pending`) and desktop notifications for
my Slurm jobs on Princeton Adroit, fed by the `adroit-monitor` dashboard (`../server.py`, 127.0.0.1:8620 on the login node).

## What it shows (v0.7)
One column, six sections, no tabs (design notes and tokens: `dev/design-0.6.md`, `dev/design-0.7.md`; font: IBM Plex Sans, bundled in `src/panel/fonts/`, OFL).

* **Biggest job you could start right now**: CPU (on one node), GPU and memory (estimated). Every number sits over its two inputs, free on the cluster (or on one node) and what your limit still allows
  (QOS and time band named); the smaller one is foreground. The bar is in use (solid) and can start (Princeton orange) on a track as long as your limit. Zero says why and what to do
  ("All 14 GPUs are busy. 79 GPU jobs are waiting, 38 of them on hold by their owners."). One muted line for longer time limits that get a different amount.
* **My jobs**: running jobs with a time-limit line, waiting jobs with the reason in plain words. The web page adds jobs finished in the last 24 hours.
* **Queue**: everyone's running / waiting / on hold per resource; why jobs wait (priority, free nodes, limit, dependency, hold); top waiting users with their ask; where my pending jobs stand
  (position among waiting jobs on the same resource ordered by priority, Slurm's start estimate), or what a new GPU job would face.
* **Where the cores are**: partitions you can use (live `scontrol show partition`), partition all use by user (you highlighted), free cores per node.
* **By time limit**: per QOS, the observed time band (Princeton's QOS rules could not be fetched, see `dev/design-0.7.md`), caps against my use, fairshare.
* **Cluster** (collapsed in the panel, open on the web page): CPU, memory, GPU use, one history line, GPU types, partitions, nodes on the web page.

Only the orange segment moves (it eases when numbers change; reduced motion turns that off). History is kept in the worker (ring buffer, one sample per 10 s, 3 h, persisted to plugin storage every ~2 min).
Capabilities: `storage:own`, `settings:own`, `secrets:own`, `notifications:show`.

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
