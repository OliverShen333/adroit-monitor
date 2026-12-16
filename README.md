# Adroit Monitor (Orca plugin)

Right-sidebar panel (`gauge` icon), status bar item (`Adroit: 1 running · 0 pending`) and desktop notifications for
my Slurm jobs on Princeton Adroit, fed by the `adroit-monitor` dashboard (`../server.py`, 127.0.0.1:8620 on the login node).

## What it shows (v0.6, "allocation ledger")
One column, four sections, no tabs (design notes and tokens: `dev/design-0.6.md`; font: IBM Plex Sans, bundled in `src/panel/fonts/`, OFL).

* **Can start now**: one headroom bar each for CPU, GPU and memory. Solid = what I use now; Princeton orange = what I can start right now
  (`min(free on the nodes, my remaining QOS headroom)`, best QOS named; quick test queues under an hour are only suggested when nothing longer can start);
  hatched = allowed by my limit but the cluster has no room (or the reverse). Amber appears only near a limit. Memory has no per-user cap on Adroit,
  so its bar is the cores I can start times `DefMemPerCPU` (3200 MB), capped by free memory.
* **My jobs**: running jobs with a time-limit line, waiting jobs with the reason in plain words ("Waiting on your gpu-medium limit"). With no jobs it says what would start now.
  The web page adds the jobs finished in the last 24 hours.
* **By time limit**: one row per QOS ordered by its observed time-limit band (Princeton assigns the QOS from the requested time limit in a server-side plugin
  that cannot be read, so the band is measured from `squeue` and 60 days of my `sacct`). Expand for CPUs, GPUs, running and submitted jobs against `MaxTRESPU` / `MaxJobsPU` /
  `MaxSubmitPU`, per-job limits and the group cap; fairshare underneath.
* **Cluster** (collapsed in the panel, open on the web page): CPU, memory and GPU use, one history line (cluster CPU over the last hour), GPU types, partitions, and nodes on the web page.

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
`dev/shot.sh <name> <width> <height> "theme=dark|light&state=live2|nojobs|near|duo|offline[&open=1][&settings=1]" [web]`
(headless Firefox; PNGs go to `.orca/shots/`, gitignored; the v0.6 set is in `.orca/shots/v06/`). `dev/harness.html` mocks the panel↔worker messaging (`dev/mock.js`),
`dev/web.html` renders the web dashboard from `dev/mock-snapshot.js` (`dev/gen-mock-snapshot.py` rebuilds it from live Slurm data).

## Duo (v0.4)
Adroit takes the SSH key and then asks Duo (keyboard-interactive). The tunnel runs `ssh` without BatchMode and with
`SSH_ASKPASS=<helper>`, `SSH_ASKPASS_REQUIRE=force`, so every prompt goes to a tiny helper (`askpass/askpass.cmd` on Windows,
`askpass.sh` elsewhere; written to the temp dir at start) that answers `push` only to Duo prompts and exits non-zero for passwords
or passphrases. One push per connect; automatic reconnects are at least 10 min apart (setting), two unanswered pushes in a row pause
reconnecting until you press **Reconnect (send Duo push)**. `python3 gen-askpass.py` regenerates `src/askpassScript.ts`.
