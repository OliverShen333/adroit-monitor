# Adroit 0.9.0: Agents view, queue as bars, richer palette, cores per job

## Owner asks folded in
| Ask | Result |
|---|---|
| Mimamori's features, not its look (agents on the login node, not the Windows desktop) | New Agents view, same machine-room language (`agents-view.js`, `agents.py`). No metric-card pair, no range pills, no tab strip clone: a plain two-word switch Cluster / Agents |
| "CPU row says 27 CPUs while 350 cores run" | Queue in cores / GPUs, jobs in the tooltip |
| Queue as running / waiting / free | one bar per resource: running (blue), waiting (amber; hatched part = blocked by its own limit or a dependency, solid = ahead of a new job), free (aqua). CPU on its own scale, GPU rows share one. Held jobs only in the tooltip. Suspended jobs count as running |
| Drop the single-node framing and the GPU-node waffle | hero = cores you can use now = min(idle cores in all, left on the best QOS cap); the one-node maximum is in the node hover; GPU-node idle cores are one line under the GPU wall |
| Orange plus greys is monotonous | blue / amber / aqua for running / waiting / free everywhere (cells, GPU tiles, queue, people, charts); orange stays "mine" and "needs you" |
| Cores per job on the row | core cells filled by live busy cores (sstat), "1.4 of 2 cores busy", GPUs, memory used of requested; waiting jobs dashed with what they ask for |
| "finished" strip unlabelled | "N jobs finished in the last 24 h" and each row says name, state, how long ago |

## Palette (dataviz skill, `validate_palette.js --pairs all`, both themes)
Light blue #2a78d6 / amber #eda100 / aqua #1baf7a: all checks pass (worst CVD pair 9.1, normal-vision 22.9); contrast below 3:1 for amber and aqua on white triggers the relief rule: every segment carries its number or a tooltip, free is also an outline and waiting is also hatched.
Dark #3987e5 / #c98500 / #199e70: all checks pass (worst CVD 8.4, normal-vision 19.8), all above 3:1. Known risk: amber is close to the accent orange; orange is only ever a small mark for "mine" and never sits in the same bar as amber, and the amber is the darker #c98500 on dark.
Blue-violet-aqua was tried and fails (blue vs violet CVD 1.9 to 4.5), so violet was not used.

## Agents data (agents.py)
* Sessions: `orca agent list` (state working / waiting / blocked / done, updatedAt = since when) + `orca diagnostics memory` (Orca's own per-chat RAM, used when no process matches, for example Codex or Antigravity chats).
* Process mapping: `--add-dir=.../chat-scratch/<id>` of the claude command line is the pane id with two nibbles rewritten (position 13 and 17); the top process of the tree is the root. My per-session RAM agrees with Orca's within a few percent (262 vs 267 MB for one chat).
* Idle = done and quiet for 2 h (`ADROIT_MONITOR_IDLE_HOURS`). Needs you = waiting or blocked.
* Login node: user cgroup (cpu.max 16 cores, memory.max 188 GB; working set = memory.current minus inactive file cache) coloured by session state; agents' RAM and CPU history (30 s points, 1 h).
* Bots: names read live from `orca bot list`; chats, workers (`bot work list`, finished ones only counted), items (needs you first), automations (`nextRunAt`). Folder-based worktrees (`folder:...`) are Homes, the rest are project worktrees grouped by repo.
* From the systemd unit every call works (checked with `systemd-run --user`), about 0.25 s of CPU each; agents every 5 s, bots every 60 s, nothing while nobody is connected.

## Not reproduced, and why
* Closing a chat: Orca 1.4.292's CLI has `terminal close` (terminals) and `orchestration worker-stop` (fences a dispatch), nothing for a headless chat, and the task forbids killing processes of Orca sessions. Chats say so; finished terminal agents can be closed (not exercised here: this host has no terminals).
* Tokens, tool and subagents for Codex and Antigravity: their transcripts could not be mapped to a session without a process tag; RAM and state still show (from Orca's sweep).
* Subagents of Claude: from the transcript (`Task`/`Agent` calls without a result). Newer Claude versions write subagent runs to their own files; those are not read.
* Mimamori's 5m/15m/1h/3h range: the history is the server's fixed last hour on purpose.

## Review against web-design-guidelines (this pass)
Done: view switch is real `<button>`s with `aria-pressed`, glyphs have `role=img` + aria-label and differ by shape as well as colour, filter chips are buttons with counts, the second-press banner is `role=alertdialog` and the confirm button is disabled once the nonce expires, a double click is not a second press (600 ms guard), `translate=no` on bot, workspace and process names, `min-width: 0` and ellipsis on every row title, tabular numerals, empty states (no agent data yet, no bots, no outside agents), reduced motion keeps the single bullet transition off, `select` controls have aria-labels, destructive actions confirm.
Deviations kept on purpose: tooltips are `title` attributes (the same text is the aria-label of the SVG marks); the summary rows are the click target for details (native `<details>`, keyboard works); sentence-case headings with CSS small caps.

## 0.9.1
* Queue rows: running was a sum over jobs (379 cores), which included class jobs and suspended jobs; the bar now takes capacity from the node data: CPU = partition all (`cpu_alloc` + `cpu_idle` = `cpu_total`, as `sinfo -p all` prints 347/101/448), GPUs = used + free = total per type. Jobs only supply counts and demand. Suspended jobs are not running (hover). Pending jobs that ask only for class are not demand on all.
* Bar: capacity, a tick labelled with the total, then waiting as a hatched extension; GPU rows share one scale, CPU its own; the unlabelled right-hand number column is gone (the ahead figure is in the header and the tooltip).
* Agents rows use one fixed grid (title, agent tag, age, RAM, sparkline) with tabular numerals, so ages and RAM line up across bots, projects, workers and outside rows.
* Outside Orca: the Codex app-server supervisor is labelled "Codex app-server daemon" with "restarts when Codex is used"; Quit sends SIGTERM to it first and then to everything it started (never to an Orca-owned process).

## 0.9.2
Sections fold (`sec()` in viz.js is shared by both views): header button with chevron and aria-expanded, folded = no body and a one-line summary in place of the number, so the header height does not change; chevron turns only when motion is allowed. State `ui.fold[view][key]`, persisted by the worker (`fold.get`/`fold.set`, storage:own) and in localStorage on the web page. Fold all / Unfold all act on the current view.

## 0.9.3
Cluster is split into CPU and GPU tabs (`machineRoom` picks the pieces by tab; views are cpu | gpu | agents, an old saved `cluster` means cpu; fold state is per tab). Hero = `used / total` where total = used + what can still start now (same min of free, QOS headroom and group cap as before), used in orange, the hover names the parts and the binding one. The trend ring gained `gwait` (waiting GPU jobs) for the GPU tab's last hour (an hour of history from before the upgrade is dropped once, the file format changed).

## 0.9.4
From the Neon review: storage quotas, maintenance banner, GrpTRES on gpus too (and shown), a wait estimate that never calls `sbatch --test-only` (`wait_estimate` in server.py, from polled nodes, limits and the queue summary, each queue row now carries the three soonest-ending running jobs), class deduped and labelled, MaxSubmit badge at 70 %, Quit hardened (`protected()` in agents.py). Owner's hero: big `in use / cap (qos)`, `+N can start now` or `+0 now: reason`, bar in use orange + can-start green.

## 0.9.5
Per-client refresh rate: `Demand.mode()` is None (sleep), `fast` or `slow`; `Tier.set_base` switches the mine and cluster tiers (and the agent scan) between their fast rate and `ADROIT_MONITOR_HIDDEN` seconds, polling at once when going faster. Clients: SSE streams carry `cid` and the starting state, polling clients pass them on every snapshot request, and `POST /api/visibility` is the change report and heartbeat (poll-only entries expire after 90 s; a client without an id counts as visible). `meta.cadence` and the tick events tell the header tooltip.
