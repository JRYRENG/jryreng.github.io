import test from "node:test";
import assert from "node:assert/strict";
import { Engine, CELL, DEFAULT_PARAMS } from "../../apps/slime/src/sim/engine.ts";
import { costRaster, reference, score, compare, damageTrials, extract, thin, homeTerminals, type Net, type Pt } from "../../apps/slime/src/graph/network.ts";

const W = 60, H = 40;
const open = () => new Uint8Array(W * H);
const T: Pt[] = [{ x: 10.5, y: 20.5 }, { x: 50.5, y: 20.5 }];
// helper: network made of straight edges between points; terminals given as indices
function net(pts: Pt[], edges: [number, number][], terms: number[]): Net {
  return { nodes: pts.map((p, i) => ({ ...p, terminal: terms.indexOf(i) >= 0 ? terms.indexOf(i) : undefined })), edges: edges.map(([a, b]) => ({ a, b, pts: [pts[a], pts[b]] })) };
}

test("straight line between two terminals scores full E and K; empty scores zero", () => {
  const cost = costRaster(open(), true), ref = reference(T, cost, W, H);
  const s = score(net(T, [[0, 1]], [0, 1]), T, cost, W, H, ref);
  assert.equal(s.K, 100); assert.ok(s.E > 99.9, `E=${s.E}`); assert.ok(Math.abs(s.C - 50) < 1, `C=${s.C}`); assert.ok(s.completed);
  const e = score(net(T, [], [0, 1]), T, cost, W, H, ref);
  assert.equal(e.K, 0); assert.equal(e.C, 0); assert.equal(e.E, 0); assert.equal(e.S, 0); assert.ok(!e.completed);
});

test("tree, cycle and disconnected networks", () => {
  const P: Pt[] = [{ x: 10.5, y: 10.5 }, { x: 50.5, y: 10.5 }, { x: 30.5, y: 30.5 }, { x: 30.5, y: 15.5 }];
  const terms = P.slice(0, 3), cost = costRaster(open(), true), ref = reference(terms, cost, W, H);
  const tree = score(net(P, [[0, 3], [1, 3], [2, 3]], [0, 1, 2]), terms, cost, W, H, ref);
  const cyc = score(net(P, [[0, 1], [1, 2], [2, 0]], [0, 1, 2]), terms, cost, W, H, ref);
  const dis = score(net(P, [[0, 1]], [0, 1, 2]), terms, cost, W, H, ref);
  assert.equal(tree.K, 100); assert.equal(cyc.K, 100);
  assert.ok(Math.abs(dis.K - 100 / 3) < 1e-9);
  assert.ok(cyc.E > tree.E, "triangle is more direct"); assert.ok(tree.L < cyc.L, "tree is cheaper");
  const trials = [{ x: 20.5, y: 10.5, r: 3 }];   // cuts the tree's only route to terminal 0 and one side of the triangle
  const rt = score(net(P, [[0, 3], [1, 3], [2, 3]], [0, 1, 2]), terms, cost, W, H, ref, { trials });
  const rc = score(net(P, [[0, 1], [1, 2], [2, 0]], [0, 1, 2]), terms, cost, W, H, ref, { trials });
  assert.ok(rc.R > rt.R, `cycle more resilient (${rc.R} vs ${rt.R})`);
});

test("identical networks tie, weights validated, budget overspend invalid", () => {
  const cost = costRaster(open(), true), ref = reference(T, cost, W, H), n = net(T, [[0, 1]], [0, 1]);
  assert.equal(compare(score(n, T, cost, W, H, ref), score(n, T, cost, W, H, ref)), "tie");
  assert.throws(() => score(n, T, cost, W, H, ref, { weights: { C: 0, E: 0, R: 0, K: 0 } }), /above zero/);
  assert.throws(() => score(n, T, cost, W, H, ref, { weights: { C: -1, E: 1, R: 0, K: 0 } }), /non-negative/);
  assert.throws(() => score(n, [T[0]], cost, W, H, ref), /two terminals/);
  const b = score(n, T, cost, W, H, ref, { budget: 10 });
  assert.ok(b.overBudget && !b.completed);
});

test("crossing lines without a junction are not connected", () => {
  const P: Pt[] = [{ x: 10.5, y: 20.5 }, { x: 50.5, y: 20.5 }, { x: 30.5, y: 5.5 }, { x: 30.5, y: 35.5 }];
  const cost = costRaster(open(), true), ref = reference(P, cost, W, H);
  const s = score(net(P, [[0, 1], [2, 3]], [0, 1, 2, 3]), P, cost, W, H, ref);
  assert.ok(Math.abs(s.K - 100 * 2 / 6) < 1e-9, `K=${s.K}`);
});

test("expensive terrain raises cost; duplicate paths are paid once; walls invalidate", () => {
  const env = open(); for (let y = 0; y < H; y++) for (let x = 25; x < 35; x++) env[y * W + x] = CELL.HAZARD;
  const cost = costRaster(env, true), ref = reference(T, cost, W, H), n = net(T, [[0, 1]], [0, 1]);
  const plain = score(n, T, costRaster(open(), true), W, H, reference(T, costRaster(open(), true), W, H));
  assert.ok(score(n, T, cost, W, H, ref).L > plain.L + 20);
  const dup: Net = { nodes: n.nodes, edges: [n.edges[0], { ...n.edges[0] }, { a: 1, b: 0, pts: [...n.edges[0].pts].reverse() }] };
  assert.ok(Math.abs(score(dup, T, cost, W, H, ref).L - score(n, T, cost, W, H, ref).L) < 1e-9);
  const wall = open(); for (let y = 0; y < H; y++) wall[y * W + 30] = CELL.WALL; for (let y = 0; y < 3; y++) wall[y * W + 30] = 0;
  const wc = costRaster(wall, true), wref = reference(T, wc, W, H), ws = score(n, T, wc, W, H, wref);
  assert.equal(ws.invalidEdges, 1); assert.equal(ws.K, 0);
  assert.ok(wref.b[0][1] > 50, `reference detours around the wall (${wref.b[0][1]})`);
});

test("damage trials are seeded and reproducible", () => {
  const cost = costRaster(open(), true), ref = reference(T, cost, W, H);
  assert.deepEqual(damageTrials(ref, W, 10, 4, 99), damageTrials(ref, W, 10, 4, 99));
  assert.notDeepEqual(damageTrials(ref, W, 10, 4, 99), damageTrials(ref, W, 10, 4, 100));
});

test("thinning a thick bar gives a 1-pixel line", () => {
  const m = new Uint8Array(W * H); for (let y = 17; y < 24; y++) for (let x = 5; x < 55; x++) m[y * W + x] = 1;
  const s = thin(m, W, H); for (let x = 10; x < 50; x++) { let c = 0; for (let y = 0; y < H; y++) c += s[y * W + x]; assert.equal(c, 1, `column ${x}`); }
});

test("extraction of a real slime run connects two food sources around an obstacle, never through it", () => {
  const e = new Engine(120, 80, 3);
  for (let y = 10; y < 70; y++) for (let x = 58; x < 62; x++) e.paint(x, y, 0, CELL.WALL);
  const food = [{ x: 30.5, y: 40.5 }, { x: 90.5, y: 40.5 }];
  for (const f of food) e.addFood({ ...f, r: 4, amount: 1, max: 1, consumable: false });
  e.spawn(30, 40, 6, 3000); e.spawn(90, 40, 6, 3000);
  for (let i = 0; i < 1500; i++) e.step();
  const cost = costRaster(e.env, true), { net: g } = extract(e.occ, cost, 120, 80, food);
  const ref = reference(food, cost, 120, 80), s = score(g, food, cost, 120, 80, ref);
  assert.equal(s.invalidEdges, 0, "no extracted edge passes through the wall");
  for (const ed of g.edges) for (const p of ed.pts) assert.ok(!(p.x >= 58 && p.x < 62 && p.y >= 10 && p.y < 70));
  console.log(`  slime run: K=${s.K.toFixed(1)} E=${s.E.toFixed(1)} C=${s.C.toFixed(1)} segments=${g.edges.length}`);
});

test("resolution: same geometry at 2x grid gives the same E and K", () => {
  const s1 = (() => { const c = costRaster(open(), true), r = reference(T, c, W, H); return score(net(T, [[0, 1]], [0, 1]), T, c, W, H, r); })();
  const T2 = T.map(p => ({ x: p.x * 2, y: p.y * 2 })), c2 = costRaster(new Uint8Array(W * H * 4), true), r2 = reference(T2, c2, W * 2, H * 2);
  const s2 = score(net(T2, [[0, 1]], [0, 1]), T2, c2, W * 2, H * 2, r2);
  assert.ok(Math.abs(s1.E - s2.E) < 1 && s1.K === s2.K && Math.abs(s1.C - s2.C) < 1);
});

test("homeTerminals: only food joined to the spore's component counts", () => {
  const net = { nodes: [{ x: 0, y: 0 }, { x: 10, y: 0, terminal: 0 }, { x: 20, y: 0, terminal: 1 }, { x: 50, y: 0, terminal: 2 }, { x: 60, y: 0, terminal: 3 }],
    edges: [{ a: 0, b: 1, pts: [] }, { a: 1, b: 2, pts: [] }, { a: 3, b: 4, pts: [] }] };
  assert.deepEqual(homeTerminals(net, { x: 1, y: 0 }, 3).sort(), [0, 1]);
  assert.deepEqual(homeTerminals(net, { x: 200, y: 0 }, 3), []);
});

test("reshape: keeps the biomass, is deterministic per seed, and changes the run", () => {
  const make = () => { const e = new Engine(W, H, 3); e.spawn(30, 20, 8, 400); for (let i = 0; i < 50; i++) e.step(); return e; };
  const a = make(), b = make(), c = make(), n = a.n;
  a.reshape(77); b.reshape(77); c.reshape(78);
  assert.equal(a.n, n);
  for (let i = 0; i < 30; i++) { a.step(); b.step(); c.step(); }
  assert.deepEqual(a.ax, b.ax);
  assert.notDeepEqual(a.ax, c.ax);
});
