// Distributed nodal signalling: waves start at the organism's own nodes, travel through its biomass and move real agents.
import { test } from "node:test";
import assert from "node:assert/strict";
import { Engine } from "../../apps/slime/src/sim/engine.ts";

const W = 200, H = 100;
/** A straight vein along y = 50 from x = 20 to 180 inside a corridor (walls at y = 40 and 60), food at the left end, settled for 150 ticks. */
function vein(seed = 3) {
  const e = new Engine(W, H, seed, { growth: 0, starve: 0, explorers: 0, foodWeight: 0, foodLog: 0 });
  for (let x = 0; x < W; x++) for (let y = 0; y < H; y++) if (x === 0 || y === 0 || x === W - 1 || y === H - 1 || ((y === 40 || y === 60) && x > 8 && x < W - 8)) e.env[y * W + x] = 1;
  e.addFood({ x: 20, y: 50, r: 4, amount: 1, consumable: false } as never);
  for (let x = 20; x <= 180; x++) for (let y = 48; y <= 52; y++) { const i = y * W + x; e.C[i] = 10; e.occ[i] = 1; }
  for (let x = 20; x <= 180; x++) e.spawn(x + 0.5, 50.5, 1.5, 6);
  for (let i = 0; i < 150; i++) e.step();
  return e;
}
/** Mean distance from the vein axis of agents in a window of x, per tick, with and without one pulse fired at t = 0. */
function spread(fire: boolean, x0: number, x1: number, ticks = 40) {
  const e = vein(), g = e.ensureGrowth(); Object.assign(g.ctl, { phys: fire ? 1 : 0, spt: 1 / 32 });
  e.step();   // nodes are set on the module's first tick
  if (fire) g.push([{ t: 0, kind: "pulse", s: 1, x: -1, y: -1 }]);
  const out: number[] = [];
  for (let k = 0; k < ticks; k++) { e.step(); let s = 0, n = 0; for (let i = 0; i < e.n; i++) if (e.ax[i] >= x0 && e.ax[i] < x1) { s += Math.abs(e.ay[i] - 50.5); n++; } out.push(s / Math.max(1, n)); }
  return { out, g, e };
}

test("signals: each food node is a source; distances follow the biomass and stay unreachable across empty space", () => {
  const e = vein(); const g = e.ensureGrowth(); e.step();
  assert.equal(g.sig.nodes.length, 1);
  const d0 = g.sig.dist[0], at = (x: number, y: number) => d0[y * W + x];
  assert.ok(at(100, 50) > 60 && at(100, 50) < 100, `along the vein: ${at(100, 50)}`);
  assert.equal(at(100, 85), 65535, "no biomass between: never reached");
});

test("signals: agents spread off the vein when the front reaches them, later where it arrives later, and draw back in after", () => {
  const near = spread(true, 35, 55), far = spread(true, 115, 135), base = spread(false, 35, 55), baseFar = spread(false, 115, 135);
  const peak = (a: number[], b: number[]) => { let m = 0, at = 0; a.forEach((v, i) => { if (v - b[i] > m) { m = v - b[i]; at = i; } }); return { m, at }; };
  const pn = peak(near.out, base.out), pf = peak(far.out, baseFar.out);
  assert.ok(pn.m > 0.6, `near the node agents spread by ${pn.m.toFixed(2)} cells`);
  assert.ok(pf.m > 0.4, `far along the vein: ${pf.m.toFixed(2)} cells`);
  assert.ok(pf.at > pn.at, `the front arrives later further away (tick ${pn.at} vs ${pf.at})`);
  assert.ok(near.out.at(-1)! - base.out.at(-1)! < pn.m * 0.6, "contracts again after the wake");
});

test("signals: moving a food source moves its signalling origin; waves die out in silence and the module is released", () => {
  const e = vein(), g = e.ensureGrowth(); e.step();
  assert.deepEqual([g.sig.nodes[0].x, g.sig.nodes[0].y], [20, 50]);
  e.food[0].x = 60; e.markFood();
  for (let i = 0; i < 33; i++) e.step();
  assert.deepEqual([g.sig.nodes[0].x, g.sig.nodes[0].y], [60, 50], "the node follows the food");
  assert.ok(g.sig.dist[0][50 * W + 60] === 0 && g.sig.dist[0][50 * W + 100] > 30 && g.sig.dist[0][50 * W + 100] < 60, "distances are measured from the new place");
  Object.assign(g.ctl, { phys: 1 }); g.push([{ t: 0, kind: "pulse", s: 1, x: -1, y: -1 }]); e.step();
  assert.ok(g.sig.waves.length > 0);
  g.off = true;   // the music stops
  for (let i = 0; i < 32 * 4 && e.growth; i++) e.step();
  assert.equal(g.sig.waves.length, 0, "waves attenuate and end");
  assert.equal(e.growth, null, "nothing left: the engine drops the module and runs the ordinary simulation");
});
