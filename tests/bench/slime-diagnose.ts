// Diagnosis of a competition run, headless and deterministic: node tests/bench/slime-diagnose.ts [map] [seed] [ticks]
// The slime's state depends only on elapsed ticks (turns pause it, they do not change it), so a race can be replayed tick for tick.
import { Engine, DEFAULT_PARAMS } from "../../apps/slime/src/sim/engine.ts";
import { PRESETS } from "../../apps/slime/src/maps/maps.ts";
import { costRaster, extract, reference, score } from "../../apps/slime/src/graph/network.ts";

const [mapName = "Tokyo-inspired (schematic)", seedS = "1", ticksS = "8800", every = "400"] = process.argv.slice(2);
const m = PRESETS[mapName](), seed = +seedS, T = +ticksS;
const e = new Engine(m.w, m.h, seed, { ...DEFAULT_PARAMS, ...JSON.parse(process.env.PARAMS || "{}") });
e.env.set(m.env); for (const f of m.food) e.addFood({ ...f }); for (const c of m.colonies) e.addColony(c.x, c.y, c.r, c.n);
const terms = m.food.map(f => ({ x: f.x, y: f.y })), cost = costRaster(m.env, true), ref = reference(terms, cost, m.w, m.h), N = m.w * m.h;
const pairs = (th: number) => { const x = extract(e.occ, cost, m.w, m.h, terms, { threshold: th, low: 0.04, snap: 8, spur: 6, minArea: 12 }); return score(x.net, terms, cost, m.w, m.h, ref, {}).reachable; };
/** Upper bound: terminals joined by any cell with biomass above `lo` (4-connected, no skeleton or pruning). */
function physical(lo: number) {
  const lab = new Int32Array(N).fill(-1); let id = 0;
  for (let s = 0; s < N; s++) if (lab[s] < 0 && e.occ[s] > lo && !e.isBlocked(s)) {
    const q = [s]; lab[s] = id;
    while (q.length) { const i = q.pop()!, x = i % m.w, y = (i / m.w) | 0;
      for (const j of [x > 0 ? i - 1 : -1, x < m.w - 1 ? i + 1 : -1, y > 0 ? i - m.w : -1, y < m.h - 1 ? i + m.w : -1]) if (j >= 0 && lab[j] < 0 && e.occ[j] > lo && !e.isBlocked(j)) { lab[j] = id; q.push(j); } }
    id++;
  }
  const t = terms.map(p => { for (let r = 0; r <= 4; r++) for (let dy = -r; dy <= r; dy++) for (let dx = -r; dx <= r; dx++) { const j = (Math.floor(p.y) + dy) * m.w + Math.floor(p.x) + dx; if (j >= 0 && j < N && lab[j] >= 0) return lab[j]; } return -1; });
  let n = 0; for (let a = 0; a < t.length; a++) for (let b = a + 1; b < t.length; b++) if (t[a] >= 0 && t[a] === t[b]) n++;
  return n;
}
const P = terms.length * (terms.length - 1) / 2, rows: Record<string, number | string>[] = [];
let stepMs = 0, steps = 0;
for (let t = 1; t <= T; t++) {
  const t0 = performance.now(); e.step(); stepMs += performance.now() - t0; steps++;
  if (t % +every) continue;
  const p = e.params;
  let net = 0, sat = 0, cNet = 0; for (let i = 0; i < N; i++) if (e.occ[i] > 0.12) { net++; cNet += e.C[i]; if (e.C[i] >= 0.9 * p.trailMax) sat++; }
  let outside = 0; for (let i = 0; i < e.n; i++) if (e.occ[e.idx(e.ax[i], e.ay[i])] < 0.05) outside++;
  // food: contact, and the strongest food response an agent could sense 15 cells from each untouched source
  let contact = 0; const signal: number[] = [];
  for (const f of terms) {
    let mx = 0; for (let dy = -4; dy <= 4; dy++) for (let dx = -4; dx <= 4; dx++) { const j = (Math.floor(f.y) + dy) * m.w + Math.floor(f.x) + dx; if (j >= 0 && j < N) mx = Math.max(mx, e.occ[j]); }
    if (mx > 0.12) { contact++; continue; }
    let best = 0; for (let a = 0; a < 16; a++) { const x = Math.floor(f.x + 15 * Math.cos(a * Math.PI / 8)), y = Math.floor(f.y + 15 * Math.sin(a * Math.PI / 8)); if (x >= 0 && y >= 0 && x < m.w && y < m.h) { const A = e.A[y * m.w + x]; best = Math.max(best, p.foodWeight * A / (1 + A / p.foodSat)); } }
    signal.push(best);
  }
  const t1 = performance.now(), k12 = pairs(0.12), exMs = performance.now() - t1;
  rows.push({ tick: t, agents: e.n, capUse: +(e.n / p.maxAgents).toFixed(2), pairs012: k12, pairs006: pairs(0.06), pairs003: pairs(0.03), physical002: physical(0.02),
    contact: `${contact}/${terms.length}`, outsideNetwork: +(outside / Math.max(1, e.n)).toFixed(3), netCells: net, trailOnNet: +(cNet / Math.max(1, net)).toFixed(2), saturated: +(sat / Math.max(1, net)).toFixed(2),
    foodSignalAt15: signal.length ? +Math.max(...signal).toFixed(4) : "-", msPerTick: +(stepMs / steps).toFixed(2), extractMs: +exMs.toFixed(0) });
  stepMs = 0; steps = 0;
}
// analysis only: geodesic distance (passable 4-steps) from the final network to each food it has not touched; -1 = unreachable
const dist = new Int32Array(N).fill(-1), q: number[] = [];
for (let i = 0; i < N; i++) if (e.occ[i] > 0.12 && !e.isBlocked(i)) { dist[i] = 0; q.push(i); }
for (let h = 0; h < q.length; h++) { const i = q[h], x = i % m.w, y = (i / m.w) | 0;
  for (const j of [x > 0 ? i - 1 : -1, x < m.w - 1 ? i + 1 : -1, y > 0 ? i - m.w : -1, y < m.h - 1 ? i + m.w : -1]) if (j >= 0 && dist[j] < 0 && !e.isBlocked(j)) { dist[j] = dist[i] + 1; q.push(j); } }
const missed = m.food.map((f, k) => { let d = -1; for (let y = Math.floor(f.y - f.r); y <= f.y + f.r; y++) for (let x = Math.floor(f.x - f.r); x <= f.x + f.r; x++) { const v = dist[y * m.w + x]; if (v >= 0 && (d < 0 || v < d)) d = v; } return { k, x: f.x, y: f.y, d }; }).filter(f => f.d !== 0 && f.d > 4 || f.d < 0);
console.log(JSON.stringify({ map: mapName, seed, P, ticks: T, rows, missed }));
