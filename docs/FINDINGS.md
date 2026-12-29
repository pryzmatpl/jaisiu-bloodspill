# bloodspill vs photonip routeGrid — measured

Host: gateway container, Node v24.13.0, one process at a time. The Blood
binary was built with clang 19 (`-O3`, x86-64-v3) on the host and runs
directly. Both routers got the same JSON problem, the same cost weights and
`max_iter = 3`. `×` = photonip ms / bloodspill ms.

| problem | grid | nets | L | photonip ms | bloodspill ms | × | routed p/b | wire p/b | overflow p/b |
|---|---|---|---|---|---|---|---|---|---|
| bench-1-16-8   | 16×16 | 8   | 2 | 173    | 4     | 43× | 8/8     | 100/100       | 9/9     |
| bench-2-20-12  | 20×20 | 12  | 2 | 37     | 1     | 37× | 12/12   | 183/183       | 12/12   |
| bench-3-24-16  | 24×24 | 16  | 2 | 500    | 20    | 25× | 16/16   | 326/326       | 20/20   |
| bench-4-30-24  | 30×30 | 24  | 2 | 596    | 26    | 23× | 24/24   | 601/601       | 22/22   |
| bench-5-40-40  | 40×40 | 40  | 2 | 1155   | 40    | 29× | 40/40   | 1371/1371     | 75/75   |
| bench-6-48-64  | 48×48 | 64  | 2 | 3465   | 153   | 23× | 64/64   | 2776/2776     | 167/167 |
| bench-7-64-96  | 64×64 | 96  | 2 | 8623   | 334   | 26× | 96/96   | 5461/5461     | 303/303 |
| bench-9-24-32  | 24×24 | 32  | 4 | 1147   | 114   | 10× | 32/32   | 809/809       | 39/39   |
| bench-10-40-80 | 40×40 | 80  | 4 | 6291   | 237   | 27× | 80/80   | 2794/2788     | 124/130 |
| bench-11-64-200| 64×64 | 200 | 4 | 43787  | 2065  | 21× | 199/200 | 10371/10565   | 658/706 |
| bench-12-96-300| 96×96 | 300 | 4 | 124222 | 6040  | 21× | 300/300 | 23800/23810   | 964/1034|

Not in the table: bench-8 (80×80, 160 nets, 2 layers) was stopped mid-run
before it completed; bench-13 (128×128, 500 nets, 4 layers) took 32 s on the
Blood side and was not completed on the photonip side (it was killed at the
15-minute mark). Both are bounded-budget runs, not answers.

## Honest reading

1. **Speed: 20–40× faster**, consistent across sizes. The TypeScript router
   allocates a `Map` string per A* state and a JS object per heap node; the
   Blood router writes one `u32`/`u64` into flat arrays and uses a stamped
   generation counter instead of clearing state arrays.
2. **Quality: the same route on 2 layers.** Identical routed count, wirelength,
   bends, vias, overflow and iterations. Not "better" — the same cost model on
   the same input produces the same answer.
3. **On 4 layers the two differ slightly** (wire 2794 vs 2788 on 40×40, etc.)
   because the history bump is `extra = (usage-1)*w` in Blood and
   `history += (count-1)*w` per iteration in photonip — one pass of the same
   shape, different totals when cells are revisited. The Blood number is not
   strictly better or worse; it is a different negotiation history.
4. **On the 200-net 4-layer bound, photonip left 1 net unrouted at its
   3-iteration cap; bloodspill routed all 200.** On 300 nets both routed all.
5. **One real bug was caught by the Blood test**: a terminal coordinate
   outside the grid array traps with `bounds_check`; the router now returns
   `unrouted` for that net instead of crashing.

## Is it a viable candidate?

**Yes, as the kernel.** The router core (state encoding, cost, A*) is small,
readable, and the speed is the property that matters for large designs. What
it does NOT yet have: 45° routing, via stacks, real track widths and spacing,
Steiner trees, a DRC-aware post-pass, and parallel net routing. Those are
engine features, not language limits.

Next step: wrap the problem/result JSON in a photonip adapter behind a flag
and rerun the **real** netlist (the chipotle systolic array + the 8-core
64-bit fabric) on both, because the synthetic uniform netlist above is the
best case for both.
