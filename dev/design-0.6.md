# Adroit panel 0.6 "allocation ledger": tokens and wireframe

Subject: a student on Princeton Adroit who wants one answer, "how big a job can I start right now?".
Hero: the three-segment headroom bar (one per resource). Everything else is quiet text.

## Tokens
Colour (base from Orca theme variables; one accent)
| token | dark | light | use |
|---|---|---|---|
| --bg / --fg / --muted | --orca-background / -foreground / -muted-foreground | same | surface, text, notes |
| --used | fg 78 % | fg 78 % | solid segment: what I use now |
| --start | #E77500 (Princeton orange) | #E77500 | only "I can start this now" |
| --block | fg 40 % diagonal hatch on track | same | allowed by my limit but cluster full, or reverse |
| --track | fg 8 % | fg 8 % | empty part of a bar |
| --near | #D9A441 | #8A5B00 | dim amber: within 20 % of a limit, waiting notices |
| --rule | fg 12 % | fg 12 % | hairline only where a control needs an edge |

Type: IBM Plex Sans 400/500/600, bundled (OFL), tabular numerals. Sizes 28 (numbers), 13 (text, headings at 600), 11 (notes, muted).
Line heights 1.1 / 1.4 / 1.35. Sentence case, no all caps, no middle dots, no monospace, no arrows.
Spacing: 4, 8, 12, 16, 28 (between sections). Bar 12 px high, 2 px radius. Page padding 16.
Motion: only `.can` segment eases (left, width, 500 ms ease-out); reduced motion = none.

## Wireframe, 340 px panel
```
Adroit                         2 s ago  [r] [s]
                                              
Can start now                                 
CPU                                       76 cores
[#########|||||||||||||........................]   # used | can (orange) | blocked (hatch)
on short, 4 of 80 in use
GPU                                      1 GPU
[##|||||||........]
1 MIG on gpu-short. Limit allows 3 more, 0 free.
Memory                                  237 GB
[###||||||||.......]
with 76 cores at the 3.1 GB default per core
[#] in use  [|] can start  [/] blocked            (legend, 11 px)

My jobs
eval-sweep                             Waiting
Waiting on your gpu-medium limit
train-resnet                           Running
[======----------------]              (2 px line)
52 min of 4 h                    1 GPU, 4 CPUs

By time limit
test    up to 15 min             0 of 80 CPUs   >
short   up to 4 h                4 of 80 CPUs   >
...
Cluster                          61 % CPU busy  >   (collapsed)
```
Web 1280 px: same sections, two columns (left: Can start now + My jobs + finished; right: By time limit + Cluster open).

## Review against the plan (what I changed and why)
- Plan hours (<=1h test, <=24h short, <=72h medium) differ from the observed bands the server measures (test <=15 min, short <=4 h,
  medium <=24 h, long <=7 d). Rows show the observed band, not the plan's guess; a wrong promise is worse than a different one.
- Memory has no per-user cap on Adroit, so its bar is derived from cores at DefMemPerCPU (3200 MB) and capped by free cluster memory; said in the note.
- Default tells avoided: no eyebrows, cards, rainbow, middle dots, mono labels, arrows, sparkline cards; one chart only, inside Cluster.
- Risk accepted: a 28 px number per row is close to the "hero metric" template. It stays because the plan fixes the type scale and the bar, not the number, carries the meaning; number sits right-aligned in the row's header so the bar spans full width.
