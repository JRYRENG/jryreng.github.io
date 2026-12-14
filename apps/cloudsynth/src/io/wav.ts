// WAV (RIFF PCM) encoder and a tiny decoder for tests. 16- or 24-bit integer, or 32-bit float.
export function encodeWav(channels: Float32Array[], sampleRate: number, bits: 16 | 24 | 32 = 24): Uint8Array {
  const nc = channels.length, n = channels[0]?.length ?? 0, bps = bits / 8, float = bits === 32;
  const dataLen = n * nc * bps, buf = new ArrayBuffer(44 + dataLen), v = new DataView(buf);
  const w = (o: number, s: string) => { for (let i = 0; i < s.length; i++) v.setUint8(o + i, s.charCodeAt(i)); };
  w(0, "RIFF"); v.setUint32(4, 36 + dataLen, true); w(8, "WAVE"); w(12, "fmt "); v.setUint32(16, 16, true);
  v.setUint16(20, float ? 3 : 1, true); v.setUint16(22, nc, true); v.setUint32(24, sampleRate, true);
  v.setUint32(28, sampleRate * nc * bps, true); v.setUint16(32, nc * bps, true); v.setUint16(34, bits, true);
  w(36, "data"); v.setUint32(40, dataLen, true);
  let o = 44;
  for (let i = 0; i < n; i++) for (let c = 0; c < nc; c++) {
    const x = Math.max(-1, Math.min(1, channels[c][i] || 0));
    if (float) v.setFloat32(o, x, true);
    else if (bits === 16) v.setInt16(o, Math.round(x < 0 ? x * 32768 : x * 32767), true);
    else { const s = Math.round(x < 0 ? x * 8388608 : x * 8388607); v.setUint8(o, s & 255); v.setUint8(o + 1, (s >> 8) & 255); v.setUint8(o + 2, (s >> 16) & 255); }
    o += bps;
  }
  return new Uint8Array(buf);
}

export function decodeWav(u: Uint8Array) {
  const v = new DataView(u.buffer, u.byteOffset, u.byteLength);
  const fmt = v.getUint16(20, true), nc = v.getUint16(22, true), rate = v.getUint32(24, true), bits = v.getUint16(34, true);
  let p = 12; while (p < u.length - 8 && String.fromCharCode(u[p], u[p + 1], u[p + 2], u[p + 3]) !== "data") p += 8 + v.getUint32(p + 4, true);
  const len = v.getUint32(p + 4, true), bps = bits / 8, n = len / bps / nc, chs = Array.from({ length: nc }, () => new Float32Array(n));
  let o = p + 8;
  for (let i = 0; i < n; i++) for (let c = 0; c < nc; c++) {
    let x: number;
    if (fmt === 3) x = v.getFloat32(o, true); else if (bits === 16) x = v.getInt16(o, true) / 32768; else { const s = (v.getUint8(o) | (v.getUint8(o + 1) << 8) | (v.getInt8(o + 2) << 16)); x = s / 8388608; }
    chs[c][i] = x; o += bps;
  }
  return { sampleRate: rate, channels: chs };
}
