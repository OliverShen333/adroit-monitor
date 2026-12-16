# Adroit Monitor (Orca plugin)

Right-sidebar panel (`gauge` icon), status bar item (`Adroit: 1 running · 0 pending`) and desktop notifications for
my Slurm jobs on Princeton Adroit, fed by the `adroit-monitor` dashboard (`../server.py`, 127.0.0.1:8620 on the login node).

## What it shows (v0.5)
An HTML panel (`src/panel/`, plain CSS/JS, no network, theme variables from Orca) in the Mimamori style: header with a 5m/15m/1h/3h
range, theme toggle and settings; two cards, **My CPUs** and **My GPUs**, each with its history line against the cap of the QOS I use most;
a status-dot row; tabs **Limits · Jobs · GPU · Cluster · Nodes**.

* **Limits** (default): *What I can start now* per QOS (`min(free on the nodes, my remaining QOS headroom)`, per GPU type for the gpu QOS),
  my pending jobs classified as blocked by *my own* limit / the QOS *group* cap / the *cluster* / held, then a card per QOS with
  CPUs, GPUs, running jobs and submitted jobs against `MaxTRESPU`/`MaxJobsPU`/`MaxSubmitPU` (amber from 80 %, red at the cap), the per-job
  `MaxTRES`, the group cap `GrpTRES` against everyone's current use of that QOS, and the *observed* time-limit band (Princeton assigns the QOS from
  the requested time limit in a server-side plugin that cannot be read, so the band is measured from `squeue` and 60 days of my `sacct`). Fairshare + a priority hint.
* **Jobs**: my jobs (state pill, time-limit progress, chips, pending reason) or, with *All*, the per-partition queue. **GPU**: per type free/queue + history.
  **Cluster**: whole-cluster CPU / memory / GPU history and partitions. **Nodes**: per node.

History is kept in the worker (ring buffer, one sample per 10 s, 3 h, persisted to plugin storage every ~2 min), so every range works after a restart.
Capabilities: `storage:own`, `settings:own`, `secrets:own`, `notifications:show` (the terminal/workspace capabilities of 0.2-0.3 are gone).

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
`dev/shot.sh <name> <width> <height> "theme=dark|light&state=live2|nojobs|duo|offline|busy&tab=limits|jobs|gpu|cluster|nodes" [web]`
(headless Firefox; PNGs go to `.orca/shots/`, gitignored). `dev/harness.html` mocks the panel↔worker messaging (`dev/mock.js`),
`dev/web.html` renders the web dashboard from `dev/mock-snapshot.js` (`dev/gen-mock-snapshot.py` rebuilds it from live Slurm data).

## Duo (v0.4)
Adroit takes the SSH key and then asks Duo (keyboard-interactive). The tunnel runs `ssh` without BatchMode and with
`SSH_ASKPASS=<helper>`, `SSH_ASKPASS_REQUIRE=force`, so every prompt goes to a tiny helper (`askpass/askpass.cmd` on Windows,
`askpass.sh` elsewhere; written to the temp dir at start) that answers `push` only to Duo prompts and exits non-zero for passwords
or passphrases. One push per connect; automatic reconnects are at least 10 min apart (setting), two unanswered pushes in a row pause
reconnecting until you press **Reconnect (send Duo push)**. `python3 gen-askpass.py` regenerates `src/askpassScript.ts`.
