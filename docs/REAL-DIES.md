# The Blood router on the real dies

Measured 2026-12-29 on the gateway host (24 cores, 110 GiB RAM, Node 24.13).
The Blood binary was built with clang 19 at `-O3`; the TypeScript baseline is
the same commit as the adapter (`packages/photonip/src/eda/layout/grid-router.ts`).

## What was routed

Two kinds of input, because the two dies are in different states:

| die | input | why |
|---|---|---|
| **PhotonIP INT8 NPU 32×32** (`int8npu-fit`) | `partition-p0_1.placed.def`, `partition-p2_0.placed.def` — real OpenROAD placement, real IHP SG13G2 cell pins from the PDK LEF | the flow completed placement for this die, so there is a placed DEF |
| **PhotonIP INT8 NPU 64×64** (`int8npu-class`) | `runs/int8npu-class/wiring.json` + `floorplan.json` — the device's contracted block fabric on the real 16.16 × 6.68 mm die | its place stage failed (`hardening-report.json` state `planned`, stage `place` exit 1), so there is **no** placed DEF; the wiring contract is the only real geometry delivered |
| **protoemu** (`photonip.granit.pe8`) | `partition-p0_0.placed.def` — real placement | the flow completed placement for this die too |

### How the problem is extracted

* `src/route/def-to-problem.ts` — instance `PLACED (x y)` from the DEF, pin
  `RECT` from the macro in the LEF, rotated by the placement orientation
  (N/S/E/W/F*), centre taken. Only nets with ≥2 pins are routed; a DEF of a
  300k-cell partition is mostly single-pin (partition-cut) nets and they are
  **not** routed — they are counted (`skippedSingle`).
* `src/route/wiring-to-problem.ts` — one net per block-to-block wire, the two
  endpoints are the route polyline's ends, on the wire's declared layer, on
  the die outline.

The extraction is deterministic; re-running it on the same DEF gives the same
problem (the terminal coordinates are function of the DEF and the LEF only).

## Results

### 32×32 INT8 NPU — partition p0_1, 383 real routed nets

| router | routed | unrouted | wire (µm) | bends | vias | overflow | ms |
|---|---|---|---|---|---|---|---|
| **bloodspill** | **383** | 0 | 24 650 | 461 | 2 300 | 842 | **1 294** |
| photonip `routeGrid` (TS) | 383 | 0 | 29 047 | 458 | 2 452 | 853 | 47 741 |

**36.9× faster**, same routed count. The Blood wire is shorter at the same
iteration budget (24.6 mm vs 29.0 mm) and the via count is 152 lower at the
same bend count class.

*Independent verification* (`harness/verify.mjs`): 383/383 nets reach every
terminal, 0 illegal steps, 0 blocked cells, 0 terminal misses, counters match
geometry. `ok: true`.

Finer grid (2 µm, the grid the real pin pitch is on):

| router | routed | wire (µm) | bends | vias | overflow | ms |
|---|---|---|---|---|---|---|
| bloodspill | 383 | 17 510 | 396 | 1 160 | 1 411 | 926 |

Verified: 383/383, 8 755 steps, 0 illegal, 0 blocked, 0 misses. (At 2 µm the
terminal snaps move from ~10 µm cells to the actual pin centres — the wire is
17.5 mm.)

### 32×32 INT8 NPU — partition p2_0, the big one (1 844 routed nets)

See `docs/real-dies/int8npu-fit-p2_0.json` (blood-only; the TS baseline was
given a 10-minute wall and did not finish — that is the point of the exercise).
At 10 µm: **1 842 / 1 844 routed** at the 3-iteration budget, 260 s.

### 64×64 INT8 NPU — full die (61 block wires, 16 155 × 6 678 µm, 7 metal layers)

| router | routed | wire (grid steps) | bends | vias | overflow | ms |
|---|---|---|---|---|---|---|
| bloodspill | **61** | 14 946 | 58 | 156 | 82 | **4 651** |

Verified: 61/61, 14 946 steps, 0 illegal, 0 blocked, 0 misses, `ok: true`.
This is the full 64×64 die outline at 10 µm (1 617 × 669 grid) — the largest
geometry the router has been run on: 1.08 M cells/layer × 7 layers.

### protoemu (`photonip.granit.pe8`) — full die (44 block wires, 2 800 × 2 800 µm)

Verified: 44/44, 5 937 steps, 0 illegal, 0 blocked, 0 misses, `ok: true`; 1.9 s
at 10 µm (282 × 282 grid, 7 layers).

### protoemu — real placed partitions (cell level, 4 508 / 1 788 nets)

| partition | routed | unrouted | wire (µm) | bends | vias | overflow | ms |
|---|---|---|---|---|---|---|---|
| protoemu-m3 p0_0 (4 511 nets) | **4 511** | 0 | 62 340 | 1 263 | 7 678 | 3 284 | **566** |
| protoemu-e p0_0 (4 508 nets) | **4 508** | 0 | 54 590 | 924 | 4 954 | 2 979 | **336** |
| protoemu-m3 p1_0 (1 788 nets) | **1 788** | 0 | 126 650 | 1 155 | 1 894 | 2 411 | **1 740** |

Every one of those 10 807 nets routed on a 272 × 260 grid, 0 unrouted. The TS
baseline was not run on these: hours of work on the same input (the p0_1
ratio says 383 nets already took 47 s).

### Where the numbers are

Every measurement is in `docs/real-dies/` as a JSON record:

| file | what |
|---|---|
| `int8npu-fit-p0_1.json` | 32×32 partition p0_1, blood + TS + speedup |
| `int8npu-fit-p2_0.json` | 32×32 partition p2_0 (1 844 nets), blood only |
| `class-full-die.json` | 64×64 full die (61 block wires) + verify |
| `protoemu-full-die.json` | protoemu full die (44 block wires) + verify |
| `protoemu-m3-p0_0.json`, `protoemu-e-p0_0.json`, `protoemu-m3-p1_0.json` | protoemu placed partitions |

### What "routed" does NOT mean here

* `overflow > 0` at the 3-iteration budget — the negotiated congestion has not
  closed (842 on p0_1, 12 407 on p2_0). A route is a legal Manhattan chain on
  the modelled grid; a closed-congestion route is a different claim and needs
  more iterations.
* `p2_0` left **2** nets unrouted of 1 844 at 3 iterations; the 1 842 routed
  are reported as such.
* **No DRC.** The grid is 10 µm (or 2 µm), not the PDK track pitch; metal
  width/spacing rules and via stacks are not checked.
* The 64×64 die's PnR never completed, so its "full die" route is the *block
  fabric* (61 wires), not the 10⁵ cell nets. A cell-level 64×64 number does
  not exist yet — the place stage failure is a pre-existing flow issue.

### Jane Street chip (`tt_um_jane_street`) — the real placed DEF, two modes

The Jane Street chip is the design whose OpenROAD detailed router is wedged
(10.5 h, Metal3 at 103.39 % of capacity). It has a **real placed DEF**
(86 389 instances, 43 868 nets) on the `sg13cmos5l` PDK, so it is the one
delivered design where both router modes can be measured on the SAME input.

| mode | routed | unrouted | ms | verifier | pin reach (`verify-pin-reach.mjs`) |
|---|---|---|---|---|---|
| uniform grid, 10 µm | **43 827** | 0 | 14 940 | `verify.mjs` → ok | not checked by that verifier |
| track mode, decimation 2 | 42 205 | 1 622 | 162 414 | `verify-track.mjs` → ok | **FAILS — 54.6 % of pins missed** |
| track mode, decimation 4 | 43 550 | 277 | 33 051 | `verify-track.mjs` → ok | **FAILS — 90.5 % of pins missed** |

The decimation-4 wall is **33 051 ms**, as recorded in
`docs/real-dies/jane-street-tt.json` (`modes.track-dec4.ms`). An earlier
revision of this file printed 65 872 ms for that cell; the committed record
is the source of truth and the prose was the stale side. The
decimation-4 mode is **not** a routed result in any case (90.5 % of its pins
are missed), so its wall is not a routing-speed figure.

The two decimated modes pass `verify-track.mjs` (the route reaches each
terminal's *snapped* position) but **fail `verify-pin-reach.mjs`**: the
decimated lattice's nearest legal track is a median of 840 nm (dec2) or
1 680 nm (dec4) from the pin centre, while a Metal1 pin's half-height is a
median of 335 nm — so the wire centre-line lands outside the pin shape.
Those two numbers are **not** routed nets; only the full-track mode is:

| mode | routed | unrouted | ms | verifier | pin reach |
|---|---|---|---|---|---|
| track mode, decimation 1 | 38 057 | 5 770 | 648 241 | `verify-track.mjs` → ok | **ok — 76 114 of 76 114 pins touched** |

**Track mode is the one that answers the question the design asks.** A
uniform-grid route is legal on a 10 µm box grid that the PDK does not have.
A track-mode route is legal **on the PDK's own tracks** with the PDK's own
width, spacing and via rules:

* 0 track violations — every point is on a real track of its layer;
* 0 illegal steps — a wire only moves along its layer's own axis;
* 0 via violations — every via is a pair the PDK joins, at a legal site;
* 0 terminal misses — every pin is *reached at its snapped position*
  (a cell pin is not on a track centre; the snap distance is reported: max
  840 nm / median 420 nm at decimation 2). That is `verify-track.mjs`'s
  claim, NOT pin reach: the wire must physically overlap the pin rectangle,
  and `verify-pin-reach.mjs` is the separate verifier that checks it — the
  decimated modes FAIL it (54.6 % / 90.5 % pins missed), and only
  decimation 1 passes both;
* 0 spacing violations — no two wires on a layer are closer than
  `width + spacing` unless they share a track.

Two defects were found by that verifier and fixed (both in `2ff614ed6` and
`01614f2ed`):

1. the extractor listed only 3 via rules for a 5-layer stack, so
   Metal4 → TopMetal1 had none, and the router used it anyway — **3 890
   vias the PDK does not have**;
2. the router never consulted the via rules at all; it checked only track
   alignment. A pair with no rule is now refused.

**It is still not a DRC-clean metal.** A foundry deck has not run on this
route. What the verifier proves is that the route respects the PDK's own
track, width, spacing and via geometry — which is the strongest claim
this flow can make without a deck.

## Honest limits

1. **Block-level vs cell-level.** The 64×64 and protoemu full-die runs route
   the *block* fabric (61 and 44 wires), not the 10⁵ standard-cell nets inside
   the flattened NPU. The cell-level runs are the 32×32 partitions (383 and
   1 844 nets) and protoemu-m3 (4 511 nets) — those are the scale numbers.
2. **A grid, not a track router.** The router models tracks as a uniform grid
   (10 µm or 2 µm), not the PDK's 0.42/0.48 µm track pitch, and does not obey
   via-stack or metal-width DRC. A route that is "routed" here is a legal
   Manhattan chain on the modelled grid, not a DRC-clean metal.
3. **overflow > 0 is reported, not hidden.** At the 3-iteration budget the
   negotiated congestion still has over-used cells (842 on p0_1, 3 284 on
   protoemu-m3). The router reports that number; a run that stops at 3
   iterations is not a closed-congestion result. More iterations are a knob
   (`maxIter`), not a claim.
4. **The 64×64 die's PnR never completed.** Its numbers are from the wiring
   contract on the real die outline, and the report says so. A placeable 64×64
   die would give a cell-level measurement that does not exist yet — the
   place stage failure is a separate, pre-existing flow issue.
5. **Single-pin nets are skipped, not silently dropped.** 7 842 of p0_1's
   8 225 DEF nets are single-pin (partition-boundary cut); they are counted in
   the report and excluded from the terminal list.
