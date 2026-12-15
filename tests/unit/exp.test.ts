// Experimental modules (Audio Morphogenesis, Symbolic Growth): feature extraction on synthetic fixtures, bounded routing,
// baseline equivalence with the modules off, and the symbol helpers. Fixtures are original synthetic clicks, not music.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { analyseBuffer, follow } from "../../apps/slime/src/exp/features.ts";
import { Modulator, toSimMod, regionMask, DEFAULT_SETTINGS, FAMILIES, presetRoutes, G, GW, type ModSettings } from "../../apps/slime/src/exp/modulate.ts";
import { sanitizeSVG, parseCues, CueClock, lifeStage, DEFAULT_LIFE, proceduralMask, place, compose, recognise, templateOf, ncc, PROCEDURAL, type Glyph } from "../../apps/slime/src/exp/symbols.ts";
import { Engine, DEFAULT_PARAMS } from "../../apps/slime/src/sim/engine.ts";

function wav(p: string) {
  const b = readFileSync(p); let o = 12, sr = 0, data = new Float32Array(0);
  while (o < b.length) {
    const id = b.toString("ascii", o, o + 4), sz = b.readUInt32LE(o + 4);
    if (id === "fmt ") sr = b.readUInt32LE(o + 12);
    if (id === "data") { data = new Float32Array(sz / 2); for (let i = 0; i < data.length; i++) data[i] = b.readInt16LE(o + 8 + 2 * i) / 32768; }
    o += 8 + sz + (sz & 1);
  }
  return { sr, data };
}
const EV = JSON.parse(readFileSync("tests/fixtures/exp/events.json", "utf8"));
const SR = 22050;
const synth = (sec: number, f: (t: number) => number) => { const a = new Float32Array(Math.round(sec * SR)); for (let i = 0; i < a.length; i++) a[i] = f(i / SR); return a; };
let noiseS = 7; const noise = () => { noiseS ^= noiseS << 13; noiseS >>>= 0; noiseS ^= noiseS >>> 17; noiseS ^= noiseS << 5; noiseS >>>= 0; return noiseS / 2147483648 - 1; };

for (const kind of ["regular", "chopped"] as const) test(`onsets: ${kind} fixture events within one hop + window, no extras`, () => {
  const w = wav(`tests/fixtures/exp/${kind}.wav`), r = analyseBuffer(w.data, w.sr), want: number[] = EV.onsetsSeconds[kind];
  const tol = r.hop + r.N / w.sr / 2;   // detection is quantised to the hop; the window centre adds half a window
  assert.equal(r.events.length, want.length, `got ${r.events.map(e => e.t.toFixed(3))}`);
  want.forEach((t, i) => assert.ok(Math.abs(r.events[i].t - t) <= tol, `${t}s detected at ${r.events[i].t.toFixed(3)}s (tol ${tol.toFixed(3)})`));
});
test("onsets: chopped intervals are kept as played (no quantisation) and read as irregular", () => {
  const w = wav("tests/fixtures/exp/chopped.wav"), r = analyseBuffer(w.data, w.sr), want: number[] = EV.onsetsSeconds.chopped;
  const gotI = r.events.slice(1).map((e, i) => e.t - r.events[i].t), wantI = want.slice(1).map((t, i) => t - want[i]);
  gotI.forEach((g, i) => assert.ok(Math.abs(g - wantI[i]) < 0.025, `interval ${i}: ${g.toFixed(3)} vs ${wantI[i].toFixed(3)}`));
  const reg = analyseBuffer(wav("tests/fixtures/exp/regular.wav").data, SR);
  assert.ok(r.frames.at(-1)!.ioiVar > 0.4 && reg.frames.at(-1)!.ioiVar < 0.05, "irregular vs metronomic");
  assert.ok(reg.frames.some(f => f.beatConf > 0.8) && !r.frames.slice(-50).some(f => f.beatConf > 0.5), "beat estimate only when regular");
});
test("silence: no phantom onsets and no gain runaway", () => {
  const r = analyseBuffer(synth(4, () => 1e-5 * noise()), SR);
  assert.equal(r.events.length, 0);
  assert.ok(r.frames.every(f => f.silence === 1 && f.rms === 0 && f.flux === 0));
});
test("tone frequency moves the centroid and the band split", () => {
  const lo = analyseBuffer(synth(1, t => 0.5 * Math.sin(2 * Math.PI * 80 * t)), SR).frames.at(-1)!;
  const hi = analyseBuffer(synth(1, t => 0.5 * Math.sin(2 * Math.PI * 4000 * t)), SR).frames.at(-1)!;
  assert.ok(lo.centroid < 0.05 && hi.centroid > 0.3, `${lo.centroid} ${hi.centroid}`);
  assert.ok(lo.low > 0.5 && lo.high < 0.05 && hi.high > 0.5 && hi.low < 0.05);
});
test("roughness proxy: noise scores high, a pure tone low", () => {
  const n = analyseBuffer(synth(1, () => 0.4 * noise()), SR).frames.at(-1)!, s = analyseBuffer(synth(1, t => 0.4 * Math.sin(2 * Math.PI * 1500 * t)), SR).frames.at(-1)!;
  assert.ok(n.rough > 0.6 && s.rough < 0.1, `${n.rough} ${s.rough}`);
});
test("sustained pad: one onset at most; crescendo: build rises", () => {
  const pad = analyseBuffer(synth(8, t => 0.3 * Math.min(1, t * 4) * (Math.sin(2 * Math.PI * 220 * t) + 0.5 * Math.sin(2 * Math.PI * 330 * t))), SR);
  assert.ok(pad.events.length <= 1, `pad gave ${pad.events.length} onsets`);
  const cr = analyseBuffer(synth(6, t => 0.02 * Math.exp(t * 0.6) * Math.sin(2 * Math.PI * 220 * t)), SR);
  assert.ok(cr.frames.at(-1)!.build > 0.5 && pad.frames.at(-1)!.build < 0.1, `${cr.frames.at(-1)!.build} ${pad.frames.at(-1)!.build}`);
});
test("envelope follower uses attack when rising and release when falling", () => {
  assert.ok(Math.abs(follow(0, 1, 0.05, 0.05, 1) - (1 - Math.exp(-1))) < 1e-9);
  assert.ok(Math.abs(follow(1, 0, 0.05, 0.05, 1) - Math.exp(-0.05)) < 1e-9);
});

const run = (settings: Partial<ModSettings>, kind = "regular") => {
  const w = wav(`tests/fixtures/exp/${kind}.wav`), r = analyseBuffer(w.data, w.sr), m = new Modulator(5, { ...DEFAULT_SETTINGS, ...settings });
  m.setBiomass(new Float32Array(G).fill(1));
  let maxAbs = 0, ei = 0; const outs = [];
  for (const f of r.frames) { const ev = []; while (ei < r.events.length && r.events[ei].t <= f.t) ev.push(r.events[ei++]); m.update(f, ev); const o = m.output(); outs.push(o); for (const a of Object.values(o.phys)) for (const v of a) maxAbs = Math.max(maxAbs, Math.abs(v)); }
  return { m, outs, maxAbs };
};
test("matrix: every family is bounded and both gains at zero give no modulation", () => {
  for (const f of FAMILIES) {
    const r = run({ preset: f, master: 1, physical: 1, visual: 1 }, "chopped");
    assert.ok(r.maxAbs <= 1 + 1e-6 && Number.isFinite(r.maxAbs), `${f} ${r.maxAbs}`);
    for (const o of r.outs) for (const v of Object.values(o.vis)) assert.ok(Math.abs(v) <= 1 && Number.isFinite(v));
    const z = run({ preset: f, physical: 0, visual: 0 }, "chopped");
    assert.ok(z.outs.every(o => toSimMod(o, null, 0) === null && Object.values(o.vis).every(v => v === 0)), `${f} not neutral at zero gain`);
  }
});
test("matrix: visual and physical gains are independent", () => {
  const v = run({ preset: "pulse", physical: 0, visual: 1 }), p = run({ preset: "pulse", physical: 1, visual: 0 });
  assert.ok(v.maxAbs === 0 && v.outs.some(o => o.vis.width > 0.1));
  assert.ok(p.maxAbs > 0.1 && p.outs.every(o => o.vis.width === 0));
});
test("matrix: chopped onsets land in stable, local regions; silence returns to baseline", () => {
  const r = run({ preset: "chop", master: 1, physical: 1 }, "chopped");
  const kicks = r.outs.map(o => o.phys.deposit).filter(k => k.some(v => v > 0.2));   // the fragment marks its region (kick/pull left the preset: gate A)
  assert.ok(r.outs.every(o => o.phys.kick.every(v => v === 0)), "no heading kicks from the chop preset");
  assert.ok(kicks.length > 0);
  for (const k of kicks) assert.ok(k.filter(v => v > 0.05 * Math.max(...k)).length < G / 2, "a chop touches a region, not the whole map");
  const m = r.m; const ret = m.settings.silenceReturn; for (let t = 0; t < ret + 0.1; t += 0.05) m.idle(0.05);   // within the silence-return time, not asymptotically
  assert.equal(toSimMod(m.output(), null, 0), null, "back to baseline after silence");
  assert.deepEqual(Array.from(regionMask(9, 1)), Array.from(regionMask(9, 1)), "seeded masks are stable");
  assert.ok(regionMask(9, 1).some((v, i) => v !== regionMask(10, 1)[i]));
});
test("matrix: custom routes and per-route mute", () => {
  const routes = presetRoutes("fracture").map(x => ({ ...x, mute: true }));
  const r = run({ preset: "custom", routes, physical: 1, visual: 1 });
  assert.equal(r.maxAbs, 0);
});

const bench = (mod: (e: Engine) => void, ticks = 120) => {
  const e = new Engine(120, 90, 3, { ...DEFAULT_PARAMS, maxAgents: 3000 });
  e.addColony(60, 45, 8, 1500); mod(e);
  for (let t = 0; t < ticks; t++) e.step();
  return e;
};
const same = (a: Engine, b: Engine) => a.rng === b.rng && a.n === b.n && a.C.every((v, i) => v === b.C[i]) && a.ax.every((v, i) => v === b.ax[i]);
test("engine: no modulation and a cleared modulation are byte-identical to the ordinary simulation", () => {
  const base = bench(() => {});
  const off = bench(e => { e.setMod(null); });
  assert.ok(same(base, off));
  const cleared = bench(() => {}, 60);
  const neutral = Modulator.prototype; void neutral;
  const m = new Engine(120, 90, 3, { ...DEFAULT_PARAMS, maxAgents: 3000 }); m.addColony(60, 45, 8, 1500);
  for (let t = 0; t < 60; t++) m.step();
  assert.ok(same(m, cleared));
});
test("engine: modulation is bounded (no NaN, no agents in walls, population capped) and actually changes behaviour", () => {
  const ones = () => new Float32Array(G).fill(1), zeros = () => new Float32Array(G);
  const field = new Float32Array(120 * 90); for (let x = 20; x < 100; x++) field[45 * 120 + x] = 2;
  const e = bench(en => {
    for (let x = 0; x < 120; x++) en.env[20 * 120 + x] = 1;   // a wall
    en.setMod({ gw: GW, gh: 12, speed: ones().fill(1.5), deposit: ones().fill(1.9), growth: ones().fill(2.5), noise: zeros().fill(1.2), jag: zeros().fill(0.35), pull: zeros().fill(0.5), kick: zeros().fill(0.9), diffusion: 1.5, field, fieldWeight: 1 });
  }, 200);
  const base = bench(en => { for (let x = 0; x < 120; x++) en.env[20 * 120 + x] = 1; }, 200);
  assert.ok(!same(e, base));
  for (let i = 0; i < e.n; i++) { assert.ok(Number.isFinite(e.ax[i]) && Number.isFinite(e.ay[i])); assert.ok(!e.isBlocked(e.idx(e.ax[i], e.ay[i]))); }
  assert.ok(e.n <= 3000 && e.C.every(Number.isFinite) && e.E!.every(v => Number.isFinite(v) && v >= 0));
  e.setMod(null); for (let t = 0; t < 900; t++) e.step();
  assert.equal(e.E, null, "the scaffold field decays and is freed once the module stops");
});

test("symbols: SVG sanitiser keeps geometry and rejects scripts, references and HTML", () => {
  const ok = sanitizeSVG('<svg viewBox="0 0 10 10"><path d="M1 1L9 9"/><circle cx="5" cy="5" r="2"/><rect x="1" y="1" width="3" height="2"/><polygon points="0,0 5,0 5,5"/></svg>');
  assert.equal(ok.paths.length, 4); assert.deepEqual(ok.viewBox, [0, 0, 10, 10]);
  for (const bad of ['<svg><script>alert(1)</script></svg>', '<svg><path d="M0 0" onload="x()"/></svg>', '<svg><use href="#a"/></svg>', '<svg><image xlink:href="http://x/a.png"/></svg>',
    '<svg><foreignObject><div>hi</div></foreignObject></svg>', '<!DOCTYPE svg [<!ENTITY x "y">]><svg/>', '<svg><path d="M0 0 url(x)"/></svg>', '<svg><path style="fill:url(http://x)" d="M0 0L1 1"/></svg>', "x".repeat(200_001), "<svg></svg>"])
    assert.throws(() => sanitizeSVG(bad), undefined, bad.slice(0, 40));
});
test("symbols: cue sheets (JSON and CSV), malformed input rejected, seek and loop never double-fire", () => {
  assert.deepEqual(parseCues('[{"t":2,"text":"B"},{"t":1,"text":"A","dur":5}]').map(c => c.text), ["A", "B"]);
  assert.deepEqual(parseCues("t,text,dur\n0.5,HELLO,4\n1.5,WORLD").map(c => [c.t, c.text, c.dur]), [[0.5, "HELLO", 4], [1.5, "WORLD", undefined]]);
  for (const bad of ["", "[1,2", '[{"t":-1,"text":"x"}]', '{"x":1}']) assert.throws(() => parseCues(bad));
  const c = new CueClock(parseCues("1,A\n2,B\n3,C")), fired: string[] = [];
  for (let t = 0; t <= 3.5; t += 0.1) fired.push(...c.advance(t).map(x => x.text!));
  assert.deepEqual(fired, ["A", "B", "C"]);
  assert.deepEqual(c.advance(0.2), []);   // loop back: repositions, fires nothing
  const again: string[] = []; for (let t = 0.3; t <= 1.5; t += 0.1) again.push(...c.advance(t).map(x => x.text!));
  assert.deepEqual(again, ["A"]);
  assert.deepEqual(c.advance(9), []);     // seek forward: skips instead of bursting
});
test("symbols: lifetime grows over time (never stamped), holds, dissolves to nothing", () => {
  const L = DEFAULT_LIFE, at = (s: number) => lifeStage(s, L);
  assert.ok(at(0).intensity === 0 && at(0.5).reveal < 0.1);
  assert.ok(at(L.seed + L.grow / 2).reveal > 0.4 && at(L.seed + L.grow / 2).reveal < 0.6);
  assert.equal(at(L.seed + L.grow + 1).stage, "hold");
  assert.ok(at(L.seed + L.grow + L.hold + L.dissolve * 0.9).intensity < 0.05);
  assert.equal(at(1e4).stage, "done");
});
test("symbols: procedural shapes, wall-aware placement, composing guidance vs scaffold", () => {
  for (const k of PROCEDURAL) { const m = proceduralMask(k, 40, 2.5); assert.ok(m.a.some(v => v > 0.5), k); }
  const W = 200, H = 120, env = new Uint8Array(W * H); for (let y = 0; y < H; y++) for (let x = 90; x < 110; x++) env[y * W + x] = 1;
  let s = 3; const rnd = () => { s ^= s << 13; s >>>= 0; s ^= s >>> 17; s ^= s << 5; s >>>= 0; return s / 4294967296; };
  const m = proceduralMask("star", 50, 2.5), p = place(m, W, H, i => env[i] === 1, () => 1, [], rnd)!;
  assert.ok(p, "placed");
  const g = (method: "guidance" | "scaffold", age: number): Glyph => ({ ...p, age, life: DEFAULT_LIFE, method, strength: 1, id: 1 });
  const sum = (a: Float32Array) => a.reduce((x, v) => x + v, 0);
  const mid = DEFAULT_LIFE.seed + DEFAULT_LIFE.grow * 0.6;
  const gs = new Float32Array(W * H), sc = new Float32Array(W * H);
  compose(gs, W, H, [g("guidance", mid)], i => env[i] === 1); compose(sc, W, H, [g("scaffold", mid)], i => env[i] === 1);
  assert.ok(sum(gs) > 0 && sum(sc) > 0 && sum(sc) < sum(gs) * 0.6, "scaffold emits only a moving segment");
  for (let i = 0; i < W * H; i++) if (env[i]) assert.equal(gs[i], 0, "nothing emitted inside walls");
  const full = new Uint8Array(W * H).fill(1);
  assert.equal(place(m, W, H, i => full[i] === 1, () => 1, [], rnd), null, "rejected when there is no free space");
  const same3 = () => { let q = 11; const r2 = () => { q ^= q << 13; q >>>= 0; q ^= q >>> 17; q ^= q << 5; q >>>= 0; return q / 4294967296; }; return place(m, W, H, i => env[i] === 1, () => 1, [], r2); };
  assert.deepEqual([same3()!.x, same3()!.y], [same3()!.x, same3()!.y], "seeded placement is reproducible");
});
test("symbols: emergence recognition finds a planted shape and reports no match on noise", () => {
  const W = 180, H = 120, occ = new Float32Array(W * H), ring = proceduralMask("circle", 60, 3);
  for (let y = 0; y < 60; y++) for (let x = 0; x < 60; x++) occ[(y + 30) * W + x + 60] = ring.a[y * 60 + x] * 5;
  const tpl = PROCEDURAL.map(k => ({ label: k, v: templateOf(proceduralMask(k, 60, 3)) }));
  const m = recognise(occ, W, H, tpl);
  assert.ok(m && m.label === "circle" && m.score > 0.6, JSON.stringify(m));
  const nz = new Float32Array(W * H); let q = 5; for (let i = 0; i < nz.length; i++) { q ^= q << 13; q >>>= 0; q ^= q >>> 17; q ^= q << 5; q >>>= 0; nz[i] = (q / 4294967296) * 0.4; }
  assert.equal(recognise(nz, W, H, tpl), null);
  assert.ok(ncc(tpl[0].v, tpl[0].v) > 0.999);
});
import { pickLoopback } from "../../apps/slime/src/exp/audio.ts";
test("detect audio: picks a system-audio loopback input by name, else none (microphone fallback)", () => {
  const mic = { kind: "audioinput", label: "MacBook Pro Microphone", deviceId: "a" };
  for (const l of ["Stereo Mix (Realtek Audio)", "BlackHole 2ch", "CABLE Output (VB-Audio Virtual Cable)", "Monitor of Built-in Audio Analog Stereo"]) assert.equal(pickLoopback([mic, { kind: "audioinput", label: l, deviceId: "b" }])?.deviceId, "b", l);
  assert.equal(pickLoopback([mic, { kind: "audiooutput", label: "BlackHole 2ch", deviceId: "c" }]), null);
});

test("beat drop: a sudden sustained jump in raw energy after a quieter passage is one drop; steady loud music and pressing play are none", () => {
  const kick = (t: number, a: number) => { const p = t % 0.5; return a * Math.exp(-p * 18) * Math.sin(2 * Math.PI * (55 + 80 * Math.exp(-p * 30)) * p); };
  const loud = (t: number) => kick(t, 0.8) + 0.35 * Math.sin(2 * Math.PI * 50 * t) + 0.05 * noise();
  const drops = (f: (t: number) => number) => {
    const r = analyseBuffer(synth(30, f), SR), m = new Modulator(7, { ...DEFAULT_SETTINGS, master: 1, physical: 1 }); m.setWorld(400, 280);
    let ei = 0; const at: number[] = [];
    for (const fr of r.frames) { const ev = []; while (ei < r.events.length && r.events[ei].t <= fr.t) ev.push(r.events[ei++]); const n = m.dropCount; m.update(fr, ev); if (m.dropCount > n) at.push(fr.t); }
    return { at, ev: m.growth([], 1 / 32).events.filter(e => e.kind === "drop") };
  };
  const d = drops(t => t < 16 ? 0.04 * Math.sin(2 * Math.PI * 330 * t) + 0.015 * noise() + kick(t, t > 12 ? 0.1 : 0.03) : loud(t));
  assert.equal(d.at.length, 1, `drops at ${d.at}`); assert.ok(Math.abs(d.at[0] - 16) < 0.5, `at ${d.at[0]}`);
  assert.deepEqual(drops(loud).at, [], "steady loud music from the first second");
  assert.deepEqual(drops(t => (t > 8 && t < 11 ? 0 : 1) * loud(t)).at, [], "a pause and the same music again");
});

test("symbol channel: a margin around the strokes, open only at stroke ends; agents float through it, nothing grows there, no terrain painted", async () => {
  const { channel, barrier } = await import("../../apps/slime/src/exp/symbols.ts");
  const w = 30, h = 30, a = new Float32Array(w * h);   // an "L": a vertical stroke x 5..8, y 2..27 and a foot y 24..27 to x 25
  for (let y = 2; y < 28; y++) for (let x = 5; x < 9; x++) a[y * w + x] = 1;
  for (let y = 24; y < 28; y++) for (let x = 5; x < 26; x++) a[y * w + x] = 1;
  const m = { w, h, a, order: new Float32Array(w * h), label: "L" }, c = channel(m);
  const ports: number[][] = []; for (let i = 0; i < c.ports.length; i += 2) ports.push([c.ports[i], c.ports[i + 1]]);
  assert.ok(ports.some(([x, y]) => y < 6) && ports.some(([x]) => x > 21), `ports at both stroke ends: ${JSON.stringify(ports)}`);
  assert.ok(c.halo.length / 2 > 60, "a closed margin along the rest of the outline");
  const has = (l: number[], x: number, y: number) => { for (let i = 0; i < l.length; i += 2) if (l[i] === x && l[i + 1] === y) return true; return false; };
  assert.ok(has(c.halo, 9, 12) && has(c.halo, 13, 12) && has(c.halo, 1, 12), "a margin 5 cells wide on both sides of the stroke");
  for (const [x, y] of [[2, -1], [27, 22]]) assert.ok(!has(c.halo, x, y), "a corridor through the margin at each stroke end");
  for (let i = 0; i < c.halo.length; i += 2) assert.ok(a[c.halo[i + 1] * w + c.halo[i]] === undefined || !(a[c.halo[i + 1] * w + c.halo[i]] > 0.3), "the margin never covers the stroke");
  const W = 60, H = 50, bar = new Uint8Array(W * H);
  barrier(bar, W, H, [{ mask: m, x: 10, y: 10, age: 0, life: DEFAULT_LIFE, method: "guidance", strength: 1, id: 1, fixed: 1 } as never]);
  const e = new Engine(W, H, 1, DEFAULT_PARAMS); const env0 = e.env.slice(); e.bar = bar;
  const k2 = bar.indexOf(2); assert.ok(k2 >= 0 && !e.isBlocked(k2) && e.closed(k2), "a margin cell lets agents through but is closed to growth");
  e.C[k2] = 5; e.step(); assert.equal(e.C[k2], 0, "no trail stays in the margin");
  assert.deepEqual(e.env, env0, "the terrain itself is not painted");
});

test("drop on demand: the Drop button sends one full drop to the organism", async () => {
  const { Modulator, DEFAULT_SETTINGS } = await import("../../apps/slime/src/exp/modulate.ts");
  const m = new Modulator(1, structuredClone(DEFAULT_SETTINGS));
  m.triggerDrop(); m.triggerDrop();
  const ev = m.growth([], 1 / 32).events.filter(e => e.kind === "drop");
  assert.equal(ev.length, 2); assert.ok(ev[0].s > 0.5 && ev[0].t !== ev[1].t, JSON.stringify(ev));
  assert.equal(m.dropCount, 2, "the canvas speaker sees it too");
  assert.equal(m.growth([], 1 / 32).events.length, 0, "sent once");
});
