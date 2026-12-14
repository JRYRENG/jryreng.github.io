// CloudSynth application core: skies, audio, conductor, sequencer, modulation and the couplings
// between them. UI lives in ./ui and only calls methods here or edits the store.
import { Store } from "./state/store.ts";
import { newProject, uid, defaultInstrument, defaultSky, type Project, type Sky, type Instrument, type Role, type Layer } from "./state/project.ts";
import { Renderer, type Pane } from "./render/renderer.ts";
import { SkyEngine, type SkyRuntime, type FieldQuality } from "./world/skies.ts";
import { fieldX, PARALLAX, type Bird } from "./world/objects.ts";
import { sunPos, moonPos } from "./world/celestial.ts";
import { Graph, loadWorklets, type NodeEvent, type SampleData, type LoggedEvent } from "./audio/engine.ts";
import { Analyzer } from "./audio/analysis.ts";
import { Conductor, type SkyInputs } from "./music/conductor.ts";
import { Sequencer, workerClock } from "./music/sequencer.ts";
import { scaleOf, quantize, degreeToMidi } from "./music/theory.ts";
import { contributions, engineParams, modulated, ModState, emptyAudio, type AudioFeatures, type Sources } from "./mod/matrix.ts";
import type { GranularEngineParams } from "./audio/dsp/granular.ts";
import { makeDefaultSource } from "./audio/dsp/granular.ts";
import { loadAsset } from "./io/persistence.ts";

export type Mode = "sculpt" | "compose" | "perform" | "visualize" | "lab" | "cinema";
export type Tool = "paint" | "erase" | "wind" | "heat" | "moisture" | "cloud" | "vortex" | "lightning" | "sun" | "moon" | "star" | "select";
type Listener = (what: string) => void;
export type DrumKind = "kick" | "snare" | "hat" | "tom" | "crash";

export interface Settings { quality: "auto" | "low" | "medium" | "high"; audioLatency: "interactive" | "balanced" | "playback"; painterly: boolean; reducedMotion: boolean }

export class App {
  store: Store; renderer: Renderer; skies: SkyEngine;
  ctx: AudioContext | null = null; graph: Graph | null = null; analyzer: Analyzer | null = null; extAnalyzer: Analyzer | null = null;
  conductor: Conductor; seq: Sequencer; modState = new ModState();
  mode: Mode = "sculpt"; tool: Tool = "paint"; composeTool: "star" | "erase" = "star"; layer: Layer = 1; brushSize = 0.08; brushAmount = 1;
  selected: string | null = null; instrument: string;
  soundOn = false; starting = false;
  audio: AudioFeatures = emptyAudio(); extAudio: AudioFeatures = emptyAudio();
  visualSource: "internal" | "external" = "internal";
  settings: Settings = { quality: "auto", audioLatency: "interactive", painterly: false, reducedMotion: false };
  samples = new Map<string, SampleData>();
  recordingTake: { notes: { ins: string; pitch: number; beat: number; vel: number; dur: number }[]; drums: { beat: number; kind: DrumKind; vel: number }[]; open: Map<string, { beat: number; vel: number }> } | null = null;
  perf = { fps: 60, frameMs: 16, simSteps: 0 };
  private listeners = new Set<Listener>();
  private pendingImpulses: { sky: string; time: number; x: number; y: number; r: number; p: number; energy: number; condense: number }[] = [];
  private held = new Map<string, { ins: string; pitch: number }>();
  private lastFrame = performance.now(); private lastMod = 0; private stopClock: (() => void) | null = null;
  private frameTimes: number[] = []; private qualityCooldown = 0;
  private performY = 0.5;
  eventLog: LoggedEvent[] | null = null; logStart = 0;
  raf = 0;

  constructor(canvas: HTMLCanvasElement, project?: Project) {
    this.store = new Store(project ?? newProject("Evening sky"));
    this.renderer = new Renderer(canvas);
    this.skies = new SkyEngine(this.renderer, id => this.worldEvents(id));
    this.applyQuality();
    this.skies.ensure(this.store.project.skies);
    this.instrument = this.store.instrumentsOf(this.store.project.view.sky)[0]?.id ?? this.store.project.instruments[0]?.id;
    this.conductor = new Conductor(this.store.project.music);
    this.seq = new Sequencer(this.conductor, {
      note: (ins, pitch, vel, time, dur, source, bend) => this.scheduleNote(ins, pitch, vel, time, dur, source, bend),
      perc: (sky, kind, vel, time) => this.percussion(sky, kind, vel, time),
      automation: (ins, target, v) => this.automation.set(`${ins}|${target}`, v),
    });
    this.store.subscribe((p, label) => this.onProject(p, label));
    this.skies.onStep = (rt, sky) => this.beforeStep(rt, sky);
  }

  on(fn: Listener) { this.listeners.add(fn); return () => this.listeners.delete(fn); }
  emit(what: string) { for (const l of this.listeners) l(what); }
  get project() { return this.store.project; }
  get sky(): Sky { return this.store.sky(); }
  rt(id = this.project.view.sky): SkyRuntime | undefined { return this.skies.runtimes.get(id); }
  ins(id = this.instrument): Instrument | undefined { return this.project.instruments.find(i => i.id === id); }

  private automation = new Map<string, number>();

  // ---------------- lifecycle ----------------
  start() {
    const loop = (now: number) => { this.raf = requestAnimationFrame(loop); this.frame(now); };
    this.raf = requestAnimationFrame(loop);
    document.addEventListener("visibilitychange", () => { this.lastFrame = performance.now(); });
    this.renderer.canvas.addEventListener("webglcontextlost", e => { e.preventDefault(); cancelAnimationFrame(this.raf); this.emit("contextlost"); });
    this.renderer.canvas.addEventListener("webglcontextrestored", () => { location.reload(); });
  }

  private onProject(p: Project, label: string) {
    this.skies.ensure(p.skies);
    this.conductor.setMusic(p.music);
    if (!p.instruments.some(i => i.id === this.instrument)) this.instrument = this.store.instrumentsOf(p.view.sky)[0]?.id ?? p.instruments[0]?.id;
    if (this.graph) this.syncChannels();
    this.emit(label === "undo" || label === "redo" || label === "load" ? "project" : "edit");
  }

  // ---------------- audio ----------------
  async startSound() {
    if (this.soundOn || this.starting) return;
    this.starting = true;
    try {
      if (!this.ctx) {
        this.ctx = new AudioContext({ latencyHint: this.settings.audioLatency, sampleRate: 48000 });
        await loadWorklets(this.ctx);
        this.samples.set("__default_granular", { chs: makeDefaultSource(this.ctx.sampleRate, 3), rate: this.ctx.sampleRate });
        await this.loadProjectSamples();
        this.graph = new Graph(this.ctx, this.project, { samples: this.samples });
        this.graph.log = this.eventLog;
        this.analyzer = new Analyzer(this.graph.analyser, this.graph.analyserL, this.graph.analyserR);
        this.stopClock = workerClock(() => this.schedulerTick());
        this.lastMod = performance.now(); this.modulate(0.05);
      }
      await this.ctx.resume();
      this.soundOn = true;
      if (!this.seq.transport.playing && this.project.music.autonomy !== "manual") this.play();
    } finally { this.starting = false; this.emit("sound"); }
  }
  async toggleSound() {
    if (!this.soundOn) return this.startSound();
    await this.ctx?.suspend(); this.soundOn = false; this.emit("sound");
  }

  async loadProjectSamples() {
    for (const s of this.project.samples) {
      if (this.samples.has(s.id) || !this.ctx) continue;
      const a = await loadAsset(s.id).catch(() => undefined); if (!a) continue;
      const buf = await this.ctx.decodeAudioData(a.bytes.slice(0));
      this.samples.set(s.id, { chs: Array.from({ length: Math.min(2, buf.numberOfChannels) }, (_, c) => buf.getChannelData(c)), rate: buf.sampleRate });
    }
  }

  syncSamples() { if (this.graph) this.syncChannels(); }
  /** Keep one worklet channel per instrument; rebuild a channel when its kind, sample or table changes. */
  syncChannels() {
    const g = this.graph!, ids = new Set(this.project.instruments.map(i => i.id));
    for (const id of [...g.channels.keys()]) if (!ids.has(id)) g.removeChannel(id);
    for (const ins of this.project.instruments) {
      const ch = g.channels.get(ins.id);
      const assetId = ins.kind === "granular" ? ins.granular.assetId : ins.synth.sample.assetId;
      if (!ch || ch.kind !== ins.kind) { if (ch) g.removeChannel(ins.id); g.addChannel(ins, [], this.samples); continue; }
      if (ch.sampleId !== assetId) { const s = assetId ? this.samples.get(assetId) : ins.kind === "granular" ? this.samples.get("__default_granular") : null; ch.node.port.postMessage({ sample: s?.chs ?? null, sampleRate: s?.rate ?? 48000 }); ch.sampleId = assetId; }
      const wt = ins.synth.wavetable;
      if (ch.table !== wt.table || (wt.table === "custom" && ch.customLen !== wt.custom.length)) { ch.node.port.postMessage({ table: wt.table, custom: wt.custom }); ch.table = wt.table; ch.customLen = wt.custom.length; }
    }
  }

  play(fromBeat?: number) {
    if (!this.ctx) { this.startSound(); return; }
    this.seq.play(this.ctx.currentTime, fromBeat);
    this.emit("transport");
  }
  stop() {
    if (!this.ctx) return;
    this.seq.stop(this.ctx.currentTime);
    for (const ins of this.project.instruments) this.graph?.send(ins.id, [{ t: "allOff", time: this.ctx.currentTime }]);
    this.emit("transport");
  }
  rewind() { this.seq.transport.anchorBeat = 0; this.seq.lastBeat = 0; if (this.seq.transport.playing && this.ctx) this.seq.play(this.ctx.currentTime, 0); this.emit("transport"); }
  beat() { return this.ctx ? this.seq.transport.beatAt(this.ctx.currentTime) : this.seq.transport.anchorBeat; }

  private skyInputs() {
    const m = new Map<string, SkyInputs>();
    for (const s of this.project.skies) {
      const rt = this.rt(s.id); if (!rt) continue;
      const f = rt.world.flockStats(), b = rt.world.birds;
      const dir = b.length ? b.reduce((a, x) => a + x.vx, 0) / b.length : 1;
      m.set(s.id, { env: rt.env, flock: { ...f, dir }, stars: s.stars, constellationTarget: s.constellationTarget });
    }
    return m;
  }

  private schedulerTick() {
    if (!this.ctx || !this.soundOn) return;
    this.seq.tick(this.ctx.currentTime, this.project, this.skyInputs());
  }

  /** A note for an instrument at an exact audio time. Also queues its pressure wave for the sky. */
  scheduleNote(insId: string, pitch: number, vel: number, time: number, dur: number, source: string, bend?: { t: number; cents: number }[]) {
    const ins = this.ins(insId); if (!ins || !this.graph) return;
    const evs: NodeEvent[] = [{ t: "on", time, note: pitch, vel }];
    if (bend) for (const b of bend) evs.push({ t: "bend", time: time + b.t * dur, note: pitch, cents: b.cents });
    evs.push({ t: "off", time: time + Math.max(0.03, dur), note: pitch });
    this.graph.send(insId, evs);
    this.noteImpulse(ins, pitch, vel, time, source);
  }

  private noteImpulse(ins: Instrument, pitch: number, vel: number, time: number, source: string) {
    const rt = this.rt(ins.skyId), sky = this.project.skies.find(s => s.id === ins.skyId); if (!rt || !sky) return;
    const c = contributions(this.project.mod.routes, ins.id, this.sources(rt), this.project.mod.influence, null, 0);
    const pAmt = modulated("sim.pressure", 1, c), eAmt = modulated("sim.energy", 0.3, c) + modulated("sim.light", 0, c) * 0.5, cAmt = modulated("sim.condense", 0, c);
    let sx = Math.min(0.96, Math.max(0.04, (pitch - 30) / 66 + (Math.random() - 0.5) * 0.08));
    let sy = { bass: 0.18, pad: 0.42, texture: 0.4, lead: 0.62, arp: 0.55, pluck: 0.7 }[ins.role] ?? 0.45;
    if (source === "birds" && rt.world.birds.length) { const b = rt.world.birds[(Math.random() * rt.world.birds.length) | 0]; sx = b.x; sy = b.y; }
    if (source === "stars" && sky.stars.length) { const s = sky.stars.reduce((a, b) => Math.abs(b.y * 36 + 48 - pitch) < Math.abs(a.y * 36 + 48 - pitch) ? b : a); sx = s.x; sy = s.y; }
    const r = ins.role === "bass" ? 0.09 : ins.role === "pad" ? 0.07 : 0.035;
    // "Sound -> sky" influence scales everything a note does to the atmosphere (0 = the music leaves the sky alone)
    const k = this.project.mod.influence.sound2env;
    this.pendingImpulses.push({ sky: ins.skyId, time, x: fieldX(rt.cam, sx, 1), y: sy, r, p: k * vel * 0.55 * pAmt * (ins.role === "bass" ? 1.6 : 1), energy: k * vel * 0.5 * eAmt, condense: k * cAmt * vel * 0.6 });
  }

  private percussion(skyId: string | null, kind: "kick" | "snare" | "hat" | "tom" | "crash", vel: number, time: number) {
    if (!this.graph) return;
    this.graph.send("weather", [{ t: "perc", time, kind, vel, pan: (Math.random() - 0.5) * 0.6 }]);
    // imported drums and environmental percussion disturb the sky too
    const id = skyId ?? this.project.view.sky, rt = this.rt(id); if (!rt) return;
    const x = kind === "kick" ? 0.5 : Math.random(), y = kind === "kick" ? 0.15 : kind === "hat" ? 0.8 : 0.45;
    const k = this.project.mod.influence.sound2env;
    this.pendingImpulses.push({ sky: id, time, x: fieldX(rt.cam, x, 1), y, r: kind === "kick" ? 0.12 : 0.05, p: k * vel * (kind === "kick" ? 1.4 : 0.4), energy: k * vel * 0.2, condense: kind === "snare" ? 0.3 * k : 0 });
  }

  // ---------------- live playing ----------------
  /** Play a short phrase on an instrument so a newly picked sound is heard at once (a chord for pads,
   *  a rising line for melodies, root and octave for bass), in the project's key and scale. */
  auditionSound(insId: string) {
    const ins = this.project.instruments.find(i => i.id === insId); if (!ins || !this.soundOn) return;
    const P = this.project, sc = scaleOf(P.music.scale), root = 48 + P.music.key + ins.octave * 12;
    const deg = (d: number) => root + sc[((d % sc.length) + sc.length) % sc.length] + 12 * Math.floor(d / sc.length);
    const plan: [number, number, number][] = ins.role === "pad" || ins.role === "texture" ? [[deg(0), 0, 1.8], [deg(2), 0, 1.8], [deg(4), 0, 1.8], [deg(7), 0, 1.8]]
      : ins.role === "bass" ? [[deg(0), 0, 0.5], [deg(0) + 12, 0.45, 0.3], [deg(0), 0.8, 0.8]]
      : [[deg(7), 0, 0.3], [deg(9), 0.3, 0.3], [deg(11), 0.6, 0.3], [deg(14), 0.9, 0.9]];
    for (const [n, t, d] of plan) {
      const key = `audition:${n}:${t}`;
      setTimeout(() => this.noteOn(n, 0.7, insId, key), t * 1000);
      setTimeout(() => this.noteOff(n, insId, key), (t + d) * 1000);
    }
  }

  noteOn(pitch: number, vel = 0.8, insId = this.instrument, key = `${insId}:${pitch}`) {
    if (!this.soundOn) { this.startSound(); }
    if (!this.graph || !this.ctx) return;
    const t = this.ctx.currentTime + 0.005;
    this.graph.send(insId, [{ t: "on", time: t, note: pitch, vel }]);
    this.held.set(key, { ins: insId, pitch });
    const ins = this.ins(insId); if (ins) this.noteImpulse(ins, pitch, vel, t, "live");
    if (this.recordingTake) this.recordingTake.open.set(`${insId}:${pitch}`, { beat: this.beat(), vel });
  }
  noteOff(pitch: number, insId = this.instrument, key = `${insId}:${pitch}`) {
    if (!this.graph || !this.ctx) return;
    const h = this.held.get(key); if (!h) return;
    this.held.delete(key);
    this.graph.send(h.ins, [{ t: "off", time: this.ctx.currentTime + 0.005, note: h.pitch }]);
    const r = this.recordingTake, o = r?.open.get(`${h.ins}:${h.pitch}`);
    if (r && o) { r.notes.push({ ins: h.ins, pitch: h.pitch, beat: o.beat, vel: o.vel, dur: Math.max(0.05, this.beat() - o.beat) }); r.open.delete(`${h.ins}:${h.pitch}`); }
  }
  bend(cents: number, insId = this.instrument) { if (!this.graph || !this.ctx) return; for (const h of this.held.values()) if (h.ins === insId) this.graph.send(insId, [{ t: "bend", time: this.ctx.currentTime, note: h.pitch, cents }]); }
  setPerformY(y: number) { this.performY = y; }
  /** A live percussion hit (MIDI channel 10, pads): environmental percussion that also disturbs the sky. */
  liveDrum(kind: DrumKind, vel: number) {
    if (!this.soundOn) this.startSound();
    if (!this.ctx) return;
    this.percussion(null, kind, vel, this.ctx.currentTime + 0.005);
    this.recordingTake?.drums.push({ beat: this.beat(), kind, vel });
  }

  // ---------------- event capture for exports (deterministic offline re-render) ----------------
  captureProject: Project | null = null;
  startCapture() {
    if (!this.graph || !this.ctx) return false;
    this.eventLog = []; this.logStart = this.ctx.currentTime; this.graph.log = this.eventLog;
    this.captureProject = JSON.parse(JSON.stringify(this.project));
    this.modulate(0.05); // log a full parameter snapshot at the start of the take
    return true;
  }
  stopCapture() {
    const log = this.eventLog ?? [], start = this.logStart, end = this.ctx?.currentTime ?? start;
    this.eventLog = null; if (this.graph) this.graph.log = null;
    return { log, start, end, project: this.captureProject ?? this.project };
  }

  // ---------------- environment -> sound ----------------
  sources(rt: SkyRuntime): Sources {
    return { env: rt.env, audio: this.visualSource === "external" ? this.extAudio : this.audio, music: this.conductor.vars() };
  }

  /** Recompute every instrument's parameters from its sky (20 Hz). */
  private modulate(dt: number) {
    if (!this.graph || !this.ctx) return;
    const when = this.ctx.currentTime + 0.02, P = this.project;
    const anySolo = P.instruments.some(i => i.mix.solo);
    for (const ins of P.instruments) {
      const rt = this.rt(ins.skyId), sky = P.skies.find(s => s.id === ins.skyId); if (!rt || !sky) continue;
      const c = contributions(P.mod.routes, ins.id, this.sources(rt), P.mod.influence, this.modState, dt);
      // live performance and automation lanes add on top
      if (this.mode === "perform" && ins.id === this.instrument) c.set("synth.brightness", (c.get("synth.brightness") ?? 0) + (this.performY - 0.5) * 0.6);
      for (const [k, v] of this.automation) { const [id, target] = k.split("|"); if (id === ins.id) c.set(target, (c.get(target) ?? 0) + (v - 0.5)); }
      if (ins.kind === "granular") this.graph.params(ins.id, this.granularParams(ins, rt), when);
      else this.graph.params(ins.id, engineParams(ins, sky, c), when);
      const audible = !ins.mix.mute && (!anySolo || ins.mix.solo);
      this.graph.setMix(ins.id, { gain: audible ? ins.mix.gain : 0, pan: 0, reverb: modulated("fx.reverb", ins.mix.reverb, c), delay: modulated("fx.delay", ins.mix.delay, c), chorus: modulated("fx.chorus", ins.mix.chorus, c) }, when, false);
    }
    // the weather voice follows the sky being viewed (and any storm elsewhere)
    const rts = P.skies.map(s => this.rt(s.id)).filter(Boolean) as SkyRuntime[];
    const viewRt = this.rt() ?? rts[0]; if (!viewRt) return;
    const c = contributions(P.mod.routes, "*", this.sources(viewRt), P.mod.influence, this.modState, dt);
    const sc = scaleOf(P.music.scale), dropNotes = sc.map(s => 72 + P.music.key + s).concat(sc.slice(0, 3).map(s => 84 + P.music.key + s));
        this.graph.send("weather", [{ t: "params", time: when, p: { rain: modulated("voice.rain", 0, c), wind: modulated("voice.wind", 0, c), gust: viewRt.env.turbulence, dropRate: 3 + 30 * viewRt.env.rain, dropNotes, perc: P.music.full ? P.music.percussion : 0 } }]);
    this.graph.setFog(this.sky.weather.fog);
    this.graph.setChorusDepth(viewRt.env.aurora, when);
    this.graph.setTempo(P.music.tempo, when);
  }

  private granularParams(ins: Instrument, rt: SkyRuntime): Partial<GranularEngineParams> {
    const g = ins.granular, e = rt.env;
    return {
      position: g.position, spray: Math.min(1, g.spray + e.turbulence * 0.1), size: g.size, density: g.density * (0.6 + 0.8 * e.rain), pitch: g.pitch,
      pitchRand: g.pitchRand, envelope: g.envelope, overlap: g.overlap, spread: g.spread, reverse: g.reverse, gain: g.gain,
      freeze: g.freeze ? 1 : 0, drone: g.drone ? 1 : 0, root: 60,
    };
  }

  // ---------------- per-step coupling into the simulation ----------------
  private beforeStep(rt: SkyRuntime, sky: Sky) {
    const P = this.project, ex = rt.extras;
    const c = contributions(P.mod.routes, "*", this.sources(rt), P.mod.influence, null, 0);
    ex.turbulenceBoost = modulated("sim.turbulence", 0, c);
    ex.rainBias = modulated("sim.rain", 0, c);
    ex.condenseFromSound = modulated("sim.condense", 0, c);
    ex.pressureGain = 1;
    // granular instruments living in this sky turn their grains into weather (size -> drops, density -> rain, spray -> turbulence)
    for (const ins of P.instruments) if (ins.kind === "granular" && ins.skyId === sky.id && !ins.mix.mute) {
      const g = ins.granular, ch = this.graph?.channels.get(ins.id);
      if (ch && this.soundOn) { ex.rainBias += Math.min(0.5, g.density / 120); ex.turbulenceBoost += g.spray * 0.5; }
    }
    // external music in Visualize mode: bands push pressure, onsets kick the field, highs light edges
    if (this.visualSource === "external" && this.mode === "visualize" && this.extAnalyzer) {
      const a = this.extAudio, v = P.visual, k = v.sensitivity * P.mod.influence.sound2env;
      if (a.low > 0.25) rt.sim.inject({ x: fieldX(rt.cam, 0.5 + Math.sin(rt.sim.time * 0.7) * 0.3, 1), y: 0.12, r: 0.12, p: a.low * v.bass * k * 0.9, energy: a.low * 0.3 * v.light * k, condense: 0, heat: 0 });
      if (a.onset > 0.95) rt.sim.inject({ x: fieldX(rt.cam, Math.random(), 1), y: 0.3 + Math.random() * 0.5, r: 0.06, p: v.transients * k * 1.2, energy: v.light * k, condense: 0.4 * k, heat: 0.2 });
      if (a.high > 0.3) rt.sim.inject({ x: fieldX(rt.cam, Math.random(), 1), y: 0.7 + Math.random() * 0.25, r: 0.05, p: a.high * v.highs * k * 0.3, energy: a.high * v.light * k * 0.8, condense: 0, heat: 0 });
      ex.rainBias += a.mid * v.rain * k * 0.4;
      ex.turbulenceBoost += a.flux * v.mids * k * 0.3;
      // strong beats on heavy bass can call lightning (in cloud) or a meteor (at night)
      if (a.onset > 0.95 && a.beat > 0.5 && a.low > 0.6 && Math.random() < v.celestial * k * 0.15) {
        if (rt.env.cloudCover > 0.3) rt.world.strike(0.2 + Math.random() * 0.6, 0.45 + Math.random() * 0.3, Math.random() * 0.6);
        else if (rt.env.night > 0.5) rt.world.spawnMeteor();
      }
    }
  }

  private worldEvents(skyId: string) {
    return {
      lightning: (b: { x: number; y: number; depth: number }) => {
        const rt = this.rt(skyId); if (!rt) return;
        const fx = fieldX(rt.cam, b.x, 1);
        rt.sim.inject({ x: fx, y: b.y, r: 0.08, p: 2.4 * (1 - b.depth * 0.5), energy: 1.6, condense: 0, heat: 0.6 });
        rt.sim.discharge(fx, b.y, 0.12, 0.9);
        if (!this.graph || !this.ctx || !this.soundOn) return;
        const now = this.ctx.currentTime + 0.01, P = this.project;
        this.graph.send("weather", [{ t: "crack", time: now, strength: 1 - b.depth * 0.6 }]);
        const root = degreeToMidi(P.music.key, scaleOf(P.music.scale), this.conductor.chordRoot, 24);
        this.graph.send("weather", [{ t: "thunder", time: now + 0.25 + b.depth * 2.6, strength: 1 - 0.6 * b.depth, note: root }]);
        // triggered event: an accent on the sky's bright instruments, the bass answers the thunder
        for (const ins of P.instruments.filter(i => i.skyId === skyId && !i.mix.mute)) {
          if (ins.role === "pluck" || ins.role === "arp" || ins.role === "lead") for (const pc of this.conductor.chordPCs().slice(0, 3)) this.scheduleNote(ins.id, 72 + ins.octave * 12 + pc, 0.9, now, 0.25, "lightning");
          if (ins.role === "bass") this.scheduleNote(ins.id, root + 12 + ins.octave * 12 + 12, 0.9, now + 0.25 + b.depth * 2.6, 1.5, "thunder");
        }
      },
      meteor: (m: { x: number }) => { if (this.graph && this.ctx && this.soundOn && this.project.music.full) this.graph.send("weather", [{ t: "meteor", time: this.ctx.currentTime + 0.01, pan: m.x * 2 - 1 }]); },
      chirp: (b: Bird) => {
        if (!this.graph || !this.ctx || !this.soundOn || !this.project.music.full) return;
        const P = this.project, note = quantize(80 + b.y * 18, P.music.key, scaleOf(P.music.scale));
        this.graph.send("weather", [{ t: "chirp", time: this.ctx.currentTime + 0.01, note, pan: b.x * 2 - 1, vel: 0.5 + Math.random() * 0.4, count: 1 + ((Math.random() * 3) | 0) }]);
      },
    };
  }

  // ---------------- frame ----------------
  private frame(now: number) {
    const dt = Math.min(0.1, (now - this.lastFrame) / 1000); this.lastFrame = now;
    this.frameTimes.push(dt); if (this.frameTimes.length > 60) this.frameTimes.shift();
    const P = this.project, canvas = this.renderer.canvas;
    this.renderer.resize(canvas.clientWidth || innerWidth, canvas.clientHeight || innerHeight);
    // sound -> environment: inject pressure waves when their note is actually heard
    if (this.ctx && this.pendingImpulses.length) {
      const heard = this.ctx.currentTime - ((this.ctx as AudioContext).outputLatency || 0);
      const keep: typeof this.pendingImpulses = [];
      for (const i of this.pendingImpulses) {
        if (i.time <= heard) this.rt(i.sky)?.sim.inject({ x: i.x, y: i.y, r: i.r, p: i.p, energy: i.energy, condense: i.condense, heat: 0 });
        else if (i.time - heard < 2) keep.push(i);
      }
      this.pendingImpulses = keep;
    }
    if (this.analyzer && this.soundOn) this.audio = this.analyzer.update(dt);
    if (this.extAnalyzer) this.extAudio = this.extAnalyzer.update(dt);
    this.skies.cameraDrift = this.mode === "cinema" ? 0.006 : 0.0025;
    const alpha = this.skies.advance(dt, P.skies);
    if (now - this.lastMod > 50) { this.modulate((now - this.lastMod) / 1000); this.lastMod = now; }
    // granular grains fall as visible precipitation in their sky
    if (this.graph) for (const ch of this.graph.channels.values()) if (ch.grains.length) {
      const ins = this.ins(ch.id), rt = ins && this.rt(ins.skyId);
      if (rt) { const R = rt.world.rain; for (const g of ch.grains.splice(0)) if (R.n < R.x.length) { const i = R.n++; R.x[i] = g.pos; R.y[i] = 0.55 + Math.random() * 0.3; R.v[i] = 0.6 + Math.random() * 0.5; R.len[i] = 0.01 + g.size * 0.12; } }
      ch.grains.length = 0;
    }
    const panes = this.panes();
    this.renderer.overlay.selectedId = this.mode === "sculpt" ? this.selected : null;
    this.renderer.overlay.constellation = true;
    this.renderer.render(panes, alpha, this.settings.reducedMotion ? dt * 0.5 : dt);
    this.perf.simSteps = this.skies.simSteps;
    this.adaptQuality();
  }

  panes(): Pane[] { const c = this.renderer.canvas; return this.skies.panes(this.project.skies, this.project.view.sky, this.project.view.panorama, c.clientWidth || innerWidth, c.clientHeight || innerHeight); }

  /** Pane and sky coordinates under a client point. */
  pick(clientX: number, clientY: number) {
    const c = this.renderer.canvas, r = c.getBoundingClientRect();
    const u = (clientX - r.left) / r.width, v = 1 - (clientY - r.top) / r.height;
    for (const pane of this.panes()) {
      const s = this.renderer.toSky(pane, u, v);
      if (s.inside) return { pane, sx: s.x, sy: s.y, rt: this.rt(pane.sky.id)! };
    }
    return null;
  }

  // ---------------- quality ----------------
  applyQuality() {
    const q = this.settings.quality, R = this.renderer.quality;
    const level = q === "auto" ? (navigator.hardwareConcurrency ?? 4) <= 4 || matchMedia("(pointer: coarse)").matches ? "low" : "medium" : q;
    R.steps = level === "low" ? 0 : level === "medium" ? 1 : 2;
    R.bloom = level !== "low";
    R.scale = Math.min(window.devicePixelRatio || 1, level === "high" ? 1.5 : level === "medium" ? 1 : 0.75);
    R.painterly = this.settings.painterly;
    const fq: FieldQuality = level === "high" ? "high" : level === "low" ? "low" : "medium";
    if (fq !== this.skies.fieldQuality) { this.skies.fieldQuality = fq; if (this.skies.runtimes.size) this.skies.rebuild(this.project.skies); }
    this.renderer.resize((this.renderer.canvas.clientWidth || innerWidth) + 1, innerHeight); // force a resize
  }

  /** Auto quality: hysteresis between 40 and 56 fps, adjusting only the render scale (audio is untouched). */
  private adaptQuality() {
    if (this.settings.quality !== "auto" || --this.qualityCooldown > 0 || this.frameTimes.length < 60) return;
    const avg = this.frameTimes.reduce((a, b) => a + b, 0) / this.frameTimes.length;
    this.perf.frameMs = avg * 1000; this.perf.fps = 1 / avg;
    const R = this.renderer.quality, c = this.renderer.canvas;
    if (avg > 1 / 40 && R.scale > 0.5) { this.renderer.setScale(Math.max(0.5, R.scale * 0.85), c.clientWidth, c.clientHeight); this.qualityCooldown = 90; }
    else if (avg < 1 / 56 && R.scale < Math.min(1.5, devicePixelRatio || 1)) { this.renderer.setScale(Math.min(devicePixelRatio || 1, R.scale * 1.08), c.clientWidth, c.clientHeight); this.qualityCooldown = 180; }
  }

  // ---------------- project-level actions ----------------
  addInstrument(role: Role, kind: Instrument["kind"] = "synth", ownSky = false) {
    this.store.update("Add instrument", p => {
      let skyId = p.view.sky;
      if (ownSky) { const s = defaultSky(`${role[0].toUpperCase()}${role.slice(1)} sky`, Math.floor(Math.random() * 1000), [0.27, 0.5, 0.75, 0.02][p.skies.length % 4]); p.skies.push(s); skyId = s.id; p.view.sky = s.id; }
      const ins = defaultInstrument(skyId, role, undefined, p.instruments.length); ins.kind = kind;
      if (kind === "granular") { ins.name = "Rain grains"; ins.role = "texture"; ins.granular.drone = false; }
      p.instruments.push(ins); this.instrument = ins.id;
    });
  }
  removeInstrument(id: string) {
    this.store.update("Remove instrument", p => {
      p.instruments = p.instruments.filter(i => i.id !== id); p.clips = p.clips.filter(c => c.instrumentId !== id);
      // a sky with no instruments left goes too (keep at least one)
      p.skies = p.skies.filter(s => p.instruments.some(i => i.skyId === s.id) || p.skies.length === 1);
      if (!p.skies.some(s => s.id === p.view.sky)) p.view.sky = p.skies[0].id;
    });
  }
  viewSky(id: string) { this.store.update("View sky", p => { p.view.sky = id; }, false); this.instrument = this.store.instrumentsOf(id)[0]?.id ?? this.instrument; this.emit("project"); }

  /** Freeze: the last N bars of generated music become editable clips; the conductor keeps their motifs. */
  freeze(bars = 8) {
    const fr = this.conductor.freeze(bars, this.beat());
    let made = 0;
    this.store.update("Freeze generated music", p => {
      for (const [insId, notes] of fr.notes) {
        if (!notes.length) continue;
        p.clips = p.clips.filter(c => !(c.instrumentId === insId && c.name.startsWith("Frozen")));
        p.clips.push({ id: uid("clip"), instrumentId: insId, start: 0, length: fr.length, loop: true, notes, automation: [], name: `Frozen ${bars} bars` });
        const ins = p.instruments.find(i => i.id === insId); if (ins) ins.source = "arrangement";
        made++;
      }
      if (made) { p.music.autonomy = "hybrid"; p.music.loop = { on: true, start: 0, end: fr.length }; }
    });
    return made;
  }
  /** Continue evolving: frozen clips seed the conductor's motifs and instruments play both. */
  evolve() {
    this.store.update("Continue evolving", p => {
      for (const c of p.clips) { this.conductor.seedFromNotes(c.instrumentId, c.notes); const ins = p.instruments.find(i => i.id === c.instrumentId); if (ins) ins.source = "both"; }
      p.music.autonomy = "hybrid";
    });
  }

  dispose() { cancelAnimationFrame(this.raf); this.stopClock?.(); this.ctx?.close(); }

  armRecord(on: boolean) {
    if (on) { this.recordingTake = { notes: [], drums: [], open: new Map() }; if (!this.seq.transport.playing) this.play(); return; }
    const take = this.recordingTake; this.recordingTake = null; if (!take || (!take.notes.length && !take.drums.length)) return 0;
    if (!take.notes.length) { const t0 = Math.floor(take.drums[0].beat / this.conductor.barLen()) * this.conductor.barLen(); this.store.update("Record drums", p => { p.drums.push(...take.drums.map(d => ({ ...d, beat: d.beat - t0 }))); }); return take.drums.length; }
    const bl = this.conductor.barLen(), start = Math.floor(Math.min(...take.notes.map(n => n.beat)) / bl) * bl;
    const end = Math.ceil(Math.max(...take.notes.map(n => n.beat + n.dur)) / bl) * bl;
    this.store.update("Record take", p => {
      const by = new Map<string, typeof take.notes>(); for (const n of take.notes) { const l = by.get(n.ins) ?? []; l.push(n); by.set(n.ins, l); }
      p.drums.push(...take.drums.map(d => ({ ...d, beat: d.beat - start })));
      for (const [ins, ns] of by) p.clips.push({ id: uid("clip"), instrumentId: ins, start: 0, length: Math.max(bl, end - start), loop: true, name: "Recorded take", automation: [], notes: ns.map(n => ({ id: uid("n"), pitch: n.pitch, start: n.beat - start, dur: n.dur, vel: n.vel })) });
    });
    return take.notes.length + take.drums.length;
  }

  sunAt(sky: Sky) { return sunPos(sky.timeOfDay); }
  moonAt(sky: Sky) { return moonPos(sky.timeOfDay, sky.moon.offset); }
  parallax(layer: Layer) { return PARALLAX[layer]; }
}
