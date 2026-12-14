// Granular synthesis over a loaded sample, plus spectral freeze (phase-randomised resynthesis of one
// captured FFT frame). Grains map onto precipitation in the sky: size -> droplet size, density -> rain.
import { Rand, mtof } from "./core.ts";
import { fft } from "./fft.ts";

export interface GranularEngineParams {
  position: number; spray: number; size: number; density: number; pitch: number; pitchRand: number;
  envelope: number; overlap: number; spread: number; reverse: number; gain: number; freeze: number; drone: number; root: number;
}
export const DEFAULT_GRANULAR: GranularEngineParams = { position: 0.3, spray: 0.05, size: 0.12, density: 18, pitch: 0, pitchRand: 0.05, envelope: 0.5, overlap: 0.5, spread: 0.6, reverse: 0, gain: 0.7, freeze: 0, drone: 0, root: 60 };

export type GranularEvent =
  | { t: "on"; time: number; note: number; vel: number }
  | { t: "off"; time: number; note: number }
  | { t: "params"; time: number; p: Partial<GranularEngineParams> }
  | { t: "allOff"; time: number };

interface Grain { pos: number; rate: number; len: number; age: number; pl: number; pr: number; amp: number }

const FN = 2048, HOP = FN / 4;

export class GranularCore {
  fs: number; rand: Rand; p: GranularEngineParams = { ...DEFAULT_GRANULAR };
  sample: Float32Array[] | null = null; sampleRate = 48000;
  grains: Grain[] = []; held = new Map<number, number>(); events: GranularEvent[] = [];
  private timer = 0; private gainEnv = 0;
  // spectral freeze state
  private frozen: Float64Array | null = null; private frozenAt = -1; private olaL = new Float32Array(FN * 2); private olaPos = 0; private hopCount = 0;
  private re = new Float64Array(FN); private im = new Float64Array(FN); private win = new Float64Array(FN);
  peak = 0; // max |out| since last report (worklet meter)
  spawned = 0; // grains started (tests, precipitation display)
  lastGrains: { pos: number; size: number; pan: number }[] = [];

  constructor(fs: number, seed = 5) {
    this.fs = fs; this.rand = new Rand(seed);
    for (let i = 0; i < FN; i++) this.win[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / FN);
  }
  setSample(chs: Float32Array[] | null, rate: number) { this.sample = chs; this.sampleRate = rate; this.frozen = null; }
  push(ev: GranularEvent) { const e = this.events; let i = e.length; while (i > 0 && e[i - 1].time > ev.time) i--; e.splice(i, 0, ev); }

  private apply(ev: GranularEvent) {
    if (ev.t === "params") { Object.assign(this.p, ev.p); return; }
    if (ev.t === "on") this.held.set(ev.note, ev.vel);
    else if (ev.t === "off") this.held.delete(ev.note);
    else this.held.clear();
  }

  /** Grain envelope: envelope 0 percussive, .5 symmetric, 1 swell; overlap sets the taper (Tukey) width. */
  private env(u: number) {
    const sk = Math.min(0.98, Math.max(0.02, this.p.envelope));
    const taper = 0.15 + 0.85 * this.p.overlap;
    const x = u < sk ? u / sk : (1 - u) / (1 - sk); // 0..1..0 triangle with peak at sk
    return x >= taper ? 1 : 0.5 - 0.5 * Math.cos((Math.PI * x) / taper);
  }

  process(L: Float32Array, R: Float32Array, n: number, startTime: number) {
    const fs = this.fs, P = this.p, S = this.sample;
    while (this.events.length && this.events[0].time <= startTime + n / fs) this.apply(this.events.shift()!);
    const sounding = this.held.size > 0 || P.drone > 0.5;
    this.gainEnv += ((sounding ? 1 : 0) - this.gainEnv) * (1 - Math.exp(-n / (0.05 * fs)));
    if (!S || this.gainEnv < 1e-4 && !this.grains.length) return;
    const len = S[0].length;
    const notes = this.held.size ? [...this.held.entries()] : [[P.root, 0.8] as [number, number]];
    if (P.freeze > 0.5) { this.freeze(L, R, n, notes); return; }
    this.frozen = null;
    for (let i = 0; i < n; i++) {
      // schedule grains at the requested density (jittered)
      this.timer -= 1 / fs;
      if (this.timer <= 0 && sounding) {
        this.timer = (1 / Math.max(0.5, P.density)) * (0.6 + 0.8 * this.rand.next());
        if (this.grains.length < 96) {
          const [note, vel] = notes[(this.rand.next() * notes.length) | 0];
          const semis = note - P.root + P.pitch + this.rand.bi() * P.pitchRand * 12;
          let rate = Math.pow(2, semis / 12) * (this.sampleRate / fs);
          if (this.rand.next() < P.reverse) rate = -rate;
          const glen = Math.max(64, P.size * fs);
          const center = Math.min(0.999, Math.max(0, P.position + this.rand.bi() * P.spray)) * len;
          const pan = this.rand.bi() * P.spread;
          this.grains.push({ pos: rate < 0 ? center + glen * Math.abs(rate) : center, rate, len: glen, age: 0, pl: Math.cos((pan + 1) * Math.PI / 4), pr: Math.sin((pan + 1) * Math.PI / 4), amp: vel });
          this.spawned++;
          if (this.lastGrains.length > 32) this.lastGrains.shift();
          this.lastGrains.push({ pos: center / len, size: P.size, pan });
        }
      }
      let l = 0, r = 0;
      for (let g = 0; g < this.grains.length; g++) {
        const gr = this.grains[g];
        const p = gr.pos, i0 = Math.floor(p);
        if (i0 >= 0 && i0 < len - 1) {
          const fr = p - i0, e = this.env(gr.age / gr.len) * gr.amp;
          const a = S[0][i0] + (S[0][i0 + 1] - S[0][i0]) * fr;
          const b = S.length > 1 ? S[1][i0] + (S[1][i0 + 1] - S[1][i0]) * fr : a;
          l += a * e * gr.pl; r += b * e * gr.pr;
        }
        gr.pos += gr.rate; gr.age++;
      }
      const norm = P.gain * this.gainEnv / Math.sqrt(1 + P.density * P.size * 0.5);
      L[i] += l * norm; R[i] += r * norm;
      const m = Math.max(Math.abs(L[i]), Math.abs(R[i])); if (m > this.peak) this.peak = m;
      if ((i & 31) === 0) this.grains = this.grains.filter(g => g.age < g.len);
    }
  }

  /** Spectral freeze: |X(k)| of one frame at `position`, resynthesised every hop with random phases. */
  private freeze(L: Float32Array, R: Float32Array, n: number, notes: [number, number][]) {
    const S = this.sample!, P = this.p, len = S[0].length;
    const at = Math.min(len - FN - 1, Math.max(0, Math.floor(P.position * len)));
    if (!this.frozen || Math.abs(at - this.frozenAt) > FN / 2) {
      const re = this.re, im = this.im;
      for (let i = 0; i < FN; i++) { re[i] = (S[0][at + i] ?? 0) * this.win[i]; im[i] = 0; }
      fft(re, im);
      this.frozen = new Float64Array(FN / 2); for (let k = 0; k < FN / 2; k++) this.frozen[k] = Math.hypot(re[k], im[k]);
      this.frozenAt = at;
    }
    const ratio = Math.pow(2, (notes[0][0] - P.root + P.pitch) / 12);
    const g = P.gain * this.gainEnv * 0.6;
    for (let i = 0; i < n; i++) {
      if (this.hopCount <= 0) {
        this.hopCount = HOP;
        const re = this.re, im = this.im, M = this.frozen!;
        re.fill(0); im.fill(0);
        for (let k = 1; k < FN / 2; k++) {
          const src = k / ratio, k0 = Math.floor(src); if (k0 >= FN / 2 - 1) break;
          const m = M[k0] + (M[k0 + 1] - M[k0]) * (src - k0), ph = this.rand.next() * Math.PI * 2;
          re[k] = m * Math.cos(ph); im[k] = m * Math.sin(ph); re[FN - k] = re[k]; im[FN - k] = -im[k];
        }
        fft(re, im, true);
        for (let j = 0; j < FN; j++) this.olaL[(this.olaPos + j) % this.olaL.length] += re[j] * this.win[j] * (2 / 3);
      }
      const v = this.olaL[this.olaPos] * g; this.olaL[this.olaPos] = 0;
      this.olaPos = (this.olaPos + 1) % this.olaL.length; this.hopCount--;
      L[i] += v; R[i] += v; const m = Math.abs(v); if (m > this.peak) this.peak = m;
    }
  }
}

/** A default granular source made on the spot: a struck, slowly beating glass chord (so the granular
 *  instrument is playable before any audio is imported). */
export function makeDefaultSource(fs: number, seconds = 3) {
  const n = Math.round(fs * seconds), L = new Float32Array(n), R = new Float32Array(n), r = new Rand(77);
  const notes = [57, 64, 69, 71, 76, 81];
  for (const note of notes) {
    const f = mtof(note), dl = 1 + r.bi() * 0.002, amp = 0.16 / Math.sqrt(note / 57);
    for (let h = 1; h <= 3; h++) {
      const pa = r.next() * 6.28, decay = 0.6 + h * 0.6;
      for (let i = 0; i < n; i++) {
        const t = i / fs, e = Math.exp(-t * decay) * (1 - Math.exp(-t * 80));
        L[i] += Math.sin(2 * Math.PI * f * h * t + pa) * e * amp / h;
        R[i] += Math.sin(2 * Math.PI * f * h * dl * t + pa) * e * amp / h;
      }
    }
  }
  for (let i = 0; i < n; i++) { const b = r.bi() * 0.004 * Math.exp(-i / fs * 2); L[i] += b; R[i] += b; }
  return [L, R];
}
