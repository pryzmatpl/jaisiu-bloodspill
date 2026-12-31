# bloodspill

A multi-layer digital grid router, written in the [Blood](https://blood-lang.org)
language. It reads one **routing problem JSON** and prints **one JSON line** of
metrics.

The router does two things: a uniform-grid A* with negotiated congestion, and a
**track mode** that routes on a PDK's own tracks (per-layer track lists, width,
spacing and via rules).

> **Licence status.** `LICENSE.md` is BUSL-1.1 today, not an OSI licence — its
> own text says it is not an Open Source license. Publishing is **blocked until
> the owner's licence decision lands**. Do not describe this package as open
> source.

## Install

Requirements:

- **Blood** 0.0.26 — <https://blood-lang.org> (the `blood` CLI)
- **Clang** 16+ — Blood's native build links with it
- **Node** ≥ 22.12 — for the harness scripts

```bash
blood --version          # expect 0.0.26
scripts/build-bloodspill.sh
./bloodspill --version   # bloodspill 0.2.0
```

`scripts/build-bloodspill.sh` runs `blood build` in the package root and
leaves the binary at `./bloodspill` (a build artefact — it is gitignored and
never committed).

The harness scripts are plain Node ESM: no `npm install` is needed.

## Quickstart

```bash
# 1. a tiny problem (2 layers, one net, a 10 x 10 grid)
cat > /tmp/probe.json <<'EOF'
{
  "name": "quickstart",
  "grid_um": 1.0,
  "die_x1": 10, "die_y1": 10,
  "max_iter": 2,
  "layers": [
    { "horizontal": true,  "cost": 1, "via_ok": true, "track_step": 1 },
    { "horizontal": false, "cost": 1, "via_ok": true, "track_step": 1 }
  ],
  "nets": [
    { "name": "n0", "kind": 0, "terms": [
      { "id": 1, "x": 1, "y": 1, "layer": 0 },
      { "id": 2, "x": 8, "y": 1, "layer": 0 }
    ] }
  ]
}
EOF

# 2. route it
./bloodspill /tmp/probe.json
```

The output is one JSON line:

```json
{"schema_version":"bloodspill.result/v1","routed":1,"unrouted":0,...}
```

Every problem is **one JSON document**; the CLI takes its path. `--help` and
`--version` are the only options:

```bash
./bloodspill --help
./bloodspill --version
```

### Exit codes

| code | meaning |
|---|---|
| `0` | the router ran — the result JSON says whether every net routed |
| `1` | an internal / toolchain failure |
| `2` | usage error — unknown option or missing argument |
| `3` | input error — the problem file is missing, unreadable or malformed |

A result with `unrouted > 0` is still exit `0`: the **JSON** carries the
answer. A caller that treats non-zero as a crash must read `unrouted` (and the
problem's own fields) rather than the exit code.

## Track mode

Setting `"track_mode": true` in the problem switches to the **track router**:
each layer carries its real track lists (in nanometres), and the problem
carries `vias`, `widths_nm` and `spacings_nm`. The router then routes only on
legal tracks, obeys the via rules, and refuses a via pair the PDK does not
join.

What changes:

- every wire point sits on a track of its layer (not a uniform box grid);
- a via sits at an X track of the vertical layer and a Y track of the
  horizontal layer of the pair;
- `wire` is in **nanometres** (physical length) in track mode, and in grid
  steps in grid mode — the `mode` field tells a reader which;
- a decimated layer (`track_step > 1`) uses every k-th track. **Decimation
  is a real restriction**: a route on decimated tracks can pass
  `verify-track` and still miss pins. `verify-pin-reach` is the invariant.

The problem schema is `bloodspill.problem/v1`; the result is
`bloodspill.result/v1`.

## DEF workflow

The routing problem is the interface. The DEF → problem → DEF tooling lives
in **PhotonIP** (`packages/photonip`, `src/route/def-to-problem.ts` and
`src/route/blood-result-to-def.ts`), not in this standalone tree:

1. a placed DEF + the cell LEF → a problem JSON (`bloodspill.problem/v1`);
2. `bloodspill problem.json` → a result JSON (`bloodspill.result/v1`);
3. the result → a **ROUTED** DEF.

`scripts/route-def-bloodspill.mjs` and `scripts/bench-real-dies.mjs` in this
tree still import those PhotonIP modules by relative path, so they only run
inside the monorepo. The standalone boundary is: **the problem JSON is the
public, versioned contract** — a caller in any language can produce it.

`--via` is required when extracting a via stack today; that burden is a known
limitation, not a claim that via inference exists yet.

## Verification

Three independent verifiers, each re-deriving every claim from the problem and
the route geometry (not from the router's own bookkeeping):

| verifier | what it checks |
|---|---|
| `harness/verify.mjs <problem> <result>` | uniform-grid: terminal reach, legal steps, blocked cells, counters vs geometry |
| `harness/verify-track.mjs <problem> <result>` | track legality, decimation, step legality, via legality, terminal reach, spacing |
| `harness/verify-pin-reach.mjs <problem> <result> <pin-rects>` | the wire physically overlaps the pin rectangle |

What they **do not** prove:

- `verify-track` does **not** prove foundry DRC — no foundry deck has run on
  any route this router produced;
- `verify-track` does not prove pin reach — a decimated route can pass it and
  miss most pins (that is what `verify-pin-reach` is for);
- none of them checks timing, antenna, LVS or STA.

Every verifier emits its own `schema_version`
(`bloodspill.verify-grid/v1`, `bloodspill.verify-track/v1`,
`bloodspill.verify-pin-reach/v1`), and a validator checks a document without
any private fixture:

```bash
node harness/verify-schema.mjs result.json bloodspill.result/v1
node harness/verify-schema.mjs --list
```

## Honest limitations

1. **Track legality is not foundry DRC.** No foundry DRC deck has run on any
   bloodspill route. Never write "signoff" or "tapeout-ready" from
   `verify-track` alone.
2. **A decimated track route that misses pins is NOT a route.** Measured: on
   a real die, decimation 2 → 42 205 routed but 54.6 % of pins missed (a
   pin-miss, not routed); decimation 4 → 43 550 routed but 90.5 % missed —
   and `verify-track` passed on both. `verify-pin-reach` is the invariant; a
   "routed" count from a decimated run is not a physical route.
3. **Block fabric is not a cell-level die.** A full-die run routes the
   *block* wiring (tens of wires), not the 10⁵ standard-cell nets. Its
   numbers are a wiring contract on the die outline, not a cell-level PnR
   result.
4. **Place / CTS / finish / signoff stay OpenROAD.** Bloodspill replaces
   route and detail only.
5. **`overflow > 0` is reported, not hidden.** At a small iteration budget
   the negotiated congestion may not be closed; the number is a measurement.
6. **No 45° routing, no Steiner trees, no antenna repair, no filler, no
   LVS/STA.** The routed DEF is a ROUTED DEF, not a signoff DEF.
7. **The licence is BUSL-1.1 until the owner decides** — the package is not
   OSI open source today, and the README must not use those words for it.
8. **The DEF/bench scripts need PhotonIP.** They import
   `packages/photonip` by relative path; the standalone tree is the router
   and its verifiers.

## Layout

| path | what |
|---|---|
| `src/model.blood` | the problem types (`Problem`, `Net`, `Term`, `Layer`), JSON-derivable |
| `src/router.blood` | the router: `Board`, A* `segment`, net chaining `route_net` |
| `src/run.blood` | uniform-grid negotiated congestion driver `route_all` |
| `src/tracks.blood` | track mode: the track lattice, A*, via rules |
| `src/main.blood` | the CLI: `<problem.json>`, `--help`, `--version` |
| `harness/verify*.mjs` | the three verifiers + `verify-schema.mjs` |
| `harness/gen-problem.mjs` | deterministic synthetic problem generator |
| `scripts/` | build script, DEF/bench tooling (needs PhotonIP) |
| `docs/` | `SCHEMA.md`, `ARCHITECTURE.md`, and the measurements |
| `VERSIONING.md`, `CHANGELOG.md` | the semver policy and the change log |
| `CONTRIBUTING.md`, `CODE_OF_CONDUCT.md`, `SECURITY.md` | community policy |
| `THIRD-PARTY-NOTICES.md` | Blood (MIT) attribution |

## See also

- `docs/SCHEMA.md` — the JSON contracts, field by field
- `docs/ARCHITECTURE.md` — the router's stages and the PhotonIP boundary
- `VERSIONING.md` — the semver policy and the schema-version axis
- `THIRD-PARTY-NOTICES.md` — the Blood (MIT) notice
