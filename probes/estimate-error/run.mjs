// Multi-line mode §6: measure LLM span-estimation error.
//
// Usage:
//   node probes/estimate-error/run.mjs --model <provider/id> --reps <n> [--out <path>]
//
// For each target (a real function in a padded fixture), the model is
// asked to estimate the function's start/end line numbers using grep
// ONLY (no read/bash). The estimate [a, b] is compared with the
// ground-truth span [s, e] (shifted by the 1600-line padding):
//
//   delta = max(0, a - s, e - b)   (symmetric buffer needed, in lines)
//   leftErr = a - s, rightErr = e - b (signed, recorded separately)
//
// Appends one JSON object per run to the output (default:
// probes/estimate-error/results.jsonl). Measurement only — no
// implementation or spec change.

import { execFileSync, spawn } from "node:child_process";
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(HERE, "..", "..");
const PAD_LINES = 1600;

// Ground-truth spans in the UNPADDED files (brace-matched, 1-based).
// insertAfter is where the filler block is inserted; gt shifts by
// PAD_LINES when gt.start > insertAfter.
const TARGETS = [
  { id: "leaf_count", file: "src/partition.rs", name: "leaf_count", gt: [39, 45], insertAfter: 8 },
  { id: "build_node", file: "src/partition.rs", name: "build_node", gt: [75, 96], insertAfter: 8 },
  { id: "lines_build", file: "src/lines.rs", name: "build", gt: [29, 61], insertAfter: 8 },
  { id: "lib_read", file: "src/lib.rs", name: "read", gt: [96, 158], insertAfter: 22 },
  { id: "render", file: "src/commands/render.rs", name: "render", gt: [15, 45], insertAfter: 8 },
  { id: "render", file: "src/commands/render.rs", name: "render", gt: [15, 45], insertAfter: 8 },
];
const TARGETS_WIDENED = [
  // Widened target types (start-known only): impl block, long test fn,
  // structs, small fn in a new file. Ground truth brace-matched.
  { id: "impl_partition_node", file: "src/partition.rs", name: "impl PartitionNode", gt: [20, 26], insertAfter: 8 },
  { id: "invariant_grid_200k", file: "src/partition.rs", name: "invariant_grid_200k", gt: [256, 330], insertAfter: 8 },
  { id: "line_map_struct", file: "src/lines.rs", name: "LineMap", gt: [11, 18], insertAfter: 8 },
  { id: "read_result_struct", file: "src/lib.rs", name: "ReadResult", gt: [42, 50], insertAfter: 22 },
  { id: "io_error_fn", file: "src/error.rs", name: "io_error", gt: [11, 17], insertAfter: 8 },
];

const args = {};
for (let i = 2; i < process.argv.length; i += 2) {
  args[process.argv[i].replace(/^--/, "")] = process.argv[i + 1];
}
const model = args.model;
const reps = Number(args.reps ?? 3);
const condition = args.condition ?? "grep"; // grep | start-known
const targetSet = args["target-set"] === "widened" ? TARGETS_WIDENED : TARGETS;
const outPath = resolve(args.out ?? join(HERE, "results.jsonl"));
if (!model) {
  console.error("usage: run.mjs --model <provider/id> --reps <n> [--out <path>]");
  process.exit(2);
}
mkdirSync(dirname(outPath), { recursive: true });

function resolvePiCli() {
  const delimiter = process.platform === "win32" ? ";" : ":";
  for (const dir of (process.env.PATH ?? "").split(delimiter).filter(Boolean)) {
    const candidate = join(dir, "node_modules", "@earendil-works", "pi-coding-agent", "dist", "bundle", "cli.js");
    if (existsSync(candidate)) return candidate;
  }
  return null;
}
const piCli = resolvePiCli();
if (!piCli) {
  console.error("pi bundle CLI not found in PATH");
  process.exit(1);
}

function buildFixture(target, runId) {
  const dir = join(HERE, "fixtures", runId);
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(join(dir, "src", "commands"), { recursive: true });
  for (const entry of ["src/lib.rs", "src/lines.rs", "src/partition.rs", "src/error.rs", "src/commands/render.rs"]) {
    cpSync(join(ROOT, entry), join(dir, entry));
  }
  const targetPath = join(dir, target.file);
  const lines = readFileSync(targetPath, "utf8").split("\n");
  const filler = ["// ── Generated filler (estimate-error probe padding; inert) ──"];
  for (let i = 0; i < PAD_LINES - 1; i++) {
    filler.push(`pub fn __pad_${String(i).padStart(4, "0")}(x: i64) -> i64 { x.wrapping_add(${i % 7 + 1}) }`);
  }
  lines.splice(target.insertAfter, 0, ...filler);
  writeFileSync(targetPath, lines.join("\n"));
  return dir;
}

function parseEstimate(text) {
  const pair = text.match(/\{[^{}]*"start"\s*:\s*\d+[^{}]*"end"\s*:\s*\d+[^{}]*\}/)
    ?? text.match(/\{[^{}]*"end"\s*:\s*\d+[^{}]*"start"\s*:\s*\d+[^{}]*\}/);
  if (pair) {
    try {
      const parsed = JSON.parse(pair[0]);
      if (typeof parsed.start === "number" && typeof parsed.end === "number") return parsed;
    } catch { /* fall through to end-only */ }
  }
  const single = text.match(/\{[^{}]*"end"\s*:\s*\d+[^{}]*\}/);
  if (single) {
    try {
      const parsed = JSON.parse(single[0]);
      if (typeof parsed.end === "number") return { start: undefined, end: parsed.end };
    } catch { /* fall through */ }
  }
  return null;
}

async function runOnce(target, model, rep) {
  const runId = `${condition}-${target.id}-${rep}`;
  const fixtureDir = buildFixture(target, runId);
  const sessionDir = join(HERE, "sessions", runId);
  rmSync(sessionDir, { recursive: true, force: true });
  const shift = target.gt[0] > target.insertAfter ? PAD_LINES : 0;
  const gt = [target.gt[0] + shift, target.gt[1] + shift];
  let prompt;
  let piArgs;
  if (condition === "start-known") {
    prompt = [
      `In the file ${target.file}, the item named \`${target.name}\` starts at line ${gt[0]} (found by grep).`,
      `Without using any tools, estimate the line number of its closing brace (end of the definition, 1-based).`,
      `Reply with ONLY JSON, no other text: {"end": <number>}`,
    ].join("\n");
    piArgs = [
      "-p", "--session-dir", sessionDir, "--session-id", runId,
      "--model", model, "--no-tools", "--no-skills", "--no-context-files", prompt,
    ];
  } else {
    prompt = [
      `In the file ${target.file}, find the item named \`${target.name}\`.`,
      `Use grep ONLY to locate it — do NOT use read, bash, or any other tool`,
      `that shows file contents. Based only on the grep results, estimate`,
      `the start and end line numbers (1-based, inclusive) of the function's`,
      `definition, including its closing brace.`,
      `Reply with ONLY JSON, no other text: {"start": <number>, "end": <number>}`,
    ].join("\n");
    piArgs = [
      "-p", "--session-dir", sessionDir, "--session-id", runId,
      "--model", model, "--tools", "grep", "--no-skills", "--no-context-files", prompt,
    ];
  }
  const pi = spawn(process.execPath, [piCli, ...piArgs], { cwd: fixtureDir, stdio: ["ignore", "pipe", "pipe"] });
  let stdout = "";
  pi.stdout.on("data", (d) => { stdout += d; });
  const exitCode = await new Promise((res) => pi.on("close", res));
  const sessionFile = existsSync(sessionDir)
    ? readdirSync(sessionDir).find((f) => f.endsWith(".jsonl"))
    : undefined;
  let finalText = "";
  let modelId = model;
  if (sessionFile) {
    for (const line of readFileSync(join(sessionDir, sessionFile), "utf8").trim().split("\n")) {
      const entry = JSON.parse(line);
      if (entry.type === "model_change") modelId = entry.modelId;
      if (entry.type === "message" && entry.message.role === "assistant") {
        for (const block of entry.message.content ?? []) {
          if (block.type === "text") finalText = block.text;
        }
      }
    }
  }
  const est = parseEstimate(finalText || stdout);
  const record = {
    condition,
    model: modelId,
    target: target.id,
    file: target.file,
    function: target.name,
    rep,
    gt,
    estimate: est ? (condition === "start-known" ? [gt[0], est.end] : [est.start, est.end]) : null,
    exitCode,
    parseOk: !!est,
    timestamp: new Date().toISOString(),
  };
  if (est) {
    record.leftErr = condition === "start-known" ? 0 : est.start - gt[0];
    record.rightErr = gt[1] - est.end;
    record.delta = Math.max(0, record.leftErr, record.rightErr);
    record.spanLen = gt[1] - gt[0] + 1;
    record.estSpanLen = record.estimate[1] - record.estimate[0] + 1;
  }
  writeFileSync(outPath, JSON.stringify(record) + "\n", { flag: "a" });
  console.log(`${target.id} rep${rep}: est=${record.estimate ? record.estimate.join("-") : "PARSE_FAIL"} gt=${gt.join("-")} delta=${record.delta ?? "-"}`);
  return record;
}

for (const target of targetSet) {
  for (let rep = 1; rep <= reps; rep++) {
    await runOnce(target, model, rep);
  }
}
console.log(`done: ${TARGETS.length * reps} runs -> ${outPath}`);
