// External audio for the Visualizer: an audio file, the microphone, or a browser tab / the system
// (screen-capture audio). Each source feeds its own analysers, never the instrument chain. Support is
// detected up front so the interface can offer only what works and explain the alternatives.
import type { App } from "../app.ts";
import { Analyzer } from "./analysis.ts";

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
  private monitor: GainNode | null = null;
  app: App;
  constructor(app: App) { this.app = app; }

  private async ctx() { if (!this.app.ctx) await this.app.startSound(); return this.app.ctx!; }
  private attach(src: AudioNode, monitor: boolean) {
    const ctx = src.context as AudioContext;
    const an = ctx.createAnalyser(); an.fftSize = 2048; an.smoothingTimeConstant = 0;
    const aL = ctx.createAnalyser(), aR = ctx.createAnalyser(); aL.fftSize = aR.fftSize = 1024;
    const sp = ctx.createChannelSplitter(2);
    src.connect(an); src.connect(sp); sp.connect(aL, 0); sp.connect(aR, 1);
    this.nodes.push(an, aL, aR, sp, src);
    if (monitor) { this.monitor = ctx.createGain(); this.monitor.gain.value = 0.9; src.connect(this.monitor).connect(ctx.destination); this.nodes.push(this.monitor); }
    this.app.extAnalyzer = new Analyzer(an, aL, aR);
    this.app.visualSource = "external";
  }
  setMonitor(on: boolean) { if (this.monitor) this.monitor.gain.value = on ? 0.9 : 0; }

  async useFile(file: File) {
    this.stop(); const ctx = await this.ctx();
    const el = new Audio(); el.src = URL.createObjectURL(file); el.loop = true; el.crossOrigin = "anonymous";
    this.el = el; this.kind = "file"; this.label = file.name;
    this.attach(ctx.createMediaElementSource(el), true);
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
    this.nodes = []; this.monitor = null;
    this.stream?.getTracks().forEach(t => t.stop()); this.stream = null;
    if (this.el) { this.el.pause(); URL.revokeObjectURL(this.el.src); this.el = null; }
    this.kind = "internal"; this.label = "";
    this.app.extAnalyzer = null; this.app.visualSource = "internal";
    this.app.emit("source");
  }
}
