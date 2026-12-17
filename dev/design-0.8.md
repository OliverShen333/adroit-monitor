# Adroit 0.8.0: "Machine room"

The owner's 0.7 feedback: "now it's all text, do much more visual, a good-looking dashboard". Two mockups (A machine room, B instrument panel) were rendered from the real snapshot; the owner picked A. B and the 0.7 text layout were removed.

## Rules
* The picture carries the meaning. Text = labels, one number per chart, hover tooltips. No paragraphs in the default view (a test asserts there is no `<p>` in it; notices for Duo/offline/settings keep their sentences).
* Accent (orange, `--v-me`) = you and what you can start. Everything cluster-wide is neutral. One colour never carries meaning alone: filled = occupied, outline = free, hatched = idle but no memory, dashed = waiting.
* Hand-made SVG/CSS, no libraries. Panel 340 px, web 1280 px (three columns), same markup (`viz.js`, `machineRoom`).

## Marks
| Picture | Reads as |
|---|---|
| Hero numbers | biggest CPU job on one node, GPUs you can start; bullet under each: used (ink), can start (orange), cap = track, tick = where the cluster's free resources end |
| Core waffle | one cell per core. mine orange, others two alternating greys, free outline, idle-without-memory hatched (usable = min(idle, free memory / 3200 MB)), drained node dimmed. Orange frame + orange outlines = the node(s) that fit the biggest job |
| GPU nodes / class | separate blocks. GPU nodes' CPU cores labelled "(GPU jobs only)"; class is one muted bar "(rules unconfirmed)", never in the hero numbers |
| GPU wall | tile per GPU, mine first, then others (longest time left first), then free; free tiles outlined orange only up to what my limits allow; badge = waiting jobs for the type |
| Your jobs | elapsed (filled) vs limit (outline) with a now line; waiting = dashed from Slurm's estimate; second strip = finished in the last 24 h (state COMPLETED grey, others hatched) |
| Queue | per resource: running / waiting / on hold stacked; orange dot = one of my jobs is in it |
| People | cores running per user (me orange), jobs waiting per user |
| Limits | bullet per QOS with a per-user cap |
| Last hour | area charts from the server ring buffer; 30 hover bins each; gaps stay gaps; window shrinks to what exists (label "N min so far") |

## Tooltips
Node: free cores, free memory, each user with cores. GPU tile: type, user, time left. User bar: jobs and cores (waiting users: their typical ask). Limit bar: used / cap / free on the cluster, per-job cap, observed time band marked "observed from jobs in the queue, not a published rule". Queue row: counts and my place in line.

## Contrast (computed with WCAG relative luminance)
Dark: others 44% / 36% fg over bg (3.7 / 2.9 : 1), free outline 48% (4.1 : 1), accent #E77500 (5.6 : 1). Light: others 54% / 42% (3.6 / 2.6 : 1), outline 54% (3.6 : 1), accent #B04A00 (5.5 : 1).
The second grey only separates neighbouring users; every cell is also told apart by shape. Accent and the first grey differ in lightness by 1.5 : 1 (second grey 1.9 to 2.1 : 1) in both themes, not only in hue; the light theme's second grey is below 3 : 1 against white and is therefore only a separator.

## Data (server.py)
* `trend` section: `Trend` ring, 30 s points x 120, persisted to `~/.local/state/adroit-monitor/trend.json`.
* `fast.nodes[].users`, `gpu_types[].holders`, `slow.history[].end_at` (epoch of the job end, so "finished in 24 h" does not depend on time zones).
* The plugin worker no longer keeps its own history; the panel reads `trend` from the snapshot like the page does.

## Review against web-design-guidelines (this pass)
Done: icon buttons have aria-label, decorative icons aria-hidden, meaningful SVGs `role=img` with the tooltip text as aria-label (nodes, GPU tiles, bars), `translate=no` on netids and node names, tabular numerals, headings h1 > h2, `min-width: 0` on truncating flex children, empty states (no jobs, no trend yet, no queue), `color-scheme` and `theme-color` kept, reduced motion turns off the only transition, no `transition: all`.
Deviations kept on purpose: the orange bullet segment animates `left`/`width` (one slow ease, the single moving mark; guideline prefers transform); headings are sentence case with CSS small caps style (0.6 style); hover tooltips are `title` attributes, so the same text is also in `aria-label` for the SVG marks; text rows (queue, people, limits) rely on their visible numbers.
