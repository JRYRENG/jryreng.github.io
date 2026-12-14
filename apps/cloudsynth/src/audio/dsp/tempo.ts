// Tempo and beat tracking for imported and captured audio.
//
// OnsetEnvelope turns audio into an onset-strength signal at a fixed hop (independent of the frame rate):
// four band energies, log-compressed, half-wave rectified differences summed across bands.
// TempoTracker estimates the period of that signal by autocorrelation over a window, with a broad
// log-normal tempo prior, octave (half/double) resolution, a confidence measure, median smoothing,
// outlier rejection and hysteresis: a new tempo must persist before it replaces the displayed one.
// Beat phase is tracked separately (a phase-locked loop on the onset envelope), so a jittery phase
// never moves the displayed BPM and a BPM change never jerks the phase.
import { SVF } from "./core.ts";

export const ONSET_HOP = 512;

export class OnsetEnvelope {
  fs: number; hop: number; rate: number;
  private bands: SVF[] = []; private acc: Float64Array; private prev: Float64Array; private n = 0;
  constructor(fs: number, hop = ONSET_HOP) {
    this.fs = fs; this.hop = hop; this.rate = fs / hop;
    for (const [fc, q] of [[90, 0.2], [400, 0.3], [1800, 0.3], [6000, 0.2]] as const) { const f = new SVF(); f.set(fc, q, fs); this.bands.push(f); }
    this.acc = new Float64Array(4); this.prev = new Float64Array(4);
  }
  /** Feed mono samples; returns the onset-strength frames completed by them. */
  push(x: Float32Array, out: number[] = []) {
    const B = this.bands, acc = this.acc;
    for (let i = 0; i < x.length; i++) {
      const v = x[i];
      for (let b = 0; b < 4; b++) { const y = B[b].tick(v, b === 0 ? 0 : b === 3 ? 2 : 1); acc[b] += y * y; }
      if (++this.n >= this.hop) {
        let o = 0;
        for (let b = 0; b < 4; b++) { const e = Math.log(1e-9 + acc[b] / this.hop) * (b === 0 ? 1.2 : 1); const d = e - this.prev[b]; if (d > 0 && this.prev[b] > -30) o += d; this.prev[b] = e; acc[b] = 0; }
        out.push(o); this.n = 0;
      }
    }
    return out;
  }
}

export interface TempoState { bpm: number; confidence: number; status: "listening" | "estimating" | "stable" | "changing" | "locked" | "manual" }

/** Autocorrelation tempo estimate of an onset envelope (rate frames/s). Pure; used for whole files and windows. */
export function estimateTempo(env: ArrayLike<number>, rate: number, prefer = 0, minBpm = 60, maxBpm = 190) {
  const n = env.length;
  if (n < rate * 3) return { bpm: 0, confidence: 0 };
  // remove the local mean so loud passages do not dominate, keep only positive novelty
  const x = new Float64Array(n); const w = Math.max(3, Math.round(rate * 0.25));
  let run = 0; for (let i = 0; i < n; i++) { run += env[i]; if (i >= w) run -= env[i - w]; x[i] = Math.max(0, env[i] - run / Math.min(i + 1, w)); }
  const lagOf = (bpm: number) => (60 * rate) / bpm;
  const lo = Math.floor(lagOf(maxBpm * 2.05)), hi = Math.ceil(lagOf(minBpm / 2.05));
  const ac = new Float64Array(hi + 2);
  let zero = 0; for (let i = 0; i < n; i++) zero += x[i] * x[i];
  if (zero <= 1e-12) return { bpm: 0, confidence: 0 };
  for (let L = Math.max(1, lo); L <= Math.min(hi, n - 1); L++) { let s = 0; for (let i = L; i < n; i++) s += x[i] * x[i - L]; ac[L] = s / (n - L); }
  const at = (lag: number) => { const i = Math.floor(lag), f = lag - i; return (ac[i] ?? 0) * (1 - f) + (ac[i + 1] ?? 0) * f; };
  // comb score: a true period also correlates at 2x and 3x its lag
  const score = (bpm: number) => { const L = lagOf(bpm); return at(L) + 0.5 * at(2 * L) + 0.33 * at(3 * L) + 0.25 * at(L / 2); };
  const prior = (bpm: number) => Math.exp(-0.5 * Math.pow(Math.log2(bpm / (prefer || 112)) / (prefer ? 0.45 : 0.9), 2));
  let best = 0, bestBpm = 0, sum = 0, cnt = 0;
  for (let bpm = minBpm; bpm <= maxBpm; bpm += 0.25) {
    const s = score(bpm); sum += s; cnt++;
    const v = s * prior(bpm); if (v > best) { best = v; bestBpm = bpm; }
  }
  if (!bestBpm) return { bpm: 0, confidence: 0 };
  // refine: locate the autocorrelation peak near each multiple of the lag (parabolic, sub-frame) and fit
  // one period through all of them; frame quantisation averages out (well under 0.1 BPM)
  const cache = new Map<number, number>();
  const acAt = (L: number) => { if (L <= hi) return ac[L]; let v = cache.get(L); if (v === undefined) { let s = 0; for (let i = L; i < n; i++) s += x[i] * x[i - L]; v = s / (n - L); cache.set(L, v); } return v; };
  const L0 = lagOf(bestBpm); let num = 0, den = 0;
  for (let k = 1; k <= 16 && k * L0 + 3 < n - rate; k++) {
    const c = Math.round(k * L0); let bi = c, bv = -Infinity;
    for (let i = c - 2 - (k >> 2); i <= c + 2 + (k >> 2); i++) { if (i < 2) continue; const v = acAt(i); if (v > bv) { bv = v; bi = i; } }
    const a = acAt(bi - 1), b = bv, d = acAt(bi + 1), q = a - 2 * b + d;
    const peak = bi + (q < 0 ? Math.max(-0.5, Math.min(0.5, 0.5 * (a - d) / q)) : 0);
    if (b <= 0) continue;
    num += k * peak * b; den += k * k * b;
  }
  let fine = den > 0 ? (60 * rate) / (num / den) : bestBpm;
  if (Math.abs(fine - bestBpm) > 1) fine = bestBpm; // a stray peak: keep the grid answer
  // octave check: if half or double scores clearly better on its own merit, take it (only inside the range)
  for (const k of [0.5, 2]) { const alt = fine * k; if (alt >= minBpm && alt <= maxBpm && score(alt) > score(fine) * 1.25) fine = alt; }
  const mean = sum / cnt;
  const confidence = Math.max(0, Math.min(1, (score(fine) / (mean + 1e-12) - 1) / 2.5));
  return { bpm: fine, confidence };
}

/** Rolling tracker for live input (also used, with a single long window, for uploaded files). */
export class TempoTracker {
  rate: number; env: number[] = []; t = 0;
  state: TempoState = { bpm: 0, confidence: 0, status: "listening" };
  /** beat phase 0..1 and its own period estimate (follows `state.bpm` smoothly) */
  phase = 0; private phPeriod = 0; private lastEst = 0; private cands: number[] = []; private pending: { bpm: number; n: number } | null = null;
  manual = 0; locked = false; private taps: number[] = [];
  minWindow = 6; maxWindow = 14;
  constructor(rate: number) { this.rate = rate; }

  /** Set the tempo from a whole-file analysis: becomes the stable tempo at once. */
  seed(bpm: number, confidence: number) { if (bpm > 0) { bpm = tidyBpm(bpm); this.state = { bpm, confidence, status: "stable" }; this.cands = [bpm]; } }
  setManual(bpm: number) { this.manual = bpm; this.state = { ...this.state, bpm, status: "manual", confidence: 1 }; }
  clearManual() { this.manual = 0; this.state.status = this.state.bpm ? "stable" : "listening"; }
  setLock(on: boolean) { this.locked = on; if (on) this.state.status = "locked"; else if (!this.manual) this.state.status = this.state.bpm ? "stable" : "listening"; }
  /** Tap tempo: median interval of the last taps (taps more than 2 s apart start over). */
  tap(time: number) {
    if (this.taps.length && time - this.taps[this.taps.length - 1] > 2) this.taps = [];
    this.taps.push(time); if (this.taps.length > 8) this.taps.shift();
    if (this.taps.length >= 3) {
      const iv = this.taps.slice(1).map((t, i) => t - this.taps[i]).sort((a, b) => a - b);
      this.setManual(Math.round((60 / iv[iv.length >> 1]) * 10) / 10); this.phase = 0;
    }
    return this.state.bpm;
  }

  /** Feed onset frames. Re-estimates about twice a second. */
  push(frames: number[]) {
    for (const f of frames) {
      this.env.push(f); this.t += 1 / this.rate;
      this.advancePhase(f);
    }
    // adaptive window: grows to maxWindow while stable, shrinks to minWindow while the tempo is moving
    const win = Math.round((this.state.status === "changing" ? this.minWindow : this.maxWindow) * this.rate);
    if (this.env.length > win) this.env.splice(0, this.env.length - win);
    if (this.t - this.lastEst < 0.5) return this.state;
    this.lastEst = this.t;
    if (this.manual || this.locked) return this.state;
    const est = estimateTempo(this.env, this.rate, this.state.bpm);
    if (!est.bpm || est.confidence < 0.08) { this.state.confidence *= 0.9; if (!this.state.bpm) this.state.status = this.env.length > this.rate * 3 ? "estimating" : "listening"; return this.state; }
    let bpm = est.bpm;
    // octave consistency with the current tempo: x2 / x0.5 of the shown tempo is the same tempo
    if (this.state.bpm) for (const k of [0.5, 2, 1.5, 2 / 3]) if (Math.abs(bpm * k - this.state.bpm) / this.state.bpm < 0.03) bpm *= k;
    this.cands.push(bpm); if (this.cands.length > 7) this.cands.shift();
    const med = [...this.cands].sort((a, b) => a - b)[this.cands.length >> 1];
    const cur = this.state.bpm;
    if (!cur) { if (this.cands.length >= 3) this.state = { bpm: round(med), confidence: est.confidence, status: "stable" }; else this.state.status = "estimating"; return this.state; }
    const dev = Math.abs(med - cur) / cur;
    if (dev < 0.015) { // same tempo: smooth slowly, never jump
      this.state.bpm = round(cur + (med - cur) * 0.2); this.state.confidence += (est.confidence - this.state.confidence) * 0.3; this.state.status = "stable"; this.pending = null;
    } else { // a different tempo has to persist (several consistent estimates) before it is accepted
      if (this.pending && Math.abs(this.pending.bpm - bpm) / bpm < 0.03) this.pending.n++; else this.pending = { bpm, n: 1 };
      this.state.status = "changing";
      if (this.pending.n >= 4 && est.confidence > 0.15) { this.state = { bpm: round(this.pending.bpm), confidence: est.confidence, status: "stable" }; this.cands = [this.pending.bpm]; this.pending = null; }
    }
    return this.state;
  }

  /** Phase-locked loop: advances at the current period and is nudged toward strong onsets near a beat. */
  private onsetMean = 0;
  private advancePhase(o: number) {
    const bpm = this.state.bpm; if (!bpm) return;
    const target = 60 / bpm; this.phPeriod = this.phPeriod ? this.phPeriod + (target - this.phPeriod) * 0.02 : target;
    this.phase += 1 / this.rate / this.phPeriod;
    if (this.phase >= 1) this.phase -= 1;
    this.onsetMean += (o - this.onsetMean) * 0.02;
    if (o > this.onsetMean * 2.5 && o > 0.5) { const err = this.phase > 0.5 ? this.phase - 1 : this.phase; if (Math.abs(err) < 0.2) this.phase -= err * 0.25 * Math.min(1, this.state.confidence * 2); }
  }
}

/** Display value: produced music sits on whole BPM, so a reading within 0.25 of one shows that integer; otherwise 0.1 BPM. */
export const tidyBpm = (b: number) => (Math.abs(b - Math.round(b)) < 0.25 ? Math.round(b) : Math.round(b * 10) / 10);
const round = tidyBpm;

/** Whole-file analysis: onset envelope of the decoded audio (mono mix), then one estimate over all of it. */
export function analyzeBuffer(chs: Float32Array[], fs: number) {
  const env = new OnsetEnvelope(fs), out: number[] = [], blk = new Float32Array(4096);
  const len = chs[0].length;
  for (let o = 0; o < len; o += blk.length) {
    const n = Math.min(blk.length, len - o);
    for (let i = 0; i < n; i++) { let s = 0; for (const c of chs) s += c[o + i]; blk[i] = s / chs.length; }
    env.push(n === blk.length ? blk : blk.subarray(0, n), out);
  }
  // long files: analyse up to three representative minutes and take the most confident
  const rate = env.rate, seg = Math.round(rate * 60);
  if (out.length <= seg * 1.5) return { ...estimateTempo(out, rate), env: out, rate };
  let best = { bpm: 0, confidence: 0 };
  for (let s = 0; s + seg <= out.length; s += seg) { const e = estimateTempo(out.slice(s, s + seg), rate); if (e.confidence > best.confidence) best = e; if (s > seg * 3) break; }
  return { ...best, env: out, rate };
}
