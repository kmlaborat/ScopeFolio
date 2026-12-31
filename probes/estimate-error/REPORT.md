# Multi-line mode §6: span-estimation error measurement

Measurement only (no implementation, no spec change). Script:
`run.mjs`, analysis: `analyze.mjs`, raw data: `results.jsonl`
(60 runs, 0 parse failures).

## Method

- Fixtures: real ScopeFolio functions in padded copies of the
  source files (+1,600 inert filler lines above each target, so
  line numbers are large and leaves are `k = 5`).
- Targets (ground-truth spans brace-matched, pre-padding):
  `leaf_count` (7 lines), `build_node` (22), `lines::build`
  (33), `lib::read` (63), `render` (31).
- Two conditions, 3 reps × 5 targets × 2 models (30 runs each):
  - **grep**: model may use `grep` only (no read/bash) and must
    estimate both start and end.
  - **start-known**: no tools at all; the model is given the
    start line ("found by grep") and must estimate the end.
- Error: `delta = max(0, a − s, e − b)` for estimate `[a, b]`
  vs ground truth `[s, e]` — the symmetric buffer needed.
  `leftErr = a − s`, `rightErr = e − b` recorded separately.
  Negative `rightErr` means the estimate overshot the end.
- Models: `Muse-Glimmer-1.5-30B-NVFP4` (mx-vllm) and
  `Qwen4-35B-A3B` (mx-llamacpp), both local.

## Results

| Condition / model | n | delta max | delta p50 | delta p90 | delta p95 | mean span overestimate |
|---|---:|---:|---:|---:|---:|---:|
| grep / Glimmer 30B | 15 | 0 | 0 | 0 | 0 | 0.0 lines |
| grep / Qwen4 35B | 15 | 0 | 0 | 0 | 0 | 0.0 lines |
| start-known / Glimmer 30B | 15 | 20 | 0 | 9 | 20 | +103.3 lines |
| start-known / Qwen4 35B | 15 | 28 | 0 | 18 | 28 | +32.9 lines |
| **start-known pooled** | **30** | **28** | **0** | **9** | **20** | **+68.1 lines** |

Buffer coverage, pooled start-known, `t = 400`
(`buffer = floor(r · t)`):

| r | buffer | coverage |
|---:|---:|---:|
| 0 | 0 | 83% (25/30) |
| 0.025 | 10 | 90% (27/30) |
| 0.05 | 20 | 97% (29/30) |
| 0.075 | 30 | 100% (30/30) |
| 0.1 | 40 | 100% (30/30) |

By target (start-known): only the longest function
(`lib::read`, 63 lines) ever needs a buffer — deltas
0, 9, 20, 0, 18, 28 across models/reps. Every other target
overestimates the end (rightErr −3 … −255): models guess
functions much longer than they are.

## Interpretation

1. **With grep available, estimation error is zero** — but
   that is an artifact of the tool, not the model: both
   models used `grep` with wide `context` (up to 30) and
   effectively read the function before answering. The
   realistic multi-line workflow is therefore *not*
   "estimate from priors"; it is "grep context shows an
   approximate span → request one clean read". Under that
   workflow a buffer is rarely needed at all.
2. **Pure estimation (start-known) errs long, not short.**
   The dominant failure is overshoot (mean +68 lines),
   which costs tokens but never misses the target.
   Undershoot (delta > 0) is rare (5/30) and confined to
   the longest target.
3. **A buffer of 20 lines (`r = 0.05`) covers 97%** of
   start-known runs; 30 lines (`r = 0.075`) covers 100% of
   the 30-run sample. But the sample is small (30 runs,
   one task type, two models), so the 97–100% figures
   carry wide uncertainty — the true 90th percentile
   could plausibly be anywhere in 9–28 lines.

## Recommendation

- **Do not fix the multi-line default yet.** The data
  supports a small buffer (20–30 lines at `t = 400`),
  i.e. `r ∈ [0.05, 0.075]`, but n = 30 over one target class
  cannot justify a normative default. SPEC v0.3.0-DRAFT §6
  stays OPEN.
- If a provisional default is needed for experiments,
  `r = 0.05` (buffer 20) is the evidence-backed starting
  point — not `r = 0.1` from the probe table, which the
  measurement does not support.
- The more important design consequence: **overshoot is
  the real cost**. A future refinement could cap the
  estimate's length relative to `t` (e.g. reject spans
  longer than `2t` and ask for a narrower estimate),
  but that is a separate design question, not a buffer
  question.
- Re-measure before finalising if the target mix changes
  (classes/config values, larger files, weaker models).
  A 4B-class model was not available in this environment;
  the archive's paging pathology was a 4B phenomenon,
  so this result must not be extrapolated to it.
