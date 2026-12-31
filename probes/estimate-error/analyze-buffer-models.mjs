// Compare buffer models on the existing start-known data
// (results.jsonl + results-widened.jsonl). No new runs.
//
//   A: file-length proportional  B = floor(r * t)          (t = 400)
//   B: span-length proportional  B = floor(f * estSpanLen)
//   C: independent left/right    B_left, B_right          (see note)
//
// A run is "covered" when both endpoints of the ground truth fall
// inside the buffered estimate: delta_left <= B_left and
// delta_right <= B_right, where delta_left = max(0, a - s) and
// delta_right = max(0, e - b). For A and B the buffers are
// symmetric, so coverage is simply delta <= B.
//
// Returned lines = clamp(estSpanLen + B_left + B_right, n) with
// n = original file line count + 1600 (padding). Models are
// compared on coverage vs mean returned lines.

import { readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(HERE, "..", "..");

const files = ["results.jsonl", "results-widened.jsonl"];
const records = files.flatMap((f) => {
  try {
    return readFileSync(join(HERE, f), "utf8").trim().split("\n").map(JSON.parse);
  } catch {
    return [];
  }
}).filter((r) => r.condition === "start-known" && r.parseOk);

const T = 400;
function fileLines(file) {
  const text = readFileSync(join(ROOT, file), "utf8");
  return text.split("\n").length - 1 + (text.endsWith("\n") ? 0 : 1) + 1600;
}
const nByFile = new Map();
for (const r of records) {
  if (!nByFile.has(r.file)) nByFile.set(r.file, fileLines(r.file));
}

function evaluate(label, bufferFn) {
  // bufferFn(record) -> [B_left, B_right]
  let covered = 0;
  let totalLines = 0;
  for (const r of records) {
    const [bl, br] = bufferFn(r);
    const leftNeed = Math.max(0, r.leftErr);
    const rightNeed = Math.max(0, r.rightErr);
    if (leftNeed <= bl && rightNeed <= br) covered++;
    const n = nByFile.get(r.file);
    const returned = Math.min(n, r.estSpanLen + bl + br);
    totalLines += returned;
  }
  console.log(
    `${label.padEnd(28)} coverage ${covered}/${records.length} (${((covered / records.length) * 100).toFixed(0)}%)  mean returned lines ${Math.round(totalLines / records.length)}`,
  );
  return covered;
}

console.log(`start-known runs: ${records.length} (models: ${[...new Set(records.map((r) => r.model))].join(", ")})`);
console.log("\nModel A — file-length proportional, B = floor(r * t), t=400:");
for (const r of [0, 0.025, 0.05, 0.075, 0.1, 0.125]) {
  evaluate(`  r=${r} (B=${Math.floor(r * T)})`, () => [Math.floor(r * T), Math.floor(r * T)]);
}
console.log("\nModel B — span-length proportional, B = floor(f * estSpanLen):");
for (const f of [0, 0.1, 0.2, 0.25, 0.33, 0.5]) {
  evaluate(`  f=${f}`, (rec) => {
    const b = Math.floor(f * rec.estSpanLen);
    return [b, b];
  });
}
console.log("\nModel C — independent left/right (floor(rL*t), floor(rR*t)):");
for (const [rl, rr] of [[0, 0.025], [0, 0.05], [0, 0.075], [0.05, 0.05], [0.025, 0.05]]) {
  evaluate(`  rL=${rl}, rR=${rr}`, () => [Math.floor(rl * T), Math.floor(rr * T)]);
}

console.log("\nLength-dependence of undershoot (delta > 0 only):");
for (const r of records.filter((r) => r.delta > 0)) {
  console.log(`  ${r.model} ${r.target} spanLen=${r.spanLen} estSpanLen=${r.estSpanLen} delta=${r.delta} rightErr=${r.rightErr}`);
}
console.log("\nLeft undershoot (delta_left > 0) anywhere in start-known data:", records.filter((r) => Math.max(0, r.leftErr) > 0).length);
