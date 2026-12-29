#!/usr/bin/env node
/**
 * Extract the TRACK-MODE routing problem for tt_um_jane_street from the
 * run's own DEF, then run the Blood track router on it.
 *
 * Usage:
 *   node scripts/track-problem.mjs <def> <lef> <out.json> [decimation]
 */
import fs from "node:fs";
import {
  parseDefForExtract,
  parseLefPins,
  defToTrackProblemJson,
} from "../../photonip/src/route/def-to-problem.ts";

const args = process.argv.slice(2);
const defPath = args[0];
const lefPath = args[1];
const outPath = args[2];
const decimation = args[3] ? Number(args[3]) : 1;
if (!defPath || !lefPath || !outPath) {
  console.error("usage: track-problem.mjs <def> <lef> <out.json> [decimation]");
  process.exit(2);
}
const text = fs.readFileSync(defPath, "utf8");
const def = parseDefForExtract(text);
const masters = new Set(def.instances.map((i) => i.master));
const lef = parseLefPins(fs.readFileSync(lefPath, "utf8"), masters);
const prob = defToTrackProblemJson(def, lef, { decimation, maxIterations: 1 });
fs.writeFileSync(outPath, JSON.stringify(prob));
const withTerms = prob.nets.filter((n) => n.terms.length >= 2).length;
console.log(JSON.stringify({
  design: def.design,
  tracks: Object.keys(def.tracks).length,
  layers: prob.layers.map((l) => ({
    horizontal: l.horizontal,
    x: l.tracks.x.length,
    y: l.tracks.y.length,
  })),
  nets: prob.nets.length,
  netsWithTerms: withTerms,
  die: [prob.die_x1, prob.die_y1],
  wrote: outPath,
}, null, 2));
