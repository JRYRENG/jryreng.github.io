// Audio input lifecycle for Audio Morphogenesis: a local file, the microphone, or a browser tab / system audio chosen by the
// person. Everything is created from a user gesture and processed locally; nothing is uploaded or stored. Screen video from
// tab capture is never drawn or kept (the video track only stays alive because some browsers end capture without it).

export type SourceKind = "file" | "mic" | "tab";
export interface Chunk { t: number; d: Float32Array }   // t: AudioContext time of the first sample

const TAP = `class Tap extends AudioWorkletProcessor {
  constructor() { super(); this.b = new Float32Array(1024); this.n = 0; this.t = 0; }
  process(inputs) {
    const ch = inputs[0];
    if (ch && ch.length) {
      const a = ch[0], c = ch[1];
      if (this.n === 0) this.t = currentTime;
      for (let i = 0; i < a.length; i++) { this.b[this.n++] = c ? (a[i] + c[i]) * 0.5 : a[i]; if (this.n === 1024) { this.port.postMessage({ t: this.t, d: this.b.slice() }); this.n = 0; this.t = currentTime + (i + 1) / sampleRate; } }
    }
    return true;
  }
}
registerProcessor("jry-tap", Tap);`;

export const support = () => ({
  file: typeof AudioContext !== "undefined",
  mic: !!navigator.mediaDevices?.getUserMedia,
  // desktop browsers only; availability of tab or system audio still depends on the browser and the OS
  tab: !!navigator.mediaDevices?.getDisplayMedia && !/Android|iPhone|iPad|iPod/i.test(navigator.userAgent),
  worklet: typeof AudioWorkletNode !== "undefined",
});

export class AudioInput {
  kind: SourceKind | null = null;
  status = "Off";
  capturing = false;                      // true while a microphone or tab capture is live (shown as an indicator)
  el: HTMLAudioElement | null = null;     // file transport (seek, pause, loop are the element's own)
  fileName = "";
  private ctx: AudioContext | null = null;
  private stream: MediaStream | null = null;
  private nodes: AudioNode[] = [];
  private tap: AudioWorkletNode | null = null;
  private loaded = false;                 // worklet module registered in this context (it can only be registered once)
  private monitor: GainNode | null = null;
  private recDest: MediaStreamAudioDestinationNode | null = null;
  private url = "";
  onChunk: (c: Chunk) => void = () => {};
  onStatus: (s: string) => void = () => {};
  onReset: () => void = () => {};          // seek, loop or source change: the feature history must restart

  private set(s: string) { this.status = s; this.onStatus(s); }

  private async graph(src: AudioNode) {
    const ctx = this.ctx!;
    if (!this.tap) {
      if (!this.loaded) { const url = URL.createObjectURL(new Blob([TAP], { type: "text/javascript" })); try { await ctx.audioWorklet.addModule(url); this.loaded = true; } finally { URL.revokeObjectURL(url); } }
      this.tap = new AudioWorkletNode(ctx, "jry-tap", { numberOfOutputs: 1 });
      this.tap.port.onmessage = e => this.onChunk(e.data as Chunk);
      const sink = ctx.createGain(); sink.gain.value = 0;   // the tap must be pulled by the graph; it outputs silence
      this.tap.connect(sink).connect(ctx.destination); this.nodes.push(sink);
    }
    src.connect(this.tap); this.nodes.push(src);
  }

  private async context() {
    if (!support().worklet) throw new Error("This browser has no AudioWorklet: audio analysis is unavailable");
    if (!this.ctx || this.ctx.state === "closed") { this.ctx = new AudioContext({ latencyHint: "interactive" }); this.tap = null; this.loaded = false; }
    if (this.ctx.state === "suspended") await this.ctx.resume();
    return this.ctx;
  }

  /** Local file: played through an <audio> element so seek, pause and loop work; the monitor gain is separate from analysis. */
  async useFile(file: File, volume = 0.8) {
    if (file.size > 300e6) throw new Error("That file is larger than 300 MB");
    await this.stop();
    const ctx = await this.context();
    this.url = URL.createObjectURL(file); this.fileName = file.name;
    const el = new Audio(); el.src = this.url; el.loop = false; el.preload = "auto";
    try { await new Promise<void>((res, rej) => { el.oncanplay = () => res(); el.onerror = () => rej(new Error("This browser cannot decode that file")); }); }
    catch (e) { URL.revokeObjectURL(this.url); this.url = ""; throw e; }
    const src = ctx.createMediaElementSource(el);
    this.monitor = ctx.createGain(); this.monitor.gain.value = volume;
    src.connect(this.monitor).connect(ctx.destination); this.nodes.push(this.monitor);
    await this.graph(src);
    for (const ev of ["seeking", "ended"] as const) el.addEventListener(ev, () => this.onReset());
    el.addEventListener("play", () => this.set(`Playing ${file.name}`)); el.addEventListener("pause", () => this.set(`Paused · ${file.name}`));
    this.el = el; this.kind = "file"; this.set(`Ready · ${file.name}`);
    await el.play().catch(() => this.set(`Ready · ${file.name} (press play)`));
  }

  /** One click: listens to what the computer is playing (Spotify app or tab, anything) without a share picker. Uses a system-audio
   *  loopback input when one is installed (Stereo Mix, BlackHole, VB-Cable, a PulseAudio monitor…); otherwise the microphone hears
   *  the speakers. A page cannot read another tab's audio directly: that always needs the browser's share dialog. */
  async detect() {
    await this.useMic();   // permission first: device labels are only visible after it
    const devs = await navigator.mediaDevices.enumerateDevices().catch(() => [] as MediaDeviceInfo[]), loop = pickLoopback(devs);
    if (loop) { await this.useMic(loop.deviceId); this.set(`Listening · system audio (${loop.label})`); }
    else this.set("Listening · microphone (no system-audio input found: the mic hears your speakers; turn them up or install a loopback input such as Stereo Mix or BlackHole)");
  }

  /** Microphone with the browser's processing off (so music is not treated as speech). Never routed to the speakers: no feedback. */
  async useMic(deviceId?: string) {
    await this.stop();
    this.set("Asking for microphone permission…");
    let s: MediaStream;
    try { s = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false, ...(deviceId ? { deviceId: { exact: deviceId } } : {}) } }); }
    catch (e) { this.set("Microphone not available"); throw new Error((e as DOMException).name === "NotAllowedError" ? "Microphone permission was denied" : `Microphone unavailable: ${(e as Error).message}`); }
    const ctx = await this.context();
    this.stream = s; await this.graph(ctx.createMediaStreamSource(s));
    this.watch(s, "Microphone"); this.kind = "mic"; this.capturing = true; this.set("Listening · microphone");
  }

  /** Browser tab or system audio via screen capture. The person chooses the source and must allow audio; video is not used. */
  async useTab() {
    await this.stop();
    this.set("Choose a tab or screen and turn on its audio…");
    let s: MediaStream;
    try { s = await navigator.mediaDevices.getDisplayMedia({ video: true, audio: true, systemAudio: "include" } as DisplayMediaStreamOptions); }
    catch (e) { this.set("Capture cancelled"); throw new Error((e as DOMException).name === "NotAllowedError" ? "Capture was cancelled or denied" : `Capture unavailable: ${(e as Error).message}`); }
    if (!s.getAudioTracks().length) { s.getTracks().forEach(t => t.stop()); this.set("No audio in that capture"); throw new Error("That capture has no audio track. Share a browser tab with “Share tab audio” on, or a screen with system audio where your browser supports it."); }
    const ctx = await this.context();
    this.stream = s; await this.graph(ctx.createMediaStreamSource(new MediaStream(s.getAudioTracks())));
    this.watch(s, "Tab audio"); this.kind = "tab"; this.capturing = true; this.set(`Listening · ${s.getAudioTracks()[0].label || "shared audio"}`);
  }

  private watch(s: MediaStream, label: string) {
    for (const t of s.getTracks()) t.addEventListener("ended", () => { if (this.stream === s) { this.stop(); this.set(`${label} ended`); } });
  }

  /** A copy of the analysed audio for recording, only when the person opts in. For files it is tapped before the monitor gain. */
  recordTrack(): MediaStreamTrack | null {
    if (!this.ctx || !this.kind) return null;
    if (this.kind === "file") {
      if (!this.recDest) { this.recDest = this.ctx.createMediaStreamDestination(); (this.nodes.find(n => n instanceof MediaElementAudioSourceNode) as AudioNode | undefined)?.connect(this.recDest); }
      return this.recDest.stream.getAudioTracks()[0]?.clone() ?? null;
    }
    return this.stream?.getAudioTracks()[0]?.clone() ?? null;
  }
  setVolume(v: number) { if (this.monitor) this.monitor.gain.value = v; }

  /** Stops every track, disconnects every node, releases the file. The context is kept for reuse until `close`. */
  async stop() {
    this.stream?.getTracks().forEach(t => t.stop()); this.stream = null;
    if (this.el) { this.el.pause(); this.el.removeAttribute("src"); this.el.load(); this.el = null; }
    for (const n of this.nodes) { try { n.disconnect(); } catch { /* already disconnected */ } }
    this.nodes = []; this.monitor = null; this.recDest = null;
    if (this.tap) { try { this.tap.disconnect(); } catch { /* */ } this.tap.port.onmessage = null; this.tap = null; }
    if (this.url) { URL.revokeObjectURL(this.url); this.url = ""; }
    this.kind = null; this.capturing = false; this.fileName = ""; this.onReset(); this.set("Off");
  }
  /** Leaving the Living Canvas: everything above, and the audio context itself. */
  async close() { await this.stop(); if (this.ctx && this.ctx.state !== "closed") await this.ctx.close(); this.ctx = null; }
  /** Live tracks still held (tests check this reaches 0 after stop). */
  liveTracks() { return this.stream?.getTracks().filter(t => t.readyState === "live").length ?? 0; }
}

/** A system-audio loopback input among the devices, by its usual names (labels are only filled in after mic permission). */
export function pickLoopback(devs: { kind: string; label: string; deviceId: string }[]) {
  return devs.find(d => d.kind === "audioinput" && /stereo mix|what u hear|wave out|loopback|blackhole|soundflower|vb-?audio|cable output|voicemeeter|monitor of|\.monitor\b/i.test(d.label)) ?? null;
}
