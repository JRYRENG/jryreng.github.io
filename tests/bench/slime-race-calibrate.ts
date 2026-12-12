// Calibrates the "claim race" turn sizes: node tests/bench/slime-race-calibrate.ts [ticks] [every] > out.json
// 1. Slime: replays the engine from the map's spore and records the first tick each food is connected to the spore's
//    component of the extracted network (claims are permanent in the race, so only the first time matters).
// 2. Opponent (analysis only, never shown to the slime): a greedy player that grows from the same spore toward the
//    nearest unclaimed food along terrain-avoiding paths. Its path lengths come from grid Dijkstra.
// The JSON is then replayed for many (slime ticks, player length) turn pairs; see the summary printed to stderr.
import { Engine, DEFAULT_PARAMS } from "../../apps/slime/src/sim/engine.ts";
import { PRESETS, raceSpore } from "../../apps/slime/src/maps/maps.ts";
import { costRaster, extract, gridDijkstra, homeTerminals } from "../../apps/slime/src/graph/network.ts";

const [ticksS = "6000", everyS = "60"] = process.argv.slice(2), T = +ticksS, every = +everyS;
const runs = (process.env.RUNS ?? "Tokyo-inspired (schematic)|1,Sample city (synthetic)|1,Procedural terrain|1,Maze|1,Open dish|1").split(",");
const out: unknown[] = [];
for (const spec of runs) {
  const [mapName, seedS] = spec.split("|"), m = PRESETS[mapName](), seed = +seedS, sp = raceSpore(m);
  m.colonies = [sp];
  const e = new Engine(m.w, m.h, seed, { ...DEFAULT_PARAMS });
  e.env.set(m.env); for (const f of m.food) e.addFood({ ...f }); for (const c of m.colonies) e.addColony(c.x, c.y, c.r, c.n);
  const terms = m.food.map(f => ({ x: f.x, y: f.y })), cost = costRaster(m.env, true);
  const home = m.food.map(f => Math.hypot(f.x - sp.x, f.y - sp.y) <= sp.r + f.r);   // foods under the spore are nobody's
  const first: (number | null)[] = m.food.map(() => null);
  for (let t = 1; t <= T; t++) {
    e.step(); if (t % every) continue;
    const net = extract(e.occ, cost, m.w, m.h, terms, { threshold: 0.12, low: 0.04, snap: 8, spur: 6, minArea: 12 }).net;
    for (const k of homeTerminals(net, sp, sp.r + 4)) if (first[k] === null) first[k] = t;
  }
  // geodesic (8-neighbour, terrain cost) distances between the spore and every food
  // (min over each disc: some food centres sit on water at a coastline)
  const discs = [{ x: sp.x, y: sp.y, r: 1 }, ...m.food], at = (d: Float64Array, q: { x: number; y: number; r: number }) => { let b = Infinity; for (let y = Math.floor(q.y - q.r); y <= q.y + q.r; y++) for (let x = Math.floor(q.x - q.r); x <= q.x + q.r; x++) if (x >= 0 && y >= 0 && x < m.w && y < m.h) b = Math.min(b, d[y * m.w + x]); return b; };
  const D = discs.map(p => { let s = { x: p.x, y: p.y }; for (let r = 0; !isFinite(cost[Math.floor(s.y) * m.w + Math.floor(s.x)]) && r <= p.r; r++) for (const [dx, dy] of [[r, 0], [-r, 0], [0, r], [0, -r]]) if (isFinite(cost[Math.floor(p.y + dy) * m.w + Math.floor(p.x + dx)])) s = { x: p.x + dx, y: p.y + dy };
    const d = gridDijkstra(cost, m.w, m.h, s.x, s.y).d; return discs.map(q => +at(d, q).toFixed(1)); });
  out.push({ map: mapName, seed, home, slimeFirstTick: first, dist: D });
  console.error(mapName, seed, "slime claims", first.filter(x => x !== null).length, "/", first.length, JSON.stringify(first));
}
console.log(JSON.stringify(out));
