// Offline rendering from a local audio file: decode once, precompute timestamped features, then run the simulation in fixed
// ticks and sample frames at the chosen fps, independent of how fast this machine renders. Video and the original audio are
// encoded with WebCodecs and muxed into WebM where the browser supports it; otherwise an image sequence plus the original
// audio file is saved and labelled as such. Nothing is uploaded.
import { analyseBuffer } from "./features.ts";
import type { Experimental } from "./index.ts";
import type { FrameData } from "../render/renderer.ts";
import { zipStore, pixelsToPNG, download } from "../media.ts";

export interface OfflineHost {
  exp: Experimental;
  rate: () => number;                                  // simulation ticks per second of video (the Living Canvas tempo)
  advance: (ticks: number, now: number) => Promise<FrameData>;   // step exactly `ticks` and return the resulting frame (now: render clock, ms)
  render: (w: number, h: number, now: number) => Uint8Array;     // RGBA top-down, controls never included
  maxSize: number;
}
export interface OfflineOpts { res: 720 | 1080 | 2160; fps: number; maxSec: number; markers: boolean }

async function videoConfig(w: number, h: number, fps: number) {
  if (typeof VideoEncoder === "undefined") return null;
  for (const [codec, mux] of [["vp09.00.40.08", "V_VP9"], ["vp8", "V_VP8"]] as const) {
    const cfg: VideoEncoderConfig = { codec, width: w, height: h, framerate: fps, bitrate: Math.round(w * h * fps * 0.12), latencyMode: "quality" };
    try { if ((await VideoEncoder.isConfigSupported(cfg)).supported) return { cfg, mux }; } catch { /* try the next */ }
  }
  return null;
}
async function audioConfig(sr: number, ch: number) {
  if (typeof AudioEncoder === "undefined") return null;
  const cfg: AudioEncoderConfig = { codec: "opus", sampleRate: sr, numberOfChannels: ch, bitrate: 160_000 };
  try { return (await AudioEncoder.isConfigSupported(cfg)).supported ? cfg : null; } catch { return null; }
}

export async function renderOffline(file: File, o: OfflineOpts, host: OfflineHost, status: (s: string) => void, cancelled: () => boolean) {
  if (file.size > 300e6) throw new Error("That file is larger than 300 MB");
  const H = o.res, W = Math.round((H * 16) / 9);
  if (Math.max(W, H) > host.maxSize) throw new Error(`This device can render at most ${host.maxSize}px; choose a smaller resolution`);
  status("Decoding audio…");
  const SR = 48000, raw = await file.arrayBuffer();
  let buf: AudioBuffer;
  try { buf = await new OfflineAudioContext(2, 1, SR).decodeAudioData(raw.slice(0)); } catch { throw new Error("This browser cannot decode that audio file"); }
  const dur = Math.min(buf.duration, o.maxSec), N = Math.floor(dur * SR), chs = Math.min(2, buf.numberOfChannels);
  const mono = new Float32Array(N); for (let c = 0; c < chs; c++) { const d = buf.getChannelData(c); for (let i = 0; i < N; i++) mono[i] += d[i] / chs; }
  status("Analysing (timestamped features)…");
  const an = analyseBuffer(mono, SR);
  const frames = Math.floor(dur * o.fps), vc = await videoConfig(W, H, o.fps), ac = vc ? await audioConfig(SR, chs) : null;
  const x = host.exp, was = { audio: x.s.audioOn };
  x.s.audioOn = true; x.offline = true; x.input.el?.pause(); x.resetCueClock(); x.restartClock(); x.apply();
  let muxer: any = null, venc: VideoEncoder | null = null, aenc: AudioEncoder | null = null, err: Error | null = null;
  const pngs: { name: string; data: Uint8Array }[] = [], timeline: { frame: number; t: number; tick: number; events: number[] }[] = [];
  try {
    if (vc) {
      const { Muxer, ArrayBufferTarget } = await import("webm-muxer");
      muxer = new Muxer({ target: new ArrayBufferTarget(), video: { codec: vc.mux, width: W, height: H, frameRate: o.fps }, audio: ac ? { codec: "A_OPUS", sampleRate: SR, numberOfChannels: chs } : undefined, firstTimestampBehavior: "offset" });
      venc = new VideoEncoder({ output: (c, m) => muxer.addVideoChunk(c, m), error: e => (err = e as Error) }); venc.configure(vc.cfg);
      if (ac) {
        aenc = new AudioEncoder({ output: (c, m) => muxer.addAudioChunk(c, m), error: e => (err = e as Error) }); aenc.configure(ac);
        for (let i = 0; i < N; i += 4800) {   // the original samples, timestamped from 0: sync is by construction, checked with markers
          const n = Math.min(4800, N - i), data = new Float32Array(n * chs);
          for (let c = 0; c < chs; c++) data.set(buf.getChannelData(c).subarray(i, i + n), c * n);
          const ad = new AudioData({ format: "f32-planar", sampleRate: SR, numberOfFrames: n, numberOfChannels: chs, timestamp: Math.round((i / SR) * 1e6), data });
          aenc.encode(ad); ad.close();
        }
      }
    }
    let fi = 0, ei = 0, carry = 0, tick0 = -1;
    for (let k = 0; k < frames; k++) {
      if (cancelled()) throw new Error("Cancelled");
      if (err) throw err;
      const t = (k + 1) / o.fps, evs: number[] = [];
      while (fi < an.frames.length && an.frames[fi].t <= t) {
        const f = an.frames[fi++], ev = []; while (ei < an.events.length && an.events[ei].t <= f.t) { ev.push(an.events[ei]); evs.push(an.events[ei++].t); }
        x.feed(f, ev);
      }
      x.offlineCues(t);
      x.tick(t * 1000, true);
      carry += host.rate() / o.fps; const n = Math.floor(carry); carry -= n;
      const fr = await host.advance(n, t * 1000);
      if (tick0 < 0) tick0 = fr.tick - n;
      const px = host.render(W, H, t * 1000);
      if (o.markers && evs.length) for (let y = H - 44; y < H - 12; y++) for (let xx = 12; xx < 44; xx++) { const p = (y * W + xx) * 4; px[p] = px[p + 1] = px[p + 2] = px[p + 3] = 255; }
      timeline.push({ frame: k, t: k / o.fps, tick: fr.tick - tick0, events: evs });
      if (venc) {
        const vf = new VideoFrame(px, { format: "RGBA", codedWidth: W, codedHeight: H, timestamp: Math.round((k / o.fps) * 1e6), duration: Math.round(1e6 / o.fps) });
        venc.encode(vf, { keyFrame: k % (o.fps * 2) === 0 }); vf.close();
        while (venc.encodeQueueSize > 4) await new Promise(r => setTimeout(r, 1));
      } else pngs.push({ name: `frame-${String(k).padStart(5, "0")}.png`, data: new Uint8Array(await (await pixelsToPNG(px, W, H)).arrayBuffer()) });
      if (k % 5 === 0) status(`Rendering frame ${k + 1}/${frames} · ${(t).toFixed(1)} s of ${dur.toFixed(1)} s${venc ? "" : " (image sequence)"}`);
    }
    const meta = { format: "jryreng-slime-offline", version: 1, fps: o.fps, width: W, height: H, audio: file.name, durationSeconds: dur, ticksPerSecond: host.rate(), onsets: an.events.map(e => +e.t.toFixed(4)), frames: timeline };
    if (venc && muxer) {
      await venc.flush(); if (aenc) await aenc.flush(); if (err) throw err;
      muxer.finalize();
      const blob = new Blob([muxer.target.buffer], { type: "video/webm" });
      download(blob, `slime-offline-${W}x${H}-${o.fps}fps.webm`);
      (window as any).__lastOffline = { ...meta, frames: timeline.length, bytes: blob.size, container: "webm", audio: !!aenc };
      status(`Saved WebM ${W}×${H} @ ${o.fps} fps, ${dur.toFixed(1)} s${aenc ? " with the original audio" : " (this browser cannot encode Opus audio: video only)"}.`);
    } else {
      const z = zipStore([...pngs, { name: "timeline.json", data: new TextEncoder().encode(JSON.stringify(meta)) }, { name: `audio-${file.name.replace(/[^\w.-]+/g, "_")}`, data: new Uint8Array(raw) }]);
      download(z, `slime-offline-frames-${W}x${H}.zip`);
      (window as any).__lastOffline = { ...meta, frames: timeline.length, bytes: z.size, container: "zip" };
      status(`This browser cannot encode video: saved ${pngs.length} PNG frames, the original audio and a timeline (image sequence + audio, mux them with any editor).`);
    }
  } finally {
    try { venc?.close(); } catch { /* closed */ } try { aenc?.close(); } catch { /* closed */ }
    x.offline = false; x.s.audioOn = was.audio; x.restartClock(); x.apply();
  }
}
