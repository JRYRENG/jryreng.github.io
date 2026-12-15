// The math behind the waveform editor and the Laboratory overlays. Every curve here is computed with
// the same formulas the audio engine uses (the SVF's bilinear transfer function, the ADSR class, the
// LFO shapes, the oscillators and the wavetable builder), so what is drawn is what is heard. Pure.
import { ADSR, SVF, buildWavetable, SPECTRA, spectrumFromCycle, WT_SIZE } from "./core.ts";

export const CYCLE = 256;

/** Magnitude response (linear) of the engine's SVF at frequencies f (Hz), from its actual coefficients.
 *  Simper SVF = bilinear transform of H(s): LP 1/(s²+ks+1), BP ks/(...), HP s²/(...), notch (s²+1)/(...)
 *  with s = (1/g)(z-1)/(z+1), g = tan(pi fc/fs). mode: 0 lp, 1 bp, 2 hp, 3 notch. */
export function svfResponse(fc: number, res: number, mode: number, fs: number, freqs: number[]) {
  const f = new SVF(); f.set(fc, res, fs);
  const k = f.k, g = Math.tan(Math.PI * Math.min(fc, fs * 0.45) / fs);
  return freqs.map(hz => {
    // z = e^{jw}; (z-1)/(z+1) = j tan(w/2)  =>  s = j tan(w/2)/g (purely imaginary)
    const w = (2 * Math.PI * hz) / fs, sIm = Math.tan(w / 2) / g;
    // denominator s² + k s + 1 = (1 - sIm²) + j k sIm
    const dRe = 1 - sIm * sIm, dIm = k * sIm, den = Math.hypot(dRe, dIm);
    const num = mode === 0 ? 1 : mode === 1 ? k * Math.abs(sIm) : mode === 2 ? sIm * sIm : Math.abs(1 - sIm * sIm);
    return num / den;
  });
}

/** The amplitude envelope as the engine runs it: ADSR ticked at `rate` Hz, gate held for `hold` s. */
export function adsrCurve(a: number, d: number, s: number, r: number, hold: number, total: number, rate = 400) {
  const env = new ADSR(); env.set(a, d, s, r, rate); env.gate(true);
  const out: number[] = [];
  for (let i = 0; i < total * rate; i++) { if (i === Math.round(hold * rate)) env.gate(false); out.push(env.tick()); }
  return out;
}

/** LFO shapes as the synth core computes them (0 sine .. 5 smooth random, seeded for drawing). */
export function lfoCurve(shape: number, rate: number, seconds: number, n = 240, seed = 3) {
  let r = seed; const rnd = () => { r = (r * 1664525 + 1013904223) >>> 0; return r / 4294967296 * 2 - 1; };
  const out: number[] = []; let a = rnd(), b = rnd(), last = 0;
  for (let i = 0; i < n; i++) {
    const t = (i / n) * seconds * rate, ph = t - Math.floor(t), cyc = Math.floor(t);
    while (last < cyc) { a = b; b = rnd(); last++; }
    let v = 0;
    switch (shape) {
      case 0: v = Math.sin(2 * Math.PI * ph); break;
      case 1: v = ph < 0.5 ? 4 * ph - 1 : 3 - 4 * ph; break;
      case 2: v = 2 * ph - 1; break;
      case 3: v = ph < 0.5 ? 1 : -1; break;
      case 4: v = b; break;
      default: { const s = ph * ph * (3 - 2 * ph); v = a + (b - a) * s; }
    }
    out.push(v);
  }
  return out;
}

/** One cycle of the oscillator blend (sine, triangle, pulse, saw, supersaw ~ saw, wavetable frame). */
export function blendCycle(weights: number[], pulseWidth: number, table: string, custom: number[], position: number, n = CYCLE) {
  const ws = weights.map(w => Math.max(0, w)), sum = ws.reduce((a, b) => a + b, 0) || 1;
  const frame = ws[5] > 0.001 ? tableFrame(table, custom, position, n) : null;
  const out = new Array<number>(n);
  for (let i = 0; i < n; i++) {
    const t = i / n;
    let v = ws[0] * Math.sin(2 * Math.PI * t);
    v += ws[1] * (t < 0.5 ? 4 * t - 1 : 3 - 4 * t);
    v += ws[2] * (t < pulseWidth ? 1 : -1);
    v += (ws[3] + ws[4]) * (2 * t - 1);
    if (frame) v += ws[5] * frame[i];
    out[i] = v / sum;
  }
  return out;
}

/** One frame of a named wavetable (or the custom cycle), resampled to n points. */
export function tableFrame(table: string, custom: number[], position: number, n = CYCLE) {
  if (table === "custom" && custom.length > 8) return resample(custom, n);
  const spec = SPECTRA[table] ?? SPECTRA.harmonic;
  const tabs = buildWavetable((_, h) => spec(Math.round(position * 7), h), 1);
  return resample(Array.from(tabs[0][0]), n);
}

export function resample(x: ArrayLike<number>, n: number) {
  const out = new Array<number>(n), m = x.length;
  for (let i = 0; i < n; i++) { const p = (i / n) * m, i0 = Math.floor(p), f = p - i0; out[i] = x[i0 % m] * (1 - f) + x[(i0 + 1) % m] * f; }
  return out;
}

/** Harmonic amplitudes and phases of a cycle (first H harmonics). */
export function harmonics(cycle: number[], H = 32) {
  const sp = spectrumFromCycle(cycle);
  const amp: number[] = [], ph: number[] = [];
  for (let h = 1; h <= H; h++) { const [a, p] = sp(0, h); amp.push(a); ph.push(p); }
  return { amp, ph };
}
/** Additive resynthesis: sum a_h sin(h x + p_h). */
export function additive(amp: number[], ph: number[], n = CYCLE) {
  const out = new Array<number>(n).fill(0);
  for (let h = 1; h <= amp.length; h++) { const a = amp[h - 1]; if (a < 1e-6) continue; for (let i = 0; i < n; i++) out[i] += a * Math.sin((2 * Math.PI * h * i) / n + (ph[h - 1] ?? 0)); }
  return out;
}

export function smoothCycle(c: number[], passes = 1) {
  let x = c.slice(); const n = x.length;
  for (let k = 0; k < passes; k++) x = x.map((_, i) => (x[(i - 1 + n) % n] + 2 * x[i] + x[(i + 1) % n]) / 4);
  return x;
}
/** Remove DC and scale the peak to 1. */
export function normalizeCycle(c: number[]) {
  const m = c.reduce((a, b) => a + b, 0) / c.length, d = c.map(v => v - m);
  const pk = Math.max(1e-9, ...d.map(Math.abs));
  return d.map(v => v / pk);
}

/** Control points: sample the cycle at n positions; and rebuild a smooth periodic cycle through points. */
export function pointsOf(c: number[], n = 12) { return Array.from({ length: n }, (_, i) => c[Math.floor((i / n) * c.length)]); }
export function cycleFromPoints(pts: number[], n = CYCLE) {
  const m = pts.length, out = new Array<number>(n);
  for (let i = 0; i < n; i++) {
    const p = (i / n) * m, k = Math.floor(p), t = p - k;
    const p0 = pts[(k - 1 + m) % m], p1 = pts[k % m], p2 = pts[(k + 1) % m], p3 = pts[(k + 2) % m];
    // periodic Catmull-Rom
    out[i] = 0.5 * (2 * p1 + (-p0 + p2) * t + (2 * p0 - 5 * p1 + 4 * p2 - p3) * t * t + (-p0 + 3 * p1 - 3 * p2 + p3) * t * t * t);
  }
  return out.map(v => Math.max(-1.2, Math.min(1.2, v)));
}

/** First cycle of an imported wavetable file (frames of 2048 samples, else the first 256..4096 samples). */
export function cycleFromWavetableFile(x: Float32Array) {
  const frame = x.length >= WT_SIZE ? WT_SIZE : x.length;
  return normalizeCycle(resample(x.subarray(0, frame), CYCLE));
}

/** Find a rising zero crossing for a stable oscilloscope trace. */
export function trigger(x: ArrayLike<number>, from = 0) {
  for (let i = Math.max(1, from); i < x.length / 2; i++) if (x[i - 1] <= 0 && x[i] > 0) return i;
  return 0;
}


// ---------- theoretical curves for the Laboratory (labelled as such where they are drawn) ----------
/** Bessel function of the first kind J_n(x), by its series (fine for the FM indices used here, x < 20). */
export function besselJ(n: number, x: number) {
  let sum = 0, term = Math.pow(x / 2, n); for (let k = 1; k <= n; k++) term /= k;
  for (let k = 0; k < 60; k++) { sum += term; term *= -(x * x / 4) / ((k + 1) * (k + 1 + n)); if (Math.abs(term) < 1e-12) break; }
  return sum;
}
/** Sideband amplitudes of sine FM: carrier ±n·ratio, |J_n(index)| (theory for one carrier and one modulator). */
export function fmSidebands(index: number, ratio: number, N = 8) {
  const out: { rel: number; amp: number }[] = [];
  for (let n = -N; n <= N; n++) { const a = Math.abs(besselJ(Math.abs(n), index)); out.push({ rel: 1 + n * ratio, amp: a }); }
  return out;
}
/** Echo taps of the ping-pong delay (left at t, right at 2t, then each pair once more through the
 *  feedback): time, gain and side of each repeat. The damping filter in the loop is not included. */
export function delayTaps(time: number, feedback: number, send = 1, n = 12) { return Array.from({ length: n }, (_, k) => ({ t: time * (k + 1), g: send * Math.pow(feedback, Math.floor(k / 2)), side: k % 2 ? "R" : "L" })); }
/** Schroeder energy decay of an impulse response, in dB (0 at the start), sampled at `points` positions. */
export function energyDecay(ir: Float32Array, points = 160) {
  const n = ir.length, back = new Float64Array(n + 1);
  for (let i = n - 1; i >= 0; i--) back[i] = back[i + 1] + ir[i] * ir[i];
  const e0 = back[0] || 1;
  return Array.from({ length: points }, (_, k) => 10 * Math.log10(Math.max(1e-12, back[Math.floor((k / (points - 1)) * (n - 1))] / e0)));
}
