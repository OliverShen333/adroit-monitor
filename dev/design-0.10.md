# Adroit 0.10.0: "Adroit Reef", the cluster as a living aquarium

New tab **Reef** (CPU | GPU | Class | Reef | Agents) and `?view=reef` on the web page. Same snapshot/SSE, no new Slurm call.

## Style frames and the pick
Two frames at 340 x 400, dark, from the same real snapshot (`.orca/shots/v0100/`):
* **A, minimal flat vector** (`style-A-minimal-flat-340-dark.png`): three flat water bands, no halos, no caustics, no marine snow, plain fills.
* **B, bioluminescent** (`style-B-bioluminescent-340-dark.png`): depth gradient, light shafts, drifting caustics, additive halos, marine snow, vignette.

Both use the same creature geometry (one bezier ribbon body with a travelling wave), so the comparison is about the treatment, not the animals. The frames were made from the first working renderer with a style switch (`styleOverride` / `?reefstyle=`), not as two independent drawings. **B wins for the dark theme**, reasons: (1) the two languages that matter here, "lit = free" (coral tips, lanterns) and "mine = glowing orange", need glow to be legible against deep water, and in A the lanterns and corals become flat discs; (2) depth fog and caustics separate the far schools from my koi in front, so a school of 40 small fish does not fight with the three fish I care about; (3) it is the one that is pleasant to leave open. A is crisper and cheaper (no gradients, no additive blending) and stays in the code as the `minimal` style (`?reefstyle=minimal`). The light theme uses the **lagoon** treatment (B's shapes and caustics with ordinary alpha, no additive glow, warm sand, deeper blue and orange so they read on turquoise), because additive glow disappears on a light background.

## Mapping (reef-model.js, pure)
| Data | Creature |
|---|---|
| partition all cores in use / total | water clarity (busy = murky green, fewer light shafts, more marine snow) |
| cores waiting ahead (a waiting GPU = 8 cores), 1 - exp(-ahead / 0.4 total) | current: grass sway, surface ripple, mote and water-clock speed |
| my RUNNING job | orange koi; size = log2(cores) / 6; tail beat = 0.5 + cores busy / cores (sstat); GPU job: crest + halo in the GPU type's hue (A100 violet, A40 pink, MIG teal) |
| my PENDING job | egg on the sand, wobbling; hatches (ring, shell halves, koi grows from the egg) when the job starts |
| other users' RUNNING jobs | blue fish, one per (node, user); a school per user; at most 56 sprites, smallest folded; whale shark for 4+ GPUs, ray for MIG, lantern-tailed fish for 1-3 |
| other users' PENDING jobs | amber specks from the right edge; held = dim and slow; GPU job = ring; scaled to 70 specks |
| node (partition all) | coral; brightness = free cores / total; down = dark; my cores = orange polyps |
| node (class only) | dim rock behind the reef |
| GPU | lantern (14 today): aqua lit = free, orange = mine, blue bead = busy |
| local hour | day/night tint (switchable in the legend) |
| my job appears / starts / ends | splash / hatch / (COMPLETED) swims up with sparkles / (FAILED, OUT_OF_MEMORY, TIMEOUT, NODE_FAIL, ...) red bubbles / (CANCELLED or unknown) quiet fade |

Honest limits of the data: the dashboard has no job list for other users, only per-node users (cores, GPUs), GPU holders and queue summaries per user, so a "fish" is a user on a node, which can be several jobs; the type of my GPU job comes from my row in the GPU holders (matched by GPU count), my job's node from my per-node entry (matched by cores and GPUs) and is "node not known" when it does not match. A job that vanishes before `sacct` lists it is shown fading, never as a success. The existing notification still fires from the worker; the Reef only draws.

## How it runs
* `reef-sim.js`: layout and `pose(sprite, t)` are analytic (sums of sines keyed by a hash of the id), so a creature keeps its place across refreshes and adding a job does not move another, a frame can be drawn for any t (still frames, GIF, reduced motion), and nothing drifts while the tab is hidden. A turn squashes the body (face passes through 0) instead of flipping.
* `reef-art.js`: bezier ribbons for every swimmer, kohaku patches on the koi (fixed per job id), generated caustic tile (160 px, once), halos as cached sprites drawn with `drawImage`, seabed and corals on two cached layers (redrawn only when node brightness, size, theme or style change).
* `reef.js`: `Reef` is a canvas renderer with no timers; `reefSync` (called after every panel/web paint) attaches to the `[data-reef][data-keep]` host (morph.js skips the children of `data-keep`), diffs my jobs into events, and runs `requestAnimationFrame` only while: the host is intersecting, `document.visibilityState` is visible and the panel's own `isHidden()` (0.9.5) says visible. 30 fps when `navigator.getBattery()` says not charging. DPR capped at 2. `prefers-reduced-motion`: one still frame, redrawn on data change, no effects.
* Click/tap: nearest creature within its hit radius; card is plain HTML (`role=status`). Keyboard: my jobs are buttons under the tank; focus selects the creature and shows the card, Esc closes it.

## Cost, measured (and what that does not tell)
Measured with `dev/reef-cpu.sh` and the `?prof=1` stage timers, in headless Firefox on the Adroit login node: **software canvas, no GPU, 340 x 400, dark, real snapshot** (the only browser on this host; the Orca desktop that really hosts the panel is not available here, so the panel's own number is **not measured**):
| | draw time per frame (JS main thread) | frames/s | Firefox process tree CPU |
|---|---|---|---|
| first version | 170 ms (caustic pattern fills 115 ms, vignette 23, tint and surface 17) | 5.8 | not measured |
| cached light layers, unscaled caustic blits, halo batches, fish level of detail, one path per plankton class (quality pinned to full) | 29 ms | 33 | not measured |
| as shipped: the picture steps its quality down by itself (no marine snow or caustics above 9 ms, still shafts above 18 ms) and asks for 30 / 20 fps above 12 / 22 ms | 22.5 ms | 23 (asks for 20) | **66 %** of one core animating vs **33 %** of one core for the same page frozen (the reduced-motion still): **about +33 % of a core** |
Stage costs at full quality (ms per frame): background blits 3.3, light 9 (caustics ~6), plankton 2.8, fish 4.1, koi 3.7, grass 0.9, surface 1.6, overlay 1.5, the rest under 1 each. So on this renderer the 60 fps bar is **not met**: it holds about 23 fps and a third of a core. Firefox's software canvas costs milliseconds per full-canvas blend and per path batch; a GPU-backed canvas (Chromium/Electron on a laptop) records the same commands for a small fraction of that, but I could not measure it, so no 60 fps or low-CPU claim is made for the panel. What is guaranteed by construction and tested: no timer and no draw while hidden (the loop is not even scheduled), a reduced-motion still that draws once per data change, 30 fps on battery, and the self-lowering quality above.
Ideas not done: a sprite atlas for the 60 small fish (a few ms), caustics at half resolution, an OffscreenCanvas worker.

## Dev tools
`dev/gen-reef-snapshot.js` (real cluster, anonymised users, invented jobs of mine and one 4-GPU holder because the account has no running jobs right now), `web.html?snap=reef&view=reef&panel=1[&tank=1&reeft=SECONDS&legend=0|1&reefstyle=...&pick=JOBID]`, `dev/reef-demo.html` + `dev/reef-frames.sh` (scripted submit / hatch / completed / OOM, one Firefox screenshot per frame, ffmpeg to GIF and WebM), `dev/reef-cpu.sh`.

## Also changed
* The header title "Adroit" is hidden below 420 px: five tabs, the age and two icons do not fit in 340 px, and the sidebar already names the panel.
* `reef.js` is loaded by both the panel and the web page; `server.py` serves the five new files under `/assets/`.
* `window.__adroitView` / `__adroitApply` in `static/app.js` are dev hooks for the demo page.
