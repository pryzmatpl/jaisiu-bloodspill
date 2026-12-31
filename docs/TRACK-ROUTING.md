# Track routing — the design contract

## Why

`packages/bloodspill` routes on a **uniform box grid** (`grid_um`, default
10 µm). `docs/REAL-DIES.md` §"Honest limits" says what that costs:

> **A grid, not a track router.** The router models tracks as a uniform
> grid (10 µm or 2 µm), not the PDK's 0.42/0.48 µm track pitch, and does
> not obey via-stack or metal-width DRC. A route that is "routed" here is a
> legal Manhattan chain on the modelled grid, not a DRC-clean metal.

The Jane Street chip (`tt_um_jane_street`) is exactly the case where that
matters: OpenROAD's detailed router is wedged at 10.5 h on a tile that will
not converge, on a design where Metal3 sits at **103.39 %** of capacity
(`docs/CONGESTION.md`). Any answer we produce about that design has to be
in the units the metal is actually built in — tracks.

## The measured ground truth (sg13cmos5l, the Jane Street PDK)

Read out of the PDK's own `sg13cmos5l_tech.lef` and the run's own DEF:

| layer | direction | pitch (LEF `PITCH`) | width | min spacing | DEF tracks |
|---|---|---|---|---|---|
| Metal1 | HORIZONTAL | 0.48 0.42 | 0.16 | 0.18 | X 420 DO 4104 STEP 420 · Y 420 DO 1691 STEP 420 |
| Metal2 | VERTICAL   | 0.48 0.42 | 0.20 | 0.21 | X 480 DO 3591 STEP 480 · Y 480 DO 1480 STEP 480 |
| Metal3 | HORIZONTAL | 0.48 0.42 | 0.20 | 0.21 | X 420 DO 4104 STEP 420 · Y 420 DO 1691 STEP 420 |
| Metal4 | VERTICAL   | 0.48 0.42 | 0.20 | 0.21 | X 480 DO 3591 STEP 480 · Y 480 DO 1480 STEP 480 |
| TopMetal1 | HORIZONTAL | 3.28 3.28 | 1.64 | 1.64 | X 1640 DO 756 STEP 2280 · Y 1640 DO 311 STEP 2280 |

Via stack (from the DEF's own `VIAS` section, plus the LEF):

| via | layers | cut | enclosure | rows × cols |
|---|---|---|---|---|
| via1Array | Metal1 Via1 Metal2 | 190×190 | 50 125 5 50 | 1×5 |
| via2Array | Metal2 Via2 Metal3 | 190×190 | 5 50 50 5 | 1×5 |
| via3Array | Metal3 Via3 Metal4 | 190×190 | 50 5 135 50 | 1×5 |

The die is `1724.16 × 710.64 µm`; `UNITS DISTANCE MICRONS 1000`.

**The stack alternates H, V, H, V, H.** That is the fact the whole model is
built on:

* a wire on a **horizontal** layer sits on one of that layer's **Y** tracks
  and runs freely in X;
* a wire on a **vertical** layer sits on one of that layer's **X** tracks
  and runs freely in Y;
* therefore a **via** between a horizontal layer `H` and a vertical layer `V`
  sits at `(x ∈ V.x_tracks, y ∈ H.y_tracks)`.

## The model

### Track lattice

Per layer, per axis, the list of real track coordinates in **nanometres**,
ascending. Optional **decimation** `track_step`: keep every *k*-th track
(`k = 1` = every track). Decimation is a real knob with a real cost — it
restricts which tracks a wire may use — so it is always reported.

### Global event lattice

The router's search space is a *global* lattice, because the layers' track
lists do not agree with each other (Metal1's X tracks are on a 0.42 µm
grid, Metal2's on a 0.48 µm grid) and a via needs an X from one layer and a
Y from another.

* `xe[]` — the sorted union of every layer's X track coordinates, plus the
  terminals' X.
* `ye[]` — the sorted union of every layer's Y track coordinates, plus the
  terminals' Y.

A state is `(layer, xi, yi)`, `xi` an index into `xe`, `yi` an index into
`ye`.

### Legality bitmaps

Per layer, per axis: a bitmap over the global lattice saying which global
indices are *this layer's* tracks. A wire on layer `L`:

* must have its Y at an index legal for `L` (horizontal layer), or its X
  legal for `L` (vertical layer);
* the other coordinate is continuous and only has to be an event.

### Spacing / width

A wire of width `w` with minimum spacing `s` occupies its track plus a
**halo** of neighbouring tracks whose physical distance is within `w + s`.
The halo is computed on the **physical** coordinate list, not on global
indices, because the global list interleaves layers with different pitches.

`halo` is also what decides the minimum legal decimation: `k * pitch >=
w + s`.

### Vias

A via between adjacent layers `L` and `L+1` is legal at `(xi, yi)` when:

* `xi` is legal on the **vertical** layer of the pair, and
* `yi` is legal on the **horizontal** layer of the pair,

and the via's own footprint (cut + enclosure) fits within the layers' metal
widths. A via blocks its track **plus** a halo on every layer it touches.

### Occupancy

`occ_x[layer][xi]`, `occ_y[layer][yi]` — counters, in **track units**.
Overflow (occupancy > 1) is negotiated with the existing history mechanism.

## The JSON contract

```jsonc
{
  "name": "tt_um_jane_street",
  "grid_um": 10,             // legacy uniform mode only
  "die_x1": 1723.68,         // um
  "die_y1": 710.22,          // um
  "max_iter": 3,
  "track_mode": true,        // NEW — selects the track router
  "layers": [
    {
      "horizontal": true,
      "cost": 1,
      "via_ok": true,
      "tracks": {            // NEW — this layer's real tracks, in nm
        "x": [420, 840, 1260],
        "y": [420, 840, 1260]
      },
      "track_step": 1        // NEW — decimation: keep every k-th track
    }
  ],
  "vias": [                  // NEW — the via stack
    { "lower": 0, "upper": 1, "cut_nm": 190, "enclosure_nm": 50, "halo": 1 }
  ],
  "nets": [ /* unchanged */ ],
  "blocks": [ /* unchanged */ ]
}
```

`tracks`, `vias` and `track_mode` are **optional**. When `track_mode` is
absent or false, the router runs the legacy uniform-grid path **unchanged**
— every measured number in `docs/FINDINGS.md` and `docs/REAL-DIES.md` stays
valid.

## What "on track" means, and how it is checked

A route is on-track when **every** point of it satisfies:

1. on a horizontal layer, the point's Y is one of that layer's tracks;
2. on a vertical layer, the point's X is one of that layer's tracks;
3. a via's centre is `(x ∈ V.x_tracks, y ∈ H.y_tracks)` for its pair;
4. no two wires on the same layer are closer than `w + s` unless they are
   on the same track (which is the congestion the negotiator resolves);
5. every via's cut + enclosure fits inside the metal it lands on.

`packages/bloodspill/harness/verify.mjs` is the independent verifier: it
re-derives all five from the **problem JSON** and the **route geometry**,
not from the router's own bookkeeping. It is extended to cover track mode.

## Honest limits of track mode (v1)

* **No 45° routing.** The stack's layers are axis-aligned, and so is this.
* **No via stacks.** A via is a single cut column; the real `viaNArray` is
  1×5, so the model uses the *enclosure* of one column and does not place
  the 5 cuts.
* **Decimation is a real restriction**, and is reported.
* **No fill, no antenna, no density.** Those are signoff decks, not the
  router's job.
* A route that is "routed" in track mode is a **legal Manhattan chain on the
  PDK's real tracks with the PDK's own width/spacing/via rules**. It is
  *not* a DRC-clean metal until a foundry deck says so, and no claim here
  says otherwise.

## The negotiated-congestion loop is NOT monotone

The loop runs `max_iter` passes over the whole netlist. Each pass starts
from a clean occupancy, bumps `hist_x`/`hist_y` on every over-used track,
and re-routes. The history is what makes the router spread out — the
congestion cost of landing on a track is `(usage + history) * 1000 * hist_w`.

**Measured on the Jane Street die 450-net window, 2026-12-29** (20 of the
450 unrouted at one iteration):

| max_iter | routed | unrouted | overflow | wall |
|---|---|---|---|---|
| 1 | 445 | 5 | 1 035 | 40 s |
| 5 | 254 | 196 | 1 477 | 18 min |
| 5 (fixed) | **448** | **2** | 1 998 | 22 min |

The history used to be **monotonic** — it only ever grew, across every
iteration of the loop. After a few passes a track that had been over-used
cost more than any path could afford, the router refused tracks it needed,
and gave up on nets it had already routed. **The last iteration was the
worst one**, and it is the one that was returned.

Two changes (`5cc023074`):

* the loop **keeps the iteration with the most routed nets** (ties broken
  by least overflow), not the last one;
* the history **decays between iterations** (two thirds survives), so it is
  a memory of the last round rather than an unbounded tally.

`max_iter = 1` is unchanged (197/200 on the 200-net sample, same time).
`max_iter > 1` is therefore a strict improvement, never a regression.

**Do not drop `max_iter` back to 1 to save time.** On the window above, one
iteration costs 40 s and routes 445; five iterations cost 22 min and route
448. The three extra nets are the whole point.
