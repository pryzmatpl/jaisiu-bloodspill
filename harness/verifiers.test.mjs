/**
 * The verifier negative controls — the suite that proves the verifiers can
 * FAIL.
 *
 * Run with:  node --test packages/bloodspill/harness/verifiers.test.mjs
 *
 * ## Why this file exists
 *
 * `harness/verify.mjs`, `harness/verify-track.mjs` and
 * `harness/verify-pin-reach.mjs` are the only components in this package
 * allowed to say "this route is legal" or "this route reaches the pin".
 * A verifier that never rejects anything proves nothing: a suite that
 * only ever feeds it good routes would stay green while the verifier
 * checked nothing at all.
 *
 * So for EACH verifier this suite pins:
 *
 *   - a POSITIVE control — a route the verifier must ACCEPT (exit 0); and
 *   - the NEGATIVE controls of the IR's T-2 — mutations the verifier must
 *     REJECT (exit 1), with the exit code asserted, not the prose.
 *
 * ## What is NOT claimed here
 *
 * These controls prove the VERIFIER rejects a broken route. They say
 * nothing about routing quality, and nothing about foundry DRC: no
 * foundry DRC deck has ever run on a bloodspill route, and a track-legal
 * route is not a DRC-clean route.
 *
 * ## The fixtures are synthetic
 *
 * Every problem/result here is built in-process from a small hand-written
 * grid. No foundry PDK, no real die's DEF, no LEF, no credential. That is
 * what lets this suite run on a public CI runner (IR T-5).
 */
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));

/** Run a verifier and return {status, stdout, stderr}. */
function runVerifier(script, args) {
  const run = spawnSync("node", [path.join(here, script), ...args], {
    encoding: "utf8",
    maxBuffer: 1024 * 1024 * 64,
  });
  return {
    status: run.status,
    stdout: run.stdout ?? "",
    stderr: run.stderr ?? "",
  };
}

/** Write JSON into a temp dir and return its path. */
function tmpJson(name, doc) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "bloodspill-verifier-"));
  const file = path.join(dir, name);
  fs.writeFileSync(file, JSON.stringify(doc));
  return file;
}

/** Parse the verifier's JSON summary from stdout. */
function summary(stdout) {
  return JSON.parse(stdout);
}

// ---------------------------------------------------------------------------
// The grid-mode fixture: one layer, one net, a 5x5 die.
//
// Terminals are at (1,1) and (3,1) — one grid step apart, so a legal route
// is exactly two points with a single unit step between them.
// ---------------------------------------------------------------------------

/** A grid-mode problem: 1 layer, 1 net, terminals (1,1) and (3,1). */
function gridProblem() {
  return {
    name: "verifier-control",
    grid_um: 1.0,
    die_x1: 5.0,
    die_y1: 5.0,
    max_iter: 1,
    layers: [{ horizontal: true, cost: 1, via_ok: true, track_step: 1 }],
    nets: [
      {
        name: "n1",
        kind: 0,
        terms: [
          { id: 0, x: 1, y: 1, layer: 0 },
          { id: 1, x: 3, y: 1, layer: 0 },
        ],
      },
    ],
  };
}

/** A grid-mode result. `pts` is the route; `routed`/`unrouted` are counters. */
function gridResult(pts, overrides = {}) {
  return {
    name: "verifier-control",
    mode: "grid",
    routed: 1,
    unrouted: 0,
    overflow: 0,
    iterations: 1,
    wire: pts.length,
    nets: [{ name: "n1", ok: 1, pts }],
    ...overrides,
  };
}

/** The legal route for `gridProblem()`: (1,1) -> (2,1) -> (3,1). */
const LEGAL_GRID_PTS = [
  { x: 1, y: 1, layer: 0 },
  { x: 2, y: 1, layer: 0 },
  { x: 3, y: 1, layer: 0 },
];

// ---------------------------------------------------------------------------
// The track-mode fixture: two layers, real track lists, one via rule.
//
// Layer 0 is HORIZONTAL (it runs in X, so its Y must be a Y track).
// Layer 1 is VERTICAL  (it runs in Y, so its X must be an X track).
//
// The track lists are in NANOMETRES and every coordinate in the problem is
// in nanometres too. Tracks are 1000 nm apart, so a "step" along a track is
// 1000 nm — the track verifier only requires the step to be ALONG the
// layer's own axis, not to be one grid unit.
// ---------------------------------------------------------------------------

/** A track-mode problem: 2 layers, 1 net, terminals on layer 0 and layer 1. */
function trackProblem() {
  return {
    name: "verifier-track-control",
    grid_um: 0.01,
    die_x1: 10.0,
    die_y1: 10.0,
    max_iter: 1,
    track_mode: true,
    layers: [
      {
        name: "Metal1",
        horizontal: true,
        cost: 1,
        via_ok: true,
        track_step: 1,
        tracks: { x: [0, 1000, 2000, 3000, 4000, 5000], y: [0, 1000, 2000, 3000, 4000, 5000] },
      },
      {
        name: "Metal2",
        horizontal: false,
        cost: 1,
        via_ok: true,
        track_step: 1,
        tracks: { x: [0, 1000, 2000, 3000, 4000, 5000], y: [0, 1000, 2000, 3000, 4000, 5000] },
      },
    ],
    vias: [{ lower: 0, upper: 1, cut_nm: 190, enclosure_nm: 50, halo: 1 }],
    widths_nm: [160, 160],
    spacings_nm: [160, 160],
    nets: [
      {
        name: "n1",
        kind: 0,
        terms: [
          { id: 0, x: 1000, y: 1000, layer: 0 },
          { id: 1, x: 3000, y: 1000, layer: 1 },
        ],
      },
    ],
  };
}

/**
 * The legal track route for `trackProblem()`.
 *
 * Terminal 0 snaps to (1000, 1000) on layer 0 (it is already on tracks).
 * Terminal 1 snaps to (3000, 1000) on layer 1: layer 1 is vertical, so its
 * X must be an X track (3000 is) and its Y is a free event snapped to the
 * nearest global Y track (1000 is).
 *
 * The route: run along layer 0 (horizontal → X moves) to x=3000, via up to
 * layer 1 at (3000, 1000), and stop there.
 *
 * The via is legal because the pair's VERTICAL layer is layer 1 (it provides
 * X=3000) and the HORIZONTAL layer is layer 0 (it provides Y=1000).
 */
const LEGAL_TRACK_PTS = [
  { x: 1000, y: 1000, layer: 0 },
  { x: 2000, y: 1000, layer: 0 },
  { x: 3000, y: 1000, layer: 0 },
  { x: 3000, y: 1000, layer: 1 },
];

function trackResult(pts, overrides = {}) {
  return {
    name: "verifier-track-control",
    mode: "track",
    routed: 1,
    unrouted: 0,
    overflow: 0,
    iterations: 1,
    wire: pts.length,
    nets: [{ name: "n1", ok: 1, pts }],
    ...overrides,
  };
}

// ===========================================================================
// verify.mjs — the GRID verifier
// ===========================================================================

void describe("verify.mjs — the grid verifier", () => {
  void it("accepts a legal route (positive control)", () => {
    const p = tmpJson("problem.json", gridProblem());
    const r = tmpJson("result.json", gridResult(LEGAL_GRID_PTS));
    const out = runVerifier("verify.mjs", [p, r]);
    assert.equal(out.status, 0, `expected exit 0, got ${out.status}: ${out.stderr}`);
    const s = summary(out.stdout);
    assert.equal(s.ok, true);
    assert.equal(s.terminalMisses, 0);
    assert.equal(s.illegalSteps, 0);
    assert.equal(s.blockedHits, 0);
    assert.equal(s.countsMatch, true);
    assert.equal(s.geomRouted, 1);
  });

  void it("rejects a route that misses a terminal", () => {
    // The chain reaches (2,1) but never (3,1).
    const p = tmpJson("problem.json", gridProblem());
    const r = tmpJson("result.json", gridResult([{ x: 1, y: 1, layer: 0 }, { x: 2, y: 1, layer: 0 }]));
    const out = runVerifier("verify.mjs", [p, r]);
    assert.equal(out.status, 1);
    assert.equal(summary(out.stdout).terminalMisses, 1);
  });

  void it("rejects a route with an illegal multi-cell step", () => {
    // (1,1) -> (3,1): a 2-cell jump, which the router never emits.
    const p = tmpJson("problem.json", gridProblem());
    const r = tmpJson("result.json", gridResult([{ x: 1, y: 1, layer: 0 }, { x: 3, y: 1, layer: 0 }]));
    const out = runVerifier("verify.mjs", [p, r]);
    assert.equal(out.status, 1);
    const s = summary(out.stdout);
    assert.equal(s.illegalSteps, 1);
    // Both terminals ARE reached (the chain visits (1,1) and (3,1)); the
    // defect is the step, not the terminal coverage.
    assert.equal(s.terminalMisses, 0);
  });

  void it("rejects a diagonal step", () => {
    const p = tmpJson("problem.json", gridProblem());
    const r = tmpJson("result.json", gridResult([{ x: 1, y: 1, layer: 0 }, { x: 2, y: 2, layer: 0 }]));
    const out = runVerifier("verify.mjs", [p, r]);
    assert.equal(out.status, 1);
    assert.equal(summary(out.stdout).illegalSteps, 1);
  });

  void it("rejects a point on a blocked cell", () => {
    const problem = gridProblem();
    // Block the cell (2,1) on layer 0.
    problem.blocks = [{ x0: 2, y0: 1, x1: 2, y1: 1, layer_lo: 0, layer_hi: 0 }];
    const p = tmpJson("problem.json", problem);
    const r = tmpJson("result.json", gridResult(LEGAL_GRID_PTS));
    const out = runVerifier("verify.mjs", [p, r]);
    assert.equal(out.status, 1);
    const s = summary(out.stdout);
    assert.equal(s.blockedHits, 1);
    assert.equal(s.ok, false);
  });

  void it("rejects a route that claims more routed nets than the geometry shows", () => {
    // T-4: the router's own counter says 2, the geometry shows 1.
    const p = tmpJson("problem.json", gridProblem());
    const r = tmpJson("result.json", gridResult(LEGAL_GRID_PTS, { routed: 2 }));
    const out = runVerifier("verify.mjs", [p, r]);
    assert.equal(out.status, 1);
    const s = summary(out.stdout);
    assert.equal(s.countsMatch, false);
    assert.equal(s.routed, 2);
    assert.equal(s.geomRouted, 1);
  });

  void it("rejects a route whose unrouted counter disagrees with the geometry", () => {
    const p = tmpJson("problem.json", gridProblem());
    const r = tmpJson("result.json", gridResult(LEGAL_GRID_PTS, { unrouted: 5 }));
    const out = runVerifier("verify.mjs", [p, r]);
    assert.equal(out.status, 1);
    assert.equal(summary(out.stdout).countsMatch, false);
  });

  void it("rejects a result that is missing a problem net", () => {
    const p = tmpJson("problem.json", gridProblem());
    const r = tmpJson("result.json", { ...gridResult(LEGAL_GRID_PTS), nets: [] });
    const out = runVerifier("verify.mjs", [p, r]);
    assert.equal(out.status, 1);
    assert.match(out.stderr, /missing from result/);
  });

  void it("rejects a net that is in the result but not in the problem", () => {
    const p = tmpJson("problem.json", gridProblem());
    // The ghost net is added BESIDE the real net, so the real net is still
    // covered and the only defect is the phantom name.
    const r = tmpJson("result.json", {
      ...gridResult(LEGAL_GRID_PTS),
      nets: [
        { name: "n1", ok: 1, pts: LEGAL_GRID_PTS },
        { name: "ghost", ok: 1, pts: LEGAL_GRID_PTS },
      ],
      routed: 2,
    });
    const out = runVerifier("verify.mjs", [p, r]);
    assert.equal(out.status, 1);
    assert.match(out.stderr, /not in problem/);
  });

  void it("rejects a point that is out of bounds", () => {
    const p = tmpJson("problem.json", gridProblem());
    const r = tmpJson("result.json", gridResult([{ x: 1, y: 1, layer: 0 }, { x: 2, y: 1, layer: 0 }, { x: 3, y: 1, layer: 0 }, { x: 99, y: 1, layer: 0 }]));
    const out = runVerifier("verify.mjs", [p, r]);
    assert.equal(out.status, 1);
    assert.match(out.stderr, /out of bounds/);
  });
});

// ===========================================================================
// verify-track.mjs — the TRACK verifier
// ===========================================================================

void describe("verify-track.mjs — the track verifier", () => {
  void it("accepts a legal track route (positive control)", () => {
    const p = tmpJson("problem.json", trackProblem());
    const r = tmpJson("result.json", trackResult(LEGAL_TRACK_PTS));
    const out = runVerifier("verify-track.mjs", [p, r]);
    assert.equal(out.status, 0, `expected exit 0, got ${out.status}: ${out.stderr}`);
    const s = summary(out.stdout);
    assert.equal(s.ok, true);
    assert.equal(s.trackViolations, 0);
    assert.equal(s.illegalSteps, 0);
    assert.equal(s.viaViolations, 0);
    assert.equal(s.terminalMisses, 0);
    assert.equal(s.countsMatch, true);
  });

  void it("rejects a point that is off-track", () => {
    // y=1500 is not a Y track of the horizontal layer 0.
    const p = tmpJson("problem.json", trackProblem());
    const r = tmpJson("result.json", trackResult([
      { x: 1000, y: 1500, layer: 0 },
      { x: 2000, y: 1500, layer: 0 },
      { x: 3000, y: 1500, layer: 0 },
      { x: 3000, y: 1500, layer: 1 },
    ]));
    const out = runVerifier("verify-track.mjs", [p, r]);
    assert.equal(out.status, 1);
    const s = summary(out.stdout);
    assert.ok(s.trackViolations > 0, "expected a track violation");
    assert.equal(s.ok, false);
  });

  void it("rejects a route that misses a terminal's snapped position", () => {
    // The chain stops at x=2000; terminal 1 snaps to (3000, 1000) on layer 1.
    const p = tmpJson("problem.json", trackProblem());
    const r = tmpJson("result.json", trackResult([
      { x: 1000, y: 1000, layer: 0 },
      { x: 2000, y: 1000, layer: 0 },
    ]));
    const out = runVerifier("verify-track.mjs", [p, r]);
    assert.equal(out.status, 1);
    const s = summary(out.stdout);
    assert.equal(s.terminalMisses, 1);
  });

  void it("rejects a via at an illegal site", () => {
    // The via sits at (2500, 1000): 2500 is not an X track of layer 1.
    const p = tmpJson("problem.json", trackProblem());
    const r = tmpJson("result.json", trackResult([
      { x: 1000, y: 1000, layer: 0 },
      { x: 2500, y: 1000, layer: 0 },
      { x: 2500, y: 1000, layer: 1 },
    ]));
    const out = runVerifier("verify-track.mjs", [p, r]);
    assert.equal(out.status, 1);
    const s = summary(out.stdout);
    assert.ok(s.viaViolations > 0, "expected a via violation");
  });

  void it("rejects a via that jumps more than one layer", () => {
    const problem = trackProblem();
    // Add a third layer so the jump has somewhere to land, but no via rule
    // joins layer 0 to layer 2.
    problem.layers.push({
      name: "Metal3",
      horizontal: true,
      cost: 1,
      via_ok: true,
      track_step: 1,
      tracks: { x: [0, 1000, 2000, 3000, 4000, 5000], y: [0, 1000, 2000, 3000, 4000, 5000] },
    });
    problem.widths_nm.push(160);
    problem.spacings_nm.push(160);
    const p = tmpJson("problem.json", problem);
    const r = tmpJson("result.json", trackResult([
      { x: 1000, y: 1000, layer: 0 },
      { x: 3000, y: 1000, layer: 0 },
      { x: 3000, y: 1000, layer: 2 },
    ]));
    const out = runVerifier("verify-track.mjs", [p, r]);
    assert.equal(out.status, 1);
    const s = summary(out.stdout);
    assert.ok(s.viaViolations > 0, "expected a via violation for the 2-layer jump");
    assert.match(out.stderr, /jumps 2 layers/);
  });

  void it("rejects a step that moves off the layer's own axis", () => {
    // On the horizontal layer 0 the wire must run in X; this step moves in Y.
    const p = tmpJson("problem.json", trackProblem());
    const r = tmpJson("result.json", trackResult([
      { x: 1000, y: 1000, layer: 0 },
      { x: 1000, y: 2000, layer: 0 },
      { x: 3000, y: 2000, layer: 0 },
      { x: 3000, y: 2000, layer: 1 },
    ]));
    const out = runVerifier("verify-track.mjs", [p, r]);
    assert.equal(out.status, 1);
    const s = summary(out.stdout);
    assert.ok(s.illegalSteps > 0, "expected an off-axis step violation");
  });

  void it("rejects a decimated track that the router was not allowed to use", () => {
    // track_step 2 keeps every second track: 0, 2000, 4000. x=1000 is then
    // NOT a legal track.
    const problem = trackProblem();
    problem.layers[0].track_step = 2;
    problem.layers[1].track_step = 2;
    const p = tmpJson("problem.json", problem);
    const r = tmpJson("result.json", trackResult(LEGAL_TRACK_PTS));
    const out = runVerifier("verify-track.mjs", [p, r]);
    assert.equal(out.status, 1);
    assert.ok(summary(out.stdout).trackViolations > 0);
  });

  void it("rejects a result that claims more routed nets than the geometry shows", () => {
    const p = tmpJson("problem.json", trackProblem());
    const r = tmpJson("result.json", trackResult(LEGAL_TRACK_PTS, { routed: 2 }));
    const out = runVerifier("verify-track.mjs", [p, r]);
    assert.equal(out.status, 1);

    const s = summary(out.stdout);
    assert.equal(s.countsMatch, false);
    assert.equal(s.geomRouted, 1);
  });

  void it("refuses to verify a grid-mode problem with the track verifier", () => {
    // The track verifier must not judge a grid route by track rules.
    const p = tmpJson("problem.json", gridProblem());
    const r = tmpJson("result.json", gridResult(LEGAL_GRID_PTS));
    const out = runVerifier("verify-track.mjs", [p, r]);
    assert.equal(out.status, 2);
    assert.match(out.stderr, /not in track mode/);
  });

  it("rejects a net that is in the result but not in the problem", () => {
    // MEASURED 2026-12-30: the track verifier PRINTED this defect and then
    // exited 0, because its exit code read `summary.ok` alone. The grid
    // verifier had the same defect and was fixed in 2e37741e0.
    const p = tmpJson("problem.json", trackProblem());
    // The phantom net sits BESIDE the real one, so the real net is still
    // covered and the only defect is the phantom name.
    const r = tmpJson("result.json", {
      ...trackResult(LEGAL_TRACK_PTS),
      nets: [
        { name: "n1", ok: 1, pts: LEGAL_TRACK_PTS },
        { name: "ghost", ok: 1, pts: LEGAL_TRACK_PTS },
      ],
      routed: 2,
    });
    const out = runVerifier("verify-track.mjs", [p, r]);
    assert.equal(out.status, 1, `expected exit 1, got ${out.status}: ${out.stderr}`);
    assert.match(out.stderr, /not in the problem/);
    const s = summary(out.stdout);
    assert.equal(s.unknownNets, 1);
    assert.equal(s.missingNets, 0);
    assert.equal(s.ok, false);
  });

  it("rejects a result that is missing a problem net", () => {
    // MEASURED 2026-12-30: the track verifier did not check this direction
    // at all — a result with ZERO nets verified as "ok": true against a
    // one-net problem.
    const p = tmpJson("problem.json", trackProblem());
    const r = tmpJson("result.json", { ...trackResult(LEGAL_TRACK_PTS), nets: [], routed: 0 });
    const out = runVerifier("verify-track.mjs", [p, r]);
    assert.equal(out.status, 1, `expected exit 1, got ${out.status}: ${out.stderr}`);
    assert.match(out.stderr, /missing from result/);
    const s = summary(out.stdout);
    assert.equal(s.missingNets, 1);
    assert.equal(s.unknownNets, 0);
    assert.equal(s.ok, false);
  });
});

// ===========================================================================
// verify-pin-reach.mjs — the PIN-REACH verifier
//
// The pin rectangles live in a separate file (the LEF and the DEF are not
// in the problem JSON). Coordinates there are in MICRONS; the route's are in
// NANOMETRES, and the verifier divides the route by 1000.
//
// `widths_nm` is per layer: a 160 nm wire is 0.16 um wide, so the band
// around its centre-line reaches 0.08 um each way.
// ===========================================================================

/** The pin rectangles for the track fixture: one pin per terminal. */
function trackPinRects() {
  return {
    layerNames: ["Metal1", "Metal2"],
    byNet: {
      // Terminal 0's pin on layer 0: a 0.2 um square centred on (1.0, 1.0).
      // The wire's centre-line runs along y=1.0 and its band is
      // 1.0 +/- 0.08 um, so it overlaps the 0.9..1.1 square.
      n1: [
        { layer: 0, layerName: "Metal1", x0: 0.9, y0: 0.9, x1: 1.1, y1: 1.1 },
        // Terminal 1's pin on layer 1: centred on (3.0, 1.0).
        { layer: 1, layerName: "Metal2", x0: 2.9, y0: 0.9, x1: 3.1, y1: 1.1 },
      ],
    },
  };
}

void describe("verify-pin-reach.mjs — the pin-reach verifier", () => {
  void it("accepts a route that touches both pins (positive control)", () => {
    const p = tmpJson("problem.json", trackProblem());
    const r = tmpJson("result.json", trackResult(LEGAL_TRACK_PTS));
    const rects = tmpJson("rects.json", trackPinRects());
    const out = runVerifier("verify-pin-reach.mjs", [p, r, rects]);
    assert.equal(out.status, 0, `expected exit 0, got ${out.status}: ${out.stderr}`);
    const s = summary(out.stdout);
    assert.equal(s.ok, true);
    assert.equal(s.missed, 0);
    assert.equal(s.checkedPins, 2);
    assert.equal(s.touched, 2);
  });

  void it("rejects a route whose wire misses the pin rectangle", () => {
    // The route runs along y=2.0 instead of y=1.0, so it passes 1.0 um
    // above the pin: the 0.16 um wire cannot touch a 0.2 um square.
    const p = tmpJson("problem.json", trackProblem());
    const r = tmpJson("result.json", trackResult([
      { x: 1000, y: 2000, layer: 0 },
      { x: 2000, y: 2000, layer: 0 },
      { x: 3000, y: 2000, layer: 0 },
      { x: 3000, y: 2000, layer: 1 },
    ]));
    const rects = tmpJson("rects.json", trackPinRects());
    const out = runVerifier("verify-pin-reach.mjs", [p, r, rects]);
    assert.equal(out.status, 1);
    const s = summary(out.stdout);
    assert.equal(s.missed, 2);
    assert.equal(s.touched, 0);
    assert.ok(s.gapUm.max > 0.8, `expected a real gap, got ${s.gapUm.max}`);
  });

  void it("rejects a route that stops short of the pin", () => {
    // The chain ends at x=2000, so the far pin (at x=3.0 um) is missed.
    // The pin-reach verifier only inspects the chain's END segments, so the
    // chain start (which is on pin 1) still counts as touched — the miss
    // is the far pin alone.
    const p = tmpJson("problem.json", trackProblem());
    const r = tmpJson("result.json", trackResult([
      { x: 1000, y: 1000, layer: 0 },
      { x: 2000, y: 1000, layer: 0 },
    ]));
    const rects = tmpJson("rects.json", trackPinRects());
    const out = runVerifier("verify-pin-reach.mjs", [p, r, rects]);
    assert.equal(out.status, 1);
    const s = summary(out.stdout);
    assert.equal(s.touched, 1);
    assert.equal(s.missed, 1);
    assert.equal(s.ok, false);
  });

  void it("rejects a route whose chain starts and ends on a via away from both pins", () => {
    // Both end segments are vias (layer changes): the metal at each end is
    // a zero-length point, at y=2000 instead of the pins at y=1000.
    const p = tmpJson("problem.json", trackProblem());
    const r = tmpJson("result.json", trackResult([
      { x: 1000, y: 2000, layer: 1 },
      { x: 2000, y: 2000, layer: 1 },
      { x: 3000, y: 2000, layer: 0 },
    ]));
    const rects = tmpJson("rects.json", trackPinRects());
    const out = runVerifier("verify-pin-reach.mjs", [p, r, rects]);
    assert.equal(out.status, 1);
    assert.equal(summary(out.stdout).missed, 2);
  });

  void it("reports the gap rather than hiding it", () => {
    // The honest number: how far the wire is from the pin it missed.
    const p = tmpJson("problem.json", trackProblem());
    const r = tmpJson("result.json", trackResult([
      { x: 1000, y: 2000, layer: 0 },
      { x: 3000, y: 2000, layer: 0 },
      { x: 3000, y: 2000, layer: 1 },
    ]));
    const rects = tmpJson("rects.json", trackPinRects());
    const out = runVerifier("verify-pin-reach.mjs", [p, r, rects]);
    assert.equal(out.status, 1);
    const s = summary(out.stdout);
    assert.equal(s.samples.length, 2);
    assert.ok(s.samples.every((x) => typeof x.gapUm === "number"));
    assert.ok(s.missRate > 0.9);
  });

  // -------------------------------------------------------------------------
  // Grid mode WITHOUT a known band width.
  //
  // JAISIU-5385 unit 4: the grid-mode problem carries no `widths_nm` (the
  // stdcell LEF has no LAYER WIDTH; the widths live in the tech LEF, which
  // is not on this host). The bands are therefore zero-width, so NO
  // centre-line can overlap a pin and `missed` counts every pin.
  //
  // The verdict must therefore be made on the DISTANCE — is the wire within
  // one grid step of the pin? — not on coverage. A gate that fails every
  // route for a missing datum is noise, not fail-closed.
  // -------------------------------------------------------------------------

  /** Grid-mode pin rectangles: one pin per terminal, in MICRONS. */
  function gridPinRects() {
    return {
      layerNames: ["Metal1"],
      byNet: {
        n1: [
          // Terminal 0 is at grid (1,1) = (1.0, 1.0) um; terminal 1 at
          // (3.0, 1.0) um. The rects are the same cells.
          { layer: 0, layerName: "Metal1", x0: 1.0, y0: 1.0, x1: 2.0, y1: 2.0 },
          { layer: 0, layerName: "Metal1", x0: 3.0, y0: 1.0, x1: 4.0, y1: 2.0 },
        ],
      },
    };
  }

  void it("passes a grid route whose wire reaches the pin cell, when the band width is unknown", () => {
    // Grid mode is decided by the PROBLEM: it must carry `die_um_x1` and
    // `grid_um` (the micrometre size of one step) — the extractor writes
    // those, and its coordinates are step indices.
    const problem = gridProblem();
    problem.die_um_x1 = problem.die_x1;
    problem.die_um_y1 = problem.die_y1;
    const p = tmpJson("problem.json", problem);
    const r = tmpJson("result.json", gridResult(LEGAL_GRID_PTS));
    const rects = tmpJson("rects.json", gridPinRects());
    const out = runVerifier("verify-pin-reach.mjs", [p, r, rects]);
    const s = summary(out.stdout);
    // The grid problem carries no widths, so the band is zero-width and no
    // pin is "touched" — but the wire IS within one grid step.
    assert.equal(s.mode, "grid");
    assert.equal(s.bandWidthKnown, false);
    assert.equal(s.touched, 0);
    assert.equal(s.ok, true, `expected ok, got ${JSON.stringify(s)}`);
    assert.equal(s.verdictBasis, "distance-within-one-grid-step");
    assert.equal(out.status, 0);
  });

  void it("fails a grid route whose wire is more than one grid step from the pin", () => {
    // The route runs along y=4 instead of y=1: THREE grid steps away
    // (the pin cell spans y 1..2, so the gap is 2 um = two steps). A
    // route exactly one step away still reaches the cell and passes —
    // the boundary case is covered by the previous test.
    const problem = gridProblem();
    problem.die_um_x1 = problem.die_x1;
    problem.die_um_y1 = problem.die_y1;
    const p = tmpJson("problem.json", problem);
    const r = tmpJson("result.json", gridResult([
      { x: 1, y: 4, layer: 0 },
      { x: 2, y: 4, layer: 0 },
      { x: 3, y: 4, layer: 0 },
    ]));
    const rects = tmpJson("rects.json", gridPinRects());
    const out = runVerifier("verify-pin-reach.mjs", [p, r, rects]);
    const s = summary(out.stdout);
    assert.equal(s.ok, false, `expected not-ok, got ${JSON.stringify(s)}`);
    assert.equal(s.centreLineGapUm.withinOneGridStep, 0);
    assert.equal(out.status, 1);
  });

  void it("keeps the track-mode verdict on coverage when the band width IS known", () => {
    // The track fixture carries widths_nm, so the question is coverage and
    // the verdict basis must say so.
    const p = tmpJson("problem.json", trackProblem());
    const r = tmpJson("result.json", trackResult(LEGAL_TRACK_PTS));
    const rects = tmpJson("rects.json", trackPinRects());
    const out = runVerifier("verify-pin-reach.mjs", [p, r, rects]);
    const s = summary(out.stdout);
    assert.equal(s.bandWidthKnown, true);
    assert.equal(s.verdictBasis, "coverage");
    assert.equal(s.ok, true);
  });
});
