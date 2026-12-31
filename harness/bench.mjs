// Head-to-head benchmark: photonip routeGrid vs bloodspill (Blood binary).
// Both routers consume the SAME JSON problem; see gen-problem.mjs.
//
// Usage:
//   node harness/bench.mjs <problem.json> <bloodspill-binary> [--json]
//
// Runs from inside the jaisiu repo so tsx resolves the .ts import.
import fs from "node:fs";
import { execFileSync } from "node:child_process";
import { routeGrid } from "../../photonip/src/eda/layout/grid-router.ts";

export function toPhotonip(p) {
  const layerIds = p.layers.map((_, i) => `L${i}`);
  const layers = p.layers.map((l, i) => ({
    id: layerIds[i],
    gds: { layer: i + 1, datatype: 0 },
    direction: l.horizontal ? "horizontal" : "vertical",
    widthUm: 1,
    spacingUm: 1,
    viaAllowed: l.via_ok,
  }));
  const terminals = [];
  for (const n of p.nets) {
    for (const t of n.terms) {
      terminals.push({ id: `${n.name}.${t.id}`, net: n.name, kind: "electrical", x: t.x, y: t.y, layerId: layerIds[t.layer] });
    }
  }
  return {
    terminals,
    options: {
      gridUm: 1,
      die: { x0: 0, y0: 0, x1: p.die_x1, y1: p.die_y1 },
      layers,
      maxIterations: p.max_iter,
      historyPenaltyWeight: 1,
    },
  };
}

export function runPhotonip(p) {
  const { terminals, options } = toPhotonip(p);
  return routeGrid(terminals, options);
}

export function runBloodspill(p, bin) {
  const tmp = `/tmp/bs-${process.pid}-${Date.now()}.json`;
  fs.writeFileSync(tmp, JSON.stringify(p));
  // MEASURED 2026-12-30: bloodspill prints the FULL per-net route — 2.77 MB
  // for the 13,044-net INT8 NPU problem — and execFileSync defaults to a 1 MB
  // maxBuffer. Without this the harness died with SIGTERM on the exact
  // problem the measurement record cites as its reproduction path. The result
  // is the LAST line of stdout, so the buffer only has to hold it.
  const out = execFileSync(bin, [tmp], { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
  fs.unlinkSync(tmp);
  return JSON.parse(out.trim().split("\n").pop());
}

if (process.argv[1] && process.argv[1].endsWith("bench.mjs")) {
  const [, , problemPath, bin] = process.argv;
  const p = JSON.parse(fs.readFileSync(problemPath, "utf8"));
  const a = runPhotonip(p);
  const b = runBloodspill(p, bin);
  console.log(JSON.stringify({
    problem: p.name,
    grid: `${Math.round(p.die_x1) + 1}x${Math.round(p.die_y1) + 1}`,
    nets: p.nets.length,
    layers: p.layers.length,
    photonip: { routed: a.routedCount, unrouted: a.unroutedCount, wire: a.totalWirelengthUm, bends: a.totalBends, vias: a.totalVias, overflow: a.congestionOverflowCells, iterations: a.iterations, ms: a.runtimeMs },
    bloodspill: { routed: b.routed, unrouted: b.unrouted, wire: b.wire, bends: b.bends, vias: b.vias, overflow: b.overflow, iterations: b.iterations, ms: b.runtime_ms },
  }));
}
