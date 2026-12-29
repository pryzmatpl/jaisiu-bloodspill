# bloodspill — a digital chip router written in Blood

A multi-layer digital grid router (A* + negotiated congestion) written in the
**Blood** language (0.0.26), built as the "stunt" baseline against photonip's
own grid router (`packages/photonip/src/eda/layout/grid-router.ts`,
`routeGrid`).

Both routers consume **the same problem JSON** and use **the same cost model**
(unit step, half-unit preferred-direction penalty, two-unit bend, four-unit via,
`(usage + history) * hist_weight` congestion), so the comparison measures the
implementation — flat stamped arrays + binary heap (Blood) vs `Map` keyed by
`"li:ix:iy"` strings with allocation-heavy state keys (TypeScript).

## Layout

| path | what |
|---|---|
| `src/model.blood` | the problem types (`Problem`, `Net`, `Term`, `Layer`), JSON-derivable |
| `src/router.blood` | the router: `Board`, A* `segment`, net chaining `route_net` |
| `src/run.blood` | negotiated congestion driver `route_all` |
| `src/main.blood` | `bloodspill <problem.json>` → one JSON line of metrics |
| `src/router_tests.blood` | Blood unit tests (straight line, crossing nets, wall detour, unreachable) |
| `harness/gen-problem.mjs` | deterministic synthetic problem generator (LCG) |
| `harness/bench.mjs` | head-to-head runner: photonip `routeGrid` vs bloodspill binary |
| `docs/FINDINGS.md` | measured results and the viability verdict |
