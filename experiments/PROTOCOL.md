# pi-scopefolio — real-world validation protocol (v0.1)

Status: **pre-registered before pilot runs.** This is a new validation
program for the pi extension (`scopefolio_read`), not a reopening of
the frozen geometry program in `docs/EXPERIMENTS-ARCHIVE.md`
(Phases 1–7, 2026-08-24). No geometry or parameter changes are under
test here; the question is whether the *extension* changes how a
real agent reads files.

## Question

When an agent has `scopefolio_read` available (plus the scopefolio
skill), does its file reading change in the direction the tool is
designed for — fewer whole-file reads, fewer re-reads of the same
range, correct target identification, lower read-token cost — without
losing task completion?

## Arms (same model, prompt, tool set, fixture, timeout)

| Arm | Tools | Skills |
|---|---|---|
| `baseline` | grep, read, replace, replace_match, insert, undo_last_change | `--no-skills` |
| `scopefolio` | baseline + scopefolio_read | default (scopefolio skill loaded) |

`bash` and `anchoredit_apply` are excluded from both arms so that
`cat`/shell reads cannot bypass the measured read surface, and so the
edit surface is identical. The model is the default local model
(`PI_MODEL`); every run records provider/model from the session file.

## Tasks (`tasks.json`, 4 tasks)

Each run starts from a fresh copy of this repository's `src/`,
`tests/`, `Cargo.toml`, `Cargo.lock` with one seeded bug applied
(T1–T3) or a read-only question (T4). Prompts name only the failing

**Padding.** T1–T3 ground-truth files are only 106–393 lines, so with
`t = 400` they are single leaves — `scopefolio_read` would return
exactly what a whole-file read returns, and no reading difference
could appear (confirmed in the unpadded pilot: 0 adoptions, both
arms read the whole file once and fixed it). Fixtures therefore pad
the ground-truth file with 1,600 inert generated functions above the
bug, giving it `k = 5` leaves and pushing the bug into the last leaf.
The pad is inert, changes no behaviour, and the effective
ground-truth line is recorded in the fixture's `.gt.json`. T4 is
un-padded (read-only).
test or the question — never the file or line — so localization must
come from `grep`.

| Task | Ground truth | Seeded bug |
|---|---|---|
| T1 | `src/partition.rs`, line 43 (`leaf_count` tie rule) | `rem >= t / 2 + t % 2` → `rem > t / 2` |
| T2 | `src/lines.rs`, `build` final-line block | final-line-without-terminator block removed |
| T3 | `src/lib.rs`, line 142 (`offset` computation) | offset computed against leaf width instead of `t` |
| T4 | `src/partition.rs`, line 39 (`find_leaf` / leaf interval) | read-only Q&A: leaf of line 500, `n=1000, t=400` |

Replications: **3 reps per arm per task** (24 runs). Pilot: 1 rep
per arm on T1 only (2 runs), inspected before the full grid.

## Metrics (extracted from the pi session JSONL, `score.mjs`)

Per run:

- `wholeFileReads` — `read` calls with no `limit`, or with
  `limit >= 90%` of the file's line count. (`scopefolio_read` is
  never counted here; a single-leaf scope *is* the whole file, but
  that is the tool's decision, not the agent's guess.)
- `dupReads` — read-like calls (`read` / `scopefolio_read`) whose
  exact key (file + offset/limit, resp. file + line + t + r) was
  already used. `sameFileReads` is also recorded.
- `readCoveredTarget` — a non-whole-file read-like call before the
  first edit whose range includes the ground-truth line.
  (`read` ranges without a limit are assumed to cover
  `offset .. offset + 399`, the hashline row cap heuristic.)
- `readChars` / `grepChars` — characters of `read`-like and `grep`
  tool results. `usageInput` / `usageOutput` — summed assistant
  message usage from the session file.
- `firstEditHit` — the first edit call targets the ground-truth file.
- `editErrors` — edit-tool results with `isError`.
- `completion` — T1–T3: `cargo test --quiet <testFilter>` passes in
  the post-run fixture. T4: the final answer contains both `334` and
  `666`.
- `turns` — assistant messages in the session.

## Decision criteria (full grid)

`scopefolio` is considered **helpful** only if, vs `baseline`:

1. `scopefolio_read` adoption > 0 in at least half the scopefolio runs
   (Phase-1 lesson: a tool never called proves nothing);
2. `wholeFileReads` and `dupReads` do not increase (per-task mean);
3. `readChars` does not increase by more than 10% (per-task mean);
4. `completion` does not decrease.

If adoption is zero, the finding is about the skill/prompt, not the
geometry. If adoption happens but metrics do not move, the tool's
value is not demonstrated in this setting. Either way, no parameter
tuning follows — the next step would be a skill/adoption fix or a
decision to drop the extension, not a geometry change.

## Reproducibility

`node experiments/run.mjs --arm <baseline|scopefolio> --task <T1..T4>
--rep <n>` builds the fixture, runs `pi -p` with a recorded
`--session-dir`/`--session-id`, then scores into
`experiments/results/`. Session JSONLs are large and git-ignored;
metric JSONs are committed.
