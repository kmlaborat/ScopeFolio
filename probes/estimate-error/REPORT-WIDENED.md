# Multi-line mode §6: widened span-estimation measurement

Follow-up to `REPORT.md` (function-only targets). Start-known
condition only (no tools; start line given, end estimated).
5 new target types × 3 reps × 2 available models = 30 usable
runs. The third model (`halogen-qwen3.8-flash-next`) was
unavailable (server `ECONNREFUSED` on all 15 runs) and is
excluded; no 4B-class model exists in this environment, so
that check remains open.

Targets: `impl PartitionNode` (7 lines), `invariant_grid_200k`
(75), `LineMap` struct (8), `ReadResult` struct (9),
`io_error` (7) — all padded +1,600 lines above the target.
Raw data: `results-widened.jsonl`.

## Results

| Model | n | delta max | delta p90 | delta p95 | mean span overestimate |
|---|---:|---:|---:|---:|---:|
| Glimmer 30B | 15 | 35 | 18 | 35 | +42.3 lines |
| Qwen4 35B | 15 | 50 | 40 | 50 | +48.8 lines |
| Pooled | 30 | 50 | 18 | 40 | +45.6 lines |

Buffer coverage (pooled, `t = 400`):

| r | buffer | coverage |
|---:|---:|---:|
| 0 | 0 | 83% (25/30) |
| 0.025 | 10 | 87% (26/30) |
| 0.05 | 20 | 90% (27/30) |
| 0.075 | 30 | 90% (27/30) |
| 0.1 | 40 | 97% (29/30) |

By target: **only the 75-line target ever needs a buffer**
(deltas 9, 18, 35, 0, 40, 50). All four short targets
(7–9 lines) overestimate the end, by up to 274 lines
(`impl PartitionNode`).

## What widening changed

1. **Buffer need is length-dependent, not uniform.** In the
   first round, only the 63-line function needed a buffer
   (max 28). Here the 75-line function needs up to 50. No
   short target has ever needed a buffer in either round
   (55/60 start-known runs have delta 0).
2. **The uniform `r · t` buffer is the wrong shape for this
   error.** A 40-line buffer is wasteful for a 7-line item
   (already overestimated by ~200 lines) and insufficient
   for a 75-line item on 3/6 runs. A length-proportional
   buffer (e.g. `floor(f · span_len)`) would fit the data
   better, but that is a different parameter model and
   needs its own measurement — it is **not** adopted here.
3. **Overshoot dominates everywhere.** Models do not
   locate ends precisely; they guess generously. The
   buffer's job is only the tail of undershoot on long
   targets.

## Recommendation (unchanged)

The multi-line default `r` stays **OPEN**. Across both
rounds (n = 60 start-known runs, 10 targets, 2 models) the
coverage curve is: `r = 0.05` → 90–97%, `r = 0.1` → 97–100%.
That is evidence for a *small* buffer, not for a specific
default, and it is model-dependent (Qwen4 needs ~40 lines;
Glimmer ~20). Fixing a default now would hide exactly the
model/target dependence this measurement was meant to
expose.

Next measurement, if any, should vary the *buffer shape*
(proportional vs fixed) on long targets only, with a
4B-class model included when one is available.
