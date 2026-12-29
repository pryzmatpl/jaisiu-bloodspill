#!/usr/bin/env node
/**
 * Independent PIN-REACH verifier for a TRACK-MODE bloodspill route.
 *
 * ## Why this file exists
 *
 * `harness/verify-track.mjs` checks that the route reaches each terminal's
 * SNAPPED position — the nearest legal track. That is the router's
 * contract, and it is a correct contract for the router.
 *
 * It is NOT the same claim as "the wire physically touches the pin". A pin
 * is a RECTANGLE in the stdcell LEF. The router snaps the pin's CENTRE to
 * the nearest track, so the wire's centre-line can sit off the pin shape.
 * Whether the wire still overlaps the pin depends on the wire's WIDTH:
 * a 160 nm wire whose centre is 70 nm from the pin's edge still overlaps
 * it by 10 nm; a wire whose centre is 200 nm away does not.
 *
 * So this verifier answers the physical question directly, from the
 * problem JSON and the route geometry, and never from the router's own
 * bookkeeping:
 *
 *   1. For every routed net and every one of its terminals, find the
 *      terminal's PIN RECTANGLE (rebuilt from the LEF, the placement and
 *      the orientation — the same rotation `pinCentreUm` applies).
 *   2. Find the route's WIRE SEGMENT on that terminal's layer.
 *   3. Compute the segment/rectangle OVERLAP with the layer's metal WIDTH
 *      taken into account: the wire is a band of `width` around its
 *      centre-line.
 *   4. Report: how many terminals are physically touched, how many are
 *      missed, and by how much (the gap the wire would need to grow by).
 *
 * A miss here is not necessarily a router bug — it is a REPORTED fact
 * about how far the track-snapped route is from the shape it must touch.
 * The number decides whether the track route can be written back as metal.
 *
 * Usage:
 *   node packages/bloodspill/harness/verify-pin-reach.mjs <problem.json> <result.json> <pin-rects.json>
 *
 * The third file is produced by `scripts/pin-rects.mjs`; it carries the
 * pin rectangles, because the LEF and the DEF are not in the problem JSON.
 */
import fs from "node:fs";

const [problemPath, resultPath, rectsPath] = process.argv.slice(2);
if (!problemPath || !resultPath || !rectsPath) {
  console.error("usage: verify-pin-reach.mjs <problem.json> <result.json> <pin-rects.json>");
  process.exit(2);
}
const problem = JSON.parse(fs.readFileSync(problemPath, "utf8"));
const result = JSON.parse(fs.readFileSync(resultPath, "utf8"));
const rectsDoc = JSON.parse(fs.readFileSync(rectsPath, "utf8"));

/** layer index -> metal width in nm, from the problem. */
const widthNm = problem.widths_nm ?? [];
/** layer index -> the layer's name, so the rects can be matched. */
const layerNames = rectsDoc.layerNames ?? [];

/**
 * The overlap of a wire band and an axis-aligned rect.
 *
 * The wire is a band of `width` centred on the segment's centre-line; the
 * segment runs along one axis. Returns the overlap area (0 = no touch).
 */
function bandRectOverlap(seg, rect, width) {
  const half = width / 2;
  // The wire's band, in the axis it runs along.
  const wx0 = Math.min(seg.x0, seg.x1) - half;
  const wx1 = Math.max(seg.x0, seg.x1) + half;
  const wy0 = Math.min(seg.y0, seg.y1) - half;
  const wy1 = Math.max(seg.y0, seg.y1) + half;
  const ox = Math.min(wx1, rect.x1) - Math.max(wx0, rect.x0);
  if (ox <= 0) return { area: 0, gap: 0 };
  const oy = Math.min(wy1, rect.y1) - Math.max(wy0, rect.y0);
  if (oy <= 0) return { area: 0, gap: 0 };
  return { area: ox * oy, gap: 0 };
}

/** The distance between two axis-aligned rects (0 when they overlap). */
function rectGap(a, b) {
  const dx = Math.max(a.x0 - b.x1, b.x0 - a.x1, 0);
  const dy = Math.max(a.y0 - b.y1, b.y0 - a.y1, 0);
  return Math.hypot(dx, dy);
}

let checked = 0;
let touched = 0;
let missed = 0;
const gaps = [];
const samples = [];

for (const net of result.nets) {
  if (net.ok !== 1) continue;
  const pinRects = rectsDoc.byNet[net.name];
  if (!pinRects) continue;
  const pts = net.pts ?? [];

  // The wire segments: consecutive points on the same layer are one
  // segment; a layer change is a via, not a segment.
  //
  // Every POINT also counts as a zero-length segment: a terminal whose
  // first move is a via has no wire on its own layer, but the via's metal
  // pad lands there and touches the pin just the same. Without this the
  // verifier reports a miss for a connection that is physically made.
  const segments = [];
  for (let i = 1; i < pts.length; i += 1) {
    const a = pts[i - 1];
    const b = pts[i];
    if (a.layer !== b.layer) continue;
    segments.push({
      layer: a.layer,
      x0: a.x / 1000,
      y0: a.y / 1000,
      x1: b.x / 1000,
      y1: b.y / 1000,
    });
  }

  // The chain runs from terminal 0's snapped position to terminal 1's. The
  // wire AT a terminal is the first/last segment of the chain, and the
  // terminal's own point.
  //
  // Only the ENDPOINTS are checked. Counting every point on the layer
  // would let a route that merely PASSES OVER the pin score a touch,
  // which is not a connection.
  const endSegs = [];
  if (pts.length >= 2) {
    for (const [a, b] of [
      [pts[0], pts[1]],
      [pts[pts.length - 2], pts[pts.length - 1]],
    ]) {
      if (a.layer === b.layer) {
        endSegs.push({
          layer: a.layer,
          x0: a.x / 1000,
          y0: a.y / 1000,
          x1: b.x / 1000,
          y1: b.y / 1000,
        });
      } else {
        // The chain starts with a via: the point itself is the metal.
        endSegs.push({
          layer: a.layer,
          x0: a.x / 1000,
          y0: a.y / 1000,
          x1: a.x / 1000,
          y1: a.y / 1000,
        });
        endSegs.push({
          layer: b.layer,
          x0: b.x / 1000,
          y0: b.y / 1000,
          x1: b.x / 1000,
          y1: b.y / 1000,
        });
      }
    }
  }

  for (const term of pinRects) {
    checked += 1;
    const li = term.layer;
    const layer = layerNames[li];
    if (layer === undefined) continue;
    const w = (widthNm[li] ?? 0) / 1000; // nm -> um
    // The candidate segments: the chain's ends on the terminal's layer.
    let best = null;
    for (const seg of endSegs) {
      if (seg.layer !== li) continue;
      const ov = bandRectOverlap(seg, term, w);
      if (ov.area > 0) {
        best = { touched: true, area: ov.area };
        break;
      }
      const g = rectGap(
        { x0: seg.x0, y0: seg.y0, x1: seg.x1, y1: seg.y1 },
        term,
      );
      if (!best || g < best.gap) best = { touched: false, gap: g };
    }
    if (best?.touched) {
      touched += 1;
    } else {
      missed += 1;
      const gap = best?.gap ?? Number.POSITIVE_INFINITY;
      gaps.push(gap);
      if (samples.length < 10) {
        samples.push({
          net: net.name,
          layer,
          pin: [term.x0, term.y0, term.x1, term.y1],
          gapUm: Number.isFinite(gap) ? +gap.toFixed(4) : null,
        });
      }
    }
  }
}

gaps.sort((a, b) => a - b);
const pct = (p) => (gaps.length ? +gaps[Math.min(gaps.length - 1, Math.floor(gaps.length * p))].toFixed(4) : 0);

const out = {
  problem: problem.name,
  checkedPins: checked,
  touched,
  missed,
  missRate: checked ? +(missed / checked).toFixed(5) : 0,
  gapUm: {
    median: pct(0.5),
    p90: pct(0.9),
    p99: pct(0.99),
    max: gaps.length ? +gaps[gaps.length - 1].toFixed(4) : 0,
  },
  samples,
  ok: missed === 0,
};
console.log(JSON.stringify(out, null, 2));
process.exit(out.ok ? 0 : 1);
