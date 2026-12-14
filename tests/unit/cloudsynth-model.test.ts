// CloudSynth: project model, modulation engine, music theory, conductor, sequencer and interchange formats.
import { test } from "node:test";
import assert from "node:assert/strict";
import { newProject, serialize, deserialize, defaultRoutes, skyPreset, fromSkyPreset, PROJECT_VERSION, DEFAULT_ANCHORS } from "../../apps/cloudsynth/src/state/project.ts";
import { Store } from "../../apps/cloudsynth/src/state/store.ts";
import { contributions, modulated, morphWeights, cloudCutoff, engineParams, emptyAudio, ModState, domainOf } from "../../apps/cloudsynth/src/mod/matrix.ts";
import { emptyEnv } from "../../apps/cloudsynth/src/world/environment.ts";
import { quantize, scaleOf, inScale, degreeToMidi, voiceLead } from "../../apps/cloudsynth/src/music/theory.ts";
import { Conductor, type SkyInputs } from "../../apps/cloudsynth/src/music/conductor.ts";
import { segments, songPos, clipNotesIn, automationAt } from "../../apps/cloudsynth/src/music/sequencer.ts";
import { writeMidi, readMidi } from "../../apps/cloudsynth/src/io/midi.ts";
import { encodeWav, decodeWav } from "../../apps/cloudsynth/src/io/wav.ts";
import { toInterchange, applyInterchange } from "../../apps/cloudsynth/src/io/interchange.ts";

const music = () => ({ tension: 0, density: 0, phrase: 0, chordChange: 0 });

test("project: serialise round trip, version, and v1 migration", () => {
  const p = newProject("Test");
  const back = deserialize(serialize(p));
  assert.equal(back.version, PROJECT_VERSION);
  assert.deepEqual(back.instruments.map(i => i.id), p.instruments.map(i => i.id));
  assert.deepEqual(back.skies[0].weather, p.skies[0].weather);
  const v1 = JSON.parse(serialize(p)); v1.version = 1; delete v1.visual; delete v1.drums;
  const m = deserialize(v1);
  assert.ok(m.visual && Array.isArray(m.drums), "migration fills the v2 fields");
  assert.throws(() => deserialize({ format: "something-else" }), /Not a CloudSynth/);
  assert.throws(() => deserialize({ ...JSON.parse(serialize(p)), version: 99 }), /newer/);
});

test("project: repair fills missing fields so partial files never crash", () => {
  const p = JSON.parse(serialize(newProject()));
  delete p.instruments[0].synth.filter; delete p.skies[0].physics; delete p.music.tempo;
  const r = deserialize(p);
  assert.equal(typeof r.instruments[0].synth.filter.cutoff, "number");
  assert.equal(typeof r.skies[0].physics.waveSpeed, "number");
  assert.equal(r.music.tempo, 76);
});

test("atmosphere preset round trip gets a new id", () => {
  const s = newProject().skies[0];
  const back = fromSkyPreset(JSON.stringify(skyPreset(s)));
  assert.notEqual(back.id, s.id); assert.deepEqual(back.weather, s.weather);
});

test("store: undo/redo, and slider drags coalesce into one step", () => {
  const st = new Store(newProject());
  st.update("Tempo", p => { p.music.tempo = 90; });
  st.update("Tempo", p => { p.music.tempo = 100; });
  st.update("Key", p => { p.music.key = 5; });
  assert.equal(st.undo(), "Key"); assert.equal(st.project.music.key, 2);
  assert.equal(st.undo(), "Tempo"); assert.equal(st.project.music.tempo, 76);
  assert.equal(st.redo(), "Tempo"); assert.equal(st.project.music.tempo, 100);
});

test("clouds close the filter exponentially: f = f_min (f_max/f_min)^(1-rho)", () => {
  assert.ok(Math.abs(cloudCutoff(0) - 16000) < 1e-6); assert.ok(Math.abs(cloudCutoff(1) - 60) < 1e-6);
  assert.ok(Math.abs(cloudCutoff(0.5) - Math.sqrt(60 * 16000)) < 1e-6);
  // through the default routes: more cloud over the sun -> lower cutoff, monotonic
  const p = newProject(), ins = p.instruments[0], sky = p.skies[0], cut: number[] = [];
  for (const rho of [0, 0.25, 0.5, 0.75, 1]) {
    const env = emptyEnv(); env.cloudDensity = rho;
    const c = contributions(p.mod.routes, ins.id, { env, audio: emptyAudio(), music: music() }, p.mod.influence, null, 0);
    cut.push(engineParams(ins, sky, c).cutoff);
  }
  for (let i = 1; i < cut.length; i++) assert.ok(cut[i] < cut[i - 1], `cutoff falls with cloud: ${cut.map(Math.round)}`);
  assert.ok(cut[0] / cut[4] > 8, "a full overcast closes it by more than three octaves");
});

test("modulation is bounded, scaled by influence, and smoothed", () => {
  const p = newProject(), env = emptyEnv();
  env.lightning = 1; env.rain = 1; env.fog = 1;
  const S = { env, audio: { ...emptyAudio(), low: 1, rms: 1 }, music: music() };
  const big = p.mod.routes.map(r => ({ ...r, amount: 50 }));
  const c = contributions(big, "*", S, p.mod.influence, null, 0);
  for (const t of ["synth.drive", "synth.noise", "fx.reverb", "synth.cutoff"]) { const v = modulated(t, 0.5, c); assert.ok(Number.isFinite(v)); }
  assert.ok(modulated("synth.cutoff", 1000, c) >= 60 && modulated("synth.cutoff", 1000, c) <= 16000);
  const off = contributions(p.mod.routes, "*", S, { env2sound: 0, sound2env: 0, env2env: 0 }, null, 0);
  for (const v of off.values()) assert.equal(Math.abs(v), 0);
  assert.equal(domainOf({ source: "audio.low", target: "sim.pressure" }), "sound2env");
  const st = new ModState(); st.smooth("a", 0, 0.5, 0.01);
  const y = st.smooth("a", 1, 0.5, 0.01); assert.ok(y > 0 && y < 0.05, "a step is smoothed");
});

test("time of day morph: dawn triangle, day square, evening sine, night saw/supersaw; continuous", () => {
  const W = (t: number) => morphWeights(DEFAULT_ANCHORS, t);
  const top = (t: number) => W(t).indexOf(Math.max(...W(t)));
  assert.equal(top(0.27), 1); assert.equal(top(0.5), 2); assert.equal(top(0.75), 0); assert.ok([3, 4].includes(top(0.05)));
  for (let t = 0; t < 1; t += 0.001) {
    const a = W(t), b = W(t + 0.001);
    assert.ok(Math.abs(a.reduce((s, x) => s + x, 0) - 1) < 1e-9);
    assert.ok(a.every((x, i) => Math.abs(x - b[i]) < 0.02), `jump at t=${t.toFixed(3)}`);
  }
});

test("theory: quantise to scale, degrees, voice leading", () => {
  const lyd = scaleOf("lydian");
  for (let m = 40; m < 90; m++) assert.ok(inScale(quantize(m, 2, lyd), 2, lyd));
  assert.equal(degreeToMidi(0, scaleOf("major"), 7, 60), 72);
  const v = voiceLead([60, 64, 67, 72], [5, 9, 0]);
  assert.ok(v.every(n => [5, 9, 0].includes(n % 12)));
  assert.ok(v.reduce((s, n, i) => s + Math.abs(n - [60, 64, 67, 72][i]), 0) <= 8, "voices move by small steps");
});

function inputs(skyId: string, rain = 0): Map<string, SkyInputs> {
  const env = emptyEnv(); env.cloudCover = 0.4; env.rain = rain; env.windSpeed = 0.3; env.birds = 0.5; env.flockHeight = 0.6;
  return new Map([[skyId, { env, flock: { height: 0.6, spread: 0.3, speed: 0.4, dir: 1, activity: 0.5 }, stars: [], constellationTarget: null }]]);
}

test("conductor: deterministic for a seed, in key, every role playing", () => {
  const p = newProject(), players = p.instruments.map(i => ({ id: i.id, role: i.role, octave: i.octave, skyId: i.skyId, active: true }));
  const run = () => { const c = new Conductor(p.music); const out = []; for (let s = 0; s < 16 * 16; s += 8) out.push(...c.generate(s, s + 8, players, inputs(p.skies[0].id)).notes); return out; };
  const a = run(), b = run();
  assert.deepEqual(a, b, "same seed and same sky -> same notes");
  assert.ok(a.length > 30);
  const sc = scaleOf(p.music.scale);
  const outOfKey = a.filter(n => !inScale(n.pitch, p.music.key, sc)).length;
  assert.ok(outOfKey / a.length < 0.05, `${outOfKey} of ${a.length} notes out of key`);
  for (const ins of p.instruments) assert.ok(a.some(n => n.instrument === ins.id), `${ins.name} plays`);
  const c2 = new Conductor({ ...p.music, seed: 999 }); const other = [];
  for (let s = 0; s < 256; s += 8) other.push(...c2.generate(s, s + 8, players, inputs(p.skies[0].id)).notes);
  assert.notDeepEqual(other.map(n => n.pitch), a.map(n => n.pitch), "a different seed gives different music");
});

test("conductor: freeze returns the captured bars as clip-relative notes", () => {
  const p = newProject(), players = p.instruments.map(i => ({ id: i.id, role: i.role, octave: i.octave, skyId: i.skyId, active: true }));
  const c = new Conductor(p.music);
  for (let s = 0; s < 16 * 12; s += 4) c.generate(s, s + 4, players, inputs(p.skies[0].id));
  const fr = c.freeze(8, 48);
  assert.equal(fr.length, 32);
  const all = [...fr.notes.values()].flat();
  assert.ok(all.length > 0 && all.every(n => n.start >= 0 && n.start < 32));
});

test("sequencer: loop segments, clip windows, automation", () => {
  const loop = { on: true, start: 4, end: 8 };
  assert.equal(songPos(9, loop), 5); assert.equal(songPos(2, loop), 2);
  const segs = segments(7.5, 8.5, loop);
  assert.deepEqual(segs.map(s => [s.s0, s.s1]), [[7.5, 8], [4, 4.5]]);
  const clip = { id: "c", instrumentId: "i", start: 0, length: 2, loop: true, name: "", automation: [], notes: [{ id: "n", pitch: 60, start: 0.5, dur: 0.5, vel: 1 }] };
  assert.deepEqual(clipNotesIn(clip, 0, 6).map(n => n.beat), [0.5, 2.5, 4.5]);
  assert.equal(clipNotesIn({ ...clip, loop: false }, 2, 6).length, 0);
  assert.equal(automationAt([{ t: 0, v: 0 }, { t: 2, v: 1 }], 1), 0.5);
});

test("MIDI: write then read keeps tempo, meter, notes, drums channel and loop markers", () => {
  const bytes = writeMidi({ tempo: 96, meter: [3, 4], key: { sharps: 2, minor: false }, markers: [{ beat: 0, text: "loopStart" }, { beat: 12, text: "loopEnd" }], tracks: [
    { name: "Pad", channel: 0, notes: [{ pitch: 62, start: 0, dur: 2, vel: 0.8 }, { pitch: 66, start: 2, dur: 1.5, vel: 0.5 }] },
    { name: "Drums", channel: 9, notes: [{ pitch: 36, start: 0, dur: 0.25, vel: 1, channel: 9 }] }] });
  const s = readMidi(bytes);
  assert.equal(s.tempo, 96); assert.deepEqual(s.meter, [3, 4]); assert.deepEqual(s.key, { sharps: 2, minor: false });
  assert.deepEqual(s.markers!.map(m => [m.beat, m.text]), [[0, "loopStart"], [12, "loopEnd"]]);
  const pad = s.tracks.find(t => t.name === "Pad")!;
  assert.deepEqual(pad.notes.map(n => [n.pitch, n.start, n.dur]), [[62, 0, 2], [66, 2, 1.5]]);
  assert.ok(Math.abs(pad.notes[0].vel - 0.8) < 0.01);
  assert.equal(s.tracks.find(t => t.name === "Drums")!.notes[0].channel, 9);
});

test("WAV: 16, 24 and 32-bit float round trips", () => {
  const n = 1000, L = new Float32Array(n).map((_, i) => Math.sin(i / 10) * 0.8), R = new Float32Array(n).map((_, i) => Math.cos(i / 7) * 0.5);
  for (const bits of [16, 24, 32] as const) {
    const d = decodeWav(encodeWav([L, R], 48000, bits));
    assert.equal(d.sampleRate, 48000); assert.equal(d.channels.length, 2); assert.equal(d.channels[0].length, n);
    const tol = bits === 16 ? 1e-4 : bits === 24 ? 1e-6 : 0;
    for (let i = 0; i < n; i += 37) assert.ok(Math.abs(d.channels[0][i] - L[i]) <= tol + 1e-7 && Math.abs(d.channels[1][i] - R[i]) <= tol + 1e-7, `${bits}-bit`);
  }
});

test("Pulse Loom interchange: export then import into a fresh project", () => {
  const p = newProject("A"); p.music.tempo = 120; p.music.loop = { on: true, start: 0, end: 16 };
  p.clips.push({ id: "c1", instrumentId: p.instruments[0].id, start: 4, length: 8, loop: false, name: "x", automation: [], notes: [{ id: "n", pitch: 62, start: 1, dur: 2, vel: 0.7 }] });
  p.drums.push({ beat: 0, kind: "kick", vel: 1 });
  const ex = toInterchange(p);
  assert.equal(ex.format, "pulseloom-interchange"); assert.equal(ex.tracks[0].notes[0].start, 5);
  const q = newProject("B"); let made = 0;
  applyInterchange(q, JSON.parse(JSON.stringify(ex)), () => { made++; return q.instruments[0].id; });
  assert.equal(q.music.tempo, 120); assert.deepEqual(q.music.loop, { on: true, start: 0, end: 16 });
  assert.equal(q.drums.length, 1); assert.equal(made, 0, "tracks match existing instruments by name");
  assert.equal(q.clips[0].notes[0].pitch, 62);
  assert.throws(() => applyInterchange(q, { ...ex, version: 9 }, () => ""), /newer/);
});

test("default routes cover the brief's environment -> sound mappings", () => {
  const r = defaultRoutes(), has = (s: string, t: string) => r.some(x => x.source === s && x.target === t);
  for (const [s, t] of [["env.cloudDensity", "synth.cutoff"], ["env.windSpeed", "synth.lfoRate"], ["env.turbulence", "synth.drift"], ["env.rain", "synth.noise"], ["env.fog", "fx.reverb"], ["env.lightning", "synth.drive"], ["env.aurora", "fx.chorus"], ["env.aurora", "synth.wavetable"], ["env.moonPhase", "synth.detune"], ["audio.low", "sim.pressure"]]) assert.ok(has(s, t), `${s} -> ${t}`);
});
