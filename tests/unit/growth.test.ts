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

test("A07 bloom divides the gaps into cells: thin arcs cross a gap and join the far vein; arcs that join nothing vanish", () => {
  // one big empty cell: a rectangle of veins 80 x 40
  const e = dish(5);
  for (let x = 40; x <= 120; x++) for (let y = 30; y <= 70; y++) if ((x <= 41 || x >= 119 || y <= 31 || y >= 69)) { const i = y * W + x; e.C[i] = 10; e.occ[i] = 0.6; e.vein[i] = 0.4; }
  for (let x = 40; x <= 120; x += 3) { e.spawn(x + 0.5, 30.5, 0.3, 1); e.spawn(x + 0.5, 69.5, 0.3, 1); }
  const g = e.ensureGrowth(); Object.assign(g.ctl, { bloom: 1, bloomDrive: 0.8, phys: 1 });
  for (let k = 0; k < 4; k++) { g.push([{ t: k * 2, kind: "bloom", s: 1, x: 80, y: 31 }]); for (let i = 0; i < 64; i++) e.step(); }
  for (let i = 0; i < 32 * 6; i++) e.step();   // every arc finishes
  const arcs = [...(g as unknown as { paths: Map<number, { ghost?: boolean; fused: boolean; growing: boolean; cells: number[] }> }).paths.values()].filter(p => p.ghost && !p.growing);   // finished arcs (the swell keeps starting new ones)
  console.log(`# bloom: ${g.n.arcs} arcs drawn, ${arcs.length} finished and kept, fusions ${g.n.fusions}`);
  assert.ok(g.n.arcs >= 6, `${g.n.arcs} arcs`);
  assert.ok(arcs.length >= 2, "some arcs crossed the gap and stayed: new cell walls");
  assert.ok(arcs.every(p => p.fused), "an arc that joined nothing is gone");
  let inside = 0; for (const p of arcs) for (const k of p.cells) { const x = k % W, y = (k / W) | 0; if (x > 44 && x < 116 && y > 34 && y < 66) inside++; }
  assert.ok(inside > 20, `the walls run through the gap (${inside} cells inside)`);
});

test("pulse: each beat rings a hub with connected arcs, a little wider each time (swelling circles)", () => {
  const e = dish(6); e.addFood({ x: 80, y: 50, r: 4, amount: 1, consumable: false } as never); e.markFood();
  for (let y = 40; y <= 60; y++) for (let x = 70; x <= 90; x++) { const i = y * W + x; e.C[i] = 10; e.occ[i] = 1; e.vein[i] = 0.5; }
  e.addColony(80, 50, 6, 1500);
  const g = e.ensureGrowth(); Object.assign(g.ctl, { pulse: 0.8, phys: 1 });
  for (let i = 0; i < 40; i++) e.step();   // the hub registers
  const radii: number[] = [];
  for (let k = 0; k < 4; k++) {
    const before = (g as unknown as { tips: { bend?: number; x: number; y: number }[] }).tips.length;
    g.push([{ t: k, kind: "pulse", s: 1, x: -1, y: -1 }]); e.step();
    const ring = (g as unknown as { tips: { bend?: number; ox: number; oy: number }[] }).tips.filter(t => t.bend).slice(-4);
    radii.push(ring.length ? Math.round(ring.reduce((s, t) => s + Math.hypot(t.ox - 80, t.oy - 50), 0) / ring.length) : 0);
    for (let i = 0; i < 31; i++) e.step(); void before;
  }
  console.log(`# pulse rings: ${g.n.rings} arcs, radii ${radii}`);
  assert.ok(g.n.rings >= 12, `${g.n.rings} ring arcs`);
  for (let k = 1; k < radii.length; k++) assert.ok(radii[k] > radii[k - 1], `the circles swell: ${radii}`);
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

test("fracture quake: a fault cuts every tube it crosses, pushes the sides apart, grows thin chains; junctions are found", () => {
  const e = new Engine(W, H, 5, { growth: 0, starve: 0 }), g = e.ensureGrowth();
  // a T of tubes 3 cells wide: a band y 49..51 across, and a stem x 79..81 down from it
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if ((y >= 49 && y <= 51 && x >= 10 && x < 150) || (x >= 79 && x <= 81 && y > 51 && y < 95)) { e.occ[y * W + x] = 1; e.C[y * W + x] = 5; }
  assert.ok(g.junction(e, 80, 50), "where the stem meets the band: a junction");
  assert.ok(!g.junction(e, 30, 50) && !g.junction(e, 80, 80), "inside a plain tube: none");
  { // a thick T (11 cells wide): still a junction where the stem meets the band, none along a plain stretch
    const t = new Engine(W, H, 5, { growth: 0, starve: 0 }), gt = t.ensureGrowth();
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if ((y >= 45 && y <= 55 && x >= 10 && x < 150) || (x >= 75 && x <= 85 && y > 55 && y < 95)) t.occ[y * W + x] = 1;
    assert.ok(gt.junction(t, 80, 54) && !gt.junction(t, 30, 50), "thick tubes: junction found at the T only");
  }
  const before = e.occ.reduce((s, v) => s + (v > 0.3 ? 1 : 0), 0);
  (g as unknown as { shake(e: Engine, f: number): void }).shake(e, 1);
  const q = g.quake!; assert.ok(q && g.quakes === 1, "a quake");
  const after = e.occ.reduce((s, v) => s + (v > 0.3 ? 1 : 0), 0);
  let scar = 0; for (let i = 0; i < e.occ.length; i++) if (e.occ[i] === 0 && e.C[i] !== 0) scar++;
  assert.equal(scar, 0, "empty dish is never touched: no scar line");
  assert.ok(before - after > 4, `the fault cut ${before - after} living cells, thick or thin`);
  assert.ok(g.n.chains >= 4, `thin chains started: ${g.n.chains} (the organism had none)`);
  // the sides move apart: agents next to the fault end further from it with the quake than without
  const spread = (on: boolean) => {
    const f = new Engine(W, H, 9, { growth: 0, starve: 0 }), h = f.ensureGrowth(); Object.assign(h.ctl, { phys: 1, spt: 1 / 32 });
    for (let j = 0; j < 400; j++) f.spawn(q.x + (j % 20 - 10) * q.tx + ((j / 20 | 0) - 10) * 0.5 * -q.ty, q.y + (j % 20 - 10) * q.ty + ((j / 20 | 0) - 10) * 0.5 * q.tx, 0, 1);
    for (let k = 0; k < 30; k++) { h.quake = on ? { ...q, left: 1 } : null; f.step(); }
    let s = 0; for (let i = 0; i < f.n; i++) s += Math.abs((f.ay[i] - q.y) * q.tx - (f.ax[i] - q.x) * q.ty); return s / f.n;
  };
  const a = spread(true), b = spread(false);
  console.log(`# quake: cut ${before - after} cells, ${g.n.chains} chains, mean distance from fault ${b.toFixed(1)} -> ${a.toFixed(1)}`);
  assert.ok(a > b + 1.5, "the sides separate");
});

test("families: chop grows on a 60° lattice, atmosphere draws long wisps and nuclei follow their drifting lumps, bloom's breeze moves the agents", () => {
  // sample chop: every chop shoot points along a multiple of 60°
  const c = twoVeins(true); Object.assign(c.g.ctl, { perc: 0, chop: 1, angular: 1 });
  for (let k = 0; k < 6; k++) c.g.push([{ t: k * 0.2, kind: "chop", s: 1, x: 40 + k * 15, y: 40 }]);
  let chops = 0, off = 0; for (let k = 0; k < 60; k++) { c.e.step(); for (const t of (c.g as unknown as { tips: { kind: number; dir: number }[] }).tips) if (t.kind === 1) { chops++; const r = t.dir / (Math.PI / 3); if (Math.abs(r - Math.round(r)) > 1e-6) off++; } }
  assert.ok(chops > 20 && off === 0, `${chops} chop tip-steps, ${off} off the lattice`);
  // atmosphere: wispy strands that run long
  const a = twoVeins(true); Object.assign(a.g.ctl, { perc: 0, atmos: 0.9 });
  for (let k = 0; k < 32 * 6; k++) a.e.step();
  const wl = Math.max(0, ...[...(a.g as unknown as { paths: Map<number, { cells: number[] }> }).paths.values()].map(p => p.cells.length));
  assert.ok(a.g.n.wisps >= 2 && wl > 25, `${a.g.n.wisps} wisps, longest path ${wl} cells`);
  // a nucleus follows its lump as it drifts (no longer pinned to where it was first found)
  {
    const e = dish(3), g = e.ensureGrowth(), find = () => (g as unknown as { findNuclei(e: Engine): void }).findNuclei(e);
    const lump = (cx: number) => { e.occ.fill(0); for (let y = 44; y <= 56; y++) for (let x = cx - 6; x <= cx + 6; x++) if (Math.hypot(x - cx, y - 50) <= 6.5) e.occ[y * W + x] = 2; };
    lump(80); find(); const x0 = g.nuclei[0]?.x; lump(84); find(); const x1 = g.nuclei[0]?.x;
    assert.ok(x0 !== undefined && x1 !== undefined && x1 - x0 >= 1.5, `nucleus ${x0} -> ${x1} as its lump moved 4 cells`);
  }
  // bloom: the breeze pushes the agents downwind
  const wind = (on: boolean) => {
    const e = dish(4), g = e.ensureGrowth(); Object.assign(g.ctl, on ? { bloom: 1, bloomDrive: 1, phys: 1 } : { phys: 1 });
    for (let j = 0; j < 300; j++) e.spawn(40 + (j % 30) * 2, 30 + ((j / 30) | 0) * 4, 0, 1);
    const x0 = Float32Array.from(e.ax.subarray(0, e.n)); for (let k = 0; k < 30; k++) e.step();
    let s = 0; for (let i = 0; i < x0.length; i++) s += e.ax[i] - x0[i]; return s / x0.length;
  };
  const bw = wind(true), bn = wind(false);
  assert.ok(bw > bn + 1, `downwind drift ${bw.toFixed(1)} vs ${bn.toFixed(1)} cells`);
});
