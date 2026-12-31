// Summarise probes/estimate-error/results.jsonl (see run.mjs).
// Usage: node probes/estimate-error/analyze.mjs [path]
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const path = process.argv[2] ?? fileURLToPath(new URL("./results.jsonl", import.meta.url));
const records = readFileSync(path, "utf8").trim().split("\n").map(JSON.parse);

function quantile(values, p) {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.ceil(p * sorted.length) - 1)];
}
function stats(rows, label) {
  const d = rows.map((r) => r.delta);
  const left = rows.map((r) => r.leftErr);
  const right = rows.map((r) => r.rightErr);
  const over = rows.map((r) => r.estSpanLen - r.spanLen);
  console.log(
    `${label} (n=${rows.length}): delta max=${Math.max(...d)} p50=${quantile(d, 0.5)} p90=${quantile(d, 0.9)} p95=${quantile(d, 0.95)} p99=${quantile(d, 0.99)} | leftErr max=${Math.max(...left)} | rightErr max=${Math.max(...right)} | mean span overestimate=${(over.reduce((s, x) => s + x, 0) / over.length).toFixed(1)} lines`,
  );
}
for (const condition of ["grep", "start-known"]) {
  for (const model of [...new Set(records.map((r) => r.model))]) {
    stats(records.filter((r) => r.condition === condition && r.model === model && r.parseOk), `${condition} / ${model}`);
  }
}
const pooled = records.filter((r) => r.condition === "start-known" && r.parseOk);
stats(pooled, "start-known pooled");
console.log("\nBuffer coverage (pooled start-known, t=400):");
for (const r of [0, 0.025, 0.05, 0.075, 0.1, 0.125, 0.15]) {
  const buffer = Math.floor(r * 400);
  const covered = pooled.filter((x) => x.delta <= buffer).length;
  console.log(`  r=${r} buffer=${buffer} -> ${covered}/${pooled.length} (${((covered / pooled.length) * 100).toFixed(0)}%)`);
}
console.log("\nBy target (start-known):");
for (const target of [...new Set(records.map((r) => r.target))]) {
  const rows = records.filter((r) => r.condition === "start-known" && r.target === target && r.parseOk);
  console.log(`  ${target}: deltas ${rows.map((r) => r.delta).join(",")} rightErr ${rows.map((r) => r.rightErr).join(",")}`);
}
console.log(`\nparse failures: ${records.filter((r) => !r.parseOk).length}/${records.length}`);
