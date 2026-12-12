// Baseline for the experimental modules: state hash and step time for a fixed seed, Open dish, Living Canvas physics.
// node tests/bench/exp-baseline.ts [ticks]. Run before and after a change: the hash must not move while the modules are off.
import { Engine, DEFAULT_PARAMS } from "../../apps/slime/src/sim/engine.ts";
import { PRESETS } from "../../apps/slime/src/maps/maps.ts";
const CANVAS = { emitRate: 25, explorers: 0.4, explorerPeriod: 300, explorerTrail: 0, explorerFood: 0, explorerNoise: 1, starve: 0, growth: 0.01, crowdMax: 20, foodWeight: 0.15, foodLog: 0.5, foodGrowth: 1 };
const T = +(process.argv[2] ?? 1200), m = PRESETS["Open dish"]();
const e = new Engine(m.w, m.h, 7, { ...DEFAULT_PARAMS, ...CANVAS });
e.env.set(m.env); for (const f of m.food) e.addFood({ ...f }); for (const c of m.colonies) e.addColony(c.x, c.y, c.r, c.n);
const ms: number[] = [];
for (let t = 0; t < T; t++) { const t0 = performance.now(); e.step(); ms.push(performance.now() - t0); }
let h = 2166136261;
const mix = (a: Float32Array, n = a.length) => { const u = new Uint32Array(a.buffer, a.byteOffset, n); for (let i = 0; i < n; i++) h = Math.imul(h ^ u[i], 16777619) >>> 0; };
mix(e.ax, e.n); mix(e.ay, e.n); mix(e.C); mix(e.occ);
ms.sort((a, b) => a - b);
console.log(JSON.stringify({ ticks: T, agents: e.n, rng: e.rng, hash: h.toString(16), stepMs: { p50: +ms[ms.length >> 1].toFixed(2), p95: +ms[Math.floor(ms.length * 0.95)].toFixed(2) } }));
