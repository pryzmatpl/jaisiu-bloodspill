#!/usr/bin/env node
/**
 * Independent verifier for a TRACK-MODE bloodspill route.
 *
 * ## Why this file exists
 *
 * `harness/verify.mjs` verifies the legacy uniform-grid router. Track mode
 * makes a different set of claims, and a verifier that only understood the
 * grid would let a track-mode route be judged by grid rules — which it
 * would fail, or worse, pass for the wrong reason.
 *
 * This verifier re-derives every claim from the PROBLEM JSON and the ROUTE
 * GEOMETRY. It never reads the router's own bookkeeping.
 *
 * ## What it checks
 *
 * For every point of every routed net:
 *
 *  1. **Track legality** — on a horizontal layer the point's Y is one of
 *     that layer's `tracks.y`; on a vertical layer the point's X is one of
 *     that layer's `tracks.x`.
 *  2. **Decimation** — the track is one the router was allowed to use
 *     (every `track_step`-th entry of the list).
 *  3. **Step legality** — a planar step moves along the layer's own axis
 *     only (a horizontal layer steps in X, a vertical layer in Y), and a
 *     via step changes only the layer, at the same (x, y).
 *  4. **Via legality** — a via between layers L and L+1 sits at an X that
 *     is a track of the VERTICAL layer of the pair and a Y that is a track
 *     of the HORIZONTAL layer of the pair.
 *  5. **Terminal reach** — every terminal of the net appears in its chain.
 *  6. **Spacing** — two wires on the same layer are never closer than
 *     `width + spacing` unless they share a track (that is congestion, and
 *     the negotiator's business, not a legality error).
 *  7. **Net coverage** — every net of the problem appears in the result,
 *     and every net of the result is a net of the problem. A net missing
 *     from the result is a net the summary must say is missing; a net in
 *     the result that is NOT in the problem is a phantom the result must
 *     not contain.
 *
 * The result is a verdict + the numbers behind it. Exit code 0 when the
 * route is legal, 1 otherwise.
 *
 * Usage:
 *   node packages/bloodspill/harness/verify-track.mjs <problem.json> <result.json>
 */
import fs from "node:fs";

const [problemPath, resultPath] = process.argv.slice(2);
if (!problemPath || !resultPath) {
  console.error("usage: verify-track.mjs <problem.json> <result.json>");
  process.exit(2);
}
const problem = JSON.parse(fs.readFileSync(problemPath, "utf8"));
const result = JSON.parse(fs.readFileSync(resultPath, "utf8"));

if (!problem.track_mode) {
  console.error("verify-track: the problem is not in track mode — use harness/verify.mjs");
  process.exit(2);
}

const layers = problem.layers ?? [];
const widths = problem.widths_nm ?? [];
const spacings = problem.spacings_nm ?? [];
const viaRules = problem.vias ?? [];

/** The track sets of a layer, after decimation, as fast lookup sets. */
function trackSet(layer) {
  const t = layer.tracks ?? {};
  const step = Math.max(1, layer.track_step ?? 1);
  const pick = (arr) => {
    const out = new Set();
    if (!Array.isArray(arr)) return out;
    for (let i = 0; i < arr.length; i += step) out.add(arr[i]);
    return out;
  };
  return { x: pick(t.x), y: pick(t.y), step };
}
const sets = layers.map(trackSet);

const problems = [];
let checkedNets = 0;
let checkedPoints = 0;
let trackViolations = 0;
let illegalSteps = 0;
let viaViolations = 0;
let terminalMisses = 0;
let spacingViolations = 0;
/** The snap distances (nm) of every terminal the route reached. */
const snapDistances = [];

/**
 * Snap a terminal to the nearest legal track, the way the router does.
 *
 * On a horizontal layer the wire runs in X, so the pin's Y is snapped to
 * the nearest Y TRACK of that layer and the X is a free event (snapped to
 * the nearest event coordinate). On a vertical layer it is the mirror.
 *
 * The global event coordinate lists are the union of the layers' track
 * lists plus the terminals' own coordinates — reconstructed here from the
 * problem JSON, independently of the router.
 */
const globalX = buildGlobal("x");
const globalY = buildGlobal("y");

/**
 * The GLOBAL EVENT list for one axis: the union of every layer's TRACK
 * list for that axis, sorted and de-duplicated.
 *
 * This matches the router exactly (`src/tracks.blood`, the lattice build:
 * it pushes every layer's `tracks.x` into `gx` and every `tracks.y` into
 * `gy`, then sorts+dedups). The terminals' own coordinates are NOT in the
 * event list — a terminal that is not on a track is snapped to the
 * nearest EVENT, which is why a pin at x=652268 snaps to x=652260 (the
 * nearest Metal1 X track).
 */
function buildGlobal(axis) {
  const set = new Set();
  for (const l of layers) {
    const arr = (l.tracks ?? {})[axis] ?? [];
    for (const v of arr) set.add(v);
  }
  return [...set].sort((a, b) => a - b);
}

function nearestIn(list, nm) {
  let best = null;
  let bestD = Infinity;
  for (const v of list) {
    const d = Math.abs(v - nm);
    if (d < bestD) {
      bestD = d;
      best = v;
    }
  }
  return best === null ? null : { v: best, d: bestD };
}

function snapFor(t) {
  const li = t.layer;
  if (li < 0 || li >= layers.length) return null;
  const s = sets[li];
  if (isHorizontal(li)) {
    // Y must be one of the layer's Y tracks; X is a free event.
    let bestY = null;
    let bestD = Infinity;
    for (const v of s.y) {
      const d = Math.abs(v - t.y);
      if (d < bestD) {
        bestD = d;
        bestY = v;
      }
    }
    if (bestY === null) return null;
    const bx = nearestIn(globalX, t.x);
    if (!bx) return null;
    return { x: bx.v, y: bestY, axis: "y", dist: bestD };
  }
  let bestX = null;
  let bestD = Infinity;
  for (const v of s.x) {
    const d = Math.abs(v - t.x);
    if (d < bestD) {
      bestD = d;
      bestX = v;
    }
  }
  if (bestX === null) return null;
  const by = nearestIn(globalY, t.y);
  if (!by) return null;
  return { x: bestX, y: by.v, axis: "x", dist: bestD };
}

/** Per layer, the occupied track positions (for the spacing check). */
const occupied = layers.map(() => ({ x: new Map(), y: new Map() }));

function isHorizontal(li) {
  return layers[li]?.horizontal === true;
}

/** Is (x,y) a legal via site for the pair (lo,hi)? */
function viaLegal(lo, hi, x, y) {
  const rule = viaRules.find((v) => (v.lower === lo && v.upper === hi) || (v.lower === hi && v.upper === lo));
  if (!rule) return false;
  const loSet = sets[lo];
  const hiSet = sets[hi];
  // the pair's VERTICAL layer provides X, the HORIZONTAL layer provides Y
  const vLi = isHorizontal(lo) ? hi : lo;
  const hLi = isHorizontal(lo) ? lo : hi;
  return sets[vLi].x.has(x) && sets[hLi].y.has(y);
}

const problemNets = new Map((problem.nets ?? []).map((n) => [n.name, n]));
const resultNetNames = new Set((result.nets ?? []).map((n) => n.name));

// MEASURED 2026-12-30: the track verifier checked NEITHER direction of net
// coverage. A result that carried a net the problem never asked for was
// PRINTED as a defect and then exited 0, and a problem net that was absent
// from the result entirely was not detected at all — a result with zero nets
// verified as "ok": true against a one-net problem.
//
// Both are fatal: the first is a phantom the router never routed, the second
// is a net the router never answered for. Both are counted, reported, and
// enforced in the exit code.
let unknownNets = 0;
let missingNets = 0;

for (const n of problem.nets ?? []) {
  if (!resultNetNames.has(n.name)) {
    missingNets += 1;
    problems.push(`net ${n.name} missing from result`);
  }
}

for (const net of result.nets ?? []) {
  const pn = problemNets.get(net.name);
  if (!pn) {
    unknownNets += 1;
    problems.push(`net ${net.name}: in the result but not in the problem`);
    continue;
  }
  if (net.ok !== 1) continue;
  checkedNets += 1;
  const pts = net.pts ?? [];
  if (pts.length === 0) {
    problems.push(`net ${net.name}: routed but has no points`);
    continue;
  }

  // 1 + 2: track legality and decimation
  for (let i = 0; i < pts.length; i += 1) {
    const p = pts[i];
    checkedPoints += 1;
    const li = p.layer;
    if (li < 0 || li >= layers.length) {
      problems.push(`net ${net.name}: point ${i} on an unknown layer ${li}`);
      illegalSteps += 1;
      continue;
    }
    const s = sets[li];
    const ok = isHorizontal(li) ? s.y.has(p.y) : s.x.has(p.x);
    if (!ok) {
      trackViolations += 1;
      if (problems.length < 20) {
        problems.push(
          `net ${net.name}: point ${i} (${p.x},${p.y}) on layer ${li} is NOT on a ${isHorizontal(li) ? "y" : "x"} track`,
        );
      }
      continue;
    }
    // occupancy for the spacing check
    const occ = occupied[li];
    if (isHorizontal(li)) occ.y.set(p.y, (occ.y.get(p.y) ?? 0) + 1);
    else occ.x.set(p.x, (occ.x.get(p.x) ?? 0) + 1);
  }

  // 3 + 4: step legality and via legality
  for (let i = 1; i < pts.length; i += 1) {
    const a = pts[i - 1];
    const c = pts[i];
    if (a.layer === c.layer) {
      // planar step: along the layer's own axis only
      const dx = c.x - a.x;
      const dy = c.y - a.y;
      const alongX = isHorizontal(c.layer);
      const legal = alongX ? dy === 0 && dx !== 0 : dx === 0 && dy !== 0;
      if (!legal) {
        illegalSteps += 1;
        if (problems.length < 20) {
          problems.push(
            `net ${net.name}: step ${i - 1}->${i} moves off-axis on layer ${c.layer} (d=(${dx},${dy}))`,
          );
        }
      }
    } else {
      // via: same (x,y), adjacent layers, and a legal site
      const dLi = Math.abs(c.layer - a.layer);
      if (dLi !== 1) {
        viaViolations += 1;
        if (problems.length < 20) problems.push(`net ${net.name}: step ${i - 1}->${i} jumps ${dLi} layers`);
      } else if (a.x !== c.x || a.y !== c.y) {
        viaViolations += 1;
        if (problems.length < 20) {
          problems.push(`net ${net.name}: via ${i - 1}->${i} moved (${a.x},${a.y})->(${c.x},${c.y})`);
        }
      } else if (!viaLegal(a.layer, c.layer, c.x, c.y)) {
        viaViolations += 1;
        if (problems.length < 20) {
          problems.push(`net ${net.name}: via at (${c.x},${c.y}) is not legal for layers ${a.layer}/${c.layer}`);
        }
      }
    }
  }

  // 5: every terminal reached.
  //
  // A terminal sits on a CELL PIN, which is not on a track centre. The
  // router's contract (src/tracks.blood, `snap_terminal`) is that the
  // terminal is SNAPPED to the nearest legal track. So the check is not
  // "the terminal's exact coordinate appears" — it is "the chain reaches
  // the terminal's snapped position, and the snap distance is reported".
  //
  // The snap distance is the honest cost of the model: it is how far the
  // route moves from the pin it was asked to reach.
  for (const t of pn.terms ?? []) {
    const snapped = snapFor(t);
    if (!snapped) {
      terminalMisses += 1;
      if (problems.length < 20) {
        problems.push(`net ${net.name}: terminal (${t.x},${t.y},L${t.layer}) has no legal track to snap to`);
      }
      continue;
    }
    // The snapped position is (snapped.x, snapped.y) on the terminal's layer.
    const hit = pts.some((p) => p.x === snapped.x && p.y === snapped.y && p.layer === t.layer);
    if (!hit) {
      terminalMisses += 1;
      if (problems.length < 20) {
        problems.push(
          `net ${net.name}: terminal (${t.x},${t.y},L${t.layer}) never reached (snapped to ${snapped.x},${snapped.y})`,
        );
      }
    } else {
      snapDistances.push(snapped.dist);
    }
  }
}

// 6: spacing — same layer, different track, closer than width + spacing.
// Checked on the coordinate lists: for each layer, two distinct x (vertical)
// or y (horizontal) track positions closer than w+s are a violation.
for (let li = 0; li < layers.length; li += 1) {
  const w = widths[li] ?? 0;
  const s = spacings[li] ?? 0;
  if (w === 0 || s === 0) continue;
  const minGap = w + s;
  for (const axis of ["x", "y"]) {
    const list = (layers[li].tracks ?? {})[axis] ?? [];
    const step = Math.max(1, layers[li].track_step ?? 1);
    const used = occupied[li][axis];
    const usedTracks = [...used.keys()].filter((t) => used.get(t) > 0);
    for (let i = 0; i < usedTracks.length; i += 1) {
      for (let j = i + 1; j < usedTracks.length; j += 1) {
        const gap = Math.abs(usedTracks[i] - usedTracks[j]);
        if (gap === 0) continue;
        if (gap < minGap) {
          spacingViolations += 1;
          if (problems.length < 20) {
            problems.push(
              `net-layer ${li}: two wires on ${axis} tracks ${usedTracks[i]} and ${usedTracks[j]} are ${gap} nm apart (< ${minGap} nm)`,
            );
          }
        }
      }
    }
    void list;
  }
}

const geomRouted = (result.nets ?? []).filter((n) => n.ok === 1).length;
const summary = {
  schema_version: "bloodspill.verify-track/v1",
  problem: problem.name,
  mode: result.mode ?? "track",
  layers: layers.length,
  nets: (problem.nets ?? []).length,
  routed: result.routed,
  unrouted: result.unrouted,
  geomRouted,
  checkedNets,
  checkedPoints,
  trackViolations,
  illegalSteps,
  viaViolations,
  terminalMisses,
  spacingViolations,
  // Net coverage, both directions. A non-zero count on either side is a
  // fatal defect: a phantom net, or a net the router never answered for.
  unknownNets,
  missingNets,
  countsMatch: result.routed === geomRouted && result.unrouted === (result.nets ?? []).length - geomRouted,
  // The snap distance is the model's honest cost: how far the route moved
  // from each pin it was asked to reach, because a pin is not on a track.
  snapNm: snapDistances.length
    ? {
        max: Math.max(...snapDistances),
        median: [...snapDistances].sort((a, b) => a - b)[Math.floor(snapDistances.length / 2)],
        count: snapDistances.length,
      }
    : null,
  ok:
    trackViolations === 0 &&
    illegalSteps === 0 &&
    viaViolations === 0 &&
    terminalMisses === 0 &&
    spacingViolations === 0 &&
    unknownNets === 0 &&
    missingNets === 0 &&
    result.routed === geomRouted,
};
console.log(JSON.stringify(summary));
if (problems.length > 0) console.error(problems.slice(0, 20).join("\n"));
// MEASURED 2026-12-30: the exit code depended only on `summary.ok`, so a
// net in the result but not in the problem was PRINTED as a defect and then
// exited 0. `verify.mjs` had the same defect and was fixed upstream in
// 2e37741e0; the track verifier was left behind.
//
// Every collected problem is a defect the verifier exists to catch, so any
// problem must fail the gate. `summary.ok` stays as the geometric verdict,
// and the exit code is the conjunction of the two.
process.exit(summary.ok && problems.length === 0 ? 0 : 1);
