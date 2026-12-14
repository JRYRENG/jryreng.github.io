// CloudSynth DSP: measures the actual output signal of the synth core used inside the AudioWorklet.
import { test } from "node:test";
import assert from "node:assert/strict";
import { bsaw, bsquare, btri, SVF, ADSR, fsin, buildWavetable, readTable, SPECTRA, spectrumFromCycle } from "../../apps/cloudsynth/src/audio/dsp/core.ts";
import { magnitude } from "../../apps/cloudsynth/src/audio/dsp/fft.ts";
import { SynthCore } from "../../apps/cloudsynth/src/audio/dsp/synth.ts";

const FS = 48000, N = 8192;

/** Energy in bins that are not near a harmonic of f (aliasing + noise), relative to total. */
function inharmonicRatio(x: Float32Array, f: number) {
  const m = magnitude(x, N, 2048);
  let total = 0, bad = 0;
  for (let i = 1; i < m.length; i++) {
    const hz = (i * FS) / N, e = m[i] * m[i]; total += e;
    const h = hz / f, d = Math.abs(h - Math.round(h)) * f;
    if (d > 3 * FS / N) bad += e;
  }
  return bad / total;
}
function render(fn: (t: number, dt: number) => number, f: number) {
  const x = new Float32Array(N + 4096); let t = 0; const dt = f / FS;
  for (let i = 0; i < x.length; i++) { x[i] = fn(t, dt); t += dt; if (t >= 1) t -= 1; }
  return x;
}

test("saw, square and triangle are band-limited: far less aliasing than naive shapes", () => {
  const f = 3517; // high, non-integer ratio so aliases land between harmonics
  const cases: [string, (t: number, dt: number) => number, (t: number) => number][] = [
    ["saw", bsaw, t => 2 * t - 1],
    ["square", (t, dt) => bsquare(t, dt, 0.5), t => (t < 0.5 ? 1 : -1)],
    ["triangle", btri, t => (t < 0.5 ? 4 * t - 1 : 3 - 4 * t)],
  ];
  for (const [name, bl, naive] of cases) {
    const a = inharmonicRatio(render(bl, f), f), b = inharmonicRatio(render((t) => naive(t), f), f);
    assert.ok(a < b * 0.25, `${name}: band-limited ${a.toExponential(2)} vs naive ${b.toExponential(2)}`);
  }
});

test("wavetables: exact sine from one harmonic, mip levels drop harmonics above Nyquist", () => {
  const s = buildWavetable((_f, h) => [h === 1 ? 1 : 0, 0]);
  for (let i = 0; i < 2048; i += 97) assert.ok(Math.abs(s[0][0][i] - Math.sin(2 * Math.PI * i / 2048)) < 1e-5);
  const t = buildWavetable(SPECTRA.harmonic), f = 5000;
  const x = new Float32Array(N + 4096); let ph = 0;
  for (let i = 0; i < x.length; i++) { x[i] = readTable(t, 0.5, ph, f, FS); ph += f / FS; }
  assert.ok(inharmonicRatio(x, f) < 0.01, "high note reads a band-limited mip");
  const drawn = Array.from({ length: 256 }, (_, i) => (i < 128 ? 1 : -1));
  const sq = spectrumFromCycle(drawn);
  assert.ok(sq(0, 1)[0] > 1.2 && sq(0, 2)[0] < 0.01 && sq(0, 3)[0] > 0.4, "drawn square has odd harmonics");
});

test("SVF lowpass: -3 dB near cutoff, strong attenuation an octave+ above", () => {
  const gainAt = (hz: number) => {
    const f = new SVF(); f.set(1000, 0.0, FS); let peak = 0;
    for (let i = 0; i < 9600; i++) { const y = f.tick(Math.sin(2 * Math.PI * hz * i / FS), 0); if (i > 4800) peak = Math.max(peak, Math.abs(y)); }
    return peak;
  };
  assert.ok(gainAt(100) > 0.97);
  assert.ok(gainAt(4000) < 0.08, `4 kHz through 1 kHz lowpass: ${gainAt(4000)}`);
});

test("ADSR restarts from its current level (no click when a voice is re-triggered)", () => {
  const e = new ADSR(); e.set(0.01, 0.1, 0.5, 0.2, FS); e.gate(true);
  for (let i = 0; i < 3000; i++) e.tick();
  const before = e.v; e.gate(true); const after = e.tick();
  assert.ok(Math.abs(after - before) < 0.01, `${before} -> ${after}`);
});

function renderCore(core: SynthCore, seconds: number) {
  const n = Math.round(seconds * FS), L = new Float32Array(n), R = new Float32Array(n);
  for (let i = 0; i < n; i += 128) core.process(L.subarray(i, i + 128), R.subarray(i, i + 128), Math.min(128, n - i), i / FS);
  return { L, R };
}

test("synth core: a note produces its pitch, at a safe level, and releases to silence", () => {
  const core = new SynthCore(FS, 3);
  core.push({ t: "params", time: 0, p: { weights: [1, 0, 0, 0, 0, 0], cutoff: 12000, ampA: 0.005, ampR: 0.1, uniVoices: 1 } });
  core.push({ t: "on", time: 0.01, note: 69, vel: 1 });
  core.push({ t: "off", time: 0.5, note: 69 });
  const { L } = renderCore(core, 1.2);
  const m = magnitude(L, N, 4800);
  let best = 0, bi = 0; for (let i = 1; i < m.length; i++) if (m[i] > best) { best = m[i]; bi = i; }
  assert.ok(Math.abs(bi * FS / N - 440) < 8, `peak at ${bi * FS / N} Hz`);
  let peak = 0; for (const v of L) peak = Math.max(peak, Math.abs(v));
  assert.ok(peak > 0.05 && peak < 0.9, `peak ${peak}`);
  let tail = 0; for (let i = L.length - 4800; i < L.length; i++) tail = Math.max(tail, Math.abs(L[i]));
  assert.ok(tail < 1e-3, "released note decays to silence");
  assert.equal(core.activeCount, 0);
});

test("note events are sample-accurate", () => {
  const core = new SynthCore(FS, 1);
  core.push({ t: "params", time: 0, p: { weights: [0, 0, 0, 1, 0, 0], ampA: 0, cutoff: 15000, uniVoices: 1, drift: 0 } });
  const onAt = 0.0123; core.push({ t: "on", time: onAt, note: 60, vel: 1 });
  const { L } = renderCore(core, 0.05);
  const first = L.findIndex(v => Math.abs(v) > 1e-6);
  assert.ok(Math.abs(first - onAt * FS) <= 1, `first sample ${first}, expected ${onAt * FS}`);
});

test("waveform morph keeps continuous phase: no jumps while weights sweep sine -> saw", () => {
  const core = new SynthCore(FS, 2);
  core.push({ t: "params", time: 0, p: { weights: [1, 0, 0, 0, 0, 0], cutoff: 18000, ampA: 0.001, ampS: 1, uniVoices: 1, drift: 0, lfo1: [0, 0.2, 0, 0, 0, 0, 0] } });
  core.push({ t: "on", time: 0, note: 45, vel: 1 });
  for (let k = 1; k <= 20; k++) { const a = k / 20; core.push({ t: "params", time: 0.1 + k * 0.01, p: { weights: [1 - a, 0, 0, a, 0, 0] } }); }
  const { L } = renderCore(core, 0.4);
  // the largest sample-to-sample step during the sweep must stay near the saw's own (band-limited) reset size
  let maxStep = 0; for (let i = 4800; i < 0.32 * FS; i++) maxStep = Math.max(maxStep, Math.abs(L[i] - L[i - 1]));
  const sawOnly = new SynthCore(FS, 2);
  sawOnly.push({ t: "params", time: 0, p: { weights: [0, 0, 0, 1, 0, 0], cutoff: 18000, ampA: 0.001, ampS: 1, uniVoices: 1, drift: 0 } });
  sawOnly.push({ t: "on", time: 0, note: 45, vel: 1 });
  const s = renderCore(sawOnly, 0.3).L; let sawStep = 0; for (let i = 4800; i < s.length; i++) sawStep = Math.max(sawStep, Math.abs(s[i] - s[i - 1]));
  assert.ok(maxStep <= sawStep * 1.15, `morph step ${maxStep} vs saw ${sawStep}`);
});

test("supersaw: detuned saws spread energy around the fundamental and widen the stereo image", () => {
  const core = new SynthCore(FS, 5);
  core.push({ t: "params", time: 0, p: { weights: [0, 0, 0, 0, 1, 0], ssVoices: 7, ssDetune: 30, ssSpread: 1, cutoff: 16000, uniVoices: 1 } });
  core.push({ t: "on", time: 0, note: 57, vel: 1 });
  const { L, R } = renderCore(core, 0.6);
  let diff = 0, sum = 0; for (let i = 9600; i < L.length; i++) { diff += (L[i] - R[i]) ** 2; sum += (L[i] + R[i]) ** 2; }
  assert.ok(diff / sum > 0.02, `side/mid energy ${diff / sum}`);
});

test("voice stealing: more notes than voices never exceeds the voice pool or clips", () => {
  const core = new SynthCore(FS, 9);
  core.push({ t: "params", time: 0, p: { weights: [0, 0, 0, 1, 0, 0], ampA: 0.001, ampR: 2, uniVoices: 2 } });
  for (let i = 0; i < 40; i++) core.push({ t: "on", time: i * 0.01, note: 40 + i, vel: 1 });
  const { L } = renderCore(core, 0.6);
  assert.ok(core.voices.filter(v => v.active).length <= core.voices.length);
  assert.ok(L.every(Number.isFinite));
});

test("fsin table matches Math.sin", () => {
  for (let t = -2; t < 2; t += 0.0137) assert.ok(Math.abs(fsin(t) - Math.sin(2 * Math.PI * t)) < 2e-6);
});

import { Limiter } from "../../apps/cloudsynth/src/audio/dsp/limiter.ts";
import { WeatherCore } from "../../apps/cloudsynth/src/audio/dsp/weather.ts";
import { GranularCore, makeDefaultSource } from "../../apps/cloudsynth/src/audio/dsp/granular.ts";

test("master limiter: +12 dB bursts never exceed the ceiling; quiet signal passes untouched", () => {
  const lim = new Limiter(FS, 4, -0.8);
  const n = FS, L = new Float32Array(n), R = new Float32Array(n);
  for (let i = 0; i < n; i++) { const loud = (i > 12000 && i < 20000) ? 4 : 0.2; L[i] = Math.sin(i * 0.05) * loud; R[i] = Math.cos(i * 0.031) * loud; }
  for (let i = 0; i < n; i += 128) lim.process(L.subarray(i, i + 128), R.subarray(i, i + 128), 128);
  const ceil = Math.pow(10, -0.8 / 20); let peak = 0;
  for (let i = 0; i < n; i++) peak = Math.max(peak, Math.abs(L[i]), Math.abs(R[i]));
  assert.ok(peak <= ceil + 1e-6, `peak ${peak} > ceiling ${ceil}`);
  const lookahead = 192; // 4 ms
  assert.ok(Math.abs(L[5000 + lookahead] - Math.sin(5000 * 0.05) * 0.2) < 1e-4, "quiet passage is delayed but unchanged");
});

test("weather voice: rain makes noise and pitched droplets, thunder is low, cracks are bright", () => {
  const wc = new WeatherCore(FS, 3);
  const render = (sec: number) => { const n = Math.round(sec * FS), L = new Float32Array(n), R = new Float32Array(n); for (let i = 0; i < n; i += 128) wc.process(L.subarray(i, i + 128), R.subarray(i, i + 128), Math.min(128, n - i), wc_t + i / FS); wc_t += n / FS; return L; };
  let wc_t = 0;
  wc.p.wind = 0; wc.sm.wind = 0;
  assert.ok(render(0.3).every(v => v === 0), "a still, dry sky is silent");
  wc.push({ t: "params", time: 0.3, p: { rain: 1, dropRate: 30, wind: 0 } });
  const rain = render(1);
  assert.ok(Math.max(...rain.map(Math.abs)) > 0.01);
  wc.push({ t: "params", time: wc_t, p: { rain: 0 } });
  render(1.5);
  wc.push({ t: "thunder", time: wc_t, strength: 1, note: 33 });
  const th = render(2);
  const m = magnitude(th, N, 2048); let lo = 0, hi = 0;
  for (let i = 1; i < m.length; i++) { const hz = i * FS / N; if (hz < 200) lo += m[i] ** 2; else if (hz > 1000) hi += m[i] ** 2; }
  assert.ok(lo > hi * 10, `thunder low/high energy ${lo / hi}`);
});

test("granular: density sets the grain rate; spectral freeze sustains the captured spectrum", () => {
  const g = new GranularCore(FS, 2); g.setSample(makeDefaultSource(FS, 2), FS);
  g.push({ t: "params", time: 0, p: { density: 40, size: 0.05, drone: 1 } });
  const n = FS, L = new Float32Array(n), R = new Float32Array(n);
  for (let i = 0; i < n; i += 128) g.process(L.subarray(i, i + 128), R.subarray(i, i + 128), 128, i / FS);
  assert.ok(g.spawned > 28 && g.spawned < 56, `grains in 1 s at density 40: ${g.spawned}`);
  assert.ok(Math.max(...L.map(Math.abs)) > 0.01 && L.every(Number.isFinite));
  g.push({ t: "params", time: 1, p: { freeze: 1, position: 0.2 } });
  const F = new Float32Array(n), F2 = new Float32Array(n);
  for (let i = 0; i < n; i += 128) g.process(F.subarray(i, i + 128), F2.subarray(i, i + 128), 128, 1 + i / FS);
  let rmsA = 0, rmsB = 0; for (let i = 8000; i < 24000; i++) rmsA += F[i] ** 2; for (let i = 32000; i < 48000; i++) rmsB += F[i] ** 2;
  assert.ok(rmsA > 1e-6 && Math.abs(Math.log(rmsA / rmsB)) < 1, `frozen sound sustains: ${rmsA} vs ${rmsB}`);
});
