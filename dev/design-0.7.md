# Adroit panel 0.7: make "Can start now" readable, show the queue and the cores

Same visual language as 0.6 (dev/design-0.6.md): Orca theme tokens, IBM Plex Sans 28/13/11, one Princeton-orange accent, no cards, no middle dots.

## Owner feedback on 0.6 and what changed
| Feedback | Change |
|---|---|
| "73 cores, what does it mean?" (partition all had 73 idle, short limit 80) | The section is titled "Biggest job you could start right now". Each number sits over its two inputs as aligned facts, "Free on the cluster 73" and "Left on your limit (short, jobs up to 4 h) 80". The smaller one is foreground, the other muted. The three-swatch legend is gone; the bar is two segments (in use, can start) on a track as long as your limit. |
| "I cannot see other people's queue" | New "Queue" section right after My jobs (web: top of the right column): running / waiting / on hold per resource, why jobs wait, who is waiting, where my jobs stand. |
| "why only 68 CPUs" (free cores are spread over nodes) | CPU is the largest single-node job (`min(free on the best node, limit left)`, best nodes named). The rest is one muted line (68 free across 8 nodes, MPI only). Memory is per node too. |
| "all these numbers must be in the panel" | New "Where the cores are" section: partitions you can use (from `scontrol show partition`), partition all use by users (you highlighted), free cores per node. |

## One computed object per resource
`headroom(v)` in render.js builds, per resource, `{ free, head, grp, can, node, ... }`. The big number, the bar, the two facts, the zero-case sentence and the
`data-*` attributes read that object only, so copy and bar cannot disagree. `render.test.ts` renders every free x limit x used combination for GPUs and checks
text = data attributes = bar aria-label, and that "none free / are busy" never appears next to a start-now segment (the 0.6 bug: "Your limit allows 1 more, none free" beside an orange segment).

Memory-aware node cores: at the default 3200 MB per core a node's usable cores are `min(idle cores, free memory / 3200 MB)`; adroit-h11n6 had 6 idle cores and about 0 free memory, so it is not counted (a muted line names it).

## Queue data (server.py `queue_summary`)
From the existing 5 s cluster `squeue` (added `PriorityLong`, `NumCPUs` fields; no new Slurm call). Snapshot gets `fast.queue`, about 1.5 to 3 kB:
rows per resource (CPU, A100, MIG 3g.20gb, A40, any-type GPU), why-counts (priority, free nodes, limit, dependency, other, held), top 8 waiting users with their typical ask,
running cores per user in partition all (top 8 plus me), my pending jobs with position.
* held = `JobHeldUser` / `JobHeldAdmin`; shown muted and kept out of "waiting" and out of the users' job counts (listed beside them as "N more on hold").
* position = 1 + number of eligible jobs (waiting only for priority or free nodes: not held, not on a dependency, not at a limit) of the same resource with a higher `%Q`; an any-type GPU job competes with every type.
* a new job's priority is unknown (age 0, your fairshare, QOS from its time limit), so with no pending job the text says "up to N jobs would be ahead of it in line".
* my estimated start is `squeue --start` (already polled every 10 s while I have pending jobs), sent as epoch `est_at` so it does not churn the change hash.
* the partition list comes from `scontrol show partition` on each limits poll (600 s): default flag, MaxTime, partition QOS with its `sacctmgr` caps, GPUs from TRES; "mine" = partition QOS is empty or in my allowed QOS.
  The class partition is shown as "accepted by Slurm, meant for courses (not confirmed)" and kept out of the can-start numbers. Wording comes from live fields (QOS not in my list); the claim "a CPU-only job sent to gpu is moved to all" was checked once by the owner with `sbatch --test-only` and is fixed text.

## Time bands (Princeton's rules)
Princeton's pages (researchcomputing.princeton.edu/systems/adroit, .../support/knowledge-base/job-priority) answered 403 to curl and to the fetch tool, so they could not be read.
A web search summary of the Adroit page reports test 15 min, short 4 h, medium 24 h, long 7 d (GPU: gpu-test 15 min, gpu-short 4 h, gpu-medium 24 h, gpu-long 2 d) and says QOS is assigned by requested time and values are minimums
(run `qos` for current ones). That is second-hand, so the UI keeps the observed bands (squeue and 60 days of my sacct, which match: 15 min / 4 h / 24 h / 7 d) and says so
in By time limit ("observed from jobs in the queue, not a published rule"). Source to check by hand: https://researchcomputing.princeton.edu/systems/adroit

## Review against web-interface-guidelines (this pass)
* Done: `dl` for facts, `role=img` + aria-label on bars, `translate="no"` on netids and node names, tabular numerals on every number column, empty states (no users, no queue, no limits), no new interactive controls.
* Fixed during review: removed an opacity rule that pushed 11 px muted text under 4.5:1; hid an empty bar (it said nothing); no `transition: all` (only `.can` left/width, off under reduced motion).
* Kept on purpose: sentence-case headings (the 0.6 style, the guideline prefers Title Case); one width/left transition on the orange segment.
