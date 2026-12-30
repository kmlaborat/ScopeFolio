// Score one pi-scopefolio validation run from its session JSONL.
//
// Usage:
//   node experiments/score.mjs --arm <arm> --task <T1..T4> --rep <n>
//       --session-dir <dir> --fixture-dir <dir> [--out <path>]
//
// Metrics definitions: experiments/PROTOCOL.md. Session JSONL format:
// lines of JSON; assistant messages carry `content[]` blocks
// (toolCall / text) and `usage`; tool results are messages with
// role "toolResult" and `toolCallId` / `toolName` / `content[]`.

import { execFileSync } from "node:child_process";
import { readFileSync, readdirSync, statSync, writeFileSync, mkdirSync } from "node:fs";
import { dirname, join, resolve, basename } from "node:path";
import { fileURLToPath } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(HERE, "..");

const args = {};
for (let i = 2; i < process.argv.length; i += 2) {
  args[process.argv[i].replace(/^--/, "")] = process.argv[i + 1];
}
const { arm, task, rep } = args;
if (!arm || !task || !rep) {
  console.error("usage: score.mjs --arm <arm> --task <T1..T4> --rep <n> --session-dir <dir> --fixture-dir <dir> [--out <path>]");
  process.exit(2);
}
const sessionDir = resolve(args["session-dir"]);
const fixtureDir = resolve(args["fixture-dir"]);
const tasks = JSON.parse(readFileSync(join(HERE, "tasks.json"), "utf8"));
const spec = tasks[task];
// Padded fixtures shift ground-truth lines (see run.mjs); the runner
// records the effective gt in the fixture's .gt.json.
try {
  const effective = JSON.parse(readFileSync(join(fixtureDir, ".gt.json"), "utf8"));
  if (effective.file && typeof effective.line === "number") spec.gt = effective;
} catch { /* unpadded fixture: use tasks.json gt */ }
if (!spec) {
  console.error(`unknown task ${task}`);
  process.exit(2);
}

function lineCountOf(path) {
  const text = readFileSync(path, "utf8");
  if (text.length === 0) return 0;
  const nl = text.split("\n").length - 1;
  return nl + (text.endsWith("\n") ? 0 : 1);
}

// --- Load session -------------------------------------------------------
const sessionFiles = readdirSync(sessionDir)
  .filter((f) => f.endsWith(".jsonl"))
  .map((f) => join(sessionDir, f))
  .sort((a, b) => statSync(b).mtimeMs - statSync(a).mtimeMs);
if (sessionFiles.length === 0) {
  console.error(`no .jsonl session in ${sessionDir}`);
  process.exit(1);
}
const entries = readFileSync(sessionFiles[0], "utf8")
  .trim()
  .split("\n")
  .map((l) => JSON.parse(l));

let provider = null;
let modelId = null;
for (const e of entries) {
  if (e.type === "model_change") {
    provider = e.provider;
    modelId = e.modelId;
  }
}

const calls = []; // {name, arguments, toolCallId}
const results = new Map(); // toolCallId -> {text, isError, toolName}
let usageInput = 0;
let usageOutput = 0;
let turns = 0;
let finalText = "";

for (const e of entries) {
  if (e.type !== "message") continue;
  const m = e.message;
  if (m.role === "assistant") {
    turns++;
    if (m.usage) {
      usageInput += m.usage.input ?? 0;
      usageOutput += m.usage.output ?? 0;
    }
    for (const block of m.content ?? []) {
      if (block.type === "toolCall") calls.push({ name: block.name, arguments: block.arguments ?? {}, toolCallId: block.id });
      else if (block.type === "text") finalText = block.text;
    }
  } else if (m.role === "toolResult") {
    const text = (m.content ?? []).map((c) => (c.type === "text" ? c.text : "")).join("");
    results.set(m.toolCallId, { text, isError: !!m.isError, toolName: m.toolName });
  }
}

function fileArg(a) { return a.path ?? a.file; }
const resultOf = (call) => results.get(call.toolCallId) ?? { text: "", isError: false };
const EDIT_TOOLS = new Set(["replace", "replace_match", "insert", "copy", "move", "anchoredit_apply", "write"]);
const READ_TOOLS = new Set(["read", "scopefolio_read"]);

function resolveFixturePath(pathArg) {
  // Tool paths are relative to the fixture cwd, or absolute.
  return resolve(fixtureDir, pathArg);
}
function fileLineCount(pathArg) {
  try {
    return lineCountOf(resolveFixturePath(pathArg));
  } catch {
    return Number.NaN;
  }
}

// Range of a read-like call, as [start, end] (1-based, inclusive).
// `read`: offset (default 1) .. offset + limit - 1; a missing limit is
// assumed to cover offset .. offset + 399 (hashline row-cap heuristic).
// `scopefolio_read`: parsed from the tool result header `file:start-end`.
function readRange(call) {
  const a = call.arguments;
  if (call.name === "scopefolio_read") {
    const header = resultOf(call).text.split("\n")[0] ?? "";
    const m = header.match(/:(\d+)-(\d+)\s*$/);
    if (m) return [Number(m[1]), Number(m[2])];
    return null;
  }
  const start = typeof a.offset === "number" ? a.offset : 1;
  const limit = typeof a.limit === "number" ? a.limit : 400;
  return [start, start + limit - 1];
}
function readKey(call) {
  const a = call.arguments;
  if (call.name === "scopefolio_read") {
    return `scopefolio_read|${fileArg(a)}|${a.line}|${a.partition_lines ?? 400}|${a.offset_ratio ?? 0}`;
  }
  return `read|${fileArg(a)}|${a.offset ?? ""}|${a.limit ?? ""}`;
}
function isWholeFileRead(call) {
  if (call.name !== "read") return false;
  const a = call.arguments;
  if (typeof a.limit !== "number") return true; // unbounded read
  const n = fileLineCount(fileArg(a));
  return Number.isFinite(n) && n > 0 && a.limit >= 0.9 * n;
}

const readCalls = calls.filter((c) => READ_TOOLS.has(c.name));
const firstEditIndex = calls.findIndex((c) => EDIT_TOOLS.has(c.name));
const preEditReads = firstEditIndex === -1 ? readCalls : readCalls.filter((c) => calls.indexOf(c) < firstEditIndex);

const seenKeys = new Set();
let dupReads = 0;
for (const c of readCalls) {
  const key = readKey(c);
  if (seenKeys.has(key)) dupReads++;
  else seenKeys.add(key);
}

const readCoveredTarget = preEditReads.some((c) => {
  if (isWholeFileRead(c)) return false;
  const range = readRange(c);
  if (!range || !fileArg(c.arguments)) return false;
  return basename(resolveFixturePath(fileArg(c.arguments))) === basename(spec.gt.file)
    && range[0] <= spec.gt.line && spec.gt.line <= range[1];
});

const firstEdit = firstEditIndex === -1 ? null : calls[firstEditIndex];
// Hashline edit calls carry no path (anchor ownership resolves the file),
// so judge the hit post-hoc: did the ground-truth file change from its
// seeded-mutation state? (A correct fix restores the ROOT original, so
// comparing against ROOT would report "no change" exactly when the
// agent succeeded.)
let firstEditHit = false;
try {
  const pristine = readFileSync(join(ROOT, spec.gt.file), "utf8");
  const seeded = spec.mutate && spec.mutate.file === spec.gt.file
    ? pristine.replace(spec.mutate.from, spec.mutate.to)
    : pristine;
  firstEditHit = readFileSync(join(fixtureDir, spec.gt.file), "utf8") !== seeded;
} catch {
  firstEditHit = false;
}
const editErrors = calls
  .filter((c) => EDIT_TOOLS.has(c.name))
  .filter((c) => resultOf(c).isError).length;

let readChars = 0;
let grepChars = 0;
for (const c of calls) {
  const len = resultOf(c).text.length;
  if (READ_TOOLS.has(c.name)) readChars += len;
  else if (c.name === "grep") grepChars += len;
}

const scopefolioCalls = calls.filter((c) => c.name === "scopefolio_read").length;

// --- Completion --------------------------------------------------------
let completion = false;
let testOutput = "";
if (spec.testFilter) {
  try {
    execFileSync("cargo", ["test", "--quiet", spec.testFilter], { cwd: fixtureDir, stdio: "pipe", timeout: 300_000 });
    completion = true;
  } catch (error) {
    testOutput = String(error.stdout ?? "") + String(error.stderr ?? "");
  }
} else if (spec.answerMustContain) {
  completion = spec.answerMustContain.every((s) => finalText.includes(s));
}

const metrics = {
  arm,
  task,
  rep: Number(rep),
  provider,
  modelId,
  sessionFile: basename(sessionFiles[0]),
  turns,
  readCalls: readCalls.length,
  scopefolioCalls,
  grepCalls: calls.filter((c) => c.name === "grep").length,
  wholeFileReads: readCalls.filter(isWholeFileRead).length,
  dupReads,
  readCoveredTarget,
  firstEditHit,
  firstEditTool: firstEdit?.name ?? null,
  editErrors,
  readChars,
  grepChars,
  usageInput,
  usageOutput,
  completion,
  gt: spec.gt,
  fixtureDir,
  timestamp: new Date().toISOString(),
};
if (testOutput) metrics.testOutputTail = testOutput.slice(-2000);

const out = args.out ?? join(HERE, "results", `${arm}-${task}-rep${rep}.json`);
mkdirSync(dirname(out), { recursive: true });
writeFileSync(out, JSON.stringify(metrics, null, 2) + "\n");
console.log(JSON.stringify(metrics, null, 2));
