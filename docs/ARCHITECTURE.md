# Architecture

bloodspill is a multi-layer digital grid router written in Blood 0.0.26.
This document describes the router's stages and the boundary to PhotonIP.

## Stages

```
problem JSON  ──▶  router  ──▶  result JSON (one line)
                     │
       ┌─────────────┴──────────────┐
       │                            │
   grid mode                     track mode
   `src/run.blood`               `src/tracks.blood`
   uniform box grid              the PDK's own tracks
```

### 1. Model — `src/model.blood`

`Problem`, `Net`, `Term`, `Layer`, `Block`, `TrackSet`, `ViaRule` — all
`@derive(std.Json)`, so one JSON shape drives both the router and the
verifiers. Unknown fields are ignored by the decoder.

### 2. Router — `src/router.blood`

`Board`: the flat state arrays (cost, usage, history, generation stamps)
behind a `u32` state encoding. `segment` is the A* step over one
two-terminal segment; `route_net` chains a net's terminals; `RouteResult`
carries `routed`, `unrouted`, `wire`, `bends`, `vias`, `overflow`,
`iterations`, `expansions`, and per-net geometry.

### 3. Negotiation — `src/run.blood` (grid) and `src/tracks.blood` (track)

Each iteration starts from clean usage, routes nets in sorted name order,
counts over-used cells, and bumps history on them. `route_all` returns when
`unrouted == 0` and `overflow == 0`, or when `max_iter` is reached.

Track mode builds a **lattice** per layer from that layer's `tracks.x` /
`tracks.y` lists (nanometres), applies `track_step` decimation, and checks
the via rules on every via.

### 4. CLI — `src/main.blood`

`bloodspill <problem.json>` → one JSON line. `--help` and `--version` print
and exit 0. `--version` mirrors `package.blood → version`. The exit-code
table is in `README.md`.

### 5. Verification — `harness/verify*.mjs`

Three independent verifiers re-derive every claim from the problem JSON and
the route geometry, never from the router's own bookkeeping:
`verify.mjs` (uniform grid), `verify-track.mjs` (track legality, decimation,
via legality, spacing, terminal reach), `verify-pin-reach.mjs` (the wire
overlaps the pin rectangle). `verify-schema.mjs` checks a document's
`schema_version` with no private fixture.

## The boundary to PhotonIP

The **problem JSON is the public interface** (`bloodspill.problem/v1`).

| tier | content | standalone |
|---|---|---|
| **T1** | `src/*.blood`, `package.blood`, `scripts/build-bloodspill.sh`, `harness/{verify,verify-track,verify-pin-reach,verify-schema,mincut-certificate,gen-problem}.mjs` | yes — self-contained |
| **T2** | `scripts/{route-def-bloodspill,bench-real-dies,track-problem,pin-rects,ts-baseline-child}.mjs`, `harness/bench.mjs` | no — import `packages/photonip` by relative path |

T2 stays in the monorepo: the DEF → problem extractor and the result → DEF
writer live in `packages/photonip/src/route/`. The standalone tree ships the
router and the verifiers; a caller in any language produces the problem JSON
and consumes the result JSON.

Place / CTS / finish / signoff stay OpenROAD. bloodspill replaces route and
detail only.
