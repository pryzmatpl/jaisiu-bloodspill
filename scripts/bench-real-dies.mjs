#!/usr/bin/env node
/**
 * Real-die benchmark: route a placed DEF with the Blood router and the
 * TypeScript router, and write a comparison report.
 *
 * ## What it measures
 *
 * For each partition DEF named on the command line:
 *   - extract a routing problem from the placed DEF + the PDK's standard-cell
 *     LEF pin geometry (`src/route/def-to-problem.ts`);
 *   - route it with the Blood binary (via `toBloodProblem` + the same JSON
 *     the adapter sends);
 *   - route it with the TypeScript `routeGrid` (the baseline the adapter falls
 *     back to);
 *   - record routed/unrouted, wirelength, bends, vias, overflow, iterations
 *     and wall time for both.
 *
 * ## Usage
 *
 *   node packages/bloodspill/scripts/bench-real-dies.mjs \
 *     --def <placed.def> --lef <stdcell.lef> --blood <bloodspill-binary> \
 *     --grid 10 --max-iter 3 --out <report.json>
 *
 * This is a Node script that imports the compiled/tsx TypeScript modules
 * directly; run it through `tsx` (the repo root has it).
 */
import fs from "node:fs";

const args = process.argv.slice(2);
const opt = (name, dflt) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 && args[i + 1] ? args[i + 1] : dflt;
};

const defPath = opt("def");
const lefPath = opt("lef");
const bloodBin = opt("blood");
const gridUm = Number(opt("grid", "10"));
const maxIter = Number(opt("max-iter", "3"));
const outPath = opt("out", "/tmp/bench-real-die.json");
const tsTimeoutMs = Number(opt("ts-timeout-ms", "600000"));
const skipTs = args.includes("--skip-ts");
if (!defPath || !lefPath || !bloodBin) {
  console.error("usage: bench-real-dies.mjs --def <placed.def> --lef <stdcell.lef> --blood <bloodspill> [--grid 10] [--max-iter 3] [--out file]");
  process.exit(2);
}

const { parseDefForExtract, parseLefPins, defToRoutingProblem } = await import(
  "../../../packages/photonip/src/route/def-to-problem.ts"
);
const { toBloodProblem, routeGridBlood } = await import(
  "../../../packages/photonip/src/eda/layout/blood-router.ts"
);
const { routeGrid } = await import("../../../packages/photonip/src/eda/layout/grid-router.ts");

const def = parseDefForExtract(fs.readFileSync(defPath, "utf8"));
const masters = new Set(def.instances.map((i) => i.master));
const lef = parseLefPins(fs.readFileSync(lefPath, "utf8"), masters);
const prob = defToRoutingProblem(def, lef, { gridUm });
const options = {
  gridUm,
  die: prob.die,
  layers: prob.layers,
  maxIterations: maxIter,
  historyPenaltyWeight: 1,
};

console.log(JSON.stringify({
  stage: "extract",
  design: def.design,
  die: prob.die,
  instances: def.instances.length,
  defNets: def.nets.length,
  routedNets: prob.netCount,
  terminals: prob.terminalCount,
  skippedSingle: prob.skippedNets,
}));

const started = Date.now();
const bloodProblem = toBloodProblem(prob.terminals, options, def.design ?? "die");
const bloodTmp = `/tmp/blood-problem-${process.pid}.json`;
fs.writeFileSync(bloodTmp, JSON.stringify(bloodProblem));
const { spawnSync } = await import("node:child_process");
const bp = spawnSync(bloodBin, [bloodTmp], { encoding: "utf8", maxBuffer: 1024 * 1024 * 512 });
fs.unlinkSync(bloodTmp);
if (bp.status !== 0) {
  console.error(`bloodspill exited ${bp.status}: ${(bp.stderr ?? "").slice(0, 500)}`);
  process.exit(1);
}
const bloodOut = JSON.parse(bp.stdout.trim().split("\n").pop());
const bloodMs = Date.now() - started;

// The TS baseline is the slow half (45 s for 383 nets, ~45 min for 1844).
// Write the Blood result FIRST so a TS timeout cannot lose it.
let ts = null;
let tsMs = 0;
let tsSkipped = skipTs;
if (!skipTs) {
  const tsStarted = Date.now();
  // A hard wall: the TS router is synchronous, so a timeout can only be
  // enforced by a child process. Run it in a forked child with a kill.
  const { spawnSync } = await import("node:child_process");
  const child = spawnSync(
    process.execPath,
    ["--import", "tsx", new URL("./ts-baseline-child.mjs", import.meta.url).pathname, defPath, lefPath, String(gridUm), String(maxIter)],
    { encoding: "utf8", timeout: tsTimeoutMs, maxBuffer: 1024 * 1024 * 64 },
  );
  tsMs = Date.now() - tsStarted;
  if (child.status === 0 && child.stdout) {
    try {
      ts = JSON.parse(child.stdout.trim().split("\n").pop());
    } catch {
      ts = null;
    }
  }
  if (!ts) tsSkipped = true;
}

const report = {
  design: def.design,
  die: prob.die,
  gridUm,
  maxIterations: maxIter,
  instances: def.instances.length,
  defNets: def.nets.length,
  routedNets: prob.netCount,
  terminals: prob.terminalCount,
  skippedSinglePin: prob.skippedNets,
  blood: {
    routed: bloodOut.routed,
    unrouted: bloodOut.unrouted,
    // bloodspill reports wire in GRID STEPS; multiply by gridUm so the
    // number is comparable with the TS router's micrometres.
    wire: bloodOut.wire,
    wireUm: bloodOut.wire * gridUm,
    bends: bloodOut.bends,
    vias: bloodOut.vias,
    overflow: bloodOut.overflow,
    iterations: bloodOut.iterations,
    ms: bloodMs,
  },
  ts: ts
    ? {
        routed: ts.routed,
        unrouted: ts.unrouted,
        wire: ts.wire,
        wireUm: ts.wire,
        bends: ts.bends,
        vias: ts.vias,
        overflow: ts.overflow,
        iterations: ts.iterations,
        ms: tsMs,
      }
    : { skipped: true, reason: tsSkipped ? "skipped or timed out" : "failed", budgetMs: tsTimeoutMs },
  speedup: ts ? Number((tsMs / Math.max(1, bloodMs)).toFixed(1)) : null,
};
fs.writeFileSync(outPath, JSON.stringify(report, null, 2));
console.log(JSON.stringify(report));
