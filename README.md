# Adroit Monitor (Orca plugin)

Right-sidebar panel (`gauge` icon), status bar item (`Adroit: 1 running · 0 pending`) and desktop notifications for
my Slurm jobs on Princeton Adroit, fed by the `adroit-monitor` dashboard (`../server.py`, 127.0.0.1:8620 on the login node).

## What it shows (v0.10)
Five views, switched at the top with plain text buttons: **CPU**, **GPU** and **Class** (the Slurm "machine room", split by what you ask for, below), **Reef** (the same data as a living fish tank, below) and **Agents** (the Orca sessions on the login node, further down). Pictures first; text is labels, one number per chart and hover tooltips
(design notes: `dev/design-0.8.md`, `dev/design-0.9.md`; font IBM Plex Sans, bundled in `src/panel/fonts/`, OFL). Colours: orange = mine / needs you; the cluster uses a small validated palette, blue = running, amber = waiting, aqua = free.

Every section (all but the hero numbers) folds: click its header (chevron, a button with `aria-expanded`); a folded section keeps a one-line summary (People: "top jq3919 80 cores", Your limits: "nothing near a limit"). The state is kept per view, by the worker (plugin storage) in the panel and in localStorage on the web page; Settings has Fold all / Unfold all (the web footer too).

### CPU and GPU tabs
Each tab has one hero: "in use / your cap" (for example `0 / 80 cores (short)`, `0 / 4 GPUs (gpu-short)`) with the line "+N can start now" under it (N = the smaller of what is free on the cluster, your per-user headroom and the QOS group cap, or "+0 now: all GPUs busy" with the reason); the bar shows in use (orange) and can start now (green) against the cap, the hover keeps the breakdown.
**CPU**: hero, Cores (node map + class strip), Your jobs without a GPU, Queue CPU row, People (cores running, CPU jobs waiting), Your limits test/short/medium/long, Last hour (free cores, your cores). **GPU**: hero, GPU wall (+ GPU-node idle cores line), Your GPU jobs, Queue A100/MIG/A40/any type, People (GPUs held, jobs waiting for GPUs), Your limits for the gpu QOS, Last hour (busy GPUs, waiting GPU jobs). Folding is kept per tab; the last tab is remembered.
* **Two numbers**: the cores you can use now (the smaller of the idle cores in partition all and what is left on your best QOS cap; a single job still fits one node, shown in the node's hover) and the GPUs you can start.
* **Cores**: partition all as one cell per core per node (yours orange, others blue, free aqua outline, idle-but-no-memory hatched), plus a muted class bar (with the same note) that is never counted; the Class tab has the details.
* **GPUs**: one tile per GPU by type (yours orange, busy blue, free outline, outlined orange when your limits allow it), waiting badge per type, hover a busy tile for the user and time left; one line says how many idle CPU cores the GPU nodes have (usable only with a GPU).
* **Your jobs**: timeline of elapsed vs limit; each row shows core cells, "1.4 of 2 cores busy" (live from `sstat`, every 15 s), GPUs and memory; waiting jobs dashed from Slurm's estimate with what they ask for; "N jobs finished in the last 24 h", each labelled.
* **Queue**: one bar per resource in cores or GPUs. The solid part is the capacity from the node data (running blue + free aqua = the total, closed by a tick labelled "448 total"; CPU is partition all, matching `sinfo`); waiting is demand beyond it, a hatched amber extension after the tick (solid = ahead of a new job, hatched = blocked by its own limit or a dependency, "+N" when clipped); held and suspended jobs only in the tooltip. **People**, **Your limits**, **Last hour** (from the server ring buffer).

### Class tab (0.9.6)
Partition class has its own per-user caps (read live from `scontrol`/`sacctmgr`: 32 cores and 2 running jobs at the time of writing) **on top of** the job's own QOS (short/medium/long/test), whose per-user caps are shared with partition all. Sections, all foldable: the one-line note under the header; hero "in use / 32 cores (class)" with "+N can start now" (N = the smallest of usable free cores on class nodes, the class cap left and the job-QOS headroom of the band with the most room, 0 at the running-job limit) and "jobs: used / 2"; **Class nodes** (one cell per core; nodes also in `all` tagged "all"; the node with the most memory outlined and labelled, e.g. "760 GB node"; free memory per node on hover); **Your class jobs** (running, waiting and finished in 24 h, cores per row); **Queue** (running + free = class cores, waiting beyond the tick); **Who uses class** (last 30 days by account kind student / grad / other, from one `sacct -a -r class` cached and refreshed at most every 30 min, plus cores running now by user); **Your use per QOS** (stacking diagram: my running cores per test/short/medium/long, in all and in class, against that QOS's cap, "N left"). Server: `fast.cls` (class squeue summary) and `slow.class30`.

### Reef tab (0.10.0, "Adroit Reef")
The cluster drawn as a fish tank on one Canvas2D element, from the data the other tabs already use (no new Slurm calls). Mapping, also in the tank's `?` legend (shown on first view, then hidden):
* **Water**: clarity = free share of partition all (a busy cluster is murky and green); current and sway = queue pressure (cores waiting ahead of a new job; a waiting GPU counts as 8 cores). Calm, clear water = free cluster.
* **Mine**: a running job is an orange koi (size ~ log2 cores, tail beat ~ cores busy from `sstat`, a GPU job gets a crest and a halo in its GPU type's hue); a waiting job is an egg on the sand that wobbles and hatches into a koi when the job starts.
* **Others**: one small blue fish per user and node (the dashboard has no per-job list for other users), schools per user, at most 56 sprites (the rest fold into the school); 4+ GPUs = whale shark, MIG = small ray, 1-3 GPUs = a fish with a lantern on its tail. Waiting jobs drift in from the right as amber specks (dim = on hold, ring = GPU job).
* **Seabed**: a coral per node of partition all (brighter = more free cores, my cores as orange polyps, a down node is dark), class-only nodes as dim rocks behind, the GPU reef with one lantern per GPU (aqua = free, orange = mine, blue = busy).
* **Events**: a new job splashes in; waiting to running hatches; a job that finished `COMPLETED` swims up with a sparkle; FAILED, OUT_OF_MEMORY, TIMEOUT, NODE_FAIL bursts into red bubbles; a cancelled job or one `sacct` does not know yet fades quietly (success is never claimed without sacct saying so).
* **Click or tap** any creature, coral or lantern for a card (job id, name, user, cores/GPUs, elapsed of limit, node). The jobs of mine are also buttons under the tank, so Tab reaches every koi and egg (the card follows focus; Esc closes it).
* **Day and night**: tint follows the local hour (switch in the legend). Dark theme = deep night water with glow, light = bright lagoon.
* **Cost and motion**: `requestAnimationFrame` only while the tab is on screen, the page visible and the panel not judged hidden (the 0.9.5 visibility logic); 30 fps when the browser says the battery is discharging; device-pixel-ratio aware (capped at 2); the picture steps its own quality down when frames are slow (above 9 ms on average: no marine snow or caustics; above 18 ms: the light shafts hold still), and asks for 30 or 20 frames per second when frames take over 12 or 22 ms; `prefers-reduced-motion` freezes it into a still picture that redraws when the data changes.
Code: `reef-model.js` (data to creatures, events; pure and tested), `reef-sim.js` (layout and poses as functions of time), `reef-art.js` (shapes and light), `reef.js` (renderer, loop, click, legend), `reef-view.js` (markup). Notes: `dev/design-0.10.md`.

### Refresh policy (0.9.5)
While the panel or page is visible the dashboard polls my jobs every 2 s and the cluster (and the agent scan) every 5 s; when every connected client is hidden it polls both every 30 s (`ADROIT_MONITOR_HIDDEN`), and with no client it sleeps. sacct, limits, quota and reservations keep their own cadence.
Each client sends an id and its visibility (`/events?cid=..&h=0|1`, `POST /api/visibility {cid, hidden}`); the server uses the fastest rate any client asks for and switches back to fast, with an immediate poll, the moment one becomes visible. A hidden page or panel stays connected, so the status bar and notifications keep working at 30 s.
The web page is hidden when `document.hidden` or the window is blurred. The panel has no Orca API for visibility that I could find in the references on this host, so it judges itself (page visible, non-zero size, on screen) and pings the worker every 10 s; the worker treats 30 s of silence as hidden. The header tooltip says "live, jobs every 2 s, cluster every 5 s" or "slowed to 30 s while hidden".

### Added in 0.9.4
* **Storage** (CPU tab, bottom): `checkquota` for `/home` and `/scratch/network` every 12 minutes (while a client is connected), amber from 80 % of the limit (bytes or files).
* **Maintenance banner**: `scontrol show res` in the slow poll; drawn only when a reservation has not ended ("jobs whose time limit crosses it will wait").
* **Your limits**: the QOS-wide group cap (GrpTRES, CPU and GPU) and everyone's current use sit under your per-user bar and are part of "can start now"; a `submit n/cap` badge appears from 70 % of MaxSubmit.
* **Wait estimate** (`POST /api/estimate`, classic page): never a test submit. "Now" only if a node fits (idle cores and memory, or free GPUs of the type), a QOS of yours has per-user and group headroom and no Priority/Resources job is ahead; otherwise the three running jobs whose time limit ends first and the effective queue ahead. `squeue --start` is used only for your own pending jobs.
* **class** carries the note "Slurm accepts grad jobs here; Princeton policy not confirmed.", counts only the nodes that only class uses (the nodes shared with `all`, adroit-13..16, are counted once under Cores) and stays out of every number of yours.
* **Quit** refuses ssh tunnels, adroit-monitor, login shells, tmux/screen and Orca's own processes, checks the owner uid, sends SIGTERM only.

### Agents
* **Login node**: 16 core cells (your cgroup cap) coloured by who uses them (needs you orange, working blue, other sessions, outside Orca, everything else) and the memory bar of your cgroup against its limit (80 % mark), with the last hour of agent RAM and CPU.
* **Sessions** by bot Home first (chats, workers, items that need you, automations with their next run), then by project: state glyph, age in that state, RAM, a tiny RAM sparkline; needs-you first; filter by state. Press a row for messages, tokens, context, the tool running now, subagents, busiest processes.
* **Outside Orca**: agent CLIs of yours that no Orca session owns, with age and RAM, and **Quit** (SIGTERM). **Close** (finished terminal agents) and Quit both need a second press; the server enforces it with a one-time nonce and the panel shows exactly what will close.
* **Status bar** `Adroit: 1 running · 0 pending · 2 agents 1.3 GB` (amber when an agent needs you or your memory is above 80 %, red over the RAM alert). Notifications: a session over the RAM limit (default 2048 MB), an agent waiting for you longer than N minutes (default 10), your cgroup above 80 %. Both limits are in the panel's settings (0 = off). The settings also show the version and **Check for updates** (asks GitHub's tags only when pressed).
* Limits of what Orca 1.4.292 offers on this host: no CLI command closes a chat (only terminal agents close), and Codex/Antigravity transcripts are not read, so tokens, tool and subagents exist for Claude sessions only.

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
(headless Firefox; PNGs go to `.orca/shots/`, gitignored; `dev/shots-v07.sh` renders every state into `.orca/shots/v07/`; `dev/capture-live.sh` saves the running server's snapshot for `web.html?snap=live`). Reef: `dev/reef-demo.html` + `dev/reef-frames.sh` render the scripted event demo frame by frame (GIF/WebM), `dev/reef-cpu.sh` measures the cost, `dev/gen-reef-snapshot.js` builds the screenshot data (`web.html?snap=reef`). `dev/harness.html` mocks the panel↔worker messaging (`dev/mock.js`),
`dev/web.html` renders the web dashboard from `dev/mock-snapshot.js` (`dev/gen-mock-snapshot.py` rebuilds it from live Slurm data).

## Duo (v0.4)
Adroit takes the SSH key and then asks Duo (keyboard-interactive). The tunnel runs `ssh` without BatchMode and with
`SSH_ASKPASS=<helper>`, `SSH_ASKPASS_REQUIRE=force`, so every prompt goes to a tiny helper (`askpass/askpass.cmd` on Windows,
`askpass.sh` elsewhere; written to the temp dir at start) that answers `push` only to Duo prompts and exits non-zero for passwords
or passphrases. One push per connect; automatic reconnects are at least 10 min apart (setting), two unanswered pushes in a row pause
reconnecting until you press **Reconnect (send Duo push)**. `python3 gen-askpass.py` regenerates `src/askpassScript.ts`.
