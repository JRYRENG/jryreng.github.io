// Exports: PNG stills, live recording and timelapse via MediaRecorder where supported, PNG-sequence zip otherwise.

export function download(blob: Blob, name: string) {
  const a = document.createElement("a"); a.href = URL.createObjectURL(blob); a.download = name; a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 4000);
}
export function pixelsToPNG(px: Uint8Array, w: number, h: number): Promise<Blob> {
  const c = document.createElement("canvas"); c.width = w; c.height = h;
  c.getContext("2d")!.putImageData(new ImageData(new Uint8ClampedArray(px.buffer as ArrayBuffer, px.byteOffset, px.byteLength), w, h), 0, 0);
  return new Promise((res, rej) => c.toBlob(b => (b ? res(b) : rej(new Error("PNG encoding failed"))), "image/png"));
}

export const RESOLUTIONS = { "1080p": 1080, "1440p": 1440, "4K": 2160 } as const;
export const ASPECTS = { "16:9": [16, 9], "9:16": [9, 16], "1:1": [1, 1], "4:5": [4, 5] } as const;
/** Export pixel size: the short side is the named resolution (4K landscape = 3840×2160, portrait = 2160×3840). */
export function exportSize(res: keyof typeof RESOLUTIONS, aspect: keyof typeof ASPECTS) {
  const s = RESOLUTIONS[res], [a, b] = ASPECTS[aspect];
  return a >= b ? { w: Math.round((s * a) / b), h: s } : { w: s, h: Math.round((s * b) / a) };
}

export function recorderType(audio = false) {
  if (typeof MediaRecorder === "undefined") return null;
  const types = audio ? ["video/webm;codecs=vp9,opus", "video/webm;codecs=vp8,opus", "video/mp4;codecs=avc1,mp4a.40.2", "video/webm", "video/mp4"] : ["video/mp4;codecs=avc1", "video/webm;codecs=vp9", "video/webm;codecs=vp8", "video/webm", "video/mp4"];
  return types.find(t => MediaRecorder.isTypeSupported(t)) ?? null;
}

/** Records a canvas stream. Stops at maxSeconds or maxBytes, or when cancel() is called (cancel discards). */
export function record(stream: MediaStream, maxSeconds: number, maxBytes: number, onTick: (s: number, bytes: number) => void) {
  const type = recorderType(stream.getAudioTracks().length > 0);
  if (!type) throw new Error("Video recording is not supported in this browser");
  const rec = new MediaRecorder(stream, { mimeType: type, videoBitsPerSecond: 8_000_000 }), chunks: Blob[] = [];
  let bytes = 0, cancelled = false; const t0 = performance.now();
  const timer = setInterval(() => { const s = (performance.now() - t0) / 1000; onTick(s, bytes); if (s >= maxSeconds && rec.state === "recording") rec.stop(); }, 250);
  rec.ondataavailable = e => { if (e.data.size) { chunks.push(e.data); bytes += e.data.size; if (bytes > maxBytes && rec.state === "recording") rec.stop(); } };
  const done = new Promise<Blob | null>(res => { rec.onstop = () => { clearInterval(timer); stream.getTracks().forEach(t => t.stop()); res(cancelled ? null : new Blob(chunks, { type: type.split(";")[0] })); }; });
  rec.start(500);
  return { done, type, stop: () => rec.state === "recording" && rec.stop(), cancel: () => { cancelled = true; if (rec.state === "recording") rec.stop(); } };
}

// ---- minimal store-only zip (no compression; PNGs are already compressed) ----
const CRC = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
export function crc32(d: Uint8Array) { let c = 0xffffffff; for (let i = 0; i < d.length; i++) c = CRC[(c ^ d[i]) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; }
export function zipStore(files: { name: string; data: Uint8Array }[]) {
  const parts: Uint8Array[] = [], central: Uint8Array[] = []; let off = 0;
  for (const f of files) {
    const name = new TextEncoder().encode(f.name), crc = crc32(f.data), h = new DataView(new ArrayBuffer(30));
    h.setUint32(0, 0x04034b50, true); h.setUint16(4, 20, true); h.setUint32(14, crc, true); h.setUint32(18, f.data.length, true); h.setUint32(22, f.data.length, true); h.setUint16(26, name.length, true);
    const c = new DataView(new ArrayBuffer(46));
    c.setUint32(0, 0x02014b50, true); c.setUint16(4, 20, true); c.setUint16(6, 20, true); c.setUint32(16, crc, true); c.setUint32(20, f.data.length, true); c.setUint32(24, f.data.length, true); c.setUint16(28, name.length, true); c.setUint32(42, off, true);
    parts.push(new Uint8Array(h.buffer), name, f.data); central.push(new Uint8Array(c.buffer), name);
    off += 30 + name.length + f.data.length;
  }
  const size = central.reduce((s, a) => s + a.length, 0), e = new DataView(new ArrayBuffer(22));
  e.setUint32(0, 0x06054b50, true); e.setUint16(8, files.length, true); e.setUint16(10, files.length, true); e.setUint32(12, size, true); e.setUint32(16, off, true);
  return new Blob([...parts, ...central, new Uint8Array(e.buffer)] as BlobPart[], { type: "application/zip" });
}
