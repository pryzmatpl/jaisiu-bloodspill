# JSON contracts

Every JSON document bloodspill consumes or produces is listed here with its
fields, their units, and its `schema_version` string. The validator
(`harness/verify-schema.mjs`) needs one JSON file and one expected string:

```bash
node harness/verify-schema.mjs result.json bloodspill.result/v1
node harness/verify-schema.mjs --list
```

The schema string is a **separate axis** from the package version — see
`VERSIONING.md`. A document missing `schema_version` is a v1 document for
backward compatibility today, but no new writer may omit it.

## `bloodspill.problem/v1` — the routing problem (input)

Produced by the caller (PhotonIP's `toBloodProblem` / `defToTrackProblemJson`
in the monorepo, or hand-written). Consumed by `src/main.blood`.

| field | type | unit | meaning |
|---|---|---|---|
| `schema_version` | string | — | `bloodspill.problem/v1` |
| `name` | string | — | problem label |
| `grid_um` | number | µm | uniform-grid step (grid mode) |
| `die_x1`, `die_y1` | number | µm | die extent; the router computes `nx = die_x1 / grid_um + 1` |
| `max_iter` | integer | — | negotiated-congestion iterations |
| `layers` | array | — | per-layer: `horizontal`, `cost`, `via_ok`, `track_step`, optional `tracks {x[], y[]}` (nm) |
| `nets` | array | — | `{ name, kind, terms: [{ id, x, y, layer }] }` |
| `blocks` | array, optional | grid cells | keep-out rectangles `{x0,y0,x1,y1,layer_lo,layer_hi}`; `layer_lo > layer_hi` means every layer |
| `track_mode` | boolean, optional | — | true = route on the PDK's real tracks |
| `vias` | array, optional | nm | `{lower,upper,cut_nm,enclosure_nm,halo}` per adjacent layer pair |
| `widths_nm`, `spacings_nm` | array, optional | nm | per-layer metal width / minimum spacing |
| `max_exp` | integer, optional | — | A* expansion budget per segment; 0 = lattice-derived default |

Unknown fields are **ignored** by the Blood decoder, so adding a field is
backward compatible.

## `bloodspill.result/v1` — the router's output

One JSON line on stdout from `bloodspill <problem.json>`.

| field | type | unit | meaning |
|---|---|---|---|
| `schema_version` | string | — | `bloodspill.result/v1` |
| `routed`, `unrouted` | integer | nets | counts |
| `wire` | integer | **nm** (track) / grid steps (grid) | wire length — `mode` says which |
| `bends`, `vias` | integer | — | bend and via counts |
| `overflow` | integer | cells | over-used cells at the last iteration |
| `iterations` | integer | — | iterations used |
| `expansions` | integer | — | A* states expanded over the run |
| `runtime_ms` | integer | ms | wall time |
| `mode` | string | — | `"track"` or `"grid"` |
| `nets` | array | — | per-net geometry: `{name, ok, len, bends, vias, msg, pts[{x,y,layer}]}` |

## `bloodspill.verify-grid/v1` — `harness/verify.mjs` summary

`problem`, `grid`, `layers`, `nets`, `routed`, `unrouted`, `geomRouted`,
`geomUnrouted`, `checkedNets`, `checkedSteps`, `terminalMisses`,
`illegalSteps`, `blockedHits`, `overlapCells`, `countsMatch`, `ok`.

## `bloodspill.verify-track/v1` — `harness/verify-track.mjs` summary

`problem`, `mode`, `layers`, `nets`, `routed`, `unrouted`, `geomRouted`,
`checkedNets`, `checkedPoints`, `trackViolations`, `illegalSteps`,
`viaViolations`, `terminalMisses`, `spacingViolations`, `unknownNets`,
`missingNets`, `countsMatch`, `snapNm`, `ok`.

`unknownNets` counts the nets in the RESULT that are not in the PROBLEM;
`missingNets` counts the nets of the PROBLEM that are absent from the
RESULT. Either being non-zero makes `ok` false and the exit code 1.

## `bloodspill.verify-pin-reach/v1` — `harness/verify-pin-reach.mjs` summary

`problem`, `checkedPins`, `touched`, `missed`, `missRate`, `gapUm`,
`samples`, `ok`.

## `bloodspill.route-summary/v1` — `scripts/route-def-bloodspill.mjs` summary

`design`, `nets`, `routed`, `unrouted`, `overflow`, `iterations`,
`runtime_ms`, `defNetsSpliced`, `defNetsMissed`, `missingVias`, `skipped`,
`wrote`.

## `bloodspill.bench/v1` — bench / real-die report

The `docs/real-dies/*.json` measurement records: `design`, `die`, `instances`,
`defNets`, `routedNets`, `terminals`, and the per-mode block.
