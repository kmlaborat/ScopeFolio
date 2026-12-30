# Future extensions evaluation (post-v0.2.1)

Status: **evaluation only — nothing in this document is implemented.**
Scope: the six deferred items in `docs/SPEC_v0.2.0.md` §21, judged
against the reframed definition of the tool:

> **ScopeFolio converts the LLM's positional estimate into a
> deterministic reading scope.**

## The test every extension must pass

The reframing is stricter than "more features". An extension is in
ScopeFolio's spirit only if all four hold:

1. **Input is a positional estimate the LLM can produce cheaply** —
   a line, several lines, or a span. Free text, relevance scores,
   and embeddings are *search inputs*, not positions.
2. **The mapping is a pure function** of `(file contents, estimate,
   parameters)` — deterministic, stateless, no inference, no
   retrieval, no external model. (SPEC v0.1.0 §18.)
3. **No parser or retrieval dependency** that makes the tool
   language-specific or infra-heavy. The current core is integer
   arithmetic on `(n, t)` only.
4. **Evidence that the failure it fixes exists.** Phase 4–7 showed
   the failure is slice size, not localization; pi-scopefolio's
   24-run validation showed no paging and flat read-token cost on
   a 30B model. A feature with no observed failure mode is
   speculation.

## Evaluation

### 1. Multi-line queries — **adopt as the next design candidate**

*Input:* several lines (or one span `[start, end]`).
*Mapping:* the minimal enclosing scope — the leaves from `j(min)` to
`j(max)`, expanded by `o = floor(r · t)` on both sides, clamped to
`[1, n]`. For a single line this is exactly the current behaviour.

Why it fits: an LLM's positional knowledge is usually *several*
positions ("the bug is here, the helper is there") or a span
("roughly lines 590–620"), not one exact line. Today the agent must
pick one line and gamble that the rest of the relevant material
lies in the same leaf. Enclosing-scope resolution makes that
gamble deterministic and testable offline.

Cost: small. Reuses `leafCount` / the §9 oracle; no parser.
Backward compatible. The pi extension change is `line: number` →
`lines: number[]`.

*Open question:* what is the *right* enclosing unit — union of
whole leaves (simple, may over-read by up to one leaf) or the raw
`[min, max]` span expanded by `o` (tighter, but then the partition
geometry no longer determines the output)? Union-of-leaves keeps
principle 1 ("the partition determines the scope"); raw span
keeps more token savings. Decide with a probe: tasks whose target
spans two leaves.

### 2. Adaptive partition width — **defer**

Width driven by syntax, structure, model capacity, or retrieval
success. Phase 4–7 established `t = 400, r = 0` as robust, and
SPEC §21's O6 monitoring note says revisit only on observed token
regression — the pi validation found none (readChars flat). Any
adaptive rule either depends on content (breaking the `n, t`-only
layout invariant) or on feedback loops (breaking statelessness).
No evidence, real complexity. Revisit only with a demonstrated
failure of fixed `t`.

### 3. Semantic partitioning — **defer**

Boundaries aligned to module/function/class. Deterministic only
with a real parser (tree-sitter), i.e. language-specific, and the
layout would depend on content, not just `(n, t)` — the exact
property the v0.2 even split was adopted for (SPEC-V0.2-DESIGN
§6). The ecosystem already has this view (`outline` in
hashline-pro). Semantic scopes also risk oversize leaves (one
large function > 400 lines) unless combined with the even split,
at which point it is a hybrid, not a replacement.

### 4. Sliding bisection — **defer (different product)**

Recursively narrow by a relevance signal (fuzzy, semantic,
embedding, RAG). The input is no longer a position; the tool
becomes a search engine. grep is already an excellent deterministic
localizer for code, and Phase 3 found localization is *not* the
bottleneck. Determinism also survives only if the signal is
deterministic (BM25 yes, embeddings model-dependent). Out of
ScopeFolio's scope-resolution identity; a separate project if
ever.

### 5. RAG integration — **reject for the core**

Embedding-guided partition selection fails criteria 1–3
outright: query text is not a position, results depend on model
and index state, and the tool would need an index (SPEC §6
non-goal: no persistent index). It also inverts the design
principle — instead of converting the LLM's estimate, it
replaces the LLM's estimate with retrieval. If RAG is wanted, it
belongs upstream of ScopeFolio (RAG finds a line → ScopeFolio
scopes it), never inside it.

### 6. k-ary / adaptive canonical trees — **implementation only**

A drop-in for the §9 tree; the closed-form oracle already makes
the tree optional (pi-scopefolio's core does not build one).
No agent-visible behaviour change. No decision needed.

## Recommendation

1. **Design multi-line (enclosing) queries next** — as a v0.3 design
   document, with the union-of-leaves vs raw-span decision made
   by an offline probe on two-leaf-spanning targets.
2. **Do not pursue semantic partitioning, sliding bisection, or
   RAG in ScopeFolio.** If any of those is wanted, it is a
   separate retrieval/outline tool that feeds a line into
   ScopeFolio — keeping the line → scope conversion pure.
3. **Adaptive width only on evidence** (O6): a workload where fixed
   `t = 400` demonstrably regresses tokens or completion.

## What this means for the reframed definition

"Convert the LLM's positional estimate into a deterministic
reading scope" is already what the current tool does for a single
line. The only extension that extends *that* conversion rather
than replacing it is multi-line/enclosing scope. Everything else
either searches (replacing the estimate) or redefines the
partition (replacing the geometry).
