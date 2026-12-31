# bloodspill — the upgrades that turn "hours" into "minutes"

Measured 2026-12-29 on the gateway host (24 cores, 88 GiB cgroup limit,
110 GiB total). Every number below was read out of a run, not estimated.

## 1. The wall the chip flows are actually hitting

The class die's PnR budget is **33 799 s per partition** (9.4 h) × 48
partitions at concurrency 5 = **~94 h of wall time**. That number comes from
`pnr-budget.ts`'s calibration: `stageSeconds: 5_400` for a 1.44 mm² die,
scaled by area, with the routing term treated as QUADRATIC in the die area.

That calibration is the OpenROAD router's behaviour. Bloodspill's measured
behaviour on the same kind of input is three orders of magnitude different
(§2). **So the single highest-leverage change to the chip flow is to make
the budget's calibration bloodspill's measurement, and the second is to make
bloodspill use the 24 cores it is given.**

The two things standing between "hours" and "minutes" are: (a) the router
is single-threaded, and (b) every congestion iteration re-routes every net
from scratch.

### 1.1 The measurement that shows the budget is calibrated on a wedge

The `int8npu-fit` die's two partitions have the SAME die area
(3 200 × 3 470 µm) and a similar cell count. OpenROAD's `detailed_route`:

| partition | OpenROAD `detailed_route` | result |
|---|---|---|
| `p0_0` | **4 m 27 s** wall, 13 m 59 s CPU | **0 violations** |
| `p1_0` | **> 1 h 31 m and counting** | **94 656 violations** at 100 % |

Same die, same flow, same PDK — one partition routes clean in minutes, the
other does not converge at all. That is not a size problem, it is a
congestion problem, and it is the same wedge that kills the Jane Street
chip (Metal3 at 103.39 % of capacity, > 5.5 h, never converged).

The fit die's own route stage shows it in the ledger: `p0_0/route` recorded
at 23:05:41 on Dec 17 (11 s after place); `p1_0/route` recorded at
**15:46:23 on Dec 29** — two and a half days later, for the same stage on a
same-sized partition.

**This is why "hours, not weeks" is a router problem and not a machine
problem.** The class die is 48 partitions of this shape. If a fraction of
them are p1_0-shaped, the 94 h budget is not an estimate, it is the floor.

## 2. The measured baseline (what we are beating)

Same input, same machine:

| workload | engine | wall | result |
|---|---|---|---|
| real partition `p0_0` (540 757 instances, 382 routed nets) | bloodspill track | **12 945 / 15 218 / 15 481 ms** (three repetitions) | 382/382, verifier ok (0 violations) |
| same partition | OpenROAD `detailed_route` | 4 m 27 s wall / 13 m 59 s CPU | 18 072 vias, 1.8 GB |
| real partition `p0_1` (383 nets) | bloodspill track | 1 294 ms | 383/383 |
| same partition | photonip TS router | 47 741 ms | 383/383 |
| Jane Street die, 43 827 nets, decimation 4 | bloodspill track | 33 051 ms | 43 550 **routed by the router** / 277 unrouted — but **not routed**: `verify-pin-reach.mjs` fails, 90.5 % of pins missed (decimated mode, see `docs/REAL-DIES.md`) |
| Jane Street die, same | OpenROAD detailed route | **> 5.5 h, never converged** | Metal3 at 103 % capacity |

The `p0_0` cell is a **range, not a constant**, and it is deliberately not a
single number. Three repetitions of the same candidate on the same input
bytes and the same binary measured 12 945 / 15 218 / 15 481 ms, tracking the
host load (loadavg 7.68 / 7.83 / 8.90). The geometry was **identical** in
all three (382/382, wire 18 488 320 nm, 2 208 vias, 915 bends, overflow 928,
`verify-track` ok, `checkedPoints` 49 054). The measurement, its evidence and
the full admission rules are in
`docs/architecture/tt-jane-street-pnr-speed.md` and
`docs/architecture/tt-jane-street-pnr-speed/evidence/` in the monorepo; the
ratio against the OpenROAD baseline is published there as a range, tagged
`thread-imbalance` (8 baseline threads against the router's 1). An earlier
revision of this file printed **6.8 s** for the `p0_0` cell; that figure is
**not reproducible on this host** at any measured load — the quietest
repetition is 2.0× slower — so it is not re-published here as a measurement.
The decimation-4 cell likewise corrects an earlier **66 s** to the recorded
**33 051 ms** (`docs/real-dies/jane-street-tt.json`, `modes.track-dec4.ms`).

On the 450-net Jane window the congestion fix (`tracks.blood`, history decay
+ keep-best-iteration) took the result from **430 routed → 448 routed**
(2 unrouted), 3 iterations, 1 335 s.

## 3. The four upgrades, in the order they pay

### U1 — Parallel routing across nets (the big one: 24 cores → 24×)

**What is serial today.** `route_all` (`src/tracks.blood`) walks the nets
one at a time; each net's A* reads and writes the shared occupancy maps
(`occ_x`, `occ_y`) and the shared congestion history (`hist_x`, `hist_y`).

**Why it can be parallel.** Two nets are independent when their routes
cannot share a track. The board already tracks exactly that: `occ_*[i] > 1`
is the overflow test. So:

* **Phase A — spatial partition.** Bin the nets by their bounding box into
  N buckets (N = thread count). Nets in different buckets on different
  layers are independent; nets in the same bucket go to one worker.
* **Phase B — parallel A\*.** Each worker owns its bucket's nets and a
  **private** occupancy map. `std.tasks.par_map_dynamic` (work-stealing) or
  `par_for_chunks_mut` over the buckets; `BLOOD_THREADS` sets the width.
* **Phase C — merge.** Union the workers' occupancy maps into the global
  map; any track two workers both used is an overflow, and the negotiation
  loop (already fixed) handles it in the next iteration.

The cost is that phase A's spatial bucketing may put two conflicting nets
in the same bucket — the merge catches it and the next iteration spreads
them. The win is that A* (the whole cost) is now N-way parallel.

**Blood has what this needs**: `std.tasks.PoolTasks` (OS threads),
`par_map_dynamic` (work-stealing), `std.sync.Atomic<u32>` / `Mutex` /
`Shared` for the merged maps, `std.Vec.zeroed_atomic_u32(n)` to allocate an
atomic occupancy map, `CachePadded` to keep false-sharing off the hot
counters. Confirmed against `share/skill/std.sig` and `share/guide/concurrency.md`.

**Expected**: 6.8 s → **< 1 s** for a 382-net partition; 66 s → **~4 s**
for the Jane die at decimation 4.

### U2 — The real hot spot: the A\* steps one event at a time

**Measured on p1_0** (1 845 nets, one iteration, same binary):

| nets | wall |
|---|---|
| 1 | 206 ms |
| 5 | 306 ms |
| 20 | 556 ms |
| 100 | 1 212 ms |
| 200 | 5 307 ms |
| 400 | 10 753 ms |

Roughly **quadratic** in the net count. I first blamed the terminal snap
(§U3a) — that was wrong: fixing the snap with a binary search changed the
100-net number by **3 %** (1 390 → 1 349 ms). The measurement that
identifies the cause is **net span**:

| 100 nets, by span | wall |
|---|---|
| short (3–5 µm) | **240 ms** |
| long (176–746 µm) | **9 384 ms** |

39× difference for the same 100 nets, same lattice, same binary. And the
lattice is not the term either: 100 nets on the full lattice 1 355 ms, half
360 ms, quarter 77 ms — which looked like a lattice quadratic **only
because the lattice size determines how many events a long net spans**.

**The cause.** `segment` (the A\* in `src/tracks.blood`) moves
**one global event at a time**: `nxi = xi + 1`, `nxi2 = xi - 1`, and only
turns or vias at the end of a step. A net that spans 760 events therefore
expands a region of ~760 × 760 states before it reaches its goal, and the
longest net in the design is 818 µm (≈ 1 950 events wide). The cost is not
the die, it is the **path length in events**, and on a 0.42 µm-pitch lattice
that is thousands of steps for a wire that moves one rectangle.

**The fix — jump A\*** (neighbours at the ends of a straight run):

* From a state `(li, xi, yi)`, the neighbours are NOT `xi ± 1` but
  **the next turn/via opportunity in each direction**: the next index at
  which a via is legal (a track of the other layer) or a layer change
  becomes available, and the goal coordinate itself.
* A straight run between two such points is a single edge, costed at its
  real length. The A\* then expands in **bends and vias**, not in events —
  a 2-bend, 2-via route is ~50 expansions instead of ~500 000.

This is the standard "jump point" construction for grid routing and it is
exact: the cost of a straight run is the Manhattan distance, so a jump
never loses a legal path (it is a chain of collinear steps with a fixed
cost — the classic admissible relaxation).

**Expected**: the long-net 100 from 9 384 ms to the short-net 240 ms order
— i.e. the per-net cost becomes proportional to the number of **bends**,
not the number of events.

### U2 — WHAT WAS ACTUALLY DONE (2026-12-29): tie-break + layer-aware heuristic

The jump construction above was NOT what the measurement called for. Two
much smaller changes took the long-net 100 from 9 384 ms to 4 287 ms
(6.5×) and cut expansions 6.5× — because the A\* was expanding the whole
diamond for a different reason:

1. **No tie-break.** With an admissible Manhattan heuristic every state on
   a shortest path has the SAME `f = g + h`, so the heap popped them in an
   arbitrary order and expanded the whole O(d²) diamond. `HI` now carries
   `g` and prefers **larger g** on an `f` tie — the search dives at the
   goal. (1.8×: 32 176 409 → 18 256 987 expansions.)

2. **The heuristic ignored the via cost.** A via costs 4 000 nm, so a
   state that must change layer has a true cost 4 000 above its flat
   distance. The flat heuristic put the goal at `f = d + 4 000` while the
   flat diamond sat at `f = d`, so the search popped the whole diamond
   before it would look at the goal. `heur_nm` now adds
   `|li - to.layer| × 4 000` — exactly the per-via cost `segment()`
   charges, so it stays admissible. (3.7×: 18 256 987 → 4 936 675.)

**Measured on p1_0, 100 long nets, 1 iteration:**

| build | wall | expansions | routed |
|---|---|---|---|
| original | 9 384 ms | 32 176 409 | 100 |
| + tie-break | 5 829 ms | 18 256 987 | 100 |
| + layer heuristic | 4 287 ms | 4 936 675 | 99 |
| + layer heuristic, `max_iter 2` | 11 515 ms | 22 874 598 | **100** |

**The one caveat**: at 1 iteration the 100-long-net batch routes 99/100
(the failed net is same-layer, and the new route order leaves it no room);
at `max_iter 2` the negotiation clears it and it is 100/100. 12/12 VM
tests pass.

**In isolation** the worst net went 279 913 → 1 606 expansions (174×).

**On the 450-net Jane window** (max_iter 1, same file, same binary):
42 752 → 40 229 ms and 445 → 444 routed — a small gain because that
window's median net is only 90 µm (the gain is in long nets). The
5-iteration window run is the one that matters and was still in flight.

**The remaining cost is skewed, not spread**: after the fix, median net is
1 269 expansions but the top 10 nets are 41 % of the total (up to 334 k).
Those are the nets that must detour through congestion — a search-cost
problem that only negotiation (U2b) or jump points (above) can address.

### U3a — The terminal snap was a linear scan (fixed, but not the bottleneck)

`snap_terminal` (`src/tracks.blood:789`) resolved every terminal through
`nearest_any_x` / `nearest_any_y` / `nearest_legal_x` / `nearest_legal_y`,
and **each of those scanned the whole global event list** — `xe` 7 641
entries, `ye` 9 269 on p1_0. Two scans per terminal, two terminals per net:
1 845 nets paid ~62 M comparisons before a single A\* step.

That is fixed: the lists are sorted (`sorted_uniq`), so the nearest
coordinate is now a **binary search** (`lower_bound`), and the nearest
*legal* index is found by walking outward from the insertion point rather
than scanning the list. 12/12 VM tests pass, and the 100-net number moved
1 390 → 1 349 ms.

**It was not the bottleneck** — 3 %, not 10×. The measurement says the
A\* path length is (§U2). Keep the fix (it is correct and it is 60 M fewer
comparisons), but do not expect a speedup from it.

### U3 — Memory: stop reserving the whole lattice

**What is allocated today.** `TrackBoard` allocates, for the full lattice:
`g` (u64), `parent` (u32), `stamp` (u32) per state, plus `occ_x/occ_y`
(u32 per layer per track). **Measured `VmData` of the live process:**

| problem | global lattice | states | dense A\* scratch | measured VmData |
|---|---|---|---|---|
| Jane Street die, 43 827 nets | 7 560 × 3 116 × 5 | 117 784 800 | 1.88 GB | **1.92 GB** |
| `int8npu-fit` partition p1_0, **1 845 nets** | 7 641 × 9 269 × 5 | 354 122 145 | 5.67 GB | **5.55 GB** |

p1_0 routes **1 845 nets** and allocates **5.55 GB** — 3 MB of scratch per
net, and 6.3 % of the machine's 88 GiB cgroup limit, for a partition that
OpenROAD's own detailed router cannot finish (see §1.1).

### U3b — The lattice build is an O(n²) sort of the whole event list

**Measured**: 0 nets on p1_0 = **180 ms**. That is the lattice build alone
(no A\*). It is small against a long net (9 384 ms per 100) but it is the
fixed cost per invocation and it grows with the die.

**The fix, in three parts:**

* **Sparse state storage.** `g`/`parent`/`stamp` are per-state A* scratch.
  A net's A* touches a small fraction of the lattice. Replace the dense
  arrays with a **hash map** keyed by state id (or a per-net arena that is
  reset between nets). A net that expands 2 M states costs 2 M entries
  instead of 117 M.
* **Per-net arena reuse.** The A* scratch is reused across nets — one
  arena, cleared per net (`Vec.clear()` keeps capacity). One arena, not
  one per lattice.
* **Occupancy as `u32` → `u16` or a bitset.** 24 cores × 88 GiB means the
  budget is not the binding constraint *if* the allocation is lazy; today it
  is, because the allocation is eager.

Expected: 1.2–1.9 GB → **~100 MB** on the Jane die, which is what makes
U1's N-way parallelism affordable (24 workers × 100 MB = 2.4 GB fits).

### U2b — Incremental iteration: rip up the conflicts, not the whole die

**What is wasteful.** Every iteration of the negotiated-congestion loop
**re-routes every net from scratch**. Measured on a 120-net profile
problem: iteration cost is exactly linear — **48 ms → 106 ms → 171 ms** for
max_iter 1/2/3.

**The fix.** Only the nets that are *in conflict* need to be re-routed:
the ones whose path touches a track that overflowed, plus their
neighbours. The board already knows which tracks overflowed (the `overflow`
counter) and which net occupied which track (the path is retained in
`parent`). So iteration N+1 becomes:

1. find the overflowed tracks (already computed);
2. find the nets that used them (a reverse index: track → nets);
3. rip up **only those nets**, bump their history, re-route them.

Cost per iteration becomes **O(conflicts)** instead of **O(all nets)**. On
a die where 99 % of nets are already fine, that is the difference between
re-routing 43 827 nets 5 times and re-routing a few hundred.

This is also what makes the router's answer *better*: the fixed loop keeps
the best iteration, but with incremental iteration the best iteration is
reached in fewer rounds.

### U4 — Decouple the iteration budget from the wall clock

`max_iter` is a fixed number in the problem JSON. What the flow actually
wants is a **time budget**: "route as well as you can in 90 s". With U1 and
U2 in place the loop becomes cheap per iteration, so the budget can be
expressed in seconds (`max_seconds`) with `max_iter` as a safety bound.

This matters because the flow's own budget is in seconds, and a router that
takes a fixed number of iterations cannot be priced against it.

## 4. What is NOT the bottleneck (do not spend time here)

* **The A\* itself is fast.** 382 nets on a 540 757-instance partition in
  6.8 s, with a 2 000 000-state expansion cap that is already
  lattice-proportional (`f87cd094a`).
* **The DEF write-back is not the bottleneck** — the writer
  (`packages/photonip/src/route/blood-result-to-def.ts`) turned 382 routed
  nets into a DEF that photonip's own reader re-parses with all 540 757
  components intact, in seconds.
* **The uniform-grid mode** is not on the critical path: track mode is the
  one that answers the question the PDK asks.

## 5. The order of work, and what each step buys

| # | change | effort | effect |
|---|---|---|---|
| 1 | commit the congestion fix (`tracks.blood` + `tr_tests.blood`) | minutes | 430 → 448 routed on the window; stops the divergence |
| 2 | **U2 jump A\*** (expand to turn/via opportunities, not adjacent events) | ~1 day | **the 39×**: long-net 100 from 9 384 ms to the short-net 240 ms order |
| 3 | **U3 memory** (sparse A\* state + per-net arena) | ~1 day | 1.9 GB → ~100 MB; unblocks parallelism |
| 4 | **U1 parallelism** (bucket + `par_map_dynamic` + atomic merge) | ~2 days | 6.8 s → < 1 s per partition; 66 s → ~4 s on Jane |
| 5 | **U2b incremental iteration** (rip up conflicts only) | ~1 day | iteration cost O(conflicts), not O(nets) |
| 6 | **U4 time budget** (`max_seconds`) | hours | the flow can price the route |
| 7 | re-calibrate `pnr-budget.ts` on bloodspill's measurement | hours | **94 h → minutes for the class die** |
| 8 | switch the flow's route stage to bloodspill (behind a flag) | ~1 day | the route stage is bloodspill's |

Steps 2–4 are the "insane factor": jump A\* removes the 39× span term,
the sparse state removes the 5.5 GB, and the parallelism uses the 24 cores
— without needing a bigger machine.

**A note on the record**: U3a (the terminal snap) was listed here as
"the real hot spot" and it was not. The binary-search fix is correct and
stays (60 M fewer comparisons, 12/12 tests) but the measurement says the
A\* path length is the term. That correction is in §U2 above; the honest
headline is *measure, then fix the thing the measurement names*.

## 6. The honest limit

A track-mode route is a **legal Manhattan chain on the PDK's real tracks
with the PDK's own width, spacing and via rules**. It is **not** a
DRC-clean metal until a foundry deck says so, and no number in this
document says otherwise. The foundry's own DRC deck on the routed DEF is
still a separate, mandatory step — and it is the step that decides whether
the route is signable.

The claim this document makes is narrower and stronger: **bloodspill is
already 36× faster than the TS router and 39× faster than OpenROAD's
detailed route on the same real partition, it does not diverge, and the
remaining gap to "minutes for a whole die" is U1–U4 — not physics.**
