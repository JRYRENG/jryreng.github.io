// External audio for Visualize: an audio file, the microphone, or a browser tab / the system
// (screen-capture audio). Routing, with each direction independent:
//
//   source ─┬─ analysis (original signal by default) ─► features + onset envelope ─► tempo tracker
//           └─ Sky FX (dry kept, effects added in parallel) ─► imported bus ─► master
//                                     └─ (optional) analysis of the processed signal instead
//
// "Song affects sky" only reads the analysis; "Sky affects song" only changes what is heard. Monitoring
// respects what the capture already does: a shared tab is still audible from that tab, and a microphone
// would feed back, so for those only the added effects are output (never a second copy of the dry song).
import type { App } from "../app.ts";
import { Analyzer } from "./analysis.ts";
import { SkyFx } from "./skyfx.ts";
import { TempoTracker, analyzeBuffer } from "./dsp/tempo.ts";

export type SourceKind = "internal" | "file" | "mic" | "tab";
export interface Capability { kind: SourceKind; available: boolean; why?: string }

export function detectSources(): Capability[] {
  const md = navigator.mediaDevices, secure = window.isSecureContext;
  const ua = navigator.userAgent, mac = /Mac/.test(navigator.platform || ua), firefox = /Firefox\//.test(ua), safari = /Safari\//.test(ua) && !/Chrom/.test(ua);
  const caps: Capability[] = [{ kind: "internal", available: true }, { kind: "file", available: true }];
  caps.push(typeof md?.getUserMedia === "function" && secure ? { kind: "mic", available: true } : { kind: "mic", available: false, why: secure ? "This browser has no microphone access." : "The microphone needs a secure (https) page." });
  if (!md?.getDisplayMedia || !secure) caps.push({ kind: "tab", available: false, why: "This browser cannot capture other tabs. Use an audio file or the microphone instead." });
  else if (firefox || safari) caps.push({ kind: "tab", available: false, why: `${firefox ? "Firefox" : "Safari"} shares screens without their audio. Use Chrome or Edge for tab audio, or play the music into the microphone.` });
  else caps.push({ kind: "tab", available: true, why: mac ? "On macOS, choose a Chrome tab and tick 'Share tab audio' (whole-system audio is not shared on macOS; a loopback device such as BlackHole can be picked as the microphone instead)." : "Choose a tab and tick 'Share tab audio', or choose the entire screen and tick 'Share system audio' (Windows and ChromeOS)." });
  return caps;
}

export class ExternalSource {
  kind: SourceKind = "internal"; label = "";
  private nodes: AudioNode[] = []; private stream: MediaStream | null = null; el: HTMLAudioElement | null = null;
  private src: AudioNode | null = null; private anIn: GainNode | null = null; private onset: AudioWorkletNode | null = null;
  fx: SkyFx | null = null;
  /** whether the dry song is output by CloudSynth (files) or already audible elsewhere (tab, mic) */
  dryHere = false; monitor = true;
  app: App;
  constructor(app: App) { this.app = app; }

  private async ctx() { if (!this.app.ctx) await this.app.startSound(); return this.app.ctx!; }
  private attach(src: AudioNode, dryHere: boolean) {
    const ctx = src.context as AudioContext, g = this.app.graph!;
    this.src = src; this.dryHere = dryHere; this.monitor = dryHere;
    // analysis input: original or processed signal
    this.anIn = ctx.createGain();
    const an = ctx.createAnalyser(); an.fftSize = 2048; an.smoothingTimeConstant = 0;
    const aL = ctx.createAnalyser(), aR = ctx.createAnalyser(); aL.fftSize = aR.fftSize = 1024;
    const sp = ctx.createChannelSplitter(2);
    this.anIn.connect(an); this.anIn.connect(sp); sp.connect(aL, 0); sp.connect(aR, 1);
    // tempo: onset envelope at a fixed hop in the audio thread
    this.onset = new AudioWorkletNode(ctx, "cs-onset", { numberOfInputs: 1, numberOfOutputs: 0 });
    this.anIn.connect(this.onset);
    const tr = new TempoTracker(ctx.sampleRate / 512);
    const vt = this.app.project.visual.tempo;
    if (vt.mode === "manual") tr.setManual(vt.bpm); if (vt.lock) tr.setLock(true);
    this.onset.port.onmessage = m => { if (m.data.onsets) tr.push(m.data.onsets); };
    this.app.tempo = tr;
    // what is heard: Sky FX (dry + parallel effects) into the imported bus
    this.fx = new SkyFx(ctx); this.app.skyFx = this.fx;
    src.connect(this.fx.input); this.fx.output.connect(g.importIn);
    this.nodes.push(an, aL, aR, sp, src, this.anIn, this.onset);
    this.routeAnalysis();
    this.app.extAnalyzer = new Analyzer(an, aL, aR);
    this.app.visualSource = "external";
    this.applyMonitor();
  }
  /** Analyse the original signal (default) or the processed one. */
  routeAnalysis() {
    if (!this.src || !this.anIn || !this.fx) return;
    try { this.src.disconnect(this.anIn); } catch { /* not connected */ }
    try { this.fx.output.disconnect(this.anIn); } catch { /* not connected */ }
    if (this.app.project.visual.analyzeDry) this.src.connect(this.anIn); else this.fx.output.connect(this.anIn);
  }
  /** Monitoring: files are heard through CloudSynth; for tab and mic only the added effects are output. */
  applyMonitor() {
    if (!this.fx) return;
    this.fx.dryEnabled = this.dryHere && this.monitor;
    this.fx.outEnabled = this.monitor || !this.dryHere;
  }
  setMonitor(on: boolean) { this.monitor = on; this.applyMonitor(); }

  async useFile(file: File) {
    this.stop(); const ctx = await this.ctx();
    const el = new Audio(); el.src = URL.createObjectURL(file); el.loop = true; el.crossOrigin = "anonymous";
    this.el = el; this.kind = "file"; this.label = file.name;
    this.attach(ctx.createMediaElementSource(el), true);
    // whole-file tempo analysis (a stable answer from the entire track), then the live tracker follows it
    file.arrayBuffer().then(b => ctx.decodeAudioData(b)).then(buf => {
      const chs = Array.from({ length: Math.min(2, buf.numberOfChannels) }, (_, c) => buf.getChannelData(c));
      const r = analyzeBuffer(chs, buf.sampleRate);
      if (r.bpm && this.app.tempo && this.kind === "file") { this.app.tempo.seed(r.bpm, r.confidence); this.app.emit("tempo"); }
    }).catch(() => { /* live tracking still works */ });
    await el.play();
  }
  async useMic() {
    this.stop(); const ctx = await this.ctx();
    this.stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false } });
    this.kind = "mic"; this.label = this.stream.getAudioTracks()[0]?.label || "Microphone";
    this.attach(ctx.createMediaStreamSource(this.stream), false);
  }
  /** Throws with a readable message when the user shared something without audio. */
  async useTab() {
    this.stop(); const ctx = await this.ctx();
    const stream = await navigator.mediaDevices.getDisplayMedia({ video: true, audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false } as MediaTrackConstraints, ...({ systemAudio: "include", selfBrowserSurface: "exclude" } as object) } as DisplayMediaStreamOptions);
    if (!stream.getAudioTracks().length) { stream.getTracks().forEach(t => t.stop()); throw new Error("Nothing was shared with audio. Pick a tab and tick 'Share tab audio' (or 'Share system audio' for the whole screen)."); }
    stream.getVideoTracks().forEach(t => { t.enabled = false; });
    this.stream = stream; this.kind = "tab"; this.label = stream.getAudioTracks()[0].label || "Shared audio";
    stream.getAudioTracks()[0].addEventListener("ended", () => this.stop());
    this.attach(ctx.createMediaStreamSource(stream), false);
  }
  stop() {
    for (const n of this.nodes) try { n.disconnect(); } catch { /* already */ }
    if (this.onset) this.onset.port.onmessage = null;
    this.nodes = []; this.src = null; this.anIn = null; this.onset = null;
    this.fx?.dispose(); this.fx = null; this.app.skyFx = null; this.app.tempo = null;
    this.stream?.getTracks().forEach(t => t.stop()); this.stream = null;
    if (this.el) { this.el.pause(); URL.revokeObjectURL(this.el.src); this.el = null; }
    this.kind = "internal"; this.label = "";
    this.app.extAnalyzer = null; this.app.visualSource = "internal";
    this.app.emit("source");
  }
}
