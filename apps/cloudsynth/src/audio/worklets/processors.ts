// All CloudSynth AudioWorklet processors in one module (one addModule call).
// Each wraps a DSP core from ../dsp that is unit-tested outside the browser.
import { SynthCore, type SynthEvent } from "../dsp/synth.ts";
import { WeatherCore, type WeatherEvent } from "../dsp/weather.ts";
import { GranularCore, type GranularEvent } from "../dsp/granular.ts";
import { Limiter } from "../dsp/limiter.ts";
import { OnsetEnvelope } from "../dsp/tempo.ts";
import { StemCore, type StemEvent } from "../dsp/stem.ts";

declare const sampleRate: number;
declare const currentTime: number;
declare function registerProcessor(name: string, ctor: unknown): void;
declare class AudioWorkletProcessor { readonly port: MessagePort; constructor(options?: unknown); }
type Opts = { processorOptions?: Record<string, unknown> };

class InstrumentProcessor extends AudioWorkletProcessor {
  core: SynthCore; n = 0;
  constructor(o: Opts) {
    super();
    const p = o.processorOptions ?? {};
    this.core = new SynthCore(sampleRate, (p.seed as number) ?? 1);
    if (p.table) this.core.setTable(p.table as string, p.custom as number[], p.tables as Float32Array[][] | undefined);
    if (p.sample) this.core.setSample(p.sample as Float32Array[], p.sampleRate as number);
    for (const e of (p.events as SynthEvent[]) ?? []) this.core.push(e);
    this.port.onmessage = (m: MessageEvent) => {
      const d = m.data;
      if (d.events) for (const e of d.events) this.core.push(e);
      if (d.table) this.core.setTable(d.table, d.custom, d.tables);
      if ("sample" in d) this.core.setSample(d.sample, d.sampleRate);
      if (d.clear) this.core.events.length = 0;
    };
  }
  process(_i: Float32Array[][], out: Float32Array[][]) {
    const L = out[0][0], R = out[0][1] ?? out[0][0];
    // second output: the raw (pre-drive, pre-filter) oscillator signal for the Lab and waveform views
    const raw = out[1]?.[0] ?? null; this.core.raw = raw;
    this.core.process(L, R, L.length, currentTime);
    if (++this.n % 24 === 0) { this.port.postMessage({ peak: this.core.peak, voices: this.core.activeCount }); this.core.peak = 0; }
    return true;
  }
}

/** A separated stem (or any recording) that follows the transport. */
class StemProcessor extends AudioWorkletProcessor {
  core: StemCore; n = 0;
  constructor(o: Opts) {
    super();
    const p = o.processorOptions ?? {};
    this.core = new StemCore(sampleRate);
    if (p.stem) this.core.setBuffer(p.stem as Float32Array[]);
    for (const e of (p.events as StemEvent[]) ?? []) if (e.t === "seek" || e.t === "allOff" || e.t === "stem") this.core.push(e);
    this.port.onmessage = (m: MessageEvent) => {
      const d = m.data;
      if (d.events) for (const e of d.events as StemEvent[]) if (e.t === "seek" || e.t === "allOff" || e.t === "stem") this.core.push(e);
      if ("stem" in d) this.core.setBuffer(d.stem);
    };
  }
  process(_i: Float32Array[][], out: Float32Array[][]) {
    const L = out[0][0], R = out[0][1] ?? out[0][0];
    this.core.process(L, R, out[1]?.[0] ?? null, L.length, currentTime);
    if (++this.n % 24 === 0) { this.port.postMessage({ peak: this.core.peak, voices: this.core.playing ? 1 : 0 }); this.core.peak = 0; }
    return true;
  }
}

/** Records its input (a shared tab, for stem separation) as PCM blocks posted to the page; outputs nothing. */
class RecordProcessor extends AudioWorkletProcessor {
  size = 8192; L = new Float32Array(this.size); R = new Float32Array(this.size); n = 0; on = true;
  constructor() { super(); this.port.onmessage = (m: MessageEvent) => { if (m.data.flush) { this.post(); this.on = false; this.port.postMessage({ done: true }); } }; }
  post() { if (!this.n) return; const l = this.L.slice(0, this.n), r = this.R.slice(0, this.n); this.port.postMessage({ l, r }, [l.buffer, r.buffer]); this.n = 0; }
  process(inp: Float32Array[][]) {
    const ch = inp[0]; if (!this.on) return false; if (!ch || !ch.length) return true;
    const a = ch[0], b = ch[1] ?? ch[0];
    for (let i = 0; i < a.length; i++) { this.L[this.n] = a[i]; this.R[this.n] = b[i]; if (++this.n === this.size) this.post(); }
    return true;
  }
}

/** Onset-strength envelope of an input (imported or captured audio) at a fixed hop, for tempo tracking.
 *  Analysis only: it outputs nothing. */
class OnsetProcessor extends AudioWorkletProcessor {
  env: OnsetEnvelope; buf: number[] = []; mono = new Float32Array(128);
  constructor() { super(); this.env = new OnsetEnvelope(sampleRate); }
  process(inp: Float32Array[][]) {
    const ch = inp[0]; if (!ch || !ch.length) return true;
    const n = ch[0].length; if (this.mono.length !== n) this.mono = new Float32Array(n);
    for (let i = 0; i < n; i++) { let s = 0; for (const c of ch) s += c[i]; this.mono[i] = s / ch.length; }
    this.env.push(this.mono, this.buf);
    if (this.buf.length >= 8) { this.port.postMessage({ onsets: this.buf, rate: this.env.rate }); this.buf = []; }
    return true;
  }
}

class WeatherProcessor extends AudioWorkletProcessor {
  core: WeatherCore; n = 0;
  constructor(o: Opts) {
    super();
    const p = o.processorOptions ?? {};
    this.core = new WeatherCore(sampleRate, (p.seed as number) ?? 11);
    for (const e of (p.events as WeatherEvent[]) ?? []) this.core.push(e);
    this.port.onmessage = (m: MessageEvent) => { if (m.data.events) for (const e of m.data.events) this.core.push(e); };
  }
  process(_i: Float32Array[][], out: Float32Array[][]) {
    const L = out[0][0], R = out[0][1] ?? out[0][0];
    this.core.process(L, R, L.length, currentTime);
    if (++this.n % 24 === 0) { this.port.postMessage({ peak: this.core.peak }); this.core.peak = 0; }
    return true;
  }
}

class GranularProcessor extends AudioWorkletProcessor {
  core: GranularCore; n = 0;
  constructor(o: Opts) {
    super();
    const p = o.processorOptions ?? {};
    this.core = new GranularCore(sampleRate, (p.seed as number) ?? 5);
    if (p.sample) this.core.setSample(p.sample as Float32Array[], p.sampleRate as number);
    for (const e of (p.events as GranularEvent[]) ?? []) this.core.push(e);
    this.port.onmessage = (m: MessageEvent) => {
      const d = m.data;
      if (d.events) for (const e of d.events) this.core.push(e);
      if ("sample" in d) this.core.setSample(d.sample, d.sampleRate);
    };
  }
  process(_i: Float32Array[][], out: Float32Array[][]) {
    const L = out[0][0], R = out[0][1] ?? out[0][0];
    this.core.process(L, R, L.length, currentTime);
    if (++this.n % 12 === 0) { this.port.postMessage({ peak: this.core.peak, voices: this.core.grains.length, grains: this.core.lastGrains.splice(0), spawned: this.core.spawned }); this.core.peak = 0; }
    return true;
  }
}

class MasterProcessor extends AudioWorkletProcessor {
  lim: Limiter; n = 0; rec = false; chunkL: Float32Array[] = []; chunkR: Float32Array[] = []; peak = 0; inPeak = 0; sum = 0; cnt = 0;
  constructor(o: Opts) {
    super();
    const p = o.processorOptions ?? {};
    this.lim = new Limiter(sampleRate, 4, (p.ceiling as number) ?? -0.8);
    this.port.onmessage = (m: MessageEvent) => { if ("rec" in m.data) { this.rec = !!m.data.rec; if (!this.rec) this.flush(); } };
  }
  flush() {
    if (!this.chunkL.length) return;
    this.port.postMessage({ L: this.chunkL, R: this.chunkR });
    this.chunkL = []; this.chunkR = [];
  }
  process(inp: Float32Array[][], out: Float32Array[][]) {
    const iL = inp[0]?.[0], iR = inp[0]?.[1] ?? iL, L = out[0][0], R = out[0][1] ?? out[0][0];
    if (!iL) { L.fill(0); R.fill(0); return true; }
    L.set(iL); R.set(iR!);
    for (let i = 0; i < L.length; i++) { const a = Math.abs(L[i]), b = Math.abs(R[i]); if (a > this.inPeak) this.inPeak = a; if (b > this.inPeak) this.inPeak = b; }
    this.lim.process(L, R, L.length);
    for (let i = 0; i < L.length; i++) { const a = Math.abs(L[i]), b = Math.abs(R[i]); if (a > this.peak) this.peak = a; if (b > this.peak) this.peak = b; this.sum += L[i] * L[i] + R[i] * R[i]; }
    this.cnt += L.length * 2;
    if (this.rec) { this.chunkL.push(L.slice()); this.chunkR.push(R.slice()); if (this.chunkL.length >= 64) this.flush(); }
    if (++this.n % 12 === 0) { this.port.postMessage({ peak: this.peak, rms: Math.sqrt(this.sum / Math.max(1, this.cnt)), reduction: this.lim.reduction, inPeak: this.inPeak }); this.peak = 0; this.inPeak = 0; this.sum = 0; this.cnt = 0; }
    return true;
  }
}

registerProcessor("cs-instrument", InstrumentProcessor);
registerProcessor("cs-weather", WeatherProcessor);
registerProcessor("cs-granular", GranularProcessor);
registerProcessor("cs-master", MasterProcessor);
registerProcessor("cs-onset", OnsetProcessor);
registerProcessor("cs-stem", StemProcessor);
registerProcessor("cs-record", RecordProcessor);
