# Buffer model comparison on existing data (no new runs)

Script: `analyze-buffer-models.mjs`. Data: all 60 start-known
runs from `results.jsonl` + `results-widened.jsonl` (10 targets,
2 models). Coverage = both endpoints of the ground truth fall
inside the buffered estimate. Returned lines = estimate span
plus buffers, clamped to the padded file length.

## Models

- **A** — file-length proportional: `B = floor(r · t)`, `t = 400`.
- **B** — span-length proportional: `B = floor(f · estSpanLen)`.
- **C** — independent left/right: `B_left = floor(rL · t)`,
  `B_right = floor(rR · t)`.

## Results

Model A (symmetric, file-length):

| r | B | coverage | mean returned lines |
|---:|---:|---:|---:|
| 0 | 0 | 50/60 (83%) | 83 |
| 0.025 | 10 | 53/60 (88%) | 103 |
| 0.05 | 20 | 56/60 (93%) | 123 |
| 0.075 | 30 | 57/60 (95%) | 143 |
| 0.1 | 40 | 59/60 (98%) | 163 |
| 0.125 | 50 | 60/60 (100%) | 183 |

Model B (symmetric, span-length):

| f | coverage | mean returned lines |
|---:|---:|---:|
| 0 | 83% | 83 |
| 0.1 | 83% | 99 |
| 0.2 | 87% | 116 |
| 0.25 | 87% | 124 |
| 0.33 | 88% | 137 |
| 0.5 | 92% | 165 |

Model C (independent):

| rL | rR | coverage | mean returned lines |
|---:|---:|---:|---:|
| 0 | 0.025 | 88% | 93 |
| 0 | 0.05 | 93% | 103 |
| 0 | 0.075 | 95% | 113 |
| 0.05 | 0.05 | 93% | 123 |
| 0.025 | 0.05 | 93% | 113 |

## Findings

1. **Model A dominates Model B.** At the same mean returned
   lines, A covers more (e.g. A r=0.05: 93% at 123 lines;
   B f=0.5: 92% at 165 lines). Span-proportional buffers are
   smallest exactly where the need is largest: undershoot
   happens when the estimate is *shorter* than the truth
   (estSpanLen 25–66 against true 63–75), so
   `floor(f · estSpanLen)` under-provisions precisely on the
   runs that need help. The earlier hypothesis that "longer
   estimates need bigger buffers" is wrong in this data:
   undershoot is a *relative shortening* error, not a
   length error.
2. **Model C's apparent win is an artifact.** `rL = 0` saves
   20 lines at identical coverage because left undershoot
   never occurs in this data — by construction: start-known
   gives the start exactly, and the grep condition is exact
   throughout. The data contains no information about the
   left side. C cannot be evaluated, let alone adopted,
   until a condition exists where the start is estimated
   independently (e.g. both endpoints estimated with
   `grep` context capped, or start-known replaced by
   start-unknown with the signature line hidden).
3. **Undershoot is confined to long targets** (span ≥ 63 in
   both rounds; 10/60 runs). Short targets never undershoot;
   they overshoot by up to 274 lines. A fixed buffer is
   therefore mostly paying for a tail that only long
   targets produce — which is also why A with a moderate
   `r` is hard to beat here.

## Recommendation

- **Keep Model A (file-length proportional) as the buffer
  shape.** Span-proportional (B) is strictly worse on this
  data; independent (C) is unmeasurable yet.
- The open question narrows from "which shape?" to "what
  `r`, and does a *length-aware* shape (buffer growing with
  true/estimated span only when the span is long, e.g.
  `B = floor(r · t)` but only applied when
  `estSpanLen > threshold`) beat A?" That variant is not in
  this analysis and would need a fresh look at the same
  data before any new runs.
- Default `r` remains **OPEN** (see `REPORT.md`,
  `REPORT-WIDENED.md`).
