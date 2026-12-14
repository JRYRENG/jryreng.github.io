// DSP building blocks shared by the AudioWorklets and the unit tests. No Web Audio types in here.
import { fft } from "./fft.ts";

/** PolyBLEP residual for a step discontinuity at phase 0 (t in [0,1), dt = phase increment). */
export function blep(t: number, dt: number) {
  if (t < dt) { t /= dt; return t + t - t * t - 1; }
  if (t > 1 - dt) { t = (t - 1) / dt; return t * t + t + t + 1; }
  return 0;
}
/** PolyBLAMP residual for a slope discontinuity at phase 0. */
export function blamp(t: number, dt: number) {
  if (t < dt) { t = t / dt - 1; return -(t * t * t) / 3; }
  if (t > 1 - dt) { t = (t - 1) / dt + 1; return (t * t * t) / 3; }
  return 0;
}

const SIN_N = 4096;
export const SIN = new Float32Array(SIN_N + 1);
for (let i = 0; i <= SIN_N; i++) SIN[i] = Math.sin((i / SIN_N) * Math.PI * 2);
/** sin(2*pi*t) by table, t any real. */
export function fsin(t: number) {
  t -= Math.floor(t); const x = t * SIN_N, i = x | 0, f = x - i;
  return SIN[i] + (SIN[i + 1] - SIN[i]) * f;
}

export const bsaw = (t: number, dt: number) => 2 * t - 1 - blep(t, dt);
export function bsquare(t: number, dt: number, pw: number) {
  let v = t < pw ? 1 : -1;
  v += blep(t, dt);
  let t2 = t - pw; if (t2 < 0) t2 += 1;
  v -= blep(t2, dt);
  return v;
}
export function btri(t: number, dt: number) {
  let v = t < 0.5 ? 4 * t - 1 : 3 - 4 * t; // rises -1..1 then falls
  let t2 = t + 0.5; if (t2 >= 1) t2 -= 1;
  v += 4 * dt * (blamp(t, dt) - blamp(t2, dt)); // +8 slope change at 0, -8 at 0.5
  return v;
}

/** Fast tanh-like soft clip, exact at 0 and saturating to ±1. */
export function softclip(x: number) { if (x > 3) return 1; if (x < -3) return -1; const x2 = x * x; return x * (27 + x2) / (27 + 9 * x2); }

/** Zero-delay-feedback state variable filter (Simper / Cytomic). */
export class SVF {
  ic1 = 0; ic2 = 0; a1 = 0; a2 = 0; a3 = 0; k = 1;
  set(fc: number, res: number, fs: number) {
    const f = Math.min(fc, fs * 0.45);
    const g = Math.tan(Math.PI * Math.max(10, f) / fs);
    this.k = 2 - 1.96 * Math.min(0.99, Math.max(0, res));
    this.a1 = 1 / (1 + g * (g + this.k)); this.a2 = g * this.a1; this.a3 = g * this.a2;
  }
  /** mode 0 lp, 1 bp, 2 hp, 3 notch */
  tick(v0: number, mode: number) {
    const v3 = v0 - this.ic2;
    const v1 = this.a1 * this.ic1 + this.a2 * v3;
    const v2 = this.ic2 + this.a2 * this.ic1 + this.a3 * v3;
    this.ic1 = 2 * v1 - this.ic1; this.ic2 = 2 * v2 - this.ic2;
    if (mode === 0) return v2;
    if (mode === 1) return v1 * this.k;
    const hp = v0 - this.k * v1 - v2;
    return mode === 2 ? hp : v2 + hp;
  }
  reset() { this.ic1 = this.ic2 = 0; }
}

/** ADSR with linear attack and exponential decay/release; restarts from the current level (no clicks). */
export class ADSR {
  stage = 0; // 0 idle, 1 attack, 2 decay/sustain, 3 release
  v = 0; private aInc = 0; private dCoef = 0; private rCoef = 0; s = 0.7;
  set(a: number, d: number, s: number, r: number, fs: number) {
    this.aInc = 1 / Math.max(1, a * fs);
    this.dCoef = Math.exp(-1 / Math.max(1, d * fs * 0.3));
    this.rCoef = Math.exp(-1 / Math.max(1, r * fs * 0.3));
    this.s = s;
  }
  gate(on: boolean) { this.stage = on ? 1 : this.stage === 0 ? 0 : 3; }
  tick() {
    switch (this.stage) {
      case 1: this.v += this.aInc; if (this.v >= 1) { this.v = 1; this.stage = 2; } break;
      case 2: this.v = this.s + (this.v - this.s) * this.dCoef; break;
      case 3: this.v *= this.rCoef; if (this.v < 1e-4) { this.v = 0; this.stage = 0; } break;
    }
    return this.v;
  }
}

/** Deterministic PRNG (mulberry32) so seeded renders are reproducible. */
export class Rand {
  s: number;
  constructor(s = 1) { this.s = s; }
  next() { let t = (this.s += 0x6d2b79f5); t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }
  bi() { return this.next() * 2 - 1; }
}

export const mtof = (m: number) => 440 * Math.pow(2, (m - 69) / 12);

// ---------- wavetables: band-limited mip levels built additively ----------
export const WT_SIZE = 2048, WT_FRAMES = 8, WT_MIPS = 10;
export type Spectrum = (frame: number, h: number) => [number, number]; // amplitude, phase for harmonic h (1-based)

export const SPECTRA: Record<string, Spectrum> = {
  // sweeps from a soft sine-ish spectrum to a bright, hollow one
  harmonic: (f, h) => [Math.pow(h, -(1.6 - f * 0.12)) * (h % 2 === 0 ? 1 - f * 0.1 : 1), 0],
  // vowel formants moving a -> o -> e
  vocal: (f, h) => { const F = [[700, 1200], [500, 900], [400, 2100], [300, 2300]]; const i = Math.min(3, f / 2.3) | 0, base = 110 * h; const fm = (c: number) => Math.exp(-Math.pow((base - c) / 180, 2)); return [(fm(F[i][0]) + 0.7 * fm(F[i][1]) + 0.08 / h), 0]; },
  // sparse inharmonic-feeling bell partials
  glass: (f, h) => [([1, 3, 4.2, 6, 9, 12, 16].some(p => Math.round(p + f * 0.4) === h) ? 1 / Math.sqrt(h) : 0.02 / h), (h * 1.7) % 6.28],
};

/** frames x mips x WT_SIZE, built by inverse FFT. Mip m keeps harmonics below WT_SIZE/2^(m+1). */
export function buildWavetable(spec: Spectrum, frames = WT_FRAMES): Float32Array[][] {
  const out: Float32Array[][] = [];
  const re = new Float64Array(WT_SIZE), im = new Float64Array(WT_SIZE);
  for (let f = 0; f < frames; f++) {
    const amps: [number, number][] = []; for (let h = 1; h < WT_SIZE / 2; h++) amps.push(spec(f, h));
    const mips: Float32Array[] = [];
    for (let m = 0; m < WT_MIPS; m++) {
      const H = Math.max(1, Math.floor(WT_SIZE / 2 / Math.pow(2, m)) - 1);
      re.fill(0); im.fill(0);
      for (let h = 1; h <= H; h++) {
        const [a, p] = amps[h - 1]; if (a < 1e-6) continue;
        // a*sin(h x + p) = a*(sin p cos hx + cos p sin hx): place conjugate-symmetric bins
        const c = a * Math.sin(p) / 2, s = -a * Math.cos(p) / 2;
        re[h] = c; im[h] = s; re[WT_SIZE - h] = c; im[WT_SIZE - h] = -s;
      }
      fft(re, im, true);
      const t = new Float32Array(WT_SIZE); for (let i = 0; i < WT_SIZE; i++) t[i] = re[i] * WT_SIZE;
      mips.push(t);
    }
    let peak = 0; for (const v of mips[0]) peak = Math.max(peak, Math.abs(v));
    for (const t of mips) for (let i = 0; i < WT_SIZE; i++) t[i] /= peak || 1;
    out.push(mips);
  }
  return out;
}

/** Turn a drawn single cycle (any length) into a harmonic spectrum (DFT), so it can be band-limited. */
export function spectrumFromCycle(cycle: number[]): Spectrum {
  const N = cycle.length, H = Math.min(256, Math.floor(N / 2));
  const amp: [number, number][] = [];
  for (let h = 1; h <= H; h++) {
    let re = 0, im = 0;
    for (let i = 0; i < N; i++) { const a = (2 * Math.PI * h * i) / N; re += cycle[i] * Math.cos(a); im += cycle[i] * Math.sin(a); }
    amp.push([(2 / N) * Math.hypot(re, im), Math.atan2(re, im)]);
  }
  return (_f, h) => (h <= H ? amp[h - 1] : [0, 0]);
}

export function readTable(tables: Float32Array[][], pos: number, phase: number, freq: number, fs: number) {
  const fp = Math.min(WT_FRAMES - 1.001, Math.max(0, pos * (WT_FRAMES - 1)));
  const f0 = fp | 0, ff = fp - f0;
  // mip: highest harmonic must stay below Nyquist
  const mip = Math.min(WT_MIPS - 1, Math.max(0, Math.ceil(Math.log2(Math.max(1, (freq * WT_SIZE) / fs)))));
  const x = (phase - Math.floor(phase)) * WT_SIZE, i = x | 0, fr = x - i, j = (i + 1) & (WT_SIZE - 1);
  const a = tables[f0][mip], b = tables[f0 + 1][mip];
  const va = a[i] + (a[j] - a[i]) * fr, vb = b[i] + (b[j] - b[i]) * fr;
  return va + (vb - va) * ff;
}
