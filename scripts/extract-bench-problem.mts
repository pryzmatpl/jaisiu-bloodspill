/**
 * extract-bench-problem.mts — build a bloodspill-vs-TypeScript BENCH PROBLEM
 * from a real placed DEF.
 *
 * This is the missing input for JAISIU-5379 units 9-10: the repo holds
 * `packages/bloodspill/docs/real-dies/jane-street-tt.json`, which records
 * bloodspill's own modes on the tt_um_jane_street die, but it holds NO
 * blood-vs-TypeScript comparison for that die (the int8npu fixture does hold
 * one: `speedup: 36.9`).
 *
 * The measurement itself is the EXISTING harness: `bench.mjs` runs the same
 * problem JSON through photonip's `routeGrid` and through the bloodspill
 * binary, and reports routed/unrouted/wire/bends/vias/overflow/ms for both.
 * This driver only produces the INPUT: the real die's problem JSON, extracted
 * from a placed DEF + the PDK's stdcell LEF by
 * `packages/photonip/src/route/def-to-problem.ts`.
 *
 * It invents nothing: every terminal comes from a DEF PLACED coordinate and a
 * LEF pin RECT, via `defToRoutingProblem`.
 */
import fs from "node:fs";
import {
  defToRoutingProblem,
  parseDefForExtract,
  parseLefPins,
} from "../../photonip/src/route/def-to-problem.ts";

const args = process.argv.slice(2);
const opt = (name: string, dflt?: string) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 && args[i + 1] ? args[i + 1] : dflt;
};

const defPath = opt("def");
const lefPath = opt("lef");
const outPath = opt("out");
const gridUm = Number(opt("grid", "10"));
const maxNets = Number(opt("max-nets", "0"));

if (!defPath || !lefPath || !outPath) {
  console.error(
    "usage: extract-bench-problem.mts --def <placed.def> --lef <stdcell.lef> --out <problem.json> [--grid 10] [--max-nets N]",
  );
  process.exit(2);
}

const defText = fs.readFileSync(defPath, "utf8");
const lefText = fs.readFileSync(lefPath, "utf8");

const def = parseDefForExtract(defText);
const lef = parseLefPins(lefText);

console.error(
  `extract-bench-problem: DEF ${def.instances.length} instances, ${def.nets.length} nets; LEF ${lef.size} macros`,
);

const problem = defToRoutingProblem(def, lef, { gridUm, signalOnly: true, maxNets });
console.error(
  `extract-bench-problem: ${problem.netCount} nets, ${problem.terminalCount} terminals, ${problem.skippedNets} skipped; die ${JSON.stringify(problem.die)}`,
);

// The bench harness consumes the BLOOD problem shape (nets with terms), not
// photonip's terminal/layer shape. Convert, keeping the same numbers.
// The blood problem's coordinates are GRID STEPS as u32 (model.blood:61-66),
// and `die_x1`/`die_y1` are grid steps too — the working smoke fixture has
// grid_um 1.0 with die_x1 10 and terminal x 1. So the DEF's micrometre
// coordinates are divided by gridUm and rounded to an integer step.
const step = (um: number) => Math.round(um / gridUm);
const byNet = new Map<string, { id: number; x: number; y: number; layer: number }[]>();
const layerIndex = new Map(problem.layers.map((l, i) => [l.id, i]));
for (const t of problem.terminals) {
  const li = layerIndex.get(t.layerId);
  if (li === undefined) {
    continue;
  }
  const arr = byNet.get(t.net) ?? [];
  arr.push({ id: arr.length + 1, x: step(t.x), y: step(t.y), layer: li });
  byNet.set(t.net, arr);
}
const nets = [...byNet.entries()]
  .filter(([, terms]) => terms.length >= 2)
  .map(([name, terms]) => ({ name, kind: 0, terms }));

if (nets.length === 0) {
  console.error("extract-bench-problem: no routable nets (no terminal pairs) — refusing to write an empty problem");
  process.exit(1);
}

const out = {
  name: "bench-real-die",
  // MEASURED 2026-12-30: `grid_um` was written as 1.0 while the coordinates
  // are grid STEPS of `gridUm` MICROMETRES (the DEF's micrometres divided by
  // gridUm and rounded). The scale was therefore lost in the file, and
  // `verify-pin-reach.mjs` — which reads the pin rectangles in micrometres —
  // had no way to convert a route point back to micrometres. It divided by
  // 1000, which is the NANOMETRE convention of track mode, and so reported
  // a median gap of 1961 um and 100% of pins missed on a route whose real
  // median gap is ~3.6 um.
  //
  // `grid_um` now records the TRUE size of one grid step in micrometres, so
  // the verifier can convert. The blood problem's own convention is
  // grid_um 1.0 with die_x1 10 and terminal x 1 (model.blood) — that is the
  // smoke fixture's scale, and it stays valid; this file simply records the
  // scale it was actually written at.
  grid_um: gridUm,
  // The micrometre extent of the die, so a consumer never has to re-derive it.
  die_um_x1: problem.die.x1,
  die_um_y1: problem.die.y1,
  die_x1: step(problem.die.x1),
  die_y1: step(problem.die.y1),
  max_iter: 3,
  layers: problem.layers.map((l) => ({
    horizontal: l.direction === "horizontal",
    cost: 1,
    via_ok: l.viaAllowed !== false,
    track_step: 1,
  })),
  nets,
};
fs.writeFileSync(outPath, JSON.stringify(out));
console.error(
  `extract-bench-problem: wrote ${outPath} — ${nets.length} nets, ${problem.layers.length} layers, die ${Math.round(out.die_x1)}x${Math.round(out.die_y1)}`,
);
