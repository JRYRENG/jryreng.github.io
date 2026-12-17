// Music from birth, and the beat drop: a spore that hears music develops differently from one in silence, and a drop
// vitalises the organism (a surge of shoots, new biomass and hard contractions) that settles back afterwards.
import { test } from "node:test";
import assert from "node:assert/strict";
import { Engine } from "../../apps/slime/src/sim/engine.ts";
import type { GrowEvent } from "../../apps/slime/src/sim/growth.ts";

const W = 200, H = 140, SPT = 1 / 32;
/** A fresh spore in an open dish with three food sources; `beats` returns the events for each tick (music), or none. */
function life(seconds: number, beats: (t: number) => GrowEvent[], snap?: (t: number, e: Engine) => void) {
  const e = new Engine(W, H, 11, { explorers: 0.05 });
  for (let x = 0; x < W; x++) for (let y = 0; y < H; y++) if (x === 0 || y === 0 || x === W - 1 || y === H - 1) e.env[y * W + x] = 1;
  for (const [x, y] of [[40, 40], [160, 50], [100, 115]]) e.addFood({ x, y, r: 4, amount: 1, consumable: false } as never);
  e.addColony(100, 70, 6, 6000);
  const ctl = { phys: 1, spt: SPT, perc: 0.8, chop: 0, pulse: 0.6, branch: 0.6, budget: 60 };
  for (let k = 0; k < seconds * 32; k++) {
    const t = k * SPT, ev = beats(t);
    if (ev.length) { const g = e.ensureGrowth(); Object.assign(g.ctl, ctl); g.push(ev); }
    e.step(); snap?.(t, e);
  }
  let net = 0; for (const v of e.occ) if (v > 0.5) net++;
  return { e, g: e.growth, net, occ: e.occ.slice() };
}
const beat = (t: number): GrowEvent[] => {   // 120 bpm: a bass pulse on every beat, a hit on the off-beats
  const k = Math.round(t * 32); return k % 16 === 0 ? [{ t, kind: "pulse", s: 0.9, x: -1, y: -1 }] : k % 16 === 8 ? [{ t, kind: "perc", s: 0.8, x: -1, y: -1 }] : [];
};

test("from birth: a spore that hears music orients and develops differently from one in silence", () => {
  const m = life(20, beat), s = life(20, () => []);
  let diff = 0; for (let i = 0; i < m.occ.length; i++) diff += Math.abs((m.occ[i] > 0.5 ? 1 : 0) - (s.occ[i] > 0.5 ? 1 : 0));
  const st = m.g!.stats(m.e);
  console.log(`# from birth: network cells music ${m.net} vs silence ${s.net}, differing ${diff}; births ${st.births}, fusions ${st.fusions}, contractions ${st.pump.contractions}, nuclei ${m.g!.nuclei.length}`);
  assert.equal(s.g, null, "silence: the ordinary simulation, no music module");
  assert.ok(st.pump.contractions > 0 && st.pump.ejected > 0, "the young organism pumps on the beat");
  assert.ok(st.births > 5, "and grows shoots on the hits");
  assert.ok(diff > 0.15 * Math.max(m.net, s.net), "its network is measurably different");
});

test("beat drop: a surge of shoots, new biomass and hard contractions in the seconds after it, then it settles", () => {
  const win = (with_: boolean) => {   // counters over the 2 s after t = 16 s
    const at: Record<string, number>[] = [];
    const r = life(24, t => { const ev = beat(t); if (with_ && Math.abs(t - 16) < SPT / 2) ev.push({ t, kind: "drop", s: 1.2, x: -1, y: -1 }); return ev; },
      (t, e) => { if (Math.abs(t - 15.9) < SPT / 2 || Math.abs(t - 17.9) < SPT / 2) { const st = e.growth!.stats(e); at.push({ births: st.births, spawned: st.spawned, ejected: st.pump.ejected, contractions: st.pump.contractions, fusions: st.fusions }); } });
    return { r, d: Object.fromEntries(Object.keys(at[0]).map(k => [k, at[1][k] - at[0][k]])) };
  };
  const a = win(true), b = win(false), ga = a.r.g!;
  console.log(`# drop, 2 s after: with ${JSON.stringify(a.d)} vs without ${JSON.stringify(b.d)}; vital left at 24 s ${ga.vital.toFixed(2)}`);
  assert.equal(ga.stats(a.r.e).drops, 1);
  const st = ga.stats(a.r.e);
  assert.ok(st.surge >= 20, `the drop itself bursts ${st.surge} shoots out over the organism`);
  assert.ok(a.d.births > b.d.births + 10, "more new shoots than the beat alone grows");
  assert.ok(a.d.spawned > b.d.spawned * 1.3, "energy becomes new biomass");
  assert.ok(a.d.fusions > b.d.fusions, "some of the new veins connect");
  // The drop makes every hub fire. Agents ejected per window is not a usable measure of "harder": the pump caps agents
  // in transit (MAX_MEMBERS), so after a drop the count is set by that cap, and with or without a drop it differs by less
  // than run-to-run drift (e.g. 699 vs 701 in the first 0.3 s). Count the contractions instead.
  assert.ok(a.d.contractions > b.d.contractions, "the hubs fire more contractions");
  assert.ok(ga.vital < 0.9, "the surge decays (under a third of its peak of 3)");
  const left = [...ga.paths.values()].filter(p => p.ghost), dead = left.filter(p => !p.fused && !p.growing);
  console.log(`# surge lines still present at 24 s: ${left.length} (connected ${left.filter(p => p.fused).length}, dead ends ${dead.length})`);
  assert.equal(dead.length, 0, "surge lines that found nothing left no trace");
});

test("beat drop amplifies whatever the music is doing, then lets go", () => {
  const e = new Engine(60, 40, 3, {}), g = e.ensureGrowth(), base = { perc: 0.4, chop: 0.3, bloom: 0.2, pulse: 0.3, atmos: 0.2, fracture: 0.2, bloomDrive: 0.3 };
  g.setCtl(base); assert.equal(g.ctl.perc, 0.4, "no drop: as sent");
  g.vital = 3; g.setCtl(base);
  for (const k of Object.keys(base) as (keyof typeof base)[]) assert.ok(g.ctl[k] > base[k] * 2, `${k} amplified: ${g.ctl[k]}`);
  g.setCtl(base); assert.ok(Math.abs(g.ctl.perc - 1.0) < 1e-9, "re-sent controls are amplified once, never compounded");
  g.vital = 0; g.setCtl(base); assert.equal(g.ctl.perc, 0.4, "after the drop: as sent");
});
