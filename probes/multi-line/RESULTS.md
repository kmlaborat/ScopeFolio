# Multi-line queries probe — results

Run: `rustc -O probes/multi-line/probe.rs -o /tmp/probe && /tmp/probe`
(offline, deterministic, no LLM; geometry re-implemented from
`docs/SPEC_v0.2.0.md` §8–§11 for probe purposes only.)

Candidates for a target range `[a, b]` (`t = 400`):

- **leaf-union**: leaves `j(a)..=j(b)` union, expanded by
  `o = floor(r · t)`, clamped to `[1, n]`.
- **raw-span**: `[a − o, b + o]`, clamped to `[1, n]`.

## Measured

| Case | n | range | leaves hit | leaf-union | raw+offset | union lines | raw lines | union excess | raw excess | single-line calls to cover |
|---|---|---|---|---|---|---:|---:|---:|---:|---:|
| A  same leaf | 1000 | 100-200 | 1 | 1-333 | 100-200 | 333 | 101 | 232 | 0 | 1 |
| B  crosses boundary | 1000 | 330-340 | 2 | 1-666 | 330-340 | 666 | 11 | 655 | 0 | 2 |
| C  narrow at edge | 1000 | 332-334 | 2 | 1-666 | 332-334 | 666 | 3 | 663 | 0 | 2 |
| D  spans 3 leaves | 1000 | 100-900 | 3 | 1-1000 | 100-900 | 1000 | 801 | 199 | 0 | 3 |
| B  r=0.1 | 1000 | 330-340 | 2 | 1-706 | 290-380 | 706 | 91 | 695 | 80 | 2 |
| D  r=0.1 | 1000 | 100-900 | 3 | 1-1000 | 60-940 | 1000 | 881 | 199 | 80 | 3 |
| D2 spans 5 leaves | 2000 | 200-1900 | 5 | 1-2000 | 200-1900 | 2000 | 1701 | 299 | 0 | 5 |
| D3 tiny span, big n | 10000 | 4990-5010 | 1 | 4801-5200 | 4990-5010 | 400 | 21 | 379 | 0 | 1 |

Single-line compatibility: `[line, line]` under leaf-union equals
the current leaf scope in all 31,906 checked `(n, t, line)` cases
(`n ∈ {1, 100, 453, 599, 600, 1000, 1200, 2000, 10000}`,
`t ∈ {200, 400}`).

Whole-file rate: at `n = 1000, t = 400`, **111,222 of 500,500
(22.2%)** possible ranges map to the *entire file* under
leaf-union — any range touching the first and last leaf.

## Reading

1. **Containment is guaranteed by construction for both
   candidates.** The difference is purely excess.
2. **Leaf-union's excess is pathological at boundaries.**
   A 3-line target straddling a boundary (case C) returns 666
   lines — 663 excess, 221× the target. The cost is not
   proportional to the uncertainty of the estimate; it is a
   step function of the boundary. This is exactly the
   whole-file-read failure ScopeFolio exists to prevent, and
   it fires for over a fifth of possible ranges at `n = 1000`.
3. **Raw-span excess is bounded and predictable** — exactly
   `2 · floor(r · t)` lines (0 at `r = 0`, 80 at `r = 0.1`),
   independent of where the range sits. The offset already
   plays the "uncertainty buffer" role: at `r = 0.1` a span
   estimate gets ±40 lines of slack, which absorbs the
   LLM's imprecision without leaf alignment.
4. **Read count**: both candidates need **one** call; the
   current single-line API needs one call per leaf hit
   (2–5 in cases B–D2) to guarantee coverage.
5. **Leaf-union keeps the partition sovereign; raw-span
   gives it up.** Under raw-span, the partition geometry no
   longer determines the output — the agent's span does, with
   `r` as the only ScopeFolio-controlled expansion. That is a
   real loss of the "HOW MUCH is decided by the tool" identity,
   and it is the reason leaf-union remains the tentative
   preference in `docs/FUTURE-EXTENSIONS-EVALUATION.md`.

## Unresolved — needs a spec decision, not more probing

- **Cap on union size?** Case D shows leaf-union happily returns
  the whole file for a wide estimate. If leaf-union is chosen,
  a ceiling (e.g. "if the union would exceed `m` leaves, fall
  back to raw-span + offset, or refuse") must be specified.
  The probe shows no natural threshold in the data.
- **Estimate uncertainty vs boundary alignment**: leaf-union
  buffers by up to a whole leaf; raw-span buffers by `o`. A
  hybrid — raw-span expanded to the *nearest* leaf boundary
  only when the span is within `o` of it — was not probed and
  would need its own case analysis.

## Verdict

The probe does **not** overturn the tentative leaf-union
preference on principle, but it removes the assumption that
leaf-union's excess is a minor implementation detail: at
boundaries it is the dominant cost. The next step is a spec
decision between (a) leaf-union with an explicit size cap and
fallback, or (b) raw-span + offset as the multi-line mode —
not an implementation.
