// Run one pi-scopefolio validation arm/task/rep and score it.
//
// Usage:
//   node experiments/run.mjs --arm <baseline|scopefolio> --task <T1..T4> --rep <n>
//       [--timeout-sec 240]
//
// Builds a fresh fixture (copy of src/, tests/, Cargo.toml, Cargo.lock
// plus the task's seeded mutation), runs `pi -p` with a recorded
// session, then invokes score.mjs. See experiments/PROTOCOL.md.

import { execFileSync, spawn } from "node:child_process";
import { cpSync, existsSync, readFileSync, rmSync, writeFileSync, mkdirSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(HERE, "..");

const args = {};
for (let i = 2; i < process.argv.length; i += 2) {
  args[process.argv[i].replace(/^--/, "")] = process.argv[i + 1];
}
const { arm, task, rep } = args;
if (!["baseline", "scopefolio"].includes(arm) || !task || !rep) {
  console.error("usage: run.mjs --arm <baseline|scopefolio> --task <T1..T4> --rep <n> [--timeout-sec 240]");
  process.exit(2);
}
const timeoutSec = Number(args["timeout-sec"] ?? 240);

const tasks = JSON.parse(readFileSync(join(HERE, "tasks.json"), "utf8"));
const spec = tasks[task];
if (!spec) {
  console.error(`unknown task ${task}`);
  process.exit(2);
}

const runId = `${arm}-${task}-rep${rep}`;
const fixtureDir = join(HERE, "fixtures", runId);
const sessionDir = join(HERE, "sessions", runId);

// --- Build fixture ------------------------------------------------------
rmSync(fixtureDir, { recursive: true, force: true });
rmSync(sessionDir, { recursive: true, force: true });
mkdirSync(fixtureDir, { recursive: true });
for (const entry of ["src", "tests", "Cargo.toml", "Cargo.lock"]) {
  cpSync(join(ROOT, entry), join(fixtureDir, entry), { recursive: true });
}
if (spec.mutate) {
  const target = join(fixtureDir, spec.mutate.file);
  const original = readFileSync(target, "utf8");
  const occurrences = original.split(spec.mutate.from).length - 1;
  if (occurrences !== 1) {
    console.error(`mutation target occurs ${occurrences} times in ${spec.mutate.file} (expected 1)`);
    process.exit(1);
  }
  writeFileSync(target, original.replace(spec.mutate.from, spec.mutate.to));
}
if (spec.pad) {
  // Pad the ground-truth file with inert generated functions so it has
  // several leaves (k >= 5) instead of being a single leaf. Without
  // padding, a <600-line file is one leaf and scopefolio_read returns
  // exactly what a whole-file read would. The bug (and every gt line
  // below the insertion point) shifts down by pad.lines.
  const target = join(fixtureDir, spec.mutate.file);
  const lines = readFileSync(target, "utf8").split("\n");
  const filler = ["// ── Generated filler (validation fixture padding; inert) ──"];
  for (let i = 0; i < spec.pad.lines - 1; i++) {
    filler.push(`pub fn __pad_${String(i).padStart(4, "0")}(x: i64) -> i64 { x.wrapping_add(${i % 7 + 1}) }`);
  }
  lines.splice(spec.pad.insertAfter, 0, ...filler);
  writeFileSync(target, lines.join("\n"));
  const effectiveGt = {
    file: spec.gt.file,
    line: spec.gt.line > spec.pad.insertAfter ? spec.gt.line + spec.pad.lines : spec.gt.line,
  };
  writeFileSync(join(fixtureDir, ".gt.json"), JSON.stringify(effectiveGt, null, 2) + "\n");
}
console.log(`fixture: ${fixtureDir}`);

// --- Run pi --------------------------------------------------------------
const baseTools = ["grep", "read", "replace", "replace_match", "insert", "undo_last_change"];
const tools = arm === "scopefolio" ? [...baseTools, "scopefolio_read"] : baseTools;
const piArgs = [
  "-p",
  "--session-dir", sessionDir,
  "--session-id", runId,
  "--tools", tools.join(","),
  "--no-context-files",
];
if (arm === "baseline") piArgs.push("--no-skills");
piArgs.push(spec.prompt);

console.log(`pi ${piArgs.join(" ")}`);
// Bypass the `pi` shim (a .cmd batch file on Windows, which Node
// cannot spawn directly): invoke the bundle CLI with the current node.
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
  console.error("pi bundle CLI not found in PATH (node_modules/@earendil-works/pi-coding-agent)");
  process.exit(1);
}
const pi = spawn(process.execPath, [piCli, ...piArgs], { cwd: fixtureDir, stdio: ["ignore", "inherit", "inherit"] });
const timer = setTimeout(() => {
  console.error(`pi timed out after ${timeoutSec}s — killing`);
  pi.kill("SIGKILL");
}, timeoutSec * 1000);
const exitCode = await new Promise((res) => pi.on("close", res));
clearTimeout(timer);
console.log(`pi exited with ${exitCode}`);

// --- Score ----------------------------------------------------------------
execFileSync("node", [
  join(HERE, "score.mjs"),
  "--arm", arm, "--task", task, "--rep", String(rep),
  "--session-dir", sessionDir, "--fixture-dir", fixtureDir,
], { stdio: "inherit" });
