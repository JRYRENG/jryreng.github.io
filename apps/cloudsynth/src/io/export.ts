// Recording and rendering. A capture records two things at once: the master output, sample for sample
// (the WAV mix is exactly what was heard), and the timestamped event stream sent to every instrument.
// Stems are a deterministic offline re-render of that event stream, one instrument at a time, through
// the same worklets in an OfflineAudioContext. Video uses MediaRecorder on the canvas plus the output.
import type { App } from "../app.ts";
import type { Project } from "../state/project.ts";
import { Graph, loadWorklets, type NodeEvent, type LoggedEvent, type MixEvent } from "../audio/engine.ts";
import { encodeWav } from "./wav.ts";
import { download } from "./persistence.ts";

export interface Take { log: LoggedEvent[]; start: number; end: number; project: Project; mix: Float32Array[] | null; sampleRate: number }
const safe = (s: string) => s.replace(/[^\w\- ]+/g, "").trim().replace(/\s+/g, "-").toLowerCase() || "cloudsynth";

export class Recorder {
  app: App; take: Take | null = null; recording = false; started = 0;
  private L: Float32Array[] = []; private R: Float32Array[] = [];
  constructor(app: App) { this.app = app; }

  start() {
    const g = this.app.graph; if (!g || !this.app.ctx) return false;
    this.L = []; this.R = [];
    g.onRecord = (l, r) => { this.L.push(...l); this.R.push(...r); };
    g.master.port.postMessage({ rec: true });
    this.app.startCapture(); this.recording = true; this.started = performance.now();
    return true;
  }
  async stop(): Promise<Take | null> {
    const g = this.app.graph; if (!g || !this.recording) return null;
    g.master.port.postMessage({ rec: false });
    await new Promise(r => setTimeout(r, 250)); // let the final chunk arrive
    g.onRecord = null; this.recording = false;
    const cap = this.app.stopCapture();
    const join = (parts: Float32Array[]) => { const n = parts.reduce((a, p) => a + p.length, 0), out = new Float32Array(n); let o = 0; for (const p of parts) { out.set(p, o); o += p.length; } return out; };
    this.take = { ...cap, mix: [join(this.L), join(this.R)], sampleRate: this.app.ctx!.sampleRate };
    this.L = []; this.R = [];
    return this.take;
  }
  seconds() { return this.recording ? (performance.now() - this.started) / 1000 : 0; }
}

export function downloadMix(take: Take, name: string) {
  if (!take.mix) return;
  download(`${safe(name)}-mix.wav`, encodeWav(take.mix, take.sampleRate, 24) as BlobPart, "audio/wav");
}

/** Re-render a captured take offline. `only` keeps one instrument id (or "weather" for sky percussion and weather); null renders the full mix. */
export async function renderTake(app: App, take: Take, only: string | null, tail = 3): Promise<AudioBuffer> {
  const fs = take.sampleRate, dur = Math.max(0.5, take.end - take.start + tail);
  const ctx = new OfflineAudioContext({ numberOfChannels: 2, length: Math.ceil(dur * fs), sampleRate: fs });
  await loadWorklets(ctx);
  const events = new Map<string, NodeEvent[]>(), mixes: { target: string; ev: MixEvent }[] = [];
  for (const { target, ev } of take.log) {
    const t = Math.max(0, ev.time - take.start);
    if (ev.t === "mix") { mixes.push({ target, ev: { ...ev, time: t } }); continue; }
    const list = events.get(target) ?? []; list.push({ ...ev, time: t } as NodeEvent); events.set(target, list);
  }
  for (const l of events.values()) l.sort((a, b) => a.time - b.time);
  const g = new Graph(ctx, take.project, { events, samples: app.samples });
  const sky = take.project.skies.find(s => s.id === take.project.view.sky) ?? take.project.skies[0];
  g.setFog(sky.weather.fog); g.setTempo(take.project.music.tempo, 0);
  for (const m of mixes) {
    if (only && m.target !== only) continue;
    g.setMix(m.target, m.ev, m.ev.time, false);
  }
  if (only) {
    for (const [id, ch] of g.channels) if (id !== only) ch.gain.gain.value = 0;
    if (only !== "weather") g.weatherGain.gain.value = 0;
    else for (const ch of g.channels.values()) ch.gain.gain.value = 0;
  }
  return ctx.startRendering();
}

export async function downloadStems(app: App, take: Take, onProgress: (msg: string) => void) {
  const P = take.project, list = [...P.instruments.map(i => ({ id: i.id, name: i.name })), { id: "weather", name: "sky-percussion-and-weather" }];
  for (const [k, s] of list.entries()) {
    onProgress(`Rendering ${s.name} (${k + 1}/${list.length})…`);
    const buf = await renderTake(app, take, s.id);
    download(`${safe(P.name)}-${String(k + 1).padStart(2, "0")}-${safe(s.name)}.wav`, encodeWav([buf.getChannelData(0), buf.getChannelData(1)], buf.sampleRate, 24) as BlobPart, "audio/wav");
    await new Promise(r => setTimeout(r, 300));
  }
  download(`${safe(P.name)}-stems.json`, JSON.stringify(metadata(P, take), null, 2), "application/json");
}

export function metadata(P: Project, take?: Take) {
  return {
    generator: "CloudSynth", project: P.name, version: P.version, exported: new Date().toISOString(),
    tempo: P.music.tempo, meter: P.music.meter, key: P.music.key, scale: P.music.scale, seed: P.music.seed,
    loop: P.music.loop.on ? { startBeat: P.music.loop.start, endBeat: P.music.loop.end } : null,
    duration: take ? take.end - take.start : undefined, sampleRate: take?.sampleRate,
    skies: P.skies.map(s => ({ name: s.name, seed: s.seed, timeOfDay: s.timeOfDay, weather: s.weather })),
    stems: [...P.instruments.map((i, k) => ({ file: `${String(k + 1).padStart(2, "0")}-${safe(i.name)}.wav`, instrument: i.name, role: i.role })), { file: `${String(P.instruments.length + 1).padStart(2, "0")}-sky-percussion-and-weather.wav`, instrument: "Sky percussion and weather", role: "percussion" }],
  };
}

export function snapshotPNG(app: App) {
  // render a fresh frame and read it back before the browser clears the drawing buffer
  const c = app.renderer.canvas;
  app.renderer.render(app.panes(), 1, 0);
  c.toBlob(b => { if (b) download(`${safe(app.project.name)}-${new Date().toISOString().slice(0, 19).replace(/[:T]/g, "-")}.png`, b, "image/png"); }, "image/png");
}

/** Real-time audio-visual recording of the canvas and the master output (WebM, or MP4 where only that is supported). */
export class VideoRecorder {
  app: App; rec: MediaRecorder | null = null; chunks: Blob[] = []; dest: MediaStreamAudioDestinationNode | null = null;
  constructor(app: App) { this.app = app; }
  static supported() { return typeof MediaRecorder !== "undefined" && "captureStream" in HTMLCanvasElement.prototype; }
  async start(fps = 30) {
    if (!this.app.soundOn) await this.app.startSound();
    const g = this.app.graph!, ctx = this.app.ctx!;
    this.dest = ctx.createMediaStreamDestination(); g.out.connect(this.dest);
    const stream = new MediaStream([...this.app.renderer.canvas.captureStream(fps).getVideoTracks(), ...this.dest.stream.getAudioTracks()]);
    const types = ["video/webm;codecs=vp9,opus", "video/webm;codecs=vp8,opus", "video/webm", "video/mp4"];
    const mimeType = types.find(t => MediaRecorder.isTypeSupported(t));
    this.rec = new MediaRecorder(stream, { mimeType, videoBitsPerSecond: 8_000_000, audioBitsPerSecond: 192_000 });
    this.chunks = []; this.rec.ondataavailable = e => { if (e.data.size) this.chunks.push(e.data); };
    this.rec.start(1000);
    return mimeType ?? "default";
  }
  stop() {
    return new Promise<void>(res => {
      if (!this.rec) return res();
      this.rec.onstop = () => {
        const type = this.rec!.mimeType || "video/webm", ext = type.includes("mp4") ? "mp4" : "webm";
        download(`${safe(this.app.project.name)}.${ext}`, new Blob(this.chunks, { type }), type);
        if (this.dest) this.app.graph?.out.disconnect(this.dest);
        this.rec = null; res();
      };
      this.rec.stop();
    });
  }
}
