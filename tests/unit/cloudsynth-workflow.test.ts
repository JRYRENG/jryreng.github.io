// CloudSynth workflow patch: lightning clarity, storm cells, tempo tracking, pitch snapping, audition,
// Sky FX, the DSP behind the waveform/Lab views, custom wavetable crossfades and project migration.
import { test } from "node:test";
import assert from "node:assert/strict";
import { WeatherCore, MAX_THUNDER } from "../../apps/cloudsynth/src/audio/dsp/weather.ts";
import { Limiter } from "../../apps/cloudsynth/src/audio/dsp/limiter.ts";
import { SVF, ADSR } from "../../apps/cloudsynth/src/audio/dsp/core.ts";
import { SynthCore, customTable } from "../../apps/cloudsynth/src/audio/dsp/synth.ts";
import { OnsetEnvelope, TempoTracker, analyzeBuffer } from "../../apps/cloudsynth/src/audio/dsp/tempo.ts";
import { svfResponse, adsrCurve, cycleFromPoints, pointsOf, harmonics, additive, normalizeCycle, CYCLE } from "../../apps/cloudsynth/src/audio/dsp/views.ts";
import { stepRegion, beatStrikes, cueStrikes, newRegionState, inRegion, MIN_GAP } from "../../apps/cloudsynth/src/world/lightning.ts";
import { snapGrid, snapPitch, conform, quantizeBeat, inGrid } from "../../apps/cloudsynth/src/music/snap.ts";
import { conductorPlayers, type Audibility } from "../../apps/cloudsynth/src/music/sequencer.ts";
import { skyFxParams, dayParts } from "../../apps/cloudsynth/src/audio/skyfx.ts";
import { newProject, defaultInstrument, defaultLightning, deserialize, serialize, defaultSnap, PROJECT_VERSION, LIGHTNING_DRIVE, FORMAT } from "../../apps/cloudsynth/src/state/project.ts";
import type { EnvVars } from "../../apps/cloudsynth/src/world/environment.ts";

const FS = 48000;

function renderWeather(w: WeatherCore, seconds: number, onBlock?: (t: number) => void) {
  const N = Math.round(FS * seconds), L = new Float32Array(N), R = new Float32Array(N), B = 128;
  for (let o = 0; o < N; o += B) { const l = new Float32Array(B), r = new Float32Array(B); w.process(l, r, B, o / FS); L.set(l.subarray(0, Math.min(B, N - o)), o); R.set(r.subarray(0, Math.min(B, N - o)), o); onBlock?.(o / FS); }
  return { L, R };
}

test("lightning: rapid strikes stay separate, never overload the limiter, and thunder voices are capped", () => {
  const w = new WeatherCore(FS, 3); w.p.gain = 0.9;
  const strikes: number[] = [];
  for (let t = 0.5; t < 6; t += 0.3) { strikes.push(t); w.push({ t: "crack", time: t, strength: 1 }); w.push({ t: "thunder", time: t + 0.25, strength: 1, note: 31 }); }
  let maxThunder = 0;
  const { L, R } = renderWeather(w, 8, () => { maxThunder = Math.max(maxThunder, w.shots.filter(s => s.kind === "thunder" && s.fade < 0).length); });
  let pre = 0; for (let i = 0; i < L.length; i++) pre = Math.max(pre, Math.abs(L[i]), Math.abs(R[i]));
  assert.ok(pre < 1.1, `pre-limiter peak ${pre.toFixed(2)} (was ~3.2 before the fix)`);
  assert.ok(maxThunder <= MAX_THUNDER, `at most ${MAX_THUNDER} rolls at once (saw ${maxThunder})`);
  // the limiter barely works: no pumping that would muffle the strikes
  const lim = new Limiter(FS); let red = 0;
  for (let o = 0; o < L.length; o += 128) { lim.process(L.subarray(o, o + 128), R.subarray(o, o + 128), 128); red = Math.min(red, lim.reduction); }
  assert.ok(red > -3, `limiter gain reduction ${red.toFixed(1)} dB`);
  // every crack is a clear onset: high-band energy right after it well above right before it
  const hp = new SVF(); hp.set(2000, 0.1, FS);
  const H = new Float32Array(L.length); for (let i = 0; i < L.length; i++) H[i] = hp.tick(L[i], 2);
  const e = (a: number, b: number) => { let s = 0; for (let i = a; i < b; i++) s += H[i] * H[i]; return s / (b - a) + 1e-12; };
  for (const t of strikes) { const i = Math.round(t * FS) + lim.L; const db = 10 * Math.log10(e(i, i + 1440) / e(i - 1440, i)); assert.ok(db > 20, `strike at ${t.toFixed(2)} s rises ${db.toFixed(1)} dB`); }
});

test("lightning: one strike is as loud as before (the fix is not just turning it down)", () => {
  const w = new WeatherCore(FS, 3); w.p.gain = 0.9;
  w.push({ t: "crack", time: 0.5, strength: 1 }); w.push({ t: "thunder", time: 0.75, strength: 1, note: 31 });
  const { L } = renderWeather(w, 4);
  let pk = 0; for (const v of L) pk = Math.max(pk, Math.abs(v));
  assert.ok(pk > 0.4, `single strike peak ${pk.toFixed(2)}`);
});

test("weather ambience layers: clear air, aurora and a distant storm sound on their own, silence when off", () => {
  const level = (p: Partial<WeatherCore["p"]>) => {
    const w = new WeatherCore(FS, 5); Object.assign(w.p, { rain: 0, wind: 0, air: 0, aurora: 0, storm: 0 }, p);
    const { L } = renderWeather(w, 3); let s = 0; for (let i = FS * 2; i < L.length; i++) s += L[i] * L[i]; return Math.sqrt(s / FS);
  };
  assert.ok(level({}) < 1e-4, "no layers, no sound");
  for (const k of ["air", "aurora", "storm"] as const) assert.ok(level({ [k]: 1 }) > 1e-3, `${k} is audible`);
});

test("storm cells: beat mode lands on the grid, timed cues are song positions, auto builds charge, manual waits", () => {
  const r = defaultLightning(0.5, 0.6, "beat"); r.every = 4; r.offset = 1;
  assert.deepEqual(beatStrikes(r, 0, 16), [1, 5, 9, 13]);
  assert.deepEqual(beatStrikes(r, 5, 5.12), [5]); // a scheduler window
  r.chance = 0.5; const a = beatStrikes(r, 0, 400, 7), b = beatStrikes(r, 0, 400, 7);
  assert.deepEqual(a, b, "deterministic for a seed"); assert.ok(a.length > 30 && a.length < 70);
  const t = defaultLightning(0.5, 0.6, "timed"); t.cues = [3, 8.5];
  assert.deepEqual(cueStrikes(t, 0, 8), [3]);
  // auto: under thick cloud a 12/min cell strikes about 12 times a minute
  const auto = defaultLightning(0.5, 0.6, "auto"); auto.rate = 12; auto.accumulation = 0.5;
  let rs = 1; const rnd = () => { rs = (rs * 1664525 + 1013904223) >>> 0; return rs / 4294967296; };
  const st = newRegionState(); let n = 0, last = -1e9, minGap = 1e9;
  for (let i = 0; i < 60 * 30; i++) { const now = i / 30; if (stepRegion(auto, st, 1 / 30, now, 1, 0.5, rnd)) { n++; minGap = Math.min(minGap, now - last); last = now; } }
  assert.ok(n >= 6 && n <= 24, `${n} strikes in a minute`); assert.ok(minGap >= MIN_GAP);
  const timed = defaultLightning(0.5, 0.6, "timed"); timed.rate = 30; const st2 = newRegionState(); let m = 0;
  for (let i = 0; i < 30 * 30; i++) if (stepRegion(timed, st2, 1 / 30, i / 30, 0, 0, rnd)) m++;
  assert.ok(m >= 14 && m <= 16, `timed 30/min for 30 s gave ${m}`);
  const man = defaultLightning(0.5, 0.6, "manual"), st3 = newRegionState(); let k = 0;
  for (let i = 0; i < 900; i++) if (stepRegion(man, st3, 1 / 30, i / 30, 2, 2, rnd)) k++;
  assert.equal(k, 0);
  assert.ok(inRegion(man, 0.52, 0.62) && !inRegion(man, 0.9, 0.2));
});

function clickTrack(bpm: number, seconds: number, seed = 1) {
  const x = new Float32Array(FS * seconds); let s = seed;
  const rnd = () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; };
  const beat = 60 / bpm;
  for (let b = 0; b * beat < seconds; b++) {
    const hit = (t: number, f: number, amp: number, dec: number) => { const i0 = Math.round(t * FS); for (let i = 0; i < FS * 0.3 && i0 + i < x.length; i++) { const tt = i / FS; x[i0 + i] += amp * Math.exp(-tt * dec) * (f ? Math.sin(2 * Math.PI * f * tt * (1 + 2 * Math.exp(-tt * 30))) : rnd() * 2 - 1); } };
    if (b % 2 === 0) hit(b * beat, 55, 0.8, 9); else hit(b * beat, 0, 0.4, 25);
    hit(b * beat + beat / 2, 0, 0.12, 60);
  }
  for (let i = 0; i < x.length; i++) x[i] += (rnd() - 0.5) * 0.02 + 0.1 * Math.sin(2 * Math.PI * 220 * i / FS);
  return x;
}

test("tempo: whole-file and live estimates are accurate and stable on constant-tempo tracks", () => {
  for (const bpm of [90, 120, 128, 174]) {
    const x = clickTrack(bpm, 30, bpm);
    const file = analyzeBuffer([x], FS);
    assert.ok(Math.abs(file.bpm - bpm) < 1, `file ${bpm}: ${file.bpm.toFixed(2)}`);
    const env = new OnsetEnvelope(FS), tr = new TempoTracker(env.rate), shown: number[] = [];
    for (let o = 0; o < x.length; o += 2048) { tr.push(env.push(x.subarray(o, o + 2048))); if (o / FS > 10) shown.push(tr.state.bpm); }
    const lo = Math.min(...shown), hi = Math.max(...shown);
    assert.ok(hi - lo < 0.6, `live ${bpm}: displayed range ${lo}..${hi}`);
    assert.ok(Math.abs(hi - bpm) < 1, `live ${bpm}: ${hi}`);
    assert.equal(tr.state.status, "stable"); assert.ok(tr.state.confidence > 0.3);
  }
});

test("tempo: a real change is accepted only after it persists; lock and tap work; the phase is separate", () => {
  const a = clickTrack(120, 20, 1), b = clickTrack(96, 30, 2), x = new Float32Array(a.length + b.length); x.set(a); x.set(b, a.length);
  const env = new OnsetEnvelope(FS), tr = new TempoTracker(env.rate);
  let switchedAt = -1;
  for (let o = 0; o < x.length; o += 2048) { tr.push(env.push(x.subarray(o, o + 2048))); if (switchedAt < 0 && Math.abs(tr.state.bpm - 96) < 1.5) switchedAt = o / FS; }
  assert.ok(switchedAt > 21.5, `not instantly (${switchedAt.toFixed(1)} s)`); assert.ok(switchedAt > 0 && switchedAt < 45, "but it does follow");
  const locked = new TempoTracker(env.rate); locked.seed(120, 1); locked.setLock(true);
  const env2 = new OnsetEnvelope(FS); for (let o = 0; o < b.length; o += 2048) locked.push(env2.push(b.subarray(o, o + 2048)));
  assert.equal(locked.state.bpm, 120); assert.equal(locked.state.status, "locked");
  const tap = new TempoTracker(env.rate); [0, 0.5, 1.0, 1.5, 2.0].forEach(t => tap.tap(t));
  assert.equal(tap.state.bpm, 120); assert.equal(tap.state.status, "manual");
  assert.ok(tr.phase >= 0 && tr.phase < 1);
});

test("piano roll: scale highlighting, pitch snapping and timing quantize are independent; conform is explicit", () => {
  const m = { key: 2, scale: "minor" }, s = defaultSnap();
  let g = snapGrid(s, m);
  assert.deepEqual([g.root, g.intervals.length], [2, 7]);
  assert.ok(inGrid(62, g) && !inGrid(63, g));
  s.follow = false; s.root = 0; s.scale = "harmonicMinor"; g = snapGrid(s, m);
  assert.ok(inGrid(71, g) && !inGrid(70, g), "B natural in C harmonic minor");
  s.scale = "custom"; s.custom = s.custom.map((_, i) => i === 0 || i === 7); g = snapGrid(s, m);
  assert.deepEqual(g.intervals, [0, 7]); assert.equal(snapPitch(66, g), 67);
  s.scale = "chromatic"; g = snapGrid(s, m); assert.equal(snapPitch(61, g), 61);
  // changing the scale never touches notes: only conform does
  const notes = [{ id: "a", pitch: 61, start: 0.13, dur: 1, vel: 1 }, { id: "b", pitch: 60, start: 1, dur: 1, vel: 1 }];
  const before = JSON.stringify(notes); s.scale = "major"; g = snapGrid(s, m); assert.equal(JSON.stringify(notes), before);
  assert.equal(conform(notes, g), 1); assert.equal(notes[0].pitch, 60); assert.equal(notes[0].start, 0.13, "conform leaves timing alone");
  assert.equal(quantizeBeat(0.13, 0.25), 0.25); assert.equal(quantizeBeat(0.13, 0), 0.13);
});

test("audition: solo plays only the selected instrument (generated even when the full tune is off), sky plays none", () => {
  const p = newProject(); p.music.full = false;
  const lead = defaultInstrument(p.skies[0].id, "lead"); p.instruments.push(lead);
  const pad = p.instruments.find(i => i.role === "pad")!;
  const solo: Audibility = { audible: id => id === lead.id, generate: lead.id, drums: false };
  const act = (a: Audibility) => conductorPlayers(p, a).filter(x => x.active).map(x => x.id);
  assert.deepEqual(act(solo), [lead.id]);
  assert.deepEqual(act({ audible: () => false, generate: null, drums: false }), []);
  pad.mix.mute = true;
  const all: Audibility = { audible: id => !p.instruments.find(i => i.id === id)!.mix.mute, generate: null, drums: true };
  assert.ok(!act(all).includes(pad.id), "mute applies in Play together");
  assert.ok(!act(all).includes(lead.id), "and the full tune switch still decides melody generation there");
});

const env = (o: Partial<EnvVars>): EnvVars => ({ timeOfDay: 0.5, sunElevation: 0.8, sunBrightness: 1, sunLight: 1, moonPhase: 0, moonHeight: 0, moonLight: 0, night: 0, cloudDensity: 0, cloudCover: 0, cloudVariance: 0, highCloud: 0, lowCloud: 0, windSpeed: 0, windDir: 0, turbulence: 0, rain: 0, fog: 0, charge: 0, lightning: 0, thunder: 0, aurora: 0, stars: 0, birds: 0, flockHeight: 0, flockSpread: 0, pressure: 0, energy: 0, temperature: 0, meteor: 0, ...o });

test("sky FX: the dry song is always kept; day crisp, evening warm, night spacious; conditions add their colour", () => {
  const fx = newProject().visual.fx;
  const day = skyFxParams(env({}), fx, 0.8), eve = skyFxParams(env({ sunElevation: 0.05, timeOfDay: 0.74 }), fx, 0.8), night = skyFxParams(env({ night: 1, sunElevation: -0.6 }), fx, 0.8);
  for (const p of [day, eve, night]) assert.ok(p.dry >= 0.7, "dry never below 70 %");
  assert.ok(day.highShelfDb > eve.highShelfDb && day.presenceDb > eve.presenceDb, "day crisper than evening");
  assert.ok(eve.lowShelfDb > day.lowShelfDb, "evening warmer");
  assert.ok(night.reverb > day.reverb && night.chorus > day.chorus && night.width > day.width, "night spacious");
  assert.ok(skyFxParams(env({ fog: 1 }), fx, 0.8).lowpassHz < day.lowpassHz * 0.5);
  assert.ok(skyFxParams(env({ rain: 1 }), fx, 0.8).echo > 0.3);
  assert.ok(skyFxParams(env({ windSpeed: 1, turbulence: 1 }), fx, 0.8).tremDepth > 0.1 && day.tremDepth === 0);
  assert.ok(skyFxParams(env({ charge: 1, lightning: 1 }), fx, 0.8).drive > 0.05);
  assert.ok(skyFxParams(env({ aurora: 1 }), fx, 0.8).chorus > day.chorus);
  const off = skyFxParams(env({ night: 1 }), fx, 0); assert.equal(off.wet, 0); assert.equal(off.dry, 1);
  const parts = dayParts(env({ sunElevation: 0.05 })); assert.ok(Math.abs(parts.day + parts.evening + parts.night - 1) < 1e-9);
});

test("Lab views are the engine's own math: SVF response, ADSR, control points, harmonics", () => {
  // filter response from the coefficients matches a measured sine through the same SVF
  for (const mode of [0, 1, 2]) for (const f of [200, 1000, 4000]) {
    const fc = 1000, res = 0.3, svf = new SVF(); svf.set(fc, res, FS);
    let pk = 0; for (let i = 0; i < FS / 2; i++) { const y = svf.tick(Math.sin(2 * Math.PI * f * i / FS), mode); if (i > FS / 4) pk = Math.max(pk, Math.abs(y)); }
    const calc = svfResponse(fc, res, mode, FS, [f])[0];
    assert.ok(Math.abs(20 * Math.log10(pk / calc)) < 0.3, `mode ${mode} at ${f} Hz: measured ${pk.toFixed(3)} vs ${calc.toFixed(3)}`);
  }
  const env2 = new ADSR(); env2.set(0.1, 0.2, 0.5, 0.3, 200); env2.gate(true); const ref: number[] = []; for (let i = 0; i < 200; i++) { if (i === 100) env2.gate(false); ref.push(env2.tick()); }
  assert.deepEqual(adsrCurve(0.1, 0.2, 0.5, 0.3, 0.5, 1, 200), ref);
  const pts = [0, 1, 0, -1, 0.5, -0.5, 0.2, -0.2], c = cycleFromPoints(pts);
  pts.forEach((v, i) => assert.ok(Math.abs(c[(i * CYCLE) / pts.length] - v) < 1e-9, "curve passes through its points"));
  assert.equal(pointsOf(c, 8).length, 8);
  const { amp, ph } = harmonics(Array.from({ length: CYCLE }, (_, i) => Math.sin(2 * Math.PI * i / CYCLE) + 0.5 * Math.sin(6 * Math.PI * i / CYCLE)), 8);
  assert.ok(Math.abs(amp[0] - 1) < 1e-6 && Math.abs(amp[2] - 0.5) < 1e-6 && amp[1] < 1e-6);
  const back = additive(amp, ph); assert.ok(Math.abs(back[CYCLE / 4] - (1 - 0.5)) < 1e-6);
  const n = normalizeCycle([1, 3, 1, 3]); assert.ok(Math.abs(Math.max(...n) - 1) < 1e-9 && Math.abs(n.reduce((a, b) => a + b, 0)) < 1e-9);
});

test("custom wave edits change the sound with continuous phase: the table crossfades, no click", () => {
  const core = new SynthCore(FS, 3);
  core.push({ t: "params", time: 0, p: { weights: [0, 0, 0, 0, 0, 1], ampA: 0.001, ampS: 1, cutoff: 18000, gain: 0.7 } });
  core.setTable("custom", Array.from({ length: CYCLE }, (_, i) => Math.sin(2 * Math.PI * i / CYCLE)));
  core.push({ t: "on", time: 0, note: 57, vel: 1 });
  const N = FS / 2, L = new Float32Array(N), R = new Float32Array(N);
  core.process(L, R, N / 2, 0);
  const square = Array.from({ length: CYCLE }, (_, i) => (i < CYCLE / 2 ? 1 : -1));
  core.setTable("custom", square, customTable("custom", square));
  const L2 = new Float32Array(N / 2), R2 = new Float32Array(N / 2); core.process(L2, R2, N / 2, 0.25);
  L.set(L2, N / 2);
  // the step at the switch is no bigger than ordinary sample-to-sample motion
  let maxStep = 0; for (let i = 1; i < N / 2 - 10; i++) maxStep = Math.max(maxStep, Math.abs(L[i] - L[i - 1]));
  const sw = N / 2; let jump = 0; for (let i = sw; i < sw + 64; i++) jump = Math.max(jump, Math.abs(L[i] - L[i - 1]));
  assert.ok(jump < maxStep * 1.5 + 0.01, `switch step ${jump.toFixed(4)} vs normal ${maxStep.toFixed(4)}`);
  // and the timbre really changed: odd harmonics appear (square), measured at the end
  const tail = L.subarray(N - 4800); let even = 0, odd3 = 0; const f0 = 220;
  for (let i = 0; i < tail.length; i++) { odd3 += tail[i] * Math.sin(2 * Math.PI * 3 * f0 * i / FS); even += tail[i] * Math.sin(2 * Math.PI * f0 * i / FS); }
  assert.ok(Math.abs(odd3) > Math.abs(even) * 0.15, "third harmonic present after the edit");
});

test("project v3: v2 files migrate (gentler lightning drive, audition all) and new fields round-trip", () => {
  const p = newProject();
  const v2 = JSON.parse(serialize(p));
  v2.version = 2; delete v2.skyTrack; delete v2.buses; delete v2.view.audition; delete v2.view.instrument; delete v2.view.overlay; delete v2.music.snap;
  for (const s of v2.skies) { delete s.lightning; delete s.lockClouds; delete s.physics.persistence; delete s.physics.cloudLifetime; }
  for (const i of v2.instruments) delete i.envInfluence;
  for (const r of v2.mod.routes) if (r.source === "env.lightning") { r.amount = 0.8; r.smooth = 0.02; }
  delete v2.visual.skyAffectsSong; delete v2.visual.fx; delete v2.visual.tempo;
  const m = deserialize(JSON.stringify(v2));
  assert.equal(m.version, PROJECT_VERSION); assert.equal(m.format, FORMAT);
  assert.equal(m.view.audition, "all", "older projects keep sounding as they did");
  assert.ok(m.view.instrument && m.instruments.some(i => i.id === m.view.instrument));
  assert.equal(m.mod.routes.find(r => r.source === "env.lightning")!.amount, LIGHTNING_DRIVE);
  assert.deepEqual(m.skies[0].lightning, []); assert.equal(m.skies[0].lockClouds, false); assert.ok(m.skies[0].physics.persistence > 0);
  assert.equal(m.instruments[0].envInfluence, 1); assert.equal(m.music.snap.custom.length, 12);
  assert.equal(m.visual.skyAffectsSong, false); assert.equal(m.visual.songAffectsSky, true); assert.ok(m.buses.ambience.gain > 0);
  // a new project starts on the Master (it plays the full mix) with Solo + sky as the setting for components
  assert.equal(p.view.audition, "solo"); assert.equal(p.view.focus, "master");
  p.skies[0].lightning.push(defaultLightning(0.3, 0.7, "beat")); p.skyTrack.push({ id: "k", beat: 8, timeOfDay: 0.9, weather: { rain: 0.5 }, label: "x" });
  const r = deserialize(serialize(p));
  assert.equal(r.skies[0].lightning[0].mode, "beat"); assert.equal(r.skyTrack[0].weather.rain, 0.5);
});
