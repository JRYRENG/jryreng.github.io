// Reading a TensorFlow checkpoint in the browser, without TensorFlow: the official Spleeter release is a
// .tar.gz holding model.index (a LevelDB-format table of BundleEntryProto records: dtype, shape, offset,
// size) and model.data-00000-of-00001 (the raw little-endian tensors). Pure code: no DOM, no network.

export interface Tensor { shape: number[]; data: Float32Array }

/** Files of an (already gunzipped) ustar archive. Only regular files are returned. */
export function untar(u: Uint8Array): Map<string, Uint8Array> {
  const out = new Map<string, Uint8Array>(); let p = 0, longName = "";
  const str = (a: number, n: number) => { let s = ""; for (let i = a; i < a + n && u[i]; i++) s += String.fromCharCode(u[i]); return s; };
  while (p + 512 <= u.length) {
    if (u[p] === 0) break; // two zero blocks end the archive
    let name = str(p, 100); const size = parseInt(str(p + 124, 12).trim() || "0", 8), type = String.fromCharCode(u[p + 156] || 48);
    const prefix = str(p + 345, 155); if (prefix && str(p + 257, 5) === "ustar") name = `${prefix}/${name}`;
    const body = u.subarray(p + 512, p + 512 + size);
    if (type === "L") longName = str(p + 512, size);
    else if (type === "x" || type === "g") { const m = /\d+ path=([^\n]*)\n/.exec(new TextDecoder().decode(body)); if (m) longName = m[1]; }
    else { if (type === "0" || type === "\0") out.set(longName || name, body); longName = ""; }
    p += 512 + Math.ceil(size / 512) * 512;
  }
  return out;
}

function varint(b: Uint8Array, p: number): [number, number] {
  let r = 0, mul = 1, c: number;
  do { c = b[p++]; r += (c & 127) * mul; mul *= 128; } while (c & 128);
  return [r, p];
}

/** Snappy block decompression (LevelDB tables may store blocks compressed). */
export function unsnappy(src: Uint8Array): Uint8Array {
  let [len, p] = varint(src, 0); const out = new Uint8Array(len); let o = 0;
  while (p < src.length) {
    const tag = src[p++], t = tag & 3;
    if (t === 0) {
      let n = tag >> 2;
      if (n >= 60) { const k = n - 59; n = 0; for (let i = 0; i < k; i++) n |= src[p++] << (8 * i); }
      n += 1; out.set(src.subarray(p, p + n), o); p += n; o += n;
    } else {
      let n: number, off: number;
      if (t === 1) { n = ((tag >> 2) & 7) + 4; off = ((tag >> 5) << 8) | src[p++]; }
      else if (t === 2) { n = (tag >> 2) + 1; off = src[p] | (src[p + 1] << 8); p += 2; }
      else { n = (tag >> 2) + 1; off = (src[p] | (src[p + 1] << 8) | (src[p + 2] << 16) | (src[p + 3] << 24)) >>> 0; p += 4; }
      for (let i = 0; i < n; i++, o++) out[o] = out[o - off];
    }
  }
  if (o !== len) throw new Error("corrupt snappy block");
  return out;
}

/** One LevelDB table block: its key/value entries (prefix-compressed keys, restart array at the end). */
function blockEntries(u: Uint8Array, off: number, size: number): [string, Uint8Array][] {
  let b = u.subarray(off, off + size);
  const ctype = u[off + size];
  if (ctype === 1) b = unsnappy(b); else if (ctype !== 0) throw new Error(`unsupported table compression ${ctype}`);
  const nRestarts = new DataView(b.buffer, b.byteOffset, b.byteLength).getUint32(b.length - 4, true);
  const end = b.length - 4 - 4 * nRestarts, out: [string, Uint8Array][] = [];
  let p = 0, key = new Uint8Array(0);
  while (p < end) {
    let shared: number, ns: number, vl: number;
    [shared, p] = varint(b, p); [ns, p] = varint(b, p); [vl, p] = varint(b, p);
    const k = new Uint8Array(shared + ns); k.set(key.subarray(0, shared)); k.set(b.subarray(p, p + ns), shared); p += ns;
    key = k; out.push([new TextDecoder().decode(k), b.subarray(p, p + vl)]); p += vl;
  }
  return out;
}

interface Entry { dtype: number; shape: number[]; shard: number; offset: number; size: number }
function bundleEntry(v: Uint8Array): Entry {
  const e: Entry = { dtype: 0, shape: [], shard: 0, offset: 0, size: 0 }; let p = 0;
  while (p < v.length) {
    let tag: number; [tag, p] = varint(v, p); const f = tag >> 3, wt = tag & 7;
    if (wt === 0) { let x: number; [x, p] = varint(v, p); if (f === 1) e.dtype = x; else if (f === 3) e.shard = x; else if (f === 4) e.offset = x; else if (f === 5) e.size = x; }
    else if (wt === 2) {
      let n: number; [n, p] = varint(v, p); const sub = v.subarray(p, p + n); p += n;
      if (f === 2) { // TensorShapeProto { repeated Dim dim = 2 { int64 size = 1 } }
        let q = 0;
        while (q < sub.length) { let t: number; [t, q] = varint(sub, q); if ((t & 7) !== 2) { [, q] = varint(sub, q); continue; } let m: number; [m, q] = varint(sub, q); const d = sub.subarray(q, q + m); q += m; let r = 0, size = 0; while (r < d.length) { let tt: number; [tt, r] = varint(d, r); if ((tt & 7) === 0) { let x: number; [x, r] = varint(d, r); if (tt >> 3 === 1) size = x; } else if ((tt & 7) === 2) { let m2: number; [m2, r] = varint(d, r); r += m2; } else r += (tt & 7) === 5 ? 4 : 8; } e.shape.push(size); }
      }
    } else if (wt === 5) p += 4; else if (wt === 1) p += 8;
  }
  return e;
}

/** All float32 tensors of a single-shard checkpoint. */
export function readCheckpoint(index: Uint8Array, data: Uint8Array): Map<string, Tensor> {
  const dv = new DataView(index.buffer, index.byteOffset, index.byteLength);
  if (dv.getUint32(index.length - 8, true) !== 0x8b80fb57 || dv.getUint32(index.length - 4, true) !== 0xdb477524) throw new Error("model.index is not a TensorFlow checkpoint index");
  let p = index.length - 48; let io: number, isz: number;
  [, p] = varint(index, p); [, p] = varint(index, p); [io, p] = varint(index, p); [isz, p] = varint(index, p);
  const out = new Map<string, Tensor>();
  for (const [, h] of blockEntries(index, io, isz)) {
    let q = 0, off: number, size: number; [off, q] = varint(h, q); [size, q] = varint(h, q);
    for (const [k, v] of blockEntries(index, off, size)) {
      if (!k) continue; // the bundle header
      const e = bundleEntry(v);
      if (e.dtype !== 1 || e.shard !== 0) continue; // DT_FLOAT only (global_step is int64)
      const n = e.shape.reduce((a, b) => a * b, 1);
      if (e.size !== n * 4 || e.offset + e.size > data.length) throw new Error(`tensor ${k} does not fit the data file`);
      const f = new Float32Array(n), src = new DataView(data.buffer, data.byteOffset + e.offset, e.size);
      for (let i = 0; i < n; i++) f[i] = src.getFloat32(i * 4, true);
      out.set(k, { shape: e.shape, data: f });
    }
  }
  return out;
}
