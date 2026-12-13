// Structural growth (Corrective Patch 02): deterministic scenarios on the real engine. Fusion, reinforcement, pruning,
// the cumulative bloom tree, off-grid event timing, food drift and baseline equivalence. Gate ids refer to ACCEPTANCE.md.
import { test } from "node:test";
import assert from "node:assert/strict";
import { Engine } from "../../apps/slime/src/sim/engine.ts";
import { extract, netStats, costRaster } from "../../apps/slime/src/graph/network.ts";
import { Modulator, DEFAULT_SETTINGS } from "../../apps/slime/src/exp/modulate.ts";

const W = 160, H = 100;
function dish(seed = 7, wall = false) {
  const e = new Engine(W, H, seed, { growth: 0, starve: 0 });
  for (let x = 0; x < W; x++) for (let y = 0; y < H; y++) if (x === 0 || y === 0 || x === W - 1 || y === H - 1) e.env[y * W + x] = 1;
  if (wall) for (let x = 10; x < 150; x++) e.env[46 * W + x] = 1;
  e.markFood(); return e;
}
/** Two parallel living veins 12 cells apart (beyond the fusion radius from each other), with agents on them. */
function twoVeins(fusion: boolean, wall = false, dense = 2) {
  const e = dish(7, wall);
  for (const y of [40, 52]) for (let x = 20; x < 140; x++) { const i = y * W + x; e.C[i] = 10; e.occ[i] = 0.5; e.vein[i] = 0.4; }
  for (const y of [40, 52]) for (let x = 20; x < 140; x += 2) e.spawn(x + 0.5, y + 0.5, 0.4, dense);
  const g = e.ensureGrowth(); Object.assign(g.ctl, { perc: 1, fusion, branch: 0.5 });
  for (let k = 0; k < 6; k++) g.push([{ t: k * 0.3, kind: "perc", s: 1, x: 40 + k * 15, y: 40 }]);
  return { e, g };
}
function components(m: Uint8Array) {
  const lab = new Int32Array(m.length).fill(-1);
  for (let s = 0; s < m.length; s++) { if (!m[s] || lab[s] >= 0) continue; const st = [s]; lab[s] = s;
    while (st.length) { const u = st.pop()!, x = u % W; for (const v of [x > 0 ? u - 1 : -1, x < W - 1 ? u + 1 : -1, u - W, u + W]) if (v >= 0 && v < m.length && m[v] && lab[v] < 0) { lab[v] = s; st.push(v); } } }
  return lab;
}
const hash = (e: Engine) => { let h = 2166136261; for (const a of [e.ax.subarray(0, e.n), e.ay.subarray(0, e.n), e.C, e.occ]) { const u = new Uint32Array(a.buffer, a.byteOffset, a.length); for (let i = 0; i < u.length; i++) h = Math.imul(h ^ u[i], 16777619) >>> 0; } return h; };

test("A05 percussion: shoots fuse into valid junctions with fusion on, none with it off; walls are never crossed", () => {
  const on = twoVeins(true), off = twoVeins(false), wall = twoVeins(true, true);
  for (const s of [on, off, wall]) for (let i = 0; i < 160; i++) s.e.step();
  assert.ok(on.g.n.births > 0 && on.g.n.fusions >= 1, `births ${on.g.n.births} fusions ${on.g.n.fusions}`);
  assert.equal(off.g.n.fusions, 0); assert.equal(off.g.junctions.length, 0);
  // validated by the normal extraction: the junction cell and both joined paths lie in one connected biomass component
  const ex = extract(on.e.occ, costRaster(on.e.env, true), W, H, []), lab = components(ex.mask);
  const valid = on.g.junctions.filter(j => { const c = lab[on.e.idx(j.x, j.y)]; if (c < 0) return false;
    const side = (id: number) => id === 0 ? true : !!on.g.paths.get(id)?.cells.some(k => lab[k] === c); return side(j.a) && side(j.b); });
  assert.ok(valid.length >= 1, `${valid.length} of ${on.g.junctions.length} junctions inside one extracted component`);
  // a fusion bridge is a clear line of cells: none of the wall cells ever carries shoot trail or ownership
  for (let x = 10; x < 150; x++) { const i = 46 * W + x; assert.equal(wall.g.pathOf[i], 0); assert.equal(wall.e.C[i], 0); }
  for (const j of wall.g.junctions) assert.ok(j.y < 46 || j.y > 47, `junction at ${j.y}`);
  // between consecutive cells of every path the line is clear (shoots may go round the wall's ends, never through it)
  for (const p of wall.g.paths.values()) for (let i = 1; i < p.cells.length; i++) {
    const ax = p.cells[i - 1] % W + 0.5, ay = ((p.cells[i - 1] / W) | 0) + 0.5, bx = p.cells[i] % W + 0.5, by = ((p.cells[i] / W) | 0) + 0.5;
    for (let s = 0; s <= 20; s++) assert.ok(!wall.e.isBlocked(wall.e.idx(ax + (bx - ax) * s / 20, ay + (by - ay) * s / 20)), "path passes through a wall");
  }
});

test("A06 reinforcement: fused, supported paths thicken into primary veins; an unsupported dead end thins and is pruned", () => {
  const { e, g } = twoVeins(true, false, 6); for (let i = 0; i < 400; i++) e.step();
  const prim = [...g.paths.values()].filter(p => p.primary);
  assert.ok(prim.length > 0, "a primary path");
  const meanOcc = (ks: number[]) => ks.reduce((s, k) => s + e.occ[k], 0) / Math.max(1, ks.length);
  let live: number[] = []; for (let i = 0; i < W * H; i++) if (e.occ[i] > 0.01) live.push(i);
  const pc = prim.flatMap(p => p.cells), pC = pc.reduce((s, k) => s + e.C[k], 0) / pc.length, lC = live.reduce((s, k) => s + e.C[k], 0) / live.length;
  assert.ok(meanOcc(pc) > meanOcc(live) && pC > lC, `primary occupancy ${meanOcc(pc).toFixed(3)} vs ${meanOcc(live).toFixed(3)}, trail ${pC.toFixed(2)} vs ${lC.toFixed(2)}`);   // thicker and busier than the average living cell
  // dead end into empty space, aggressive mode, short persistence
  const d = dish(3); for (let x = 20; x < 60; x++) { d.C[50 * W + x] = 10; d.occ[50 * W + x] = 0.5; }
  const h = d.ensureGrowth(); Object.assign(h.ctl, { perc: 1, fusion: true, branch: 0, mode: 2, persistence: 3, budget: 0 });
  h.push([{ t: 0, kind: "perc", s: 1, x: 58, y: 50 }]);
  let stopped: number[] | null = null, cAt = 0;
  for (let i = 0; i < 600; i++) { d.step(); const p = [...h.paths.values()][0]; if (p && !p.growing && !stopped) { stopped = p.cells.slice(); cAt = stopped.reduce((s, k) => s + d.C[k], 0) / stopped.length; } }
  assert.ok(stopped && stopped.length > 5, "the shoot grew");
  const cEnd = stopped!.reduce((s, k) => s + d.C[k], 0) / stopped!.length;
  assert.ok(cEnd < cAt * 0.5, `thinned ${cAt.toFixed(2)} → ${cEnd.toFixed(2)}`);
  assert.equal(h.paths.size, 0, "pruned after its persistence"); assert.ok(h.n.retracted >= 1);
});

test("A07 bloom: one cumulative tree that opens fast and extends with the events, holds through a short gap and lets go in long silence", () => {
  const e = dish(5); for (let x = 60; x < 100; x++) for (let y = 48; y < 53; y++) { e.C[y * W + x] = 8; e.occ[y * W + x] = 0.4; e.vein[y * W + x] = 0.3; }
  const g = e.ensureGrowth(); Object.assign(g.ctl, { bloom: 1, bloomDrive: 0.8, persistence: 5, extent: 60 });
  const cells = () => [...g.paths.values()].filter(p => p.kind === 2).reduce((s, p) => s + p.cells.length, 0);
  const seen: number[] = [];
  for (let k = 0; k < 4; k++) { g.push([{ t: k * 2, kind: "bloom", s: 1, x: 80, y: 50 }]); for (let i = 0; i < 64; i++) e.step(); seen.push(cells()); }
  const root = g.bloomRoot!; assert.ok(root, "rooted");
  assert.ok(seen[1] >= seen[0] && seen[0] > 200, `a sudden bloom: most of the bush within the first two events: ${seen}`);
  for (let k = 1; k < seen.length; k++) assert.ok(seen[k] >= seen[k - 1], `cumulative (never shrinks while the music lasts): ${seen}`);
  assert.equal(g.bloomRoot, root, "the same tree, never respawned");
  const st = g.stats(e); assert.ok(st.bloomOrder >= 2 && st.bloomRadius > 15, `order ${st.bloomOrder} radius ${st.bloomRadius.toFixed(1)}`);
  g.ctl.bloomDrive = 0; for (let i = 0; i < 64; i++) e.step();   // 2 s gap
  assert.ok(cells() >= seen.at(-1)!, "holds through a short gap (nothing removed)");
  for (let i = 0; i < 32 * 26; i++) e.step();                     // 26 s of silence (the last swell fades over ~8 s, then 5 s hold, then it lets go)
  assert.equal(cells(), 0, "dissolved"); assert.equal(g.bloomRoot, null);
});

test("A08 sample chop: off-grid timestamps consumed once in order; chop and percussion amounts are independent", () => {
  const ts = [0.2, 0.39, 0.83, 1.01, 1.12, 1.88, 2.63];
  const run = (perc: number, chop: number) => { const { e, g } = twoVeins(true); g.queue = []; Object.assign(g.ctl, { perc, chop, angular: 1 }); g.push(ts.map(t => ({ t, kind: "chop" as const, s: 1, x: 60, y: 40 }))); for (let i = 0; i < 40; i++) e.step(); return g; };
  const a = run(0, 1), b = run(1, 0);
  assert.deepEqual(a.consumed, ts); assert.equal(a.queue.length, 0);
  assert.ok(a.n.births > 0); assert.equal(b.n.births, 0);
});

test("A04 atmosphere drift: food wanders within its radius, never onto walls, and returns smoothly when switched off", () => {
  const e = dish(9); e.addFood({ x: 80, y: 50, r: 4, amount: 1, consumable: false }); for (let x = 70; x < 90; x++) e.env[56 * W + x] = 1; e.markFood();
  const g = e.ensureGrowth(), R = 0.03 * H; Object.assign(g.ctl, { drift: 0.03 });
  let max = 0, jump = 0, px = 80, py = 50;
  for (let i = 0; i < 3000; i++) { e.step(); const f = e.food[0]; max = Math.max(max, Math.hypot(f.x - 80, f.y - 50)); jump = Math.max(jump, Math.hypot(f.x - px, f.y - py)); px = f.x; py = f.y; assert.ok(!e.isBlocked(e.idx(f.x, f.y))); }
  assert.ok(max > 0.5 && max <= R + 1e-6, `moved ${max.toFixed(2)} of ${R}`); assert.ok(jump < 0.6, `largest step ${jump.toFixed(2)}`);
  g.ctl.drift = 0; for (let i = 0; i < 600; i++) e.step();
  assert.deepEqual([e.food[0].x, e.food[0].y], [80, 50]);
});

test("A01/P02 baseline: physical influence 0 sends no growth; an idle growth module leaves the simulation bit-identical; off removes it", () => {
  const mod = new Modulator(7, { ...DEFAULT_SETTINGS, physical: 0 });
  const g = mod.growth([{ t: 1, strength: 1, cls: { pulse: 1, fracture: 0, chop: 1, perc: 1, section: 1 }, motif: 0 }], 1 / 32);
  for (const k of ["perc", "chop", "bloom", "pulse", "atmos", "fracture", "phys"] as const) assert.equal(g.ctl[k], 0);
  assert.ok(g.events.every(e => e.kind !== "bloom"), "waves may still start (visual influence), nothing structural");
  const a = twoVeins(true).e, b = twoVeins(true).e; a.growth = null; b.growth!.queue = []; Object.assign(b.growth!.ctl, g.ctl); b.growth!.push(g.events);
  for (let i = 0; i < 50; i++) { a.step(); b.step(); }
  assert.equal(hash(a), hash(b));
  const c = twoVeins(true); for (let i = 0; i < 40; i++) c.e.step(); c.g.off = true; Object.assign(c.g.ctl, { persistence: 2 });
  for (let i = 0; i < 2000 && c.e.growth; i++) c.e.step();
  assert.equal(c.e.growth, null, "module released after everything finished");
});
