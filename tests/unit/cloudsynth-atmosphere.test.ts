// CloudSynth harmonic-atmosphere patch, gate 1: track colour inserts (tape, phaser, flanger), level
// measurement and bounded audition level matching, the keys role, and the psychedelic palettes.
import { test } from "node:test";
import assert from "node:assert/strict";
import { Inserts, NO_INSERTS, type InsertParams } from "../../apps/cloudsynth/src/audio/dsp/inserts.ts";
import { measure, toDb, levelMatchGain, LoudnessFollower, LEVEL_MATCH } from "../../apps/cloudsynth/src/audio/levels.ts";
import { newProject, serialize, deserialize } from "../../apps/cloudsynth/src/state/project.ts";
import { SOUNDS, MOODS, SOUND_GROUPS, applyMood, soundById } from "../../apps/cloudsynth/src/music/sounds.ts";
import { engineParams } from "../../apps/cloudsynth/src/mod/matrix.ts";
import { conductorPlayers } from "../../apps/cloudsynth/src/music/sequencer.ts";
import { Conductor, type SkyInputs } from "../../apps/cloudsynth/src/music/conductor.ts";
import { emptyEnv } from "../../apps/cloudsynth/src/world/environment.ts";
import { scaleOf, inScale } from "../../apps/cloudsynth/src/music/theory.ts";

const FS = 48000;
const sine = (f: number, n: number, a = 0.5) => Float32Array.from({ length: n }, (_, i) => a * Math.sin(2 * Math.PI * f * i / FS));
function run(p: Partial<InsertParams>, inL: Float32Array, inR = inL) {
  const fx = new Inserts(FS), P = { ...NO_INSERTS, ...p }, L = inL.slice(), R = inR.slice();
  for (let o = 0; o < L.length; o += 128) fx.process(L, R, o, Math.min(128, L.length - o), P);
  return { L, R };
}
/** magnitude of one frequency by correlation */
function mag(x: Float32Array, f: number, from = 0) {
  let re = 0, im = 0; for (let i = from; i < x.length; i++) { re += x[i] * Math.cos(2 * Math.PI * f * i / FS); im += x[i] * Math.sin(2 * Math.PI * f * i / FS); }
  return 2 * Math.hypot(re, im) / (x.length - from);
}

test("inserts: transparent when every mix is zero", () => {
  const x = sine(440, 4800), { L } = run({}, x);
  assert.ok(!new Inserts(FS).active(NO_INSERTS));
  for (let i = 0; i < x.length; i++) assert.equal(L[i], x[i]);
});

test("inserts: tape adds odd and even harmonics and keeps the level bounded", () => {
  const x = sine(200, 24000, 0.7), { L } = run({ tape: 1 }, x);
  const f1 = mag(L, 200, 4800), h2 = mag(L, 400, 4800), h3 = mag(L, 600, 4800);
  assert.ok(h2 / f1 > 0.001, `2nd harmonic ${(h2 / f1).toFixed(4)}`);
  assert.ok(h3 / f1 > 0.01, `3rd harmonic ${(h3 / f1).toFixed(4)}`);
  assert.ok(Math.max(...L.map(Math.abs)) < 1.05, "no runaway gain");
});

test("inserts: phaser makes a moving notch; flanger combs; both stay finite and bounded", () => {
  const n = FS * 2, noise = Float32Array.from({ length: n }, (_, i) => Math.sin(i * 12.9898) * 43758.5453 % 1 * 0.4);
  const ph = run({ phMix: 1, phRate: 0.5, phDepth: 0.8, phFb: 0.5 }, noise).L;
  const fl = run({ flMix: 1, flRate: 0.3, flDepth: 0.7, flFb: 0.6 }, noise).L;
  for (const y of [ph, fl]) { assert.ok(y.every(Number.isFinite)); assert.ok(Math.max(...y.map(Math.abs)) < 2); }
  // the processed signal differs from the dry one: the effect is really in the path
  const diff = (y: Float32Array) => { let d = 0; for (let i = 0; i < n; i++) d += (y[i] - noise[i]) ** 2; return d / n; };
  assert.ok(diff(ph) > 1e-4 && diff(fl) > 1e-4);
  // a tone through the phaser is attenuated at some point in the sweep and passes at another
  const t = run({ phMix: 1, phRate: 1, phDepth: 1, phFb: 0.6 }, sine(700, FS * 2)).L;
  const env: number[] = []; for (let o = 4800; o + 2400 <= t.length; o += 2400) env.push(Math.max(...t.subarray(o, o + 2400).map(Math.abs)));
  assert.ok(Math.min(...env) < 0.7 * Math.max(...env), `notch sweeps: ${Math.min(...env).toFixed(3)} vs ${Math.max(...env).toFixed(3)}`);
});

test("levels: peak/RMS in dBFS, silence detection and bounded level matching", () => {
  const m = measure(sine(1000, 4800, 0.5));
  assert.ok(Math.abs(m.peak - 0.5) < 1e-3 && Math.abs(m.rms - 0.5 / Math.SQRT2) < 1e-3);
  assert.ok(Math.abs(toDb(0.5) + 6.02) < 0.01);
  assert.equal(levelMatchGain(-90, 0.8), 0.8, "silence holds the previous gain, never boosts noise");
  const quiet = levelMatchGain(-45), loud = levelMatchGain(-2);
  assert.ok(Math.abs(toDb(quiet) - LEVEL_MATCH.maxBoost) < 1e-9, "a very quiet patch is boosted by at most the bound");
  assert.ok(Math.abs(toDb(loud) - LEVEL_MATCH.maxCut) < 1e-9, "a loud one is cut by at most the bound");
  assert.ok(Math.abs(toDb(levelMatchGain(-24)) - 4) < 1e-9);
  const f = new LoudnessFollower(); let db = -Infinity;
  for (let i = 0; i < 400; i++) db = f.push(0.1, 1 / 60);
  assert.ok(Math.abs(db + 20) < 0.5, `follower settles: ${db}`);
  for (let i = 0; i < 60; i++) db = f.push(0, 1 / 60);
  assert.ok(db > -25, "a gap of silence does not drag the estimate down");
});

test("project: track fx, master bus and level match survive save/load; old projects get defaults", () => {
  const p = newProject();
  assert.equal(p.buses.master.gain, 1); assert.equal(p.view.levelMatch, true);
  p.instruments[0].synth.fx.tape = 0.4; p.instruments[0].synth.fx.phaser.mix = 0.3; p.buses.master.gain = 0.8;
  const q = deserialize(serialize(p));
  assert.equal(q.instruments[0].synth.fx.tape, 0.4); assert.equal(q.instruments[0].synth.fx.phaser.mix, 0.3); assert.equal(q.buses.master.gain, 0.8);
  const old = JSON.parse(serialize(newProject())); delete old.buses.master; delete old.view.levelMatch; for (const i of old.instruments) delete i.synth.fx;
  const r = deserialize(JSON.stringify(old));
  assert.equal(r.buses.master.gain, 1); assert.equal(r.view.levelMatch, true); assert.equal(r.instruments[0].synth.fx.phaser.mix, 0);
  const e = engineParams(r.instruments[0], r.skies[0], new Map()); assert.equal(e.phMix, 0); assert.equal(e.tape, 0);
});

function inputs(skyId: string): Map<string, SkyInputs> {
  const env = emptyEnv(); env.cloudCover = 0.4; env.windSpeed = 0.3; env.birds = 0.4;
  return new Map([[skyId, { env, flock: { height: 0.6, spread: 0.3, speed: 0.4, dir: 1, activity: 0.5 }, stars: [], constellationTarget: null }]]);
}

test("palettes: every preset is grouped, the three new moods exist and add electric keys", () => {
  for (const s of SOUNDS) assert.ok(SOUND_GROUPS.includes(s.group), s.id);
  for (const id of ["solar", "celestial", "gravity", "atmos", "weathertex", "glasspluck", "ekeys", "fuzzlead", "phasechords", "rockbass", "shimmer", "chorusgtr", "softbass", "dreamlead"]) assert.ok(soundById(id), id);
  for (const label of ["Psychedelic Analog", "Expansive Psych Rock", "Dream Pop"]) assert.ok(MOODS.some(m => m.label === label), label);
  const p = newProject(), mood = MOODS.find(m => m.id === "psych")!;
  applyMood(p, mood); p.music.full = true;
  assert.equal(p.music.key, 2); assert.equal(p.music.tempo, 96);
  const keys = p.instruments.find(i => i.role === "keys");
  assert.ok(keys, "the mood adds a keys track");
  assert.ok(keys!.synth.fx.tape > 0, "with its tape colour");
  assert.ok(p.instruments.some(i => i.role === "lead"));
});

test("conductor: the keys comp plays extended, voice-led chords in key", () => {
  const p = newProject(); applyMood(p, MOODS.find(m => m.id === "psych")!); p.music.full = true;
  const keys = p.instruments.find(i => i.role === "keys")!;
  const c = new Conductor(p.music), players = conductorPlayers(p), out = [];
  for (let s = 0; s < 16 * 16; s += 8) out.push(...c.generate(s, s + 8, players, inputs(p.skies[0].id)).notes);
  const k = out.filter(n => n.instrument === keys.id);
  assert.ok(k.length > 20, `keys play (${k.length})`);
  // in key, except the borrowed C♯ of the progression's A7
  const sc = scaleOf(p.music.scale); assert.ok(k.every(n => inScale(n.pitch, p.music.key, sc) || ((n.pitch % 12) + 12) % 12 === 1));
  // chords: several notes start together, at least four on some hits
  const byTime = new Map<number, number>(); for (const n of k) byTime.set(n.time, (byTime.get(n.time) ?? 0) + 1);
  assert.ok(Math.max(...byTime.values()) >= 4, "four-note voicings");
  assert.ok(k.every(n => n.pitch >= 40 && n.pitch <= 90), "keys stay in a middle register");
});

// ---------- gate 2: workspace layout and the shared focus ----------
import { tileOrder, tileColumns, clampLayout } from "../../apps/cloudsynth/src/ui/workspace.ts";
import { defaultWorkspace } from "../../apps/cloudsynth/src/state/project.ts";

test("workspace: default frame, tile order with the Master taking the focused slot, adaptive columns, clamping", () => {
  const d = defaultWorkspace();
  assert.deepEqual([d.x, d.y, d.x + d.w, +(d.y + d.h).toFixed(2)], [0.25, 0.13, 0.75, 0.79], "x 25–75%, y 13–79%");
  const ins = [{ id: "a" }, { id: "b" }, { id: "c" }];
  assert.deepEqual(tileOrder("master", ins), ["ambience", "a", "b", "c"]);
  assert.deepEqual(tileOrder("b", ins), ["ambience", "a", "master", "c"], "the Master takes the focused track's slot");
  assert.deepEqual(tileOrder("ambience", ins), ["master", "a", "b", "c"]);
  assert.equal(tileColumns(900), 3); assert.equal(tileColumns(450), 2); assert.equal(tileColumns(300), 1);
  const c = clampLayout({ ...d, x: 0.9, y: -0.2, w: 0.05, h: 2 }, 1200, 800);
  assert.ok(c.x + c.w <= 1 + 1e-9 && c.y >= 0 && c.w * 1200 >= 300 - 1e-6 && c.h <= 1);
});

test("focus: new projects start on the Master; old solo projects keep their instrument focused; stale focus falls back", () => {
  const p = newProject();
  assert.equal(p.view.focus, "master"); assert.equal(p.view.audition, "solo");
  const old = JSON.parse(serialize(p)); delete old.view.focus; delete old.view.workspace; old.view.audition = "solo"; old.view.instrument = p.instruments[0].id;
  const q = deserialize(JSON.stringify(old));
  assert.equal(q.view.focus, p.instruments[0].id); assert.deepEqual(q.view.workspace, defaultWorkspace());
  const stale = JSON.parse(serialize(p)); stale.view.focus = "gone";
  assert.equal(deserialize(JSON.stringify(stale)).view.focus, "master");
  p.view.workspace.x = 0.1; p.view.workspace.tiles = { [p.instruments[0].id]: "shape" };
  const r = deserialize(serialize(p));
  assert.equal(r.view.workspace.x, 0.1); assert.equal(r.view.workspace.tiles[p.instruments[0].id], "shape");
});

// ---------- gate 3: the sampler (modes, slices, loop, fades, gain, polyphony) and sample tools ----------
import { SynthCore } from "../../apps/cloudsynth/src/audio/dsp/synth.ts";
import { playRegion, fadeGain } from "../../apps/cloudsynth/src/audio/dsp/sampler.ts";
import { extractCycle, renderRegion, estimatePeriod } from "../../apps/cloudsynth/src/audio/dsp/sampletools.ts";
import { harmonics } from "../../apps/cloudsynth/src/audio/dsp/views.ts";

function sampler(sample: Float32Array, p: Record<string, unknown>, events: { t: "on" | "off"; time: number; note: number }[], seconds: number) {
  const core = new SynthCore(FS, 4); core.setSample([sample], FS);
  core.push({ t: "params", time: 0, p: { weights: [0, 0, 0, 0, 0, 0], sampleMix: 1, cutoff: 18000, resonance: 0, ampA: 0.001, ampD: 0.01, ampS: 1, ampR: 0.02, uniVoices: 1, drift: 0, gain: 1, velocity: 0, lfo1: [0, 0.2, 0, 0, 0, 0, 0], lfo2: [0, 0.2, 0, 0, 0, 0, 0], subLevel: 0, noiseLevel: 0, ...p } as never });
  // the parameters settle for 0.1 s before the first event (as they do in the app); the result starts at the events' zero
  const T0 = 0.1, skip = Math.round(T0 * FS);
  for (const e of events) core.push(e.t === "on" ? { t: "on", time: T0 + e.time, note: e.note, vel: 1 } : { t: "off", time: T0 + e.time, note: e.note });
  const n = Math.floor(seconds * FS) + skip, L = new Float32Array(n), R = new Float32Array(n);
  for (let i = 0; i < n; i += 128) core.process(L.subarray(i, i + 128), R.subarray(i, i + 128), Math.min(128, n - i), i / FS);
  return L.slice(skip);
}
const zeroHz = (x: Float32Array, a: number, b: number) => { let z = 0; for (let i = a + 1; i < b; i++) if (x[i - 1] <= 0 && x[i] > 0) z++; return z / ((b - a) / FS); };
const peakIn = (x: Float32Array, a: number, b: number) => { let m = 0; for (let i = a; i < b; i++) m = Math.max(m, Math.abs(x[i])); return m; };

test("sampler: pitched follows the key from its root; one-shot keeps its pitch and ignores note off", () => {
  const smp = sine(220, FS * 2, 0.5);   // A3 = MIDI 57
  const up = sampler(smp, { sampleMode: 0, sampleRoot: 57 }, [{ t: "on", time: 0, note: 69 }], 0.5);
  assert.ok(Math.abs(zeroHz(up, 2400, 21600) - 440) < 6, `an octave up plays at 440 Hz (${zeroHz(up, 2400, 21600).toFixed(1)})`);
  const shot = sampler(sine(220, FS / 2, 0.5), { sampleMode: 1, sampleRoot: 57, sampleFadeOut: 0 }, [{ t: "on", time: 0, note: 69 }, { t: "off", time: 0.1, note: 69 }], 0.8);
  assert.ok(Math.abs(zeroHz(shot, 2400, 4800) - 220) < 12, "one-shot plays at the sample's own pitch");
  assert.ok(peakIn(shot, Math.floor(0.3 * FS), Math.floor(0.45 * FS)) > 0.8 * peakIn(shot, 2400, 4800), "still sounding (at full level) after the note off");
  assert.ok(peakIn(shot, Math.floor(0.6 * FS), Math.floor(0.8 * FS)) < 1e-3, "and ends when the sample ends");
});

test("sampler: loop sustains past the region; sliced maps keys to slices; fades and gain shape the level", () => {
  const short = sine(220, FS / 4, 0.5);
  const noLoop = sampler(short, { sampleMode: 0, sampleRoot: 57 }, [{ t: "on", time: 0, note: 57 }], 0.8);
  const loop = sampler(short, { sampleMode: 2, sampleRoot: 57, sampleLoopStart: 0.25, sampleLoopEnd: 0.75 }, [{ t: "on", time: 0, note: 57 }], 0.8);
  assert.ok(peakIn(noLoop, Math.floor(0.5 * FS), Math.floor(0.7 * FS)) < 1e-3 && peakIn(loop, Math.floor(0.5 * FS), Math.floor(0.7 * FS)) > 0.8 * peakIn(loop, 2400, 4800), "loop keeps sounding");
  // four slices at 200, 400, 600, 800 Hz; root 60: notes 60..63 pick them in order, at their own pitch
  const q = FS / 4, sl = new Float32Array(FS); for (let k = 0; k < 4; k++) sl.set(sine(200 * (k + 1), q, 0.5), k * q);
  for (let k = 0; k < 4; k++) {
    const y = sampler(sl, { sampleMode: 3, sampleSlices: 4, sampleRoot: 60 }, [{ t: "on", time: 0, note: 60 + k }], 0.4);
    const hz = zeroHz(y, 1200, Math.floor(0.2 * FS));
    assert.ok(Math.abs(hz - 200 * (k + 1)) < 15, `note ${60 + k} plays slice ${k} (${hz.toFixed(0)} Hz)`);
    assert.ok(peakIn(y, Math.floor(0.3 * FS), Math.floor(0.4 * FS)) < 1e-3, "a slice stops at its own end");
  }
  const flat = new Float32Array(FS).fill(0); for (let i = 0; i < FS; i++) flat[i] = 0.1 * Math.sin(2 * Math.PI * 300 * i / FS);
  const faded = sampler(flat, { sampleMode: 0, sampleRoot: 60, sampleFadeIn: 0.2 }, [{ t: "on", time: 0, note: 60 }], 0.5);
  assert.ok(peakIn(faded, 0, Math.floor(0.05 * FS)) < 0.4 * peakIn(faded, Math.floor(0.3 * FS), Math.floor(0.45 * FS)), "fade in");
  const g0 = sampler(flat, { sampleMode: 0, sampleRoot: 60 }, [{ t: "on", time: 0, note: 60 }], 0.3), g6 = sampler(flat, { sampleMode: 0, sampleRoot: 60, sampleGain: 2 }, [{ t: "on", time: 0, note: 60 }], 0.3);
  const r = peakIn(g6, 4800, 9600) / peakIn(g0, 4800, 9600);
  assert.ok(r > 1.6 && r < 2.2, `gain ×2 (+6 dB): measured ×${r.toFixed(2)} (the voice saturates gently)`);
  assert.deepEqual(playRegion({ sampleMode: 3, sampleSlices: 4, sampleStart: 0, sampleEnd: 1, sampleLoopStart: 0, sampleLoopEnd: 1, sampleReverse: 0, sampleFadeIn: 0, sampleFadeOut: 0 }, 1000, 2), [500, 750]);
  assert.equal(fadeGain(10, 0, 100, 20, 0, false, false), 0.5);
});

test("sampler: polyphony releases the oldest held voice", () => {
  const smp = sine(220, FS * 2, 0.3);
  const one = sampler(smp, { sampleMode: 0, sampleRoot: 57, samplePoly: 1 }, [{ t: "on", time: 0, note: 57 }, { t: "on", time: 0.2, note: 64 }], 0.6);
  const many = sampler(smp, { sampleMode: 0, sampleRoot: 57, samplePoly: 8 }, [{ t: "on", time: 0, note: 57 }, { t: "on", time: 0.2, note: 64 }], 0.6);
  const h220 = (y: Float32Array) => mag(y.subarray(Math.floor(0.35 * FS)), 220);
  assert.ok(h220(one) < 0.1 * h220(many), `with one voice the first note is released (${h220(one).toFixed(4)} vs ${h220(many).toFixed(4)})`);
});

test("sample tools: cycle extraction finds the pitch and the harmonic shape; the export renders trim, reverse, fades and gain", () => {
  const n = FS, x = new Float32Array(n); for (let i = 0; i < n; i++) for (let h = 1; h <= 6; h++) x[i] += (0.4 / h) * Math.sin(2 * Math.PI * 220 * h * i / FS);
  const est = estimatePeriod(x, 0, 12000, FS)!;
  assert.ok(Math.abs(FS / est.period - 220) < 1, `period → ${(FS / est.period).toFixed(2)} Hz`);
  const r = extractCycle(x, FS, 0, n)!;
  assert.ok(Math.abs(r.hz - 220) < 1 && r.confidence > 0.95);
  const { amp } = harmonics(r.cycle, 8);
  for (let h = 2; h <= 6; h++) assert.ok(Math.abs(amp[h - 1] / amp[0] - 1 / h) < 0.03, `harmonic ${h}: ${(amp[h - 1] / amp[0]).toFixed(3)} vs ${(1 / h).toFixed(3)}`);
  assert.ok(Math.abs(r.cycle[0] - r.cycle[r.cycle.length - 1]) < 0.1, "phase-continuous at the wrap");
  const src = Float32Array.from({ length: 1000 }, (_, i) => i / 1000);
  const [out] = renderRegion([src], 1000, { start: 0.2, end: 0.6, reverse: true, fadeIn: 0.1, fadeOut: 0, gainDb: 6.0206 });
  assert.equal(out.length, 400); assert.equal(out[0], 0, "fade starts at silence");
  assert.ok(Math.abs(out[200] - 2 * src[399]) < 1e-3, "reversed, gain ×2, after the fade");
  assert.equal(src[300], Math.fround(0.3), "the original is untouched");
});

test("sampler settings: old projects get a mode from their loop/slices; new fields round-trip", () => {
  const p = newProject(), old = JSON.parse(serialize(p));
  for (const [i, s] of old.instruments.entries()) { delete s.synth.sample.mode; s.synth.sample.loop = i === 0 ? false : true; s.synth.sample.slices = i === 1 ? 8 : 0; }
  const q = deserialize(JSON.stringify(old));
  assert.equal(q.instruments[0].synth.sample.mode, "pitched"); assert.equal(q.instruments[1].synth.sample.mode, "sliced"); assert.equal(q.instruments[2].synth.sample.mode, "loop");
  q.instruments[0].synth.sample.fadeIn = 0.3; q.instruments[0].synth.sample.transpose = -5; q.instruments[0].synth.sample.mode = "oneshot";
  const r = deserialize(serialize(q));
  assert.equal(r.instruments[0].synth.sample.fadeIn, 0.3); assert.equal(r.instruments[0].synth.sample.transpose, -5); assert.equal(r.instruments[0].synth.sample.mode, "oneshot");
  const e = engineParams({ ...r.instruments[0], synth: { ...r.instruments[0].synth, sample: { ...r.instruments[0].synth.sample, assetId: "x" } } }, r.skies[0], new Map());
  assert.equal(e.sampleMode, 1); assert.ok(Math.abs(e.sampleRate - Math.pow(2, -5 / 12)) < 1e-9);
});

// ---------- gate 4: progressions, Loop/Song, weather reach, harmony lock, locks ----------
import { parseProgression, chordPcs, chordAt, progressionText } from "../../apps/cloudsynth/src/music/chords.ts";
import { songPart, SONG_FORM } from "../../apps/cloudsynth/src/music/conductor.ts";
import { lockedRoutes } from "../../apps/cloudsynth/src/mod/locks.ts";
import { defaultLocks } from "../../apps/cloudsynth/src/state/project.ts";

const stormy = (skyId: string, storm: number): Map<string, SkyInputs> => {
  const env = emptyEnv(); env.cloudCover = 0.3 + storm * 0.6; env.rain = storm; env.charge = storm; env.windSpeed = 0.2 + storm * 0.6; env.birds = 0.4; env.energy = storm;
  return new Map([[skyId, { env, flock: { height: 0.6, spread: 0.3, speed: 0.4, dir: 1, activity: 0.5 }, stars: [], constellationTarget: null }]]);
};
function gen(p: ReturnType<typeof newProject>, bars: number, w: (bar: number) => Map<string, SkyInputs>, c = new Conductor(p.music), fromBar = 0) {
  const out: { notes: ReturnType<Conductor["generate"]>["notes"]; chords: string[]; tension: number[]; density: number[] } = { notes: [], chords: [], tension: [], density: [] };
  const players = conductorPlayers(p);
  for (let s = fromBar * 16; s < (fromBar + bars) * 16; s += 4) { const o = c.generate(s, s + 4, players, w(Math.floor(s / 16))); out.notes.push(...o.notes); if (s % 8 === 0) out.chords.push(c.chordName()); if (s % 16 === 0) { out.tension.push(c.tension); out.density.push(c.densityNow); } }
  return out;
}

test("chords: the brief's progression parses (with a split bar), keeps its borrowed C♯ and round-trips as text", () => {
  const p = parseProgression("Dm9 Bbmaj7 Gm9 A7sus4/A7")!;
  assert.deepEqual(p.map(c => c.beats), [4, 4, 4, 2, 2]);
  assert.deepEqual(chordPcs(p[0]).tones.sort((a, b) => a - b), [0, 2, 4, 5, 9], "Dm9 = D F A C E");
  assert.ok(chordPcs(p[4]).tones.includes(1), "A7 has C♯");
  assert.ok(!chordPcs(p[3]).tones.includes(1) && chordPcs(p[3]).tones.includes(2), "A7sus4 has D instead");
  assert.equal(chordAt(p, 13).chord.quality, "7sus4"); assert.equal(chordAt(p, 15).chord.quality, "7"); assert.equal(chordAt(p, 17).index, 0);
  assert.equal(progressionText(p), "Dm9 Bbmaj7 Gm9 A7sus4/A7");
  assert.equal(parseProgression("Dm9 Xq"), null); assert.equal(parseChord("A7/C#")!.bass, 1);
});
import { parseChord } from "../../apps/cloudsynth/src/music/chords.ts";

test("conductor Loop: Psychedelic Analog plays Dm9–B♭maj7–Gm9–A7sus4/A7 in D minor, the C♯ sounds over A7 even with pitch snap on, and the loop repeats", () => {
  const p = newProject(); applyMood(p, MOODS.find(m => m.id === "psych")!); p.music.full = true;
  assert.equal(p.music.form, "loop"); assert.equal(p.music.progression.length, 5); assert.equal(p.music.snap.enforce, true);
  const r = gen(p, 8, b => stormy(p.skies[0].id, b % 3 === 0 ? 0.8 : 0.1));
  assert.deepEqual(r.chords.slice(0, 8), ["Dm9", "Dm9", "B♭maj7", "B♭maj7", "Gm9", "Gm9", "A7sus4", "A7"]);
  const pad = p.instruments.find(i => i.role === "pad")!.id, bass = p.instruments.find(i => i.role === "bass")!.id;
  const over = (a: number, b: number, id?: string) => r.notes.filter(n => (n.beat % 16) >= a && (n.beat % 16) < b && (!id || n.instrument === id)).map(n => ((n.pitch % 12) + 12) % 12);
  assert.ok(over(14, 16, pad).includes(1), "the pad voices C♯ in the A7 half-bar");
  assert.ok(!over(12, 14, pad).includes(1), "and not in A7sus4");
  for (const [a, b, root] of [[0, 4, 2], [4, 8, 10], [8, 12, 7], [12, 16, 9]] as const) assert.ok(r.notes.some(n => n.instrument === bass && n.beat % 16 >= a && n.beat % 16 < b && ((n.pitch % 12) + 12) % 12 === root), `bass on the root in beats ${a}–${b}`);
  assert.deepEqual(r.chords.slice(8, 16), r.chords.slice(0, 8), "the progression loops");
});

test("conductor Song: parts follow the form and bring their own instruments; changes land on part boundaries", () => {
  assert.equal(songPart(0).part, "intro"); assert.equal(songPart(4).part, "verse"); assert.equal(songPart(12).part, "chorus"); assert.equal(songPart(36).part, "bridge");
  assert.equal(songPart(SONG_FORM.reduce((a, [, n]) => a + n, 0)).part, "intro", "the form repeats");
  const p = newProject(); applyMood(p, MOODS.find(m => m.id === "psych")!); p.music.full = true; p.music.form = "song";
  const r = gen(p, 24, b => stormy(p.skies[0].id, 0.3));
  const role = (id: string) => p.instruments.find(i => i.id === id)!.role;
  const rolesIn = (a: number, b: number) => new Set(r.notes.filter(n => n.beat >= a * 4 && n.beat < b * 4).map(n => role(n.instrument)));
  const intro = rolesIn(0, 4), chorus = rolesIn(12, 20);
  assert.ok(!intro.has("bass") && !intro.has("lead") && !intro.has("arp") && intro.has("pad"), `intro: ${[...intro]}`);
  assert.ok(chorus.has("bass") && chorus.has("lead") && chorus.has("pad"), `chorus: ${[...chorus]}`);
});

test("weather reach: harmony and arrangement are independent; the harmony lock holds the chords", () => {
  const p = newProject(); p.music.full = true;
  const calm = () => stormy(p.skies[0].id, 0), storm = () => stormy(p.skies[0].id, 1);
  const run = (w: { timbre: number; harmony: number; arrangement: number }, sky: () => Map<string, SkyInputs>) => { p.music.weather = w; return gen(p, 12, sky); };
  const full = { timbre: 1, harmony: 1, arrangement: 1 };
  assert.ok(run(full, storm).tension.at(-1)! > run(full, calm).tension.at(-1)! + 0.2, "storms build tension");
  const noH = { ...full, harmony: 0 };
  assert.ok(Math.abs(run(noH, storm).tension.at(-1)! - run(noH, calm).tension.at(-1)!) < 1e-9, "with harmony reach 0 the weather leaves the chords alone");
  assert.ok(Math.abs(run(noH, storm).density.at(-1)! - run(noH, calm).density.at(-1)!) > 0.05, "…while still shaping the arrangement");
  const noA = { ...full, arrangement: 0 };
  assert.ok(Math.abs(run(noA, storm).density.at(-1)! - run(noA, calm).density.at(-1)!) < 1e-9, "with arrangement reach 0 the density is what you set");
  // harmony lock: once on, the chords cycle the last four, whatever the weather does
  p.music.weather = full; const c = new Conductor(p.music); gen(p, 8, b => stormy(p.skies[0].id, b % 2), c);
  p.music.harmonyLock = true; const held = gen(p, 16, b => stormy(p.skies[0].id, (b * 7) % 3 / 2), c, 8).chords.filter((_, i) => i % 2 === 0);
  for (let i = 4; i < held.length; i++) assert.equal(held[i], held[i - 4], `bar ${i} repeats bar ${i - 4}`);
});

test("locks: effects and waveform locks cut only their own routes, environment cuts all weather; a notes lock repeats its pattern", () => {
  const p = newProject(), R = p.mod.routes, L = defaultLocks();
  const envRoutes = (rs: typeof R) => rs.filter(r => r.source.startsWith("env.") && !r.target.startsWith("sim."));
  assert.ok(envRoutes(R).some(r => r.target.startsWith("fx.")), "the default routes reach the sends");
  const fx = lockedRoutes(R, { ...L, effects: true });
  assert.ok(!envRoutes(fx).some(r => r.target.startsWith("fx.")) && envRoutes(fx).some(r => r.target === "synth.cutoff"), "effects lock: sends only");
  const wf = lockedRoutes(R, { ...L, waveform: true });
  assert.ok(!envRoutes(wf).some(r => r.target === "synth.morph" || r.target === "synth.wavetable") && envRoutes(wf).some(r => r.target.startsWith("fx.") || r.target === "synth.cutoff"), "waveform lock: oscillator only");
  const env = lockedRoutes(R, { ...L, environment: true });
  assert.equal(envRoutes(env).length, 0); assert.ok(env.length > 0, "sound → sky routes stay");
  assert.equal(lockedRoutes(R, L), R);
  // a notes lock: the conductor replays the frozen pattern and nothing else for that track
  p.music.full = true; const lead = p.instruments.find(i => i.role === "lead") ?? p.instruments[0];
  lead.locks.notes = true; lead.lockedNotes = { len: 8, notes: [{ off: 0, pitch: 70, dur: 1, vel: 0.7 }, { off: 2.5, pitch: 72, dur: 0.5, vel: 0.6 }] };
  const r = gen(p, 8, b => stormy(p.skies[0].id, b % 2)).notes.filter(n => n.instrument === lead.id);
  assert.deepEqual(r.map(n => [n.beat, n.pitch]), [0, 8, 16, 24].flatMap(b => [[b, 70], [b + 2.5, 72]]));
});

test("Lab curves: Bessel sidebands, ping-pong delay taps and Schroeder decay", () => {
  // J0(2.405) ≈ 0 (first zero), J1(1.8412) ≈ 0.5819 (its maximum)
  const { besselJ, fmSidebands, delayTaps, energyDecay } = VIEWS;
  assert.ok(Math.abs(besselJ(0, 2.4048)) < 1e-4); assert.ok(Math.abs(besselJ(1, 1.8412) - 0.5819) < 1e-3);
  const sb = fmSidebands(0, 2); assert.equal(sb.find(x => x.rel === 1)!.amp, 1, "index 0: the carrier alone");
  const energy = fmSidebands(1.5, 1, 12).reduce((a, x) => a + x.amp * x.amp, 0);
  assert.ok(Math.abs(energy - 1) < 1e-3, "sideband power sums to one");
  const t = delayTaps(0.3, 0.5, 1, 4);
  assert.deepEqual(t.map(x => [+x.t.toFixed(2), x.g, x.side]), [[0.3, 1, "L"], [0.6, 1, "R"], [0.9, 0.5, "L"], [1.2, 0.5, "R"]]);
  const ir = Float32Array.from({ length: 48000 }, (_, i) => Math.exp(-i / 48000 * 6.9078 / 1) * (i % 2 ? 1 : -1)); // amplitude −60 dB over 1 s
  const ed = energyDecay(ir, 101);
  assert.ok(Math.abs(ed[50] + 30) < 1.5 && Math.abs(ed[100] + 60) > 10, `half way: ${ed[50].toFixed(1)} dB for an RT60 of 1 s`);
});
import * as VIEWS from "../../apps/cloudsynth/src/audio/dsp/views.ts";
