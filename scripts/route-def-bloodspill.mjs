#!/usr/bin/env node
/**
 * Route a placed DEF with the Blood track router and write the routed DEF
 * back — the whole path, end to end, with the independent verifier on the
 * result.
 *
 * ## Why this exists
 *
 * The chip flow's detailed route (OpenROAD's `drt_run`) is the stage that
 * does not finish. On the Jane Street die it cycled for hours on one tile
 * and died with an empty log. Bloodspill routes the same netlist in
 * minutes — but only as a MEASUREMENT until it is written back into the
 * DEF the flow consumes.
 *
 * This script is that write-back, plus the proof that what was written is
 * legal on the PDK's own tracks:
 *
 *   1. parse the placed DEF + the PDK's LEF   (photonip's own readers)
 *   2. build the track-mode routing problem    (`defToTrackProblemJson`)
 *   3. run the Blood track router              (the native binary)
 *   4. turn the result into DEF statements     (`bloodTrackResultToDef`)
 *   5. splice them into the placed DEF         (`spliceRoutedIntoPlacedDef`)
 *   6. VERIFY the result independently         (`harness/verify-track.mjs`)
 *
 * Step 6 is not optional. A route that says "routed" is a claim; the
 * verifier is what makes it a measurement. It re-derives the track lattice
 * from the problem JSON — independently of the router — and checks track
 * legality, step legality, via legality, terminal reach and spacing.
 *
 * ## What it does NOT do
 *
 * It does not run the foundry's DRC, does not place filler, does not repair
 * antennae, and does not re-run placement. The DEF it writes is a ROUTED
 * DEF, not a signoff DEF.
 *
 * ## Usage
 *
 *   node scripts/route-def-bloodspill.mjs \
 *     --def <placed.def> --lef <stdcell.lef> --out <routed.def> \
 *     [--blood <binary>] [--max-iter N] [--decimation K] \
 *     [--problem <problem.json>] [--result <result.json>] \
 *     [--verify <verify.json>] [--skip-verify]
 *
 * `--via` may be repeated to name the via for a layer pair: `--via 0,1=via1_2`.
 * Without it the DEF statements carry a layer change with NO via statement
 * and the script says so in `missingVias` — a route that is not complete
 * metal.
 */
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";

import {
  parseDefForExtract,
  parseLefPins,
  defToTrackProblemJson,
} from "../../photonip/src/route/def-to-problem.ts";
import {
  bloodTrackResultToDef,
  spliceRoutedIntoPlacedDef,
} from "../../photonip/src/route/blood-result-to-def.ts";

function parseArgs(argv) {
  const out = {
    def: null,
    lef: null,
    out: null,
    blood: null,
    maxIter: 3,
    decimation: 1,
    problem: null,
    result: null,
    verify: null,
    skipVerify: false,
    vias: [],
  };
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    const next = () => {
      const v = argv[i + 1];
      i += 1;
      return v;
    };
    if (a === "--def") out.def = next();
    else if (a === "--lef") out.lef = next();
    else if (a === "--out") out.out = next();
    else if (a === "--blood") out.blood = next();
    else if (a === "--max-iter") out.maxIter = Number(next());
    else if (a === "--decimation") out.decimation = Number(next());
    else if (a === "--problem") out.problem = next();
    else if (a === "--result") out.result = next();
    else if (a === "--verify") out.verify = next();
    else if (a === "--skip-verify") out.skipVerify = true;
    else if (a === "--via") out.vias.push(next());
    else throw new Error(`unknown flag: ${a}`);
  }
  return out;
}

/** Find the bloodspill binary: the flag, then PATH, then the build dir. */
function resolveBlood(flag) {
  if (flag) return flag;
  const here = path.dirname(new URL(import.meta.url).pathname);
  const local = path.join(here, "..", "bloodspill");
  if (fs.existsSync(local)) return local;
  const which = spawnSync("sh", ["-c", "command -v bloodspill"], { encoding: "utf8" });
  if (which.status === 0 && which.stdout.trim()) return which.stdout.trim();
  throw new Error(
    "bloodspill binary not found — pass --blood <path> or build it with scripts/build-bloodspill.sh",
  );
}

/** `--via 0,1=via1_2` → the map the DEF writer wants. */
function parseVias(entries) {
  const map = new Map();
  for (const e of entries) {
    const m = /^(\d+)\s*,\s*(\d+)\s*=\s*(\S+)$/.exec(e);
    if (!m) throw new Error(`bad --via (want lower,upper=name): ${e}`);
    map.set(`${Number(m[1])},${Number(m[2])}`, m[3]);
  }
  return map;
}

const opts = parseArgs(process.argv.slice(2));
if (!opts.def || !opts.lef || !opts.out) {
  console.error(
    "usage: route-def-bloodspill.mjs --def <placed.def> --lef <stdcell.lef> --out <routed.def> " +
      "[--blood <bin>] [--max-iter N] [--decimation K] [--problem f] [--result f] [--verify f] [--via l,u=name]",
  );
  process.exit(2);
}

const text = fs.readFileSync(opts.def, "utf8");
const def = parseDefForExtract(text);
const masters = new Set(def.instances.map((i) => i.master));
const lef = parseLefPins(fs.readFileSync(opts.lef, "utf8"), masters);
const prob = defToTrackProblemJson(def, lef, {
  decimation: opts.decimation,
  maxIterations: opts.maxIter,
});
prob.max_iter = opts.maxIter;

const problemPath = opts.problem ?? path.join(path.dirname(opts.out), "bloodspill-problem.json");
fs.writeFileSync(problemPath, JSON.stringify(prob));

const binary = resolveBlood(opts.blood);
const run = spawnSync(binary, [problemPath], { maxBuffer: 1024 * 1024 * 512, encoding: "utf8" });
if (run.status !== 0) {
  console.error(`bloodspill exited ${run.status}: ${(run.stderr ?? "").slice(0, 2000)}`);
  process.exit(1);
}
const result = JSON.parse(run.stdout);
const resultPath = opts.result ?? path.join(path.dirname(opts.out), "bloodspill-result.json");
fs.writeFileSync(resultPath, JSON.stringify(result));

// The DEF writer needs a layer name per layer index. The problem carries
// the layer's ORIENTATION but not its NAME — the name lives in the DEF's
// layer map, and the router's layer order is the problem's layer order.
const layerNames = prob.layers.map((l, i) => l.name ?? `Layer${i}`);

const defResult = bloodTrackResultToDef(result, {
  layerNames,
  viaNames: parseVias(opts.vias),
});
const spliced = spliceRoutedIntoPlacedDef(text, defResult);
fs.writeFileSync(opts.out, spliced.text);

const summary = {
  schema_version: "bloodspill.route-summary/v1",
  design: def.design,
  nets: result.nets?.length ?? 0,
  routed: result.routed,
  unrouted: result.unrouted,
  overflow: result.overflow,
  iterations: result.iterations,
  runtime_ms: result.runtime_ms,
  defNetsSpliced: spliced.spliced,
  defNetsMissed: spliced.missed.length,
  missingVias: defResult.missingVias,
  skipped: defResult.skipped.length,
  wrote: opts.out,
};

if (!opts.skipVerify) {
  const verifyScript = path.join(
    path.dirname(new URL(import.meta.url).pathname),
    "..",
    "harness",
    "verify-track.mjs",
  );
  const vrun = spawnSync(
    "node",
    [verifyScript, problemPath, resultPath],
    { maxBuffer: 1024 * 1024 * 256, encoding: "utf8" },
  );
  let verify = null;
  try {
    verify = JSON.parse(vrun.stdout);
  } catch {
    verify = { error: (vrun.stderr ?? vrun.stdout ?? "").slice(0, 2000) };
  }
  summary.verify = verify;
  summary.verifyExitCode = vrun.status;
  if (opts.verify) {
    fs.writeFileSync(opts.verify, JSON.stringify(verify, null, 2));
  }
}

console.log(JSON.stringify(summary, null, 2));
