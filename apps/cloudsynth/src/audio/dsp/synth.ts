// Polyphonic synth core used inside the instrument AudioWorklet (and directly by unit tests).
// x(phi,t) = sum_i w_i(t) W_i(phi): one continuous phase per voice feeds every waveform, so morphing
// the weights never restarts or jumps the oscillator. All discontinuous shapes are PolyBLEP/BLAMP band-limited.
import { playRegion, loopSpan, fadeGain } from "./sampler.ts";
import { Inserts, NO_INSERTS, type InsertParams } from "./inserts.ts";
import { SVF, ADSR, Rand, bsaw, bsquare, btri, fsin, softclip, mtof, readTable, buildWavetable, SPECTRA, spectrumFromCycle, WT_FRAMES } from "./core.ts";

export interface EngineParams extends InsertParams {
  weights: number[];        // sine, triangle, square, saw, supersaw, wavetable
  pulseWidth: number;
  ssVoices: number; ssDetune: number; ssSpread: number;
  uniVoices: number; uniDetune: number; uniSpread: number;
  fmRatio: number; fmIndex: number; pmAmount: number;
  amRatio: number; amDepth: number; ringRatio: number; ringMix: number;
  subLevel: number; subOct: number; noiseLevel: number; noiseColor: number;
  wtPos: number;
  filterType: number; cutoff: number; resonance: number; envAmount: number; keytrack: number; drive: number;
  ampA: number; ampD: number; ampS: number; ampR: number;
  fA: number; fD: number; fS: number; fR: number;
  lfo1: number[]; lfo2: number[]; // shape, rate, pitch(cents), filter(oct), pan, amp, morph
  glide: number; drift: number; gain: number; velocity: number; pan: number; width: number;
  sampleMix: number; sampleRoot: number; sampleLoop: number; sampleReverse: number; sampleStart: number; sampleEnd: number; sampleSlices: number;
  /** sampler: mode (0 pitched, 1 one-shot, 2 loop, 3 sliced), loop span, fades (s), gain, rate (× transpose), voices */
  sampleMode: number; sampleLoopStart: number; sampleLoopEnd: number; sampleFadeIn: number; sampleFadeOut: number; sampleGain: number; sampleRate: number; samplePoly: number;
  layers: number;           // extra octave layer (moon): 0..1
}

export const DEFAULT_ENGINE: EngineParams = {
  weights: [1, 0, 0, 0, 0, 0], pulseWidth: 0.5, ssVoices: 7, ssDetune: 18, ssSpread: 0.7, uniVoices: 1, uniDetune: 6, uniSpread: 0.5,
  fmRatio: 2, fmIndex: 0, pmAmount: 0, amRatio: 0.5, amDepth: 0, ringRatio: 1.5, ringMix: 0, subLevel: 0, subOct: 1, noiseLevel: 0, noiseColor: 0.5, wtPos: 0,
  filterType: 0, cutoff: 8000, resonance: 0.1, envAmount: 0, keytrack: 0, drive: 0,
  ampA: 0.005, ampD: 0.2, ampS: 0.8, ampR: 0.3, fA: 0.005, fD: 0.3, fS: 0.5, fR: 0.3,
  lfo1: [0, 0.2, 0, 0, 0, 0, 0], lfo2: [0, 0.1, 0, 0, 0, 0, 0],
  glide: 0, drift: 0, gain: 0.7, velocity: 0.5, pan: 0, width: 1,
  sampleMix: 0, sampleRoot: 60, sampleLoop: 1, sampleReverse: 0, sampleStart: 0, sampleEnd: 1, sampleSlices: 0, layers: 0,
  sampleMode: 2, sampleLoopStart: 0, sampleLoopEnd: 1, sampleFadeIn: 0.002, sampleFadeOut: 0.01, sampleGain: 1, sampleRate: 1, samplePoly: 16,
  ...NO_INSERTS,
};

export type SynthEvent =
  | { t: "on"; time: number; note: number; vel: number; id?: number }
  | { t: "off"; time: number; note: number; id?: number }
  | { t: "bend"; time: number; note: number; cents: number }
  | { t: "params"; time: number; p: Partial<EngineParams> }
  | { t: "allOff"; time: number };

const MAX_VOICES = 14, MAX_SS = 9, MAX_UNI = 4;
const SMOOTHED: (keyof EngineParams)[] = ["pulseWidth", "ssDetune", "ssSpread", "uniDetune", "uniSpread", "fmIndex", "pmAmount", "amDepth", "ringMix", "subLevel", "noiseLevel", "wtPos", "cutoff", "resonance", "envAmount", "drive", "gain", "pan", "width", "sampleMix", "layers"];

class Voice {
  active = false; note = 60; vel = 1; age = 0; id = -1; released = false;
  freq = 440; target = 440; bendCents = 0;
  phase = new Float64Array(MAX_UNI);
  ss = new Float64Array(MAX_UNI * MAX_SS);
  modPh = 0; amPh = 0; ringPh = 0; subPh = 0; layerPh = 0;
  amp = new ADSR(); fenv = new ADSR();
  fl = new SVF(); fr = new SVF();
  driftV = 0; driftT = 0; pink = 0; pink2 = 0;
  smpPos = 0; slice = 0; smpRs = 0; smpRe = 0;
  constructor(r: Rand) { for (let i = 0; i < this.phase.length; i++) this.phase[i] = r.next(); for (let i = 0; i < this.ss.length; i++) this.ss[i] = r.next(); }
}

/** The band-limited table for a name (or a drawn single cycle for "custom"). A drawn cycle has one
 *  spectrum, so one frame of mip levels is built and shared by every frame position. */
export function customTable(name: string, custom?: number[]): Float32Array[][] {
  if (name === "custom" && custom && custom.length > 8) { const one = buildWavetable(spectrumFromCycle(custom), 1)[0]; return Array.from({ length: WT_FRAMES }, () => one); }
  return buildWavetable(SPECTRA[name] ?? SPECTRA.harmonic);
}

export class SynthCore {
  fs: number; p: EngineParams; s: EngineParams; // target and smoothed
  voices: Voice[] = []; events: SynthEvent[] = [];
  rand: Rand; time = 0; frame = 0; ageCounter = 0;
  lfoPh = [0, 0]; lfoVal = [0, 0]; lfoRnd = [0, 0, 0, 0];
  tables: Float32Array[][]; tableName = "harmonic";
  /** previous table while a new one fades in (~40 ms), so a waveform edit never clicks */
  prevTables: Float32Array[][] | null = null; xf = 0;
  /** pre-filter oscillator signal (mono, enveloped) for the Lab and the waveform editor's raw view */
  raw: Float32Array | null = null;
  sample: Float32Array[] | null = null; sampleRate = 48000;
  lastNote = -1; lastFreq = 0;
  peak = 0; activeCount = 0;
  /** per-track insert effects (tape, phaser, flanger) after the voices */
  fx: Inserts;

  constructor(fs: number, seed = 1) {
    this.fs = fs; this.rand = new Rand(seed);
    // (no structuredClone: it does not exist in AudioWorkletGlobalScope)
    this.p = JSON.parse(JSON.stringify(DEFAULT_ENGINE)); this.s = JSON.parse(JSON.stringify(DEFAULT_ENGINE));
    for (let i = 0; i < MAX_VOICES; i++) this.voices.push(new Voice(this.rand));
    this.tables = buildWavetable(SPECTRA.harmonic);
    this.fx = new Inserts(fs);
  }

  /** Swap the wavetable. `prebuilt` (built on the main thread) avoids any heavy work on the audio thread.
   *  The old table keeps sounding and crossfades into the new one; the oscillator phase is untouched. */
  setTable(name: string, custom?: number[], prebuilt?: Float32Array[][]) {
    if (name === this.tableName && name !== "custom") return;
    this.tableName = name;
    this.prevTables = this.tables; this.xf = 1;
    this.tables = prebuilt ?? customTable(name, custom);
  }
  setSample(chs: Float32Array[] | null, rate: number) { this.sample = chs; this.sampleRate = rate; }

  /** Queue events; times are in the same clock as `time` (AudioContext seconds). Kept sorted. */
  push(ev: SynthEvent) {
    const e = this.events; let i = e.length;
    while (i > 0 && e[i - 1].time > ev.time) i--;
    e.splice(i, 0, ev);
  }

  private apply(ev: SynthEvent) {
    if (ev.t === "params") { Object.assign(this.p, ev.p); return; }
    if (ev.t === "on") return this.noteOn(ev.note, ev.vel);
    if (ev.t === "off") {
      if (this.oneShot()) return;   // a one-shot plays its whole region; the voice ends when the sample does
      for (const v of this.voices) if (v.active && v.note === ev.note && !v.released) { v.released = true; v.amp.gate(false); v.fenv.gate(false); }
      return;
    }
    if (ev.t === "bend") { for (const v of this.voices) if (v.active && v.note === ev.note) v.bendCents = ev.cents; return; }
    if (ev.t === "allOff") for (const v of this.voices) if (v.active) { v.released = true; v.amp.gate(false); v.fenv.gate(false); }
  }

  /** one-shot mode with the sampler as the main sound */
  private oneShot() { return this.p.sampleMode === 1 && !!this.sample && this.p.sampleMix > 0.5; }

  noteOn(note: number, vel: number) {
    // sampler polyphony: past the limit, the oldest held voice is released (it fades by its envelope)
    if (this.sample && this.p.sampleMix > 0.5 && this.p.samplePoly > 0) {
      const held = this.voices.filter(x => x.active && !x.released && x.note !== note);
      if (held.length >= this.p.samplePoly) { const o = held.reduce((a, b) => (a.age < b.age ? a : b)); o.released = true; o.amp.gate(false); o.fenv.gate(false); }
    }
    // reuse a voice already on this note, else a free one, else steal the quietest released, else the oldest
    let v = this.voices.find(x => x.active && x.note === note);
    if (!v) v = this.voices.find(x => !x.active);
    if (!v) { let best: Voice | null = null; for (const x of this.voices) if (x.released && (!best || x.amp.v < best.amp.v)) best = x; v = best ?? undefined; }
    if (!v) v = this.voices.reduce((a, b) => (a.age < b.age ? a : b));
    const f = mtof(note), wasActive = v.active;
    v.active = true; v.released = false; v.note = note; v.vel = vel; v.age = ++this.ageCounter; v.bendCents = 0;
    v.target = f;
    v.freq = this.p.glide > 0 && this.lastFreq > 0 ? this.lastFreq : f;
    if (!wasActive) { v.fl.reset(); v.fr.reset(); }
    const P = this.p;
    v.amp.set(P.ampA, P.ampD, P.ampS, P.ampR, this.fs); v.fenv.set(P.fA, P.fD, P.fS, P.fR, this.fs);
    v.amp.gate(true); v.fenv.gate(true);
    // sampler start position (reverse starts at the end), optional key-mapped slices
    const S = this.sample;
    if (S) {
      const n = P.sampleSlices > 1 ? P.sampleSlices : 1;
      v.slice = P.sampleMode === 3 ? ((note - P.sampleRoot) % n + n) % n : 0;
      const [rs, re] = playRegion(P, S[0].length, v.slice); v.smpRs = rs; v.smpRe = re;
      v.smpPos = P.sampleReverse ? re - 1 : rs;
    }
    this.lastNote = note; this.lastFreq = f;
  }

  private lfo(i: number, shape: number, rate: number, n: number) {
    let ph = this.lfoPh[i] + (rate * n) / this.fs;
    if (ph >= 1) { ph -= Math.floor(ph); this.lfoRnd[i * 2] = this.lfoRnd[i * 2 + 1]; this.lfoRnd[i * 2 + 1] = this.rand.bi(); }
    this.lfoPh[i] = ph;
    let v = 0;
    switch (shape) {
      case 0: v = fsin(ph); break;
      case 1: v = ph < 0.5 ? 4 * ph - 1 : 3 - 4 * ph; break;
      case 2: v = 2 * ph - 1; break;
      case 3: v = ph < 0.5 ? 1 : -1; break;
      case 4: v = this.lfoRnd[i * 2 + 1]; break;
      default: { const a = this.lfoRnd[i * 2], b = this.lfoRnd[i * 2 + 1], t = ph * ph * (3 - 2 * ph); v = a + (b - a) * t; }
    }
    this.lfoVal[i] = v; return v;
  }

  /** Render n frames into L/R starting at outOffset. Events falling inside are applied sample-accurately. */
  process(L: Float32Array, R: Float32Array, n: number, startTime: number) {
    let done = 0;
    while (done < n) {
      const tNow = startTime + done / this.fs;
      while (this.events.length && this.events[0].time <= tNow + 0.5 / this.fs) this.apply(this.events.shift()!);
      let chunk = n - done;
      if (this.events.length) { const k = Math.ceil((this.events[0].time - tNow) * this.fs); if (k > 0 && k < chunk) chunk = k; }
      this.render(L, R, done, Math.min(chunk, 64));
      done += Math.min(chunk, 64);
    }
    this.time = startTime + n / this.fs; this.frame += n;
  }

  private render(L: Float32Array, R: Float32Array, off: number, n: number) {
    const P = this.p, S = this.s, fs = this.fs;
    // smooth continuous params (about 15 ms)
    const a = 1 - Math.exp(-n / (0.015 * fs));
    for (const k of SMOOTHED) (S as unknown as Record<string, number>)[k] += ((P[k] as number) - (S[k] as number)) * a;
    let wsum = 0; for (let i = 0; i < 6; i++) { S.weights[i] += ((P.weights[i] ?? 0) - S.weights[i]) * a; wsum += Math.max(0, S.weights[i]); }
    const w = S.weights.map(x => Math.max(0, x) / (wsum || 1));
    const l1 = this.lfo(0, P.lfo1[0], P.lfo1[1], n), l2 = this.lfo(1, P.lfo2[0], P.lfo2[1], n);
    const lfoCents = l1 * P.lfo1[2] + l2 * P.lfo2[2], lfoOct = l1 * P.lfo1[3] + l2 * P.lfo2[3];
    const lfoPan = l1 * P.lfo1[4] + l2 * P.lfo2[4], lfoAmp = 1 - Math.abs(l1 * P.lfo1[5] + l2 * P.lfo2[5]) * 0.5;
    const morphShift = l1 * P.lfo1[6] + l2 * P.lfo2[6];
    const wt = Math.min(1, Math.max(0, S.wtPos + morphShift));
    const uni = Math.max(1, Math.min(MAX_UNI, Math.round(P.uniVoices)));
    const ssN = Math.max(1, Math.min(MAX_SS, Math.round(P.ssVoices)));
    const uniEff = w[4] > 0.01 ? Math.min(uni, 2) : uni;
    const glideCoef = P.glide > 0 ? 1 - Math.exp(-n / (P.glide * fs)) : 1;
    const velAmt = P.velocity;
    const smp = this.sample, smpOn = smp && S.sampleMix > 0.001;
    const xf0 = this.xf, xfStep = this.prevTables ? 1 / (0.04 * fs) : 0, prevT = this.prevTables;
    const raw = this.raw;
    let active = 0;
    for (const v of this.voices) {
      if (!v.active) continue; active++;
      v.amp.set(P.ampA, P.ampD, P.ampS, P.ampR, fs); v.fenv.set(P.fA, P.fD, P.fS, P.fR, fs);
      v.freq += (v.target - v.freq) * glideCoef;
      // drift: smoothed random walk in cents, per voice
      v.driftT += n / fs; if (v.driftT > 0.25) { v.driftT = 0; v.driftV = v.driftV * 0.6 + this.rand.bi() * P.drift; }
      const cents = v.bendCents + lfoCents + v.driftV;
      const f0 = v.freq * Math.pow(2, cents / 1200);
      const velGain = 1 - velAmt + velAmt * v.vel;
      const keyOct = P.keytrack * (v.note - 60) / 12;
      const panBase = Math.max(-1, Math.min(1, S.pan + lfoPan));
      for (let i = 0; i < n; i++) {
        const env = v.amp.tick(), fe = v.fenv.tick();
        if (i % 16 === 0) {
          const fc = S.cutoff * Math.pow(2, S.envAmount * fe + keyOct + lfoOct);
          v.fl.set(fc, S.resonance, fs); v.fr.a1 = v.fl.a1; v.fr.a2 = v.fl.a2; v.fr.a3 = v.fl.a3; v.fr.k = v.fl.k;
        }
        // modulators
        const fm = fsin(v.modPh); v.modPh += (f0 * P.fmRatio) / fs; if (v.modPh > 1) v.modPh -= 1;
        const fInst = f0 * (1 + S.fmIndex * fm);
        const pmOff = S.pmAmount * fm * 0.159;
        let outL = 0, outR = 0;
        for (let u = 0; u < uniEff; u++) {
          const det = uniEff > 1 ? (u / (uniEff - 1) * 2 - 1) : 0;
          const fu = fInst * Math.pow(2, (det * S.uniDetune) / 1200);
          const dt = Math.min(0.5, Math.abs(fu) / fs);
          let t = v.phase[u];
          let x = 0;
          if (w[0] > 0.001) x += w[0] * fsin(t + pmOff);
          if (w[1] > 0.001) x += w[1] * btri(t, dt);
          if (w[2] > 0.001) x += w[2] * bsquare(t, dt, Math.min(0.95, Math.max(0.05, S.pulseWidth)));
          if (w[3] > 0.001) x += w[3] * bsaw(t, dt);
          let sl = 0, sr = 0;
          if (w[4] > 0.001) {
            for (let k = 0; k < ssN; k++) {
              const d = ssN > 1 ? (k / (ssN - 1) * 2 - 1) : 0;
              const fk = fu * Math.pow(2, (d * S.ssDetune) / 1200); // f_k = f0 2^(d_k/1200)
              const dk = Math.min(0.5, fk / fs), idx = u * MAX_SS + k;
              const tk = v.ss[idx];
              const sv = bsaw(tk, dk) * w[4] / Math.sqrt(ssN) * 1.2;
              const pk = d * S.ssSpread;
              sl += sv * (1 - pk) * 0.5 + sv * 0.5; sr += sv * (1 + pk) * 0.5 + sv * 0.5;
              let nt = tk + dk; if (nt >= 1) nt -= 1; v.ss[idx] = nt;
            }
          }
          if (w[5] > 0.001) {
            let tv = readTable(this.tables, wt, t + pmOff, fu, fs);
            if (prevT) { const k = Math.max(0, xf0 - xfStep * i); tv += (readTable(prevT, wt, t + pmOff, fu, fs) - tv) * k; }
            x += w[5] * tv;
          }
          t += dt; if (t >= 1) t -= Math.floor(t); v.phase[u] = t;
          const pu = det * S.uniSpread * S.width;
          outL += x * (1 - pu) * 0.5 + sl * 0.5; outR += x * (1 + pu) * 0.5 + sr * 0.5;
        }
        if (uniEff > 1) { const g = 1 / Math.sqrt(uniEff); outL *= g; outR *= g; }
        // sub oscillator and the moon's octave layer
        if (S.subLevel > 0.001) { const sb = fsin(v.subPh) * S.subLevel; v.subPh += f0 / (P.subOct >= 2 ? 4 : 2) / fs; if (v.subPh > 1) v.subPh -= 1; outL += sb; outR += sb; }
        if (S.layers > 0.001) { const ly = btri(v.layerPh, Math.min(0.5, 2 * f0 / fs)) * S.layers * 0.35; v.layerPh += (2 * f0) / fs; if (v.layerPh > 1) v.layerPh -= 1; outL += ly; outR += ly; }
        // noise (white -> pink-ish by colour)
        if (S.noiseLevel > 0.001) { const wn = this.rand.bi(); v.pink = 0.97 * v.pink + 0.03 * wn; v.pink2 = 0.6 * v.pink2 + 0.4 * wn; const nz = (P.noiseColor * v.pink * 6 + (1 - P.noiseColor) * v.pink2) * S.noiseLevel; outL += nz; outR += nz; }
        // sampler
        if (smpOn && smp) {
          const len = smp[0].length, rs = v.smpRs, re = Math.min(len - 1, v.smpRe), rev = P.sampleReverse > 0.5;
          const pitched = P.sampleMode === 0 || P.sampleMode === 2, looping = P.sampleMode === 2;
          const rate = (pitched ? f0 / mtof(P.sampleRoot) : 1) * P.sampleRate * (this.sampleRate / fs) * (rev ? -1 : 1);
          let pos = v.smpPos;
          if (pos >= rs && pos < re - 1) {
            const i0 = pos | 0, fr = pos - i0;
            const g = S.sampleMix * 1.4 * P.sampleGain * fadeGain(pos, rs, re, P.sampleFadeIn * this.sampleRate, P.sampleFadeOut * this.sampleRate, rev, looping);
            const cl = smp[0][i0] + (smp[0][i0 + 1] - smp[0][i0]) * fr;
            const c2 = smp.length > 1 ? smp[1][i0] + (smp[1][i0 + 1] - smp[1][i0]) * fr : cl;
            outL = outL * (1 - S.sampleMix) + cl * g; outR = outR * (1 - S.sampleMix) + c2 * g;
          } else {
            outL *= 1 - S.sampleMix; outR *= 1 - S.sampleMix;
            if (P.sampleMode === 1 && !v.released && S.sampleMix > 0.5) { v.released = true; v.amp.gate(false); v.fenv.gate(false); }   // one-shot ran out
          }
          pos += rate;
          if (looping) { const [la, lb] = loopSpan(P, len, rs, re); if (!rev && pos >= lb - 1) pos = la + (pos - (lb - 1)); if (rev && pos < la) pos = lb - 2; }
          v.smpPos = pos;
        }
        // AM and ring modulation
        if (S.amDepth > 0.001) { const m = (1 + S.amDepth * fsin(v.amPh)) / (1 + S.amDepth); outL *= m; outR *= m; }
        v.amPh += (f0 * P.amRatio) / fs; if (v.amPh > 1) v.amPh -= 1;
        if (S.ringMix > 0.001) { const rm = fsin(v.ringPh); outL = outL * (1 - S.ringMix) + outL * rm * S.ringMix; outR = outR * (1 - S.ringMix) + outR * rm * S.ringMix; }
        v.ringPh += (f0 * P.ringRatio) / fs; if (v.ringPh > 1) v.ringPh -= 1;
        // the raw tap: everything before drive and filter, with the amp envelope so it reads like the voice
        if (raw) raw[off + i] += (outL + outR) * 0.5 * env * velGain * 0.28;
        // drive into the filter
        if (S.drive > 0.001) { const d = 1 + S.drive * 8; outL = softclip(outL * d) / Math.sqrt(d) * 1.2; outR = softclip(outR * d) / Math.sqrt(d) * 1.2; }
        const ft = P.filterType | 0;
        const yl = v.fl.tick(outL, ft), yr = v.fr.tick(outR, ft);
        const g = env * velGain * S.gain * lfoAmp * 0.28;
        const pl = Math.cos((panBase + 1) * Math.PI / 4), pr = Math.sin((panBase + 1) * Math.PI / 4);
        L[off + i] += yl * g * pl * 1.414; R[off + i] += yr * g * pr * 1.414;
      }
      if (v.amp.stage === 0) { v.active = false; v.released = false; }
    }
    this.activeCount = active;
    this.fx.process(L, R, off, n, P);
    if (prevT) { this.xf = Math.max(0, xf0 - xfStep * n); if (this.xf <= 0) this.prevTables = null; }
    for (let i = 0; i < n; i++) { const m = Math.max(Math.abs(L[off + i]), Math.abs(R[off + i])); if (m > this.peak) this.peak = m; }
  }
}
