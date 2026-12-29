#!/usr/bin/env node
/**
 * Build the PIN RECTANGLES for every routed net, from the DEF + the LEF.
 *
 * The track router routes on tracks; a pin is a shape. To say whether the
 * route physically touches the pin, the pin's rectangle is needed — not
 * just its centre. This script produces that, in DEF coordinates (µm),
 * for every net with at least two instance pins.
 *
 * The rotation is the same one `pinCentreUm` applies, extended from the
 * centre point to the whole rectangle:
 *
 *   N  — as is
 *   S  — rotate 180°:      (x, y) -> (W - x, H - y)
 *   E  — rotate 90° CCW:   (x, y) -> (H - y, x)
 *   W  — rotate 90° CW:    (x, y) -> (y, W - x)
 *   F* — mirrored first (y -> H - y), then the base rotation
 *
 * Usage:
 *   node packages/bloodspill/scripts/pin-rects.mjs <def> <lef> <out.json>
 */
import fs from "node:fs";
import {
  parseDefForExtract,
  parseLefPins,
  defToTrackProblemJson,
} from "../../photonip/src/route/def-to-problem.ts";

const [defPath, lefPath, outPath] = process.argv.slice(2);
if (!defPath || !lefPath || !outPath) {
  console.error("usage: pin-rects.mjs <def> <lef> <out.json>");
  process.exit(2);
}
const def = parseDefForExtract(fs.readFileSync(defPath, "utf8"));
const masters = new Set(def.instances.map((i) => i.master));
const lef = parseLefPins(fs.readFileSync(lefPath, "utf8"), masters);

// The layer list, so the rects carry the SAME layer indices the router
// used. The order comes from the problem builder, so the two agree.
const prob = defToTrackProblemJson(def, lef, { decimation: 1, maxIterations: 1 });
const layerNames = ["Metal1", "Metal2", "Metal3", "Metal4", "TopMetal1"].filter(
  (n) => prob.layers.some((l) => l.horizontal !== undefined) && prob.layers.length > 0,
).slice(0, prob.layers.length);
const layerIndex = new Map(layerNames.map((n, i) => [n, i]));

const instByName = new Map(def.instances.map((i) => [i.name, i]));

/** Rotate a rect (in macro-local µm) by the instance orientation. */
function orientRect(rect, inst, macro) {
  const o = inst.orient.toUpperCase();
  const mirrored = o.startsWith("F");
  const base = mirrored ? o.slice(1) : o;
  const cx = (rect.x0 + rect.x1) / 2;
  const cy = (rect.y0 + rect.y1) / 2;
  const hw = Math.abs(rect.x1 - rect.x0) / 2;
  const hh = Math.abs(rect.y1 - rect.y0) / 2;
  // half-extents after the rotation
  let hx = hw;
  let hy = hh;
  if (base === "E" || base === "W") {
    const t = hx;
    hx = hy;
    hy = t;
  }
  let x = cx;
  let y = cy;
  if (mirrored) y = macro.heightUm - y;
  if (base === "S") {
    x = macro.widthUm - x;
    y = macro.heightUm - y;
  } else if (base === "E") {
    const nx = macro.heightUm - y;
    const ny = x;
    x = nx;
    y = ny;
  } else if (base === "W") {
    const nx = y;
    const ny = macro.widthUm - x;
    x = nx;
    y = ny;
  }
  return {
    x0: inst.xUm + x - hx,
    y0: inst.yUm + y - hy,
    x1: inst.xUm + x + hx,
    y1: inst.yUm + y + hy,
  };
}

const byNet = {};
let rectCount = 0;
for (const net of def.nets) {
  if (net.use === "POWER" || net.use === "GROUND") continue;
  const out = [];
  for (const conn of net.connections) {
    if (conn.instance === "PIN") continue;
    const inst = instByName.get(conn.instance);
    if (!inst) continue;
    const macro = lef.get(inst.master);
    if (!macro) continue;
    const rects = macro.pins.get(conn.pin);
    if (!rects || rects.length === 0) continue;
    // The first rect on a ROUTING layer is the one the router targets.
    const rect =
      rects.find((r) => layerIndex.has(r.layer)) ?? rects[0];
    const li = layerIndex.get(rect.layer);
    if (li === undefined) continue;
    const r = orientRect(rect, inst, macro);
    out.push({ layer: li, layerName: rect.layer, ...r });
    if (out.length >= 2) break;
  }
  if (out.length >= 2) {
    byNet[net.name] = out;
    rectCount += out.length;
  }
}

fs.writeFileSync(outPath, JSON.stringify({ layerNames, byNet }));
console.log(
  JSON.stringify({
    nets: Object.keys(byNet).length,
    rects: rectCount,
    layerNames,
    wrote: outPath,
  }),
);
