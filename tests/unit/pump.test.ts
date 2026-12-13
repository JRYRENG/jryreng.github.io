// Rhythmic transport (gates B, C, E, F, G): hubs contract on the beat and send packets of real agents through the tubes.
import { test } from "node:test";
import assert from "node:assert/strict";
import { Engine } from "../../apps/slime/src/sim/engine.ts";

const W = 200, H = 100;
/** A corridor (walls at y = 40 / 60) holding a vein from x = 20 to x = `end`, food hubs at the given x on y = 50, settled. */
function tube(hubs: number[], end = 180, seed = 3) {
  const e = new Engine(W, H, seed, { growth: 0, starve: 0, explorers: 0, foodWeight: 0, foodLog: 0 });
  for (let x = 0; x < W; x++) for (let y = 0; y < H; y++) if (x === 0 || y === 0 || x === W - 1 || y === H - 1 || ((y === 40 || y === 60) && x > 8 && x < W - 8)) e.env[y * W + x] = 1;
  for (const x of hubs) e.addFood({ x, y: 50, r: 4, amount: 1, consumable: false } as never);
  for (let x = 20; x <= end; x++) for (let y = 48; y <= 52; y++) { const i = y * W + x; e.C[i] = 10; e.occ[i] = 1; }
  for (let x = 20; x <= end; x++) e.spawn(x + 0.5, 50.5, 1.5, 6);
  for (let i = 0; i < 150; i++) e.step();
  const g = e.ensureGrowth(); Object.assign(g.ctl, { phys: 1, spt: 1 / 32, perc: 0, chop: 0 });
  e.step();   // the module's first tick sets the nodes
  return { e, g };
}
const near = (e: Engine, x: number, r = 10) => { let n = 0; for (let i = 0; i < e.n; i++) if (Math.hypot(e.ax[i] - x, e.ay[i] - 50) <= r && !e.pk[i]) n++; return n; };
/** Every agent is either free or in exactly one live packet; the population only changes by counted births and deaths. */
function ledger(e: Engine, n0: number, b0: number, d0: number) {
  const g = e.growth!, P = g.pump; let members = 0;
  for (let i = 0; i < e.n; i++) if (e.pk[i]) { assert.ok(P.packets.has(e.pk[i]), "a tagged agent belongs to a live packet"); members++; }
  assert.equal(e.n - n0, (e.born - b0) - (e.died - d0), "agents: no mass created or lost outside counted births and deaths");
  assert.equal(P.n.ejected, P.n.absorbed + P.n.dispersed + P.n.recovered + members, "every ejected agent is in flight or accounted for");
  for (let i = 0; i < e.n; i++) assert.ok(!e.isBlocked(e.idx(e.ax[i], e.ay[i])), "no agent inside a wall");
}

test("B: one beat contracts the donor; packets travel the tube and are absorbed at the receiver (no teleport)", () => {
  const { e, g } = tube([20, 180]), n0 = e.n, b0 = e.born, d0 = e.died;
  const donor0 = near(e, 20);
  g.push([{ t: 0, kind: "pulse", s: 1, x: -1, y: -1 }]);
  let minDonor = donor0, track: number[] = [], absorbedAt = -1;
  for (let k = 0; k < 32 * 6; k++) {
    e.step(); ledger(e, n0, b0, d0);
    minDonor = Math.min(minDonor, near(e, 20));
    const p = [...g.pump.packets.values()].filter(q => q.dx > 0).sort((a, b) => b.x - a.x)[0];
    if (p) { if (track.length) assert.ok(p.x - track.at(-1)! <= 3, "a packet moves a few cells per tick, never jumps"); track.push(p.x); }
    if (absorbedAt < 0 && g.pump.n.absorbed > 0) absorbedAt = k;
  }
  assert.ok(g.pump.n.ejected >= 20, `ejected ${g.pump.n.ejected} agents`);
  assert.ok(minDonor < donor0 * 0.8, `donor shrinks: ${donor0} → ${minDonor}`);
  assert.ok(track.length > 20 && track.at(-1)! > 150, `packet travelled to x = ${track.at(-1)?.toFixed(0)}`);
  assert.ok(absorbedAt > 0 && g.pump.n.absorbed > 0, `absorbed ${g.pump.n.absorbed} at the receiver (tick ${absorbedAt})`);
});

test("B: the ripple from a contracting hub changes the trajectories of agents it passes", () => {
  const run = (ripple: number) => {
    const { e, g } = tube([20, 180], 180, 5); Object.assign(g.ctl, { ripple, contract: 0 });
    g.push([{ t: 0, kind: "pulse", s: 1, x: -1, y: -1 }]);
    const at: number[][] = []; for (let k = 0; k < 40; k++) { e.step(); const xs: number[] = []; for (let i = 0; i < e.n; i++) if (e.ax[i] > 70 && e.ax[i] < 90) xs.push(i); at.push([...xs.map(i => e.ax[i])]); }
    return e;
  };
  const a = run(1), b = run(0);
  let moved = 0; for (let i = 0; i < Math.min(a.n, b.n); i++) if (Math.hypot(a.ax[i] - b.ax[i], a.ay[i] - b.ay[i]) > 0.5) moved++;
  assert.ok(moved > 100, `${moved} agents end in a different place with the ripple than without`);
});

test("C: synchronous beats on both hubs still transport both ways", () => {
  const { e, g } = tube([20, 180]);
  g.push([{ t: 0, kind: "pulse", s: 1, x: -1, y: -1 }]);
  let right = 0, left = 0;
  for (let k = 0; k < 20; k++) { e.step(); for (const p of g.pump.packets.values()) { if (p.dx > 0.5) right++; if (p.dx < -0.5) left++; } }
  assert.ok(right > 0 && left > 0, `packets leave both hubs (right ${right}, left ${left})`);
});

test("F + E: a wall cutting the tube stalls the packet; its agents are released where it stands, mass conserved", () => {
  const { e, g } = tube([20, 180]), n0 = e.n, b0 = e.born, d0 = e.died;
  g.push([{ t: 0, kind: "pulse", s: 1, x: -1, y: -1 }]);
  for (let k = 0; k < 12; k++) e.step();
  e.paint(100, 50, 3, 1);   // the tube is cut ahead of the packet (agents in the wall are culled and counted)
  for (let k = 0; k < 32 * 7; k++) { e.step(); ledger(e, n0, b0, d0); }
  assert.equal(g.pump.packets.size, 0, "no glob stays stranded");
  assert.ok(g.pump.n.recovered + g.pump.n.absorbed > 0);
});

test("G: a packet that reaches an unfinished tube end disperses its agents outward and starts new growth there", () => {
  const { e, g } = tube([20], 110), n0 = e.n, b0 = e.born, d0 = e.died;
  Object.assign(g.ctl, { conversion: 1 });
  g.push([{ t: 0, kind: "pulse", s: 1, x: -1, y: -1 }]);
  const births0 = g.n.births;
  for (let k = 0; k < 32 * 4; k++) { e.step(); ledger(e, n0, b0, d0); }
  assert.ok(g.pump.n.dispersed > 0, `dispersed ${g.pump.n.dispersed} agents at the tip`);
  assert.ok(g.n.births > births0, "a shoot carries on from the tube end");
  let beyond = 0; for (let i = 0; i < e.n; i++) if (e.ax[i] > 113) beyond++;
  assert.ok(beyond > 5, `${beyond} agents beyond the old end`);
});

test("fracture shiver: each hub shakes the particles around it; far from every hub, and at fracture 0, nothing extra", () => {
  const jitter = (frac: number) => {
    const { e, g } = tube([20]); Object.assign(g.ctl, { fracture: frac });
    const prev = Float32Array.from(e.ax.subarray(0, e.n)), prevY = Float32Array.from(e.ay.subarray(0, e.n)); e.step();
    const m = (x0: number, x1: number) => { let s = 0, n = 0; for (let i = 0; i < e.n; i++) if (prev[i] >= x0 && prev[i] < x1) { s += Math.hypot(e.ax[i] - prev[i], e.ay[i] - prevY[i]); n++; } return s / n; };
    return { hub: m(20, 40), far: m(140, 180) };
  };
  const off = jitter(0), on = jitter(1);
  console.log(`# shiver step length: hub ${off.hub.toFixed(2)} -> ${on.hub.toFixed(2)}, far ${off.far.toFixed(2)} -> ${on.far.toFixed(2)}`);
  assert.ok(on.hub > off.hub * 1.3, "particles near the hub shiver");
  assert.ok(Math.abs(on.far - off.far) < 0.25 * off.far + 0.05, "beyond the hub's reach they move as before");
});

test("nuclei: the centre of a lumped mass (not a vein, not food) becomes a transport hub that contracts on the beat", () => {
  const { e, g } = tube([20]);
  for (let y = 44; y <= 56; y++) for (let x = 114; x <= 126; x++) { if (Math.hypot(x - 120, y - 50) > 6.5) continue; const i = y * W + x; e.occ[i] = 2; e.C[i] = 10; e.spawn(x + 0.5, y + 0.5, 0.3, 2); }
  for (let i = 0; i < 40; i++) e.step();   // past the next node refresh (every 32 ticks)
  const nu = g.sig.nodes.filter(n => n.key[0] === "n");
  console.log(`# nuclei: ${JSON.stringify(g.nuclei.map(n => [+n.x.toFixed(1), +n.y.toFixed(1), +n.r.toFixed(1)]))}`);
  assert.equal(nu.length, 1, "one nucleus: the lump; the plain vein and the food hub are not nuclei");
  assert.ok(Math.hypot(nu[0].x - 120, nu[0].y - 50) < 3, "at the lump's centre");
  const ej = g.pump.n.ejected; g.push([{ t: 0, kind: "pulse", s: 1, x: -1, y: -1 }]);
  for (let i = 0; i < 16; i++) e.step();
  assert.ok(g.pump.ripples.some(r => Math.hypot(r.x - nu[0].x, r.y - nu[0].y) < 1), "the nucleus sends its own ripple");
  assert.ok(g.pump.n.ejected > ej, "and pumps packets");
});

test("bloom: the beat's material grows new lines instead of pulsing between veins", () => {
  const run = (bloom: number) => { const { e, g } = tube([20, 180]); Object.assign(g.ctl, { bloom }); const b0 = g.n.births; g.push([{ t: 0, kind: "pulse", s: 1, x: -1, y: -1 }]); for (let i = 0; i < 8; i++) e.step(); return { ej: g.pump.n.ejected, births: g.n.births - b0 }; };
  const plain = run(0), bloom = run(1);
  assert.ok(plain.ej > 0 && plain.births === 0, `without bloom the beat pumps: ${JSON.stringify(plain)}`);
  assert.ok(bloom.ej === 0 && bloom.births >= 3, `under bloom it grows lines: ${JSON.stringify(bloom)}`);
});
