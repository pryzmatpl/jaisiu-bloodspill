// Generate a routing problem JSON that BOTH routers can consume.
// Usage: node harness/gen-problem.mjs <seed> <n> <nets> <layers> <out.json>
const [seed, n, netsN, layersN, outPath] = process.argv.slice(2);
const S = Number(seed), N = Number(n), M = Number(netsN), L = Number(layersN);
let s = S >>> 0 || 1;
const rnd = () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; };
const ri = (hi) => Math.floor(rnd() * hi);

const layers = [];
for (let i = 0; i < L; i++) layers.push({ horizontal: i % 2 === 0, cost: 1, via_ok: true });

const nets = [];
for (let k = 0; k < M; k++) {
  const nterm = 2 + (rnd() < 0.25 ? 1 : 0);
  const terms = [];
  for (let j = 0; j < nterm; j++) {
    terms.push({ id: j + 1, x: ri(N), y: ri(N), layer: ri(L) });
  }
  nets.push({ name: `n${String(k).padStart(5, "0")}`, kind: 0, terms });
}
const problem = {
  name: `bench-${S}-${N}-${M}`,
  grid_um: 1.0,
  die_x1: N - 1,
  die_y1: N - 1,
  max_iter: 3,
  layers,
  nets,
};
import fs from "node:fs";
fs.writeFileSync(outPath, JSON.stringify(problem));
console.log(`seed=${S} n=${N} nets=${M} layers=${L} -> ${outPath}`);
