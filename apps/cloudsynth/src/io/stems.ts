// Stems into the project: separated or imported parts (and the original, muted, for A/B) become tracks
// that play in sync with the transport. Their audio is kept in this browser (IndexedDB), never sent.
// Also the tab recorder: a shared tab's audio captured as PCM, so Stop can hand it straight to the
// separator with no file in between.
import type { App } from "../app.ts";
import { uid, stemInstrument } from "../state/project.ts";
import { saveAsset } from "./persistence.ts";
import { encodeWav } from "./wav.ts";
import type { StemResult } from "../audio/sep/separator.ts";

const LABEL: Record<string, string> = { vocals: "Vocals", drums: "Drums", bass: "Bass", other: "Other", original: "Original (reference)" };

export async function addStemTracks(app: App, stems: StemResult[], o: { source: string; by: string; original?: { chs: Float32Array[]; rate: number } | null }) {
  const all = [...stems.map(s => ({ ...s, reference: false })), ...(o.original ? [{ part: "original", chs: o.original.chs, rate: o.original.rate, reference: true }] : [])];
  const made: { id: string; name: string; part: string; dur: number; rate: number; ch: number; reference: boolean }[] = [];
  for (const s of all) {
    const id = uid("smp"), name = `${o.source.replace(/\.[^.]+$/, "")} · ${LABEL[s.part] ?? s.part}`;
    const wav = encodeWav(s.chs, s.rate, 16);
    await saveAsset(id, `${name}.wav`, wav.buffer as ArrayBuffer, "audio/wav");
    app.samples.set(id, { chs: s.chs, rate: s.rate });
    made.push({ id, name, part: s.part, dur: s.chs[0].length / s.rate, rate: s.rate, ch: s.chs.length, reference: s.reference });
  }
  const ids: string[] = [];
  app.store.update(`Add ${stems.length} stem${stems.length === 1 ? "" : "s"}`, p => {
    for (const m of made) {
      p.samples.push({ id: m.id, name: `${m.name}.wav`, duration: m.dur, sampleRate: m.rate, channels: m.ch });
      const ins = stemInstrument(p.view.sky, LABEL[m.part] ?? m.part, { part: m.part, source: o.source, by: o.by, reference: m.reference || undefined }, m.id, p.instruments.length);
      p.instruments.push(ins); ids.push(ins.id);
    }
  });
  app.syncSamples();
  return ids;
}

/** Concatenate recorded blocks. */
export function joinBlocks(blocks: Float32Array[], n: number) { const out = new Float32Array(n); let o = 0; for (const b of blocks) { out.set(b, o); o += b.length; } return out; }

/** Records a shared tab (or the whole screen with system audio) into memory. Nothing is uploaded. */
export class TabRecorder {
  private node: AudioWorkletNode | null = null; private src: MediaStreamAudioSourceNode | null = null; private stream: MediaStream | null = null;
  private L: Float32Array[] = []; private R: Float32Array[] = []; frames = 0; rate = 48000; peak = 0; label = "";
  /** max length kept (the separator works in memory): 15 minutes */
  static MAX_SECONDS = 900;
  onEnded: (() => void) | null = null;
  get recording() { return !!this.node; }
  get seconds() { return this.frames / this.rate; }
  async start(app: App) {
    if (!app.ctx) await app.startSound();
    const ctx = app.ctx!; this.rate = ctx.sampleRate;
    const md = navigator.mediaDevices as MediaDevices & { getDisplayMedia?: MediaDevices["getDisplayMedia"] };
    if (!md?.getDisplayMedia) throw new Error("This browser cannot capture tab audio. Use an audio file instead.");
    const stream = await md.getDisplayMedia({ video: true, audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false } as MediaTrackConstraints, ...({ systemAudio: "include", selfBrowserSurface: "exclude" } as object) } as DisplayMediaStreamOptions);
    if (!stream.getAudioTracks().length) { stream.getTracks().forEach(t => t.stop()); throw new Error("Nothing was shared with audio. Pick a tab and tick 'Share tab audio' (or 'Share system audio' for the whole screen)."); }
    stream.getVideoTracks().forEach(t => { t.enabled = false; });
    this.stream = stream; this.label = stream.getAudioTracks()[0].label || "Shared tab";
    this.L = []; this.R = []; this.frames = 0; this.peak = 0;
    this.src = ctx.createMediaStreamSource(stream);
    // not connected to the output: the tab is already audible where it plays
    this.node = new AudioWorkletNode(ctx, "cs-record", { numberOfInputs: 1, numberOfOutputs: 0, channelCount: 2, channelCountMode: "explicit" });
    this.node.port.onmessage = m => {
      if (!m.data.l) return;
      const l = m.data.l as Float32Array, r = m.data.r as Float32Array;
      if (this.seconds >= TabRecorder.MAX_SECONDS) return;
      this.L.push(l); this.R.push(r); this.frames += l.length;
      for (let i = 0; i < l.length; i += 16) { const a = Math.max(Math.abs(l[i]), Math.abs(r[i])); if (a > this.peak) this.peak = a; }
    };
    this.src.connect(this.node);
    stream.getAudioTracks()[0].addEventListener("ended", () => { if (this.recording) this.onEnded?.(); });
  }
  /** stop sharing; the recording as stereo PCM at the context's rate */
  async stop(): Promise<{ chs: Float32Array[]; rate: number; label: string }> {
    const node = this.node;
    if (node) await new Promise<void>(res => { const t = setTimeout(res, 500); const prev = node.port.onmessage; node.port.onmessage = m => { prev?.call(node.port, m); if (m.data.done) { clearTimeout(t); res(); } }; node.port.postMessage({ flush: true }); });
    try { this.src?.disconnect(); node?.disconnect(); } catch { /* gone */ }
    this.stream?.getTracks().forEach(t => t.stop());
    this.node = null; this.src = null; this.stream = null;
    const chs = [joinBlocks(this.L, this.frames), joinBlocks(this.R, this.frames)]; this.L = []; this.R = [];
    return { chs, rate: this.rate, label: this.label };
  }
}
