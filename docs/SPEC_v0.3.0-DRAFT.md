# ScopeFolio Specification — v0.3.0 (DRAFT)

Status: **DRAFT, not implemented.** Single-line mode is exactly
ScopeFolio v0.2.1 (`docs/SPEC_v0.2.0.md`). This draft adds a
multi-line mode only. The open question of the buffer default is
marked **OPEN** and blocks finalisation.

## 1. Two modes, one principle

ScopeFolio converts the LLM's positional estimate into a
deterministic reading scope. The estimate arrives in two shapes,
and each gets the conversion that fits it:

| Mode | Input | Conversion |
|---|---|---|
| **Single-line** | one line `line` | leaf containing `line`, expanded by `o = floor(r · t)` (v0.2.1, unchanged) |
| **Multi-line** | span `[a, b]` (`a ≤ b`) | **raw-span + offset**: `[a − o, b + o]`, clamped to `[1, n]` |

The multi-line mode deliberately does **not** use leaf-union.
The offline probe (`probes/multi-line/RESULTS.md`) showed
leaf-union excess is a step function of the boundary — a
3-line target straddling a boundary returns 666 lines, and
22.2% of ranges at `n = 1000, t = 400` map to the whole file.
Raw-span excess is exactly `2 · o`, independent of position.

## 2. Multi-line mode (normative, draft)

### 2.1 Input

A span `[a, b]`, 1-based, inclusive. `a` and `b` MUST both lie in
`[1, n]`; `a > b` is a deterministic error (see §4). A
degenerate span `[line, line]` is a multi-line query with
`a = b`: it returns `[a − o, a + o]`, **not** the leaf —
single-line mode is a different conversion (§1).

> Note: a degenerate span under single-line semantics returns
> the leaf; under multi-line semantics it returns `[a − o, a + o]`.
> The two modes are distinct conversions and MUST NOT be
> conflated by normalising one into the other. Callers pick the
> mode by input shape (one line vs a span), and the mode MUST be
> explicit in the API (§3).

### 2.2 Buffer

`o = floor(r · t)` — the same formula as single-line mode, so
the buffer is expressed in leaf-size units. The buffer absorbs
the positional estimate's uncertainty: an estimate `[a, b]`
that is off by `δ` lines on either side is still covered when
`δ ≤ o`.

**OPEN — default `r` for multi-line mode.** Single-line mode's
default `r = 0` is Phase-7-locked (offset does not mitigate
eviction rereads). That evidence does **not** transfer: here
the buffer is not overlap, it is estimate-error slack, and
`r = 0` would return the raw estimate with no slack at all.
Candidates:

- `r = 0.1` (buffer ±40 lines at `t = 400`) — the probe's
  illustrative value; unmeasured.
- A dedicated parameter (e.g. `buffer_lines`) instead of
  reusing `r` — cleaner semantics, breaks parameter symmetry
  with single-line mode.

The default MUST be set from a measured estimate-error
distribution (§6), not chosen from the probe table.

### 2.3 Output

One contiguous range, rendered exactly as single-line mode
(`file:start-end` header + numbered lines). The span `[a, b]`
MUST be contained in the returned range. No cap on the number
of leaves touched: a wide estimate returns a wide range, by
design — the estimate, not the partition, is the authority
in this mode. (The whole-file risk that disqualified
leaf-union is absent here because the range is the input.)

### 2.4 Validation (multi-line)

- `a < 1` or `b > n` or `a > b` → `INVALID_SPAN` (new code).
- `t` and `r` validation identical to single-line mode
  (`INVALID_PARTITION_LINES`, `INVALID_OFFSET_RATIO`).
- Validation order: config first, then file existence/UTF-8,
  then span — mirroring single-line mode (§18 of v0.2.0).

## 3. API (draft)

Library (Rust):

```rust
read(file, line, [t], [r])            // single-line, unchanged
read_span(file, start, end, [t], [r])  // multi-line, new
```

CLI:

```text
scopefolio read --file <path> --line <n> [--partition-lines <t>] [--offset-ratio <r>]
scopefolio read --file <path> --span <a>:<b> [--partition-lines <t>] [--offset-ratio <r>]
```

`--line` and `--span` are mutually exclusive; omitting both is a
usage error. The pi extension (`pi-scopefolio`) exposes the same
split: `scopefolio_read` (single line) and a span variant
(§5), or a single tool whose `lines` parameter is
`number | [number, number]` — decide at implementation time
from pi's schema ergonomics; the *modes* are normative, the
surface is not.

## 4. Error codes

Existing codes unchanged. New: `INVALID_SPAN` for `a < 1`,
`b > n`, or `a > b`. (Single-line `INVALID_LINE` is not reused:
a span error is a different failure and MUST be distinguishable
by callers.)

## 5. Compatibility

- Single-line mode: bit-identical to v0.2.1 (all existing tests
  must pass unmodified).
- Multi-line mode is purely additive; no existing call changes
  behaviour.
- `DEFAULT_PARTITION_LINES = 400` is shared. The multi-line
  default `r` is OPEN (§2.2) and MUST NOT silently inherit the
  single-line `DEFAULT_OFFSET_RATIO = 0` until §6 is done.

## 6. Open: measuring the buffer (estimate-error distribution)

Before the default `r` is fixed, measure how wrong LLM span
estimates actually are:

1. Tasks with known ground-truth spans (a function/bug region
   in a padded fixture, as in `pi-scopefolio/experiments/`).
2. Prompt the model to *estimate* the span only (no reading
   tools beyond `grep`), record the estimate.
3. Measure `δ_left = a_true − a_est` and `δ_right = b_est − b_true`
   (signed errors); the required buffer is a high quantile of
   `max(|δ_left|, |δ_right|)`.
4. Pick the smallest `r` whose buffer `floor(r · t)` covers the
   chosen quantile (e.g. 90%) across tasks/models, and record
   the trade-off in readChars.

Until this is done, `r` for multi-line mode is a parameter, not
a default.

## 7. Non-goals (unchanged)

Semantic/fuzzy/embedding retrieval, RAG, semantic partitioning,
adaptive width, and context retention remain out of scope
(`docs/SPEC_v0.2.0.md` §6, §21). Multi-line mode adds no
retrieval: the span comes from the LLM, the buffer from a
formula.

## 8. Next steps

1. §6 estimate-error measurement (small, offline + agent probe).
2. Fix the multi-line default `r` (or adopt `buffer_lines`).
3. Implement `read_span` + CLI `--span`, tests:
   containment, clamping, validation order, single-line
   regression, degenerate-span distinctness.
4. Mirror in pi-scopefolio (core + extension + skill).
