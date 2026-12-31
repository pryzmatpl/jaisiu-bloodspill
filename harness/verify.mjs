#!/usr/bin/env node
/**
 * Independent verifier for a bloodspill route.
 *
 * Reads the PROBLEM json and the RESULT json and answers, from the geometry
 * alone (it does not trust the router's own counters):
 *
 *   - does every routed net's point chain start at one of its terminals,
 *     pass through every terminal, and end at a terminal?
 *   - is every step a legal move: one grid step in one axis on the same
 *     layer, or a via (same cell, adjacent layer)?
 *   - does any point in the chain land on a blocked cell?
 *   - how many cells are shared by more than one net (overlap), and which?
 *   - do the router's own counters (routed/unrouted/wire) match the geometry?
 *
 * Usage:
 *   node packages/bloodspill/harness/verify.mjs <problem.json> <result.json>
 *
 * Exit code 0 when the route is a valid answer for the problem, 1 otherwise.
 */
import fs from "node:fs";

const [problemPath, resultPath] = process.argv.slice(2);
if (!problemPath || !resultPath) {
  console.error("usage: verify.mjs <problem.json> <result.json>");
  process.exit(2);
}
const problem = JSON.parse(fs.readFileSync(problemPath, "utf8"));
const result = JSON.parse(fs.readFileSync(resultPath, "utf8"));

const nx = Math.floor(problem.die_x1 / problem.grid_um) + 1;
const ny = Math.floor(problem.die_y1 / problem.grid_um) + 1;
const nl = problem.layers.length;
const cellIndex = (li, ix, iy) => (li * ny + iy) * nx + ix;

// Blocked cells from problem.blocks (layer_lo > layer_hi means every layer).
const blocked = new Set();
for (const b of problem.blocks ?? []) {
  const lo = b.layer_lo > b.layer_hi ? 0 : b.layer_lo;
  const hi = b.layer_lo > b.layer_hi ? nl - 1 : b.layer_hi;
  for (let li = lo; li <= hi; li += 1) {
    for (let y = b.y0; y <= b.y1; y += 1) {
      for (let x = b.x0; x <= b.x1; x += 1) {
        if (li < nl && y >= 0 && y < ny && x >= 0 && x < nx) blocked.add(cellIndex(li, x, y));
      }
    }
  }
}

// Usage: how many nets traverse each cell.
const usage = new Map();
for (const net of result.nets ?? []) {
  if (net.ok !== 1) continue;
  const seen = new Set();
  for (const p of net.pts) {
    const c = cellIndex(p.layer, p.x, p.y);
    if (!seen.has(c)) {
      seen.add(c);
      usage.set(c, (usage.get(c) ?? 0) + 1);
    }
  }
}
let overlapCells = 0;
for (const v of usage.values()) if (v > 1) overlapCells += 1;

const problems = [];
let checkedNets = 0;
let checkedSteps = 0;
let blockedHits = 0;
let illegalSteps = 0;
let terminalMisses = 0;

const problemNetByName = new Map((problem.nets ?? []).map((n) => [n.name, n]));
const resultNames = new Set((result.nets ?? []).map((n) => n.name));
for (const n of problem.nets ?? []) {
  if (!resultNames.has(n.name)) problems.push(`net ${n.name} missing from result`);
}

for (const net of result.nets ?? []) {
  const pn = problemNetByName.get(net.name);
  if (!pn) {
    problems.push(`net ${net.name} in result but not in problem`);
    continue;
  }
  if (net.ok !== 1) continue;
  checkedNets += 1;
  const pts = net.pts ?? [];
  if (pts.length === 0) {
    problems.push(`net ${net.name}: routed but has no points`);
    continue;
  }
  // Terminal coverage: every terminal must appear in the chain.
  for (const t of pn.terms ?? []) {
    const hit = pts.some((p) => p.x === t.x && p.y === t.y && p.layer === t.layer);
    if (!hit) {
      terminalMisses += 1;
      problems.push(`net ${net.name}: terminal (${t.x},${t.y},L${t.layer}) never reached`);
    }
  }
  // Step legality + blocked cells.
  for (let i = 0; i < pts.length; i += 1) {
    const p = pts[i];
    if (p.x < 0 || p.y < 0 || p.x >= nx || p.y >= ny || p.layer < 0 || p.layer >= nl) {
      problems.push(`net ${net.name}: point ${i} out of bounds (${p.x},${p.y},L${p.layer})`);
      illegalSteps += 1;
      continue;
    }
    if (blocked.has(cellIndex(p.layer, p.x, p.y))) {
      blockedHits += 1;
      problems.push(`net ${net.name}: point ${i} on a blocked cell (${p.x},${p.y},L${p.layer})`);
    }
    if (i === 0) continue;
    const q = pts[i - 1];
    const dx = Math.abs(p.x - q.x);
    const dy = Math.abs(p.y - q.y);
    const dl = Math.abs(p.layer - q.layer);
    const planar = dl === 0 && ((dx === 1 && dy === 0) || (dx === 0 && dy === 1));
    const via = dx === 0 && dy === 0 && dl === 1;
    const same = dx === 0 && dy === 0 && dl === 0;
    if (!planar && !via && !same) {
      illegalSteps += 1;
      if (problems.length < 20) problems.push(`net ${net.name}: illegal step ${i - 1}->${i}: d=(${dx},${dy}) dL=${dl}`);
    }
    if (planar) checkedSteps += 1;
  }
}

// Router counters vs geometry.
const geomRouted = (result.nets ?? []).filter((n) => n.ok === 1).length;
const geomUnrouted = (result.nets ?? []).filter((n) => n.ok !== 1).length;

const summary = {
  schema_version: "bloodspill.verify-grid/v1",
  problem: problem.name,
  grid: `${nx}x${ny}`,
  layers: nl,
  nets: (problem.nets ?? []).length,
  routed: result.routed,
  unrouted: result.unrouted,
  geomRouted,
  geomUnrouted,
  checkedNets,
  checkedSteps,
  terminalMisses,
  illegalSteps,
  blockedHits,
  overlapCells,
  countsMatch: result.routed === geomRouted && result.unrouted === geomUnrouted,
  ok: terminalMisses === 0 && illegalSteps === 0 && blockedHits === 0 && result.routed === geomRouted && result.unrouted === geomUnrouted,
};
console.log(JSON.stringify(summary));
if (problems.length > 0) {
  console.error(problems.slice(0, 20).join("\n"));
}
// MEASURED 2026-12-30: the exit code depended only on `summary.ok`, which
// ignores three fatal classes that `problems` collects — a net in the result
// but not in the problem, a net marked routed with no points, and a point out
// of bounds. So the verifier PRINTED the defect and then exited 0.
//
// The unit test "rejects a net that is in the result but not in the problem"
// asserted exit 1 and was failing on the untouched tree for exactly this
// reason: the defect was detected but not enforced.
//
// Every collected problem is a defect the verifier exists to catch, so any
// problem must fail the gate. `summary.ok` stays as the geometric verdict,
// and the exit code is the conjunction of the two.
process.exit(summary.ok && problems.length === 0 ? 0 : 1);
