// Audio graph: one worklet per instrument -> gain/pan -> dry mix + reverb/delay/chorus sends,
// the weather voice, a master limiter worklet, analysers. Every message that changes sound is
// timestamped and can be logged, so the same graph can be rebuilt in an OfflineAudioContext and
// replayed exactly (stems, WAV, offline audiovisual render).
import { makeIR } from "./ir.ts";
export { makeIR };
import workletUrl from "./worklets/processors.ts?worker&url";
import type { Project, Instrument } from "../state/project.ts";
import type { SynthEvent, EngineParams } from "./dsp/synth.ts";
import type { WeatherEvent } from "./dsp/weather.ts";
import { resample } from "./sep/spleeter.ts";
import type { GranularEvent, GranularEngineParams } from "./dsp/granular.ts";

export type NodeEvent = SynthEvent | WeatherEvent | GranularEvent;
export interface LoggedEvent { target: string; ev: NodeEvent | MixEvent }
export interface MixEvent { t: "mix"; time: number; gain: number; pan: number; reverb: number; delay: number; chorus: number }
export interface SampleData { chs: Float32Array[]; rate: number }

export interface Channel {
  /** node -> gain (the track's fader) -> pan -> gate (audition: solo, mute, sky only) -> bus and sends */
  id: string; kind: Instrument["kind"] | "stem"; node: AudioWorkletNode; gain: GainNode; pan: StereoPannerNode; gate: GainNode;
  rev: GainNode; del: GainNode; cho: GainNode; peak: number; voices: number; grains: { pos: number; size: number; pan: number }[];
  /** the last grains played (kept for the Lab view; `grains` is drained by the sky) */
  recent: { pos: number; size: number; pan: number; t: number }[];
  table: string; tableSig: string; sampleId: string | null;
  /** analysis taps, created on demand: raw oscillator (pre-filter), the processed signal after the
   *  track's effects and fader but before the audition gate (`out`), and what is actually heard (`heard`) */
  taps?: { raw: AnalyserNode | null; out: AnalyserNode; heard: AnalyserNode };
}
export type BusName = "ambience" | "music" | "imported";
/** A cheap signature of a table choice, so an edited custom cycle of the same length is still re-sent. */
export function tableSig(name: string, custom?: number[]) {
  if (name !== "custom" || !custom?.length) return name;
  let h = 0; for (let i = 0; i < custom.length; i++) h = (h * 31 + Math.round(custom[i] * 4096)) | 0;
  return `custom:${custom.length}:${h}`;
}

/** Seeded procedural impulse response: decorrelated stereo noise, exponential decay, darkened by fog. */
export class Graph {
  ctx: BaseAudioContext; channels = new Map<string, Channel>();
  mix: GainNode; master: AudioWorkletNode; out: GainNode;
  reverb: ConvolverNode; revIn: GainNode; revOut: GainNode;
  delayIn: GainNode; delayL: DelayNode; delayR: DelayNode; fb: GainNode; dlp: BiquadFilterNode;
  choIn: GainNode; choOut: GainNode; choLfos: OscillatorNode[] = []; choDepth: GainNode[] = [];
  weather: AudioWorkletNode; weatherGain: GainNode;
  /** Independent buses: weather ambience, instruments (with their effect returns), imported audio. */
  buses: Record<BusName, GainNode>;
  ambRev: ConvolverNode;
  /** imported/captured audio enters here (dry), see connectImport */
  importIn: GainNode;
  analyser: AnalyserNode; analyserL: AnalyserNode; analyserR: AnalyserNode;
  /** master meter, after the limiter and the output level; `inPeak` is before the limiter (clip indication) */
  meter = { peak: 0, rms: 0, reduction: 0, inPeak: 0 }; weatherPeak = 0;
  /** master scope: the actual output, after the limiter and the master level */
  masterTap: AnalyserNode;
  /** bus scopes: the ambience after its level, imported audio after its level */
  busTaps: { ambience: AnalyserNode; imported: AnalyserNode };
  log: LoggedEvent[] | null = null;
  irKey = "";

  /** offline renders resample stems synchronously (a live context does it asynchronously, off the audio path) */
  private resampleStems = false;
  constructor(ctx: BaseAudioContext, project: Project, opts: { events?: Map<string, NodeEvent[]>; samples?: Map<string, SampleData>; tables?: Map<string, { name: string; custom?: number[] }>; ceiling?: number } = {}) {
    this.ctx = ctx; this.resampleStems = !(ctx instanceof AudioContext);
    const mk = <T extends AudioNode>(n: T) => n;
    this.mix = mk(ctx.createGain());
    this.master = new AudioWorkletNode(ctx, "cs-master", { numberOfInputs: 1, numberOfOutputs: 1, outputChannelCount: [2], channelCount: 2, channelCountMode: "explicit", processorOptions: { ceiling: opts.ceiling ?? -0.8 } });
    this.out = ctx.createGain(); this.out.gain.value = 1;
    this.mix.connect(this.master).connect(this.out).connect(ctx.destination);
    this.buses = { ambience: ctx.createGain(), music: ctx.createGain(), imported: ctx.createGain() };
    for (const b of Object.values(this.buses)) b.connect(this.mix);
    this.buses.ambience.gain.value = project.buses?.ambience.mute ? 0 : project.buses?.ambience.gain ?? 0.9;
    this.importIn = ctx.createGain(); this.importIn.connect(this.buses.imported);
    this.master.port.onmessage = m => { if ("peak" in m.data) this.meter = m.data; else this.onRecord?.(m.data.L, m.data.R); };
    // reverb (fog)
    this.revIn = ctx.createGain(); this.reverb = ctx.createConvolver(); this.revOut = ctx.createGain(); this.revOut.gain.value = 0.9;
    this.reverb.buffer = makeIR(ctx, 3.2, 0.4);
    this.revIn.connect(this.reverb).connect(this.revOut).connect(this.buses.music);
    // stereo ping-pong delay, tempo-synced, darkening feedback
    this.delayIn = ctx.createGain(); this.delayL = ctx.createDelay(4); this.delayR = ctx.createDelay(4); this.fb = ctx.createGain(); this.dlp = ctx.createBiquadFilter();
    this.fb.gain.value = 0.38; this.dlp.type = "lowpass"; this.dlp.frequency.value = 3800;
    const merger = ctx.createChannelMerger(2), split = ctx.createChannelSplitter(2);
    this.delayIn.connect(split); split.connect(this.delayL, 0); split.connect(this.delayL, 1);
    this.delayL.connect(this.delayR); this.delayR.connect(this.dlp).connect(this.fb).connect(this.delayL);
    this.delayL.connect(merger, 0, 0); this.delayR.connect(merger, 0, 1); merger.connect(this.buses.music);
    this.setTempo(project.music.tempo, 0);
    // chorus (aurora): two modulated short delays, one per side
    this.choIn = ctx.createGain(); this.choOut = ctx.createGain(); this.choOut.gain.value = 0.8;
    const cm = ctx.createChannelMerger(2);
    [0.31, 0.43].forEach((rate, i) => {
      const d = ctx.createDelay(0.05); d.delayTime.value = 0.012 + i * 0.006;
      const lfo = ctx.createOscillator(); lfo.frequency.value = rate; const depth = ctx.createGain(); depth.gain.value = 0.0025;
      lfo.connect(depth).connect(d.delayTime); lfo.start();
      this.choIn.connect(d); d.connect(cm, 0, i);
      this.choLfos.push(lfo); this.choDepth.push(depth);
    });
    cm.connect(this.choOut).connect(this.buses.music);
    // weather voice
    this.weather = new AudioWorkletNode(ctx, "cs-weather", { numberOfInputs: 0, outputChannelCount: [2], processorOptions: { seed: 11, events: opts.events?.get("weather") ?? [] } });
    this.weatherGain = ctx.createGain(); this.weatherGain.gain.value = 1;
    this.weather.connect(this.weatherGain); this.weatherGain.connect(this.buses.ambience);
    // the ambience has its own (smaller) send into its own reverb, so muting or soloing music never
    // cuts the weather's tail, and thunder does not flood the instruments' long reverb
    this.ambRev = ctx.createConvolver(); this.ambRev.buffer = makeIR(ctx, 3.2, 0.4);
    const wrev = ctx.createGain(); wrev.gain.value = 0.14; this.weatherGain.connect(wrev).connect(this.ambRev).connect(this.buses.ambience);
    this.weather.port.onmessage = m => { this.weatherPeak = m.data.peak; };
    // analysis taps (post-limiter)
    this.analyser = ctx.createAnalyser(); this.analyser.fftSize = 2048; this.analyser.smoothingTimeConstant = 0;
    this.analyserL = ctx.createAnalyser(); this.analyserR = ctx.createAnalyser(); this.analyserL.fftSize = this.analyserR.fftSize = 1024;
    const sp2 = ctx.createChannelSplitter(2);
    this.master.connect(this.analyser); this.master.connect(sp2); sp2.connect(this.analyserL, 0); sp2.connect(this.analyserR, 1);
    this.masterTap = ctx.createAnalyser(); this.masterTap.fftSize = 2048; this.masterTap.smoothingTimeConstant = 0.6; this.out.connect(this.masterTap);
    this.out.gain.value = project.buses?.master?.gain ?? 1;
    const bt = () => { const a = ctx.createAnalyser(); a.fftSize = 2048; a.smoothingTimeConstant = 0.6; return a; };
    this.busTaps = { ambience: bt(), imported: bt() };
    this.buses.ambience.connect(this.busTaps.ambience); this.buses.imported.connect(this.busTaps.imported);
    for (const ins of project.instruments) this.addChannel(ins, opts.events?.get(ins.id) ?? [], opts.samples, opts.tables?.get(ins.id));
  }

  onRecord: ((L: Float32Array[], R: Float32Array[]) => void) | null = null;
  onError: ((name: string) => void) | null = null;

  addChannel(ins: Instrument, events: NodeEvent[] = [], samples?: Map<string, SampleData>, table?: { name: string; custom?: number[] }) {
    const ctx = this.ctx;
    if (ins.stem) return this.addStem(ins, events, samples);
    const assetId = ins.kind === "granular" ? ins.granular.assetId : ins.synth.sample.assetId;
    const smp = assetId ? samples?.get(assetId) : ins.kind === "granular" ? samples?.get("__default_granular") : undefined;
    const tbl = table ?? { name: ins.synth.wavetable.table, custom: ins.synth.wavetable.custom };
    const synth = ins.kind !== "granular";
    const node = new AudioWorkletNode(ctx, synth ? "cs-instrument" : "cs-granular", {
      numberOfInputs: 0, numberOfOutputs: synth ? 2 : 1, outputChannelCount: synth ? [2, 1] : [2],
      processorOptions: { seed: hash(ins.id), events, table: tbl.name, custom: tbl.custom, sample: smp?.chs, sampleRate: smp?.rate },
    });
    const gain = ctx.createGain(), pan = ctx.createStereoPanner(), gate = ctx.createGain(), rev = ctx.createGain(), del = ctx.createGain(), cho = ctx.createGain();
    node.connect(gain, 0).connect(pan).connect(gate); gate.connect(this.buses.music);
    gate.connect(rev).connect(this.revIn); gate.connect(del).connect(this.delayIn); gate.connect(cho).connect(this.choIn);
    gain.gain.value = ins.mix.gain; gate.gain.value = ins.mix.mute ? 0 : 1; pan.pan.value = 0; rev.gain.value = ins.mix.reverb; del.gain.value = ins.mix.delay; cho.gain.value = ins.mix.chorus;
    const ch: Channel = { id: ins.id, kind: ins.kind, node, gain, pan, gate, rev, del, cho, peak: 0, voices: 0, grains: [], recent: [], table: tbl.name, tableSig: tableSig(tbl.name, tbl.custom), sampleId: assetId };
    node.onprocessorerror = () => { console.error(`CloudSynth: the ${ins.kind} processor for "${ins.name}" stopped with an error`); this.onError?.(ins.name); };
    node.port.onmessage = m => { if ("peak" in m.data) { ch.peak = m.data.peak; ch.voices = m.data.voices; } if (m.data.grains) { ch.grains.push(...m.data.grains); for (const g of m.data.grains) ch.recent.push({ ...g, t: ctx.currentTime }); if (ch.recent.length > 96) ch.recent.splice(0, ch.recent.length - 96); } };
    this.channels.set(ins.id, ch);
    return ch;
  }

  /** A recording that follows the transport (stems, imported parts, the reference mix): the same
   *  fader, pan, audition gate and taps as an instrument, into the imported bus with no sends. Its audio
   *  arrives later, resampled to this context's rate (setStemAudio). */
  private addStem(ins: Instrument, events: NodeEvent[], samples?: Map<string, SampleData>) {
    const ctx = this.ctx, assetId = ins.synth.sample.assetId, smp = assetId ? samples?.get(assetId) : undefined;
    // offline renders (takes) resample here; live contexts get the audio from App.loadStemAudio
    const chs = smp ? (smp.rate === ctx.sampleRate ? smp.chs : this.resampleStems ? smp.chs.map(c => resample(c, smp.rate, ctx.sampleRate)) : null) : null;
    const node = new AudioWorkletNode(ctx, "cs-stem", { numberOfInputs: 0, numberOfOutputs: 2, outputChannelCount: [2, 1], processorOptions: { stem: chs, events } });
    const gain = ctx.createGain(), pan = ctx.createStereoPanner(), gate = ctx.createGain(), rev = ctx.createGain(), del = ctx.createGain(), cho = ctx.createGain();
    node.connect(gain, 0).connect(pan).connect(gate); gate.connect(this.buses.imported);
    gain.gain.value = ins.mix.gain; gate.gain.value = ins.mix.mute ? 0 : 1; rev.gain.value = del.gain.value = cho.gain.value = 0;
    const ch: Channel = { id: ins.id, kind: "stem", node, gain, pan, gate, rev, del, cho, peak: 0, voices: 0, grains: [], recent: [], table: "", tableSig: "", sampleId: chs ? assetId : null };
    node.onprocessorerror = () => { console.error(`CloudSynth: the stem player for "${ins.name}" stopped with an error`); this.onError?.(ins.name); };
    node.port.onmessage = m => { if ("peak" in m.data) { ch.peak = m.data.peak; ch.voices = m.data.voices; } };
    this.channels.set(ins.id, ch);
    return ch;
  }
  setStemAudio(id: string, assetId: string | null, chs: Float32Array[] | null) {
    const c = this.channels.get(id); if (!c || c.kind !== "stem") return;
    c.node.port.postMessage({ stem: chs }); c.sampleId = assetId;
  }

  /** Analysers on a channel: its raw oscillator (synths) and its processed output. Made once, on demand. */
  taps(id: string) {
    const c = this.channels.get(id); if (!c) return null;
    if (!c.taps) {
      const mk = () => { const a = this.ctx.createAnalyser(); a.fftSize = 2048; a.smoothingTimeConstant = 0.5; return a; };
      const out = mk(); c.pan.connect(out);
      const heard = mk(); c.gate.connect(heard);
      let raw: AnalyserNode | null = null; if (c.kind !== "granular") { raw = mk(); c.node.connect(raw, 1); }
      c.taps = { raw, out, heard };
    }
    return c.taps;
  }
  setBus(name: BusName, b: { gain: number; mute: boolean }, when: number) {
    this.buses[name].gain.setTargetAtTime(b.mute ? 0 : b.gain, when, 0.04);
  }

  setMaster(gain: number, when: number) { this.out.gain.setTargetAtTime(gain, when, 0.04); }

  removeChannel(id: string) { const c = this.channels.get(id); if (!c) return; c.node.disconnect(); c.gate.disconnect(); c.node.port.postMessage({ events: [{ t: "allOff", time: 0 }] }); this.channels.delete(id); }

  /** Send timestamped events to an instrument ("weather" for the weather voice). Logged for replay. */
  send(target: string, events: NodeEvent[]) {
    if (!events.length) return;
    if (this.log) for (const ev of events) this.log.push({ target, ev });
    if (target === "weather") { this.weather.port.postMessage({ events }); return; }
    this.channels.get(target)?.node.port.postMessage({ events });
  }
  params(id: string, p: Partial<EngineParams> | Partial<GranularEngineParams>, when: number) { this.send(id, [{ t: "params", time: when, p } as NodeEvent]); }

  /** `gain` is the track's fader; `gate` is the audition (0 silent, 1 heard, a bounded level match above 1). */
  setMix(id: string, m: { gain: number; pan: number; reverb: number; delay: number; chorus: number }, when: number, gate = 1) {
    const c = this.channels.get(id); if (!c) return;
    c.gain.gain.setTargetAtTime(m.gain, when, 0.05); c.pan.pan.setTargetAtTime(m.pan, when, 0.05); c.gate.gain.setTargetAtTime(gate, when, 0.05);
    c.rev.gain.setTargetAtTime(m.reverb, when, 0.1); c.del.gain.setTargetAtTime(m.delay, when, 0.1); c.cho.gain.setTargetAtTime(m.chorus, when, 0.1);
    this.log?.push({ target: id, ev: { t: "mix", time: when, ...m, gain: m.gain * gate } });
  }

  /** the delay's repeat time (s) and feedback, as set */
  delayTime = 0.5;
  setTempo(bpm: number, when: number) {
    const t = Math.min(3.9, (60 / bpm) * 0.75); // dotted eighth
    this.delayTime = t;
    this.delayL.delayTime.setTargetAtTime(t, when, 0.2); this.delayR.delayTime.setTargetAtTime(t, when, 0.2);
  }
  setChorusDepth(d: number, when: number) { for (const g of this.choDepth) g.gain.setTargetAtTime(0.0015 + d * 0.004, when, 0.3); }
  setFog(fog: number) {
    const key = `${Math.round(fog * 8)}`; if (key === this.irKey) return; this.irKey = key;
    this.reverb.buffer = makeIR(this.ctx, 2.2 + fog * 5, 0.3 + fog * 0.6);
    this.ambRev.buffer = makeIR(this.ctx, 2.2 + fog * 5, 0.3 + fog * 0.6, 5);
  }
  dispose() { for (const l of this.choLfos) try { l.stop(); } catch { /* already stopped */ } this.mix.disconnect(); this.master.disconnect(); }
}

export function hash(s: string) { let h = 2166136261; for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); } return (h >>> 0) % 100000 + 1; }

let moduleLoaded = new WeakSet<BaseAudioContext>();
export async function loadWorklets(ctx: BaseAudioContext) {
  if (moduleLoaded.has(ctx)) return;
  await ctx.audioWorklet.addModule(workletUrl);
  moduleLoaded.add(ctx);
}
export function resetWorkletCache() { moduleLoaded = new WeakSet(); }
