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

## Addendum: file-size dependence check (requested verification)

1. **File line counts.** All start-known runs used padded
   fixtures (+1,600 filler lines): `src/partition.rs` 393→1993
   (24 runs), `src/lines.rs` 106→1706 (12), `src/lib.rs`
   385→1985 (12), `src/commands/render.rs` 45→1645 (6),
   `src/error.rs` 32→1632 (6). Padded sizes span only
   1632–1993 lines — a narrow band; no small-file or
   very-large-file evidence exists.
2. **Buffer does not depend on file size.** The buffer is
   `floor(r · t)` where `t` is `partition_lines` (the target
   leaf size), **not** the file line count `n`. In every
   run `t = 400`, so `r = 0.05` → 20 lines and
   `r = 0.1` → 40 lines on every file. The buffer grows
   only if the caller raises `t` (e.g. `t = 10,000` would
   give ±500 at `r = 0.05`) — a caller choice, not a
   property of large files.
3. **Excess reading by file** (returned − true span,
   buffer included):

   | File (padded n) | r=0.05 mean excess | r=0.1 mean excess | coverage r=0.05 → r=0.1 |
   |---|---:|---:|---|
   | partition.rs (1993) | 108 | 148 | 88% → 96% |
   | lines.rs (1706) | 98 | 138 | 100% → 100% |
   | lib.rs (1985) | 43 | 83 | 92% → 100% |
   | render.rs (1645) | 195 | 235 | 100% → 100% |
   | error.rs (1632) | 60 | 100 | 100% → 100% |

   Excess is driven by *overshoot* (estimates longer than
   the truth), not by the buffer: the smallest file
   (`render.rs`, 31-line target) has the largest excess
   (mean 195 at r=0.05), while `lib.rs` has the least (43).
   File size does not predict excess; target length does
   (inverted: short targets overshoot most).
4. **The 10 undershoot runs** are all on the two long
   targets (`invariant_grid_200k` span 75: delta 9–50;
   `lib::read` span 63: delta 9–28) plus one
   `leaf_count` run (delta 6, estimated span length 1).
   Largest shortfalls: Qwen4 on `invariant_grid_200k`
   by 50 and 40 lines (estimates of 25 and 35 lines for a
   75-line target).
