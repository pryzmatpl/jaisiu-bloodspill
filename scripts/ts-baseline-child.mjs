#!/usr/bin/env node
/**
 * The TypeScript router baseline, in a child process so the parent can put a
 * wall-clock bound on it (the TS router is synchronous and cannot be
 * interrupted in-process).
 *
 * Usage: node ts-baseline-child.mjs <def> <lef> <gridUm> <maxIter>
 * Prints one JSON line: {routed,unrouted,wire,bends,vias,overflow,iterations}.
 */
import fs from "node:fs";
const [defPath, lefPath, gridUmStr, maxIterStr] = process.argv.slice(2);
const { parseDefForExtract, parseLefPins, defToRoutingProblem } = await import(
  "../../../packages/photonip/src/route/def-to-problem.ts"
);
const { routeGrid } = await import("../../../packages/photonip/src/eda/layout/grid-router.ts");
const gridUm = Number(gridUmStr ?? 10);
const def = parseDefForExtract(fs.readFileSync(defPath, "utf8"));
const masters = new Set(def.instances.map((i) => i.master));
const lef = parseLefPins(fs.readFileSync(lefPath, "utf8"), masters);
const prob = defToRoutingProblem(def, lef, { gridUm });
const t0 = Date.now();
const r = routeGrid(prob.terminals, {
  gridUm,
  die: prob.die,
  layers: prob.layers,
  maxIterations: Number(maxIterStr ?? 3),
  historyPenaltyWeight: 1,
});
console.log(JSON.stringify({
  routed: r.routedCount,
  unrouted: r.unroutedCount,
  wire: r.totalWirelengthUm,
  bends: r.totalBends,
  vias: r.totalVias,
  overflow: r.congestionOverflowCells,
  iterations: r.iterations,
  ms: Date.now() - t0,
}));
