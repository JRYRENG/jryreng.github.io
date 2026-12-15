// The Spleeter U-Net (Hennequin et al., JOSS 2020), one per stem, evaluated in plain TypeScript so it
// runs in a worker with no runtime: 6 strided 5x5 convolutions (16..512 filters, batch norm + ELU),
// 6 strided transposed convolutions with skip connections, then a dilated 4x4 convolution with a
// sigmoid giving a soft mask over the stereo magnitude spectrogram (512 frames x 1024 bins x 2).
// Layout is HWC (time, frequency, channel). Wiring and padding follow the released TF graph exactly.
import type { Tensor } from "./ckpt.ts";

export const STEMS = ["vocals", "drums", "bass", "other"] as const;
export type Stem = typeof STEMS[number];
export const T = 512, F = 1024;

interface Conv { k: Float32Array; b: Float32Array; cin: number; cout: number }
interface Norm { scale: Float32Array; shift: Float32Array }
export interface StemWeights { enc: Conv[]; dec: Conv[]; bn: Norm[]; last: Conv }

const nm = (base: string, i: number) => (i ? `${base}_${i}` : base);

/** One stem's weights from the checkpoint (stem index 0..3 in STEMS order); kernels relaid as [ky][kx][cin][cout]. */
export function stemWeights(ck: Map<string, Tensor>, s: number): StemWeights {
  const get = (n: string) => { const t = ck.get(n); if (!t) throw new Error(`the checkpoint has no ${n}: is this the 4stems model?`); return t; };
  const conv = (i: number): Conv => { const k = get(`${nm("conv2d", i)}/kernel`); return { k: k.data, b: get(`${nm("conv2d", i)}/bias`).data, cin: k.shape[2], cout: k.shape[3] }; };
  const deconv = (i: number): Conv => {
    const t = get(`${nm("conv2d_transpose", i)}/kernel`), [kh, kw, co, ci] = t.shape, k = new Float32Array(t.data.length);
    for (let y = 0; y < kh; y++) for (let x = 0; x < kw; x++) for (let o = 0; o < co; o++) for (let c = 0; c < ci; c++) k[((y * kw + x) * ci + c) * co + o] = t.data[((y * kw + x) * co + o) * ci + c];
    return { k, b: get(`${nm("conv2d_transpose", i)}/bias`).data, cin: ci, cout: co };
  };
  const bn = (i: number): Norm => {
    const n = nm("batch_normalization", i), g = get(`${n}/gamma`).data, be = get(`${n}/beta`).data, m = get(`${n}/moving_mean`).data, v = get(`${n}/moving_variance`).data;
    const scale = new Float32Array(g.length), shift = new Float32Array(g.length);
    for (let c = 0; c < g.length; c++) { scale[c] = g[c] / Math.sqrt(v[c] + 1e-3); shift[c] = be[c] - m[c] * scale[c]; }
    return { scale, shift };
  };
  return {
    enc: Array.from({ length: 6 }, (_, j) => conv(7 * s + j)),
    dec: Array.from({ length: 6 }, (_, j) => deconv(6 * s + j)),
    bn: Array.from({ length: 12 }, (_, j) => bn(12 * s + j)),
    last: conv(7 * s + 6),
  };
}

/** Every Float32Array of a StemWeights (to transfer it to a worker). */
export function buffersOf(w: StemWeights): ArrayBuffer[] {
  const out: ArrayBuffer[] = [];
  for (const c of [...w.enc, ...w.dec, w.last]) out.push(c.k.buffer as ArrayBuffer, c.b.buffer as ArrayBuffer);
  for (const n of w.bn) out.push(n.scale.buffer as ArrayBuffer, n.shift.buffer as ArrayBuffer);
  return [...new Set(out)];
}

/** batch norm (inference) and ELU, in place, in the order the graph uses */
function eluNorm(x: Float32Array, n: Norm, C: number, eluFirst: boolean) {
  for (let i = 0; i < x.length; i += C) for (let c = 0; c < C; c++) {
    let v = x[i + c];
    if (eluFirst) { v = v > 0 ? v : Math.expm1(v); v = v * n.scale[c] + n.shift[c]; }
    else { v = v * n.scale[c] + n.shift[c]; v = v > 0 ? v : Math.expm1(v); }
    x[i + c] = v;
  }
  return x;
}

function concat(a: Float32Array, ca: number, b: Float32Array, cb: number) {
  const n = a.length / ca, out = new Float32Array(n * (ca + cb));
  for (let i = 0; i < n; i++) { out.set(a.subarray(i * ca, i * ca + ca), i * (ca + cb)); out.set(b.subarray(i * cb, i * cb + cb), i * (ca + cb) + ca); }
  return out;
}

/** The convolutions as matrix products in a WebAssembly SIMD kernel (gemm.wat): strided convolutions
 *  through im2col rows, transposed ones as X . K followed by a col2im scatter. One instance per stem
 *  holds that stem's weights (about 39 MB) in its own memory. */
const BLOCK = 1 << 18;
export class UNet {
  private mem: WebAssembly.Memory; private f: Float32Array; private gemm: (M: number, N: number, K: number, a: number, b: number, c: number) => void;
  private encB: number[] = []; private decB: number[] = []; private decN: number[] = []; private aOff: number; private cOff: number;
  private w: StemWeights;
  constructor(w: StemWeights, wasm: Uint8Array) {
    this.w = w;
    let floats = 0;
    for (const c of w.enc) floats += c.k.length;
    const pads = w.dec.map(c => Math.max(8, c.cout));
    w.dec.forEach((c, j) => { floats += c.cin * 25 * pads[j]; });
    floats += 2 * BLOCK;
    this.mem = new WebAssembly.Memory({ initial: Math.ceil((floats * 4 + 1024) / 65536) });
    const inst = new WebAssembly.Instance(new WebAssembly.Module(wasm as BufferSource), { env: { mem: this.mem } });
    this.gemm = inst.exports.gemm as UNet["gemm"];
    this.f = new Float32Array(this.mem.buffer);
    let p = 0; // in floats
    for (const c of w.enc) { this.encB.push(p); this.f.set(c.k, p); p += c.k.length; }
    w.dec.forEach((c, j) => {
      // B[ci][(ky*5+kx)*Opad + co] from the [ky][kx][ci][co] relayout
      const O = c.cout, Op = pads[j], N = 25 * Op; this.decB.push(p); this.decN.push(N);
      for (let r = 0; r < 25; r++) for (let ci = 0; ci < c.cin; ci++) for (let co = 0; co < O; co++) this.f[p + ci * N + r * Op + co] = c.k[(r * c.cin + ci) * O + co];
      p += c.cin * N;
    });
    this.aOff = p; this.cOff = p + BLOCK;
  }
  /** 5x5 stride-2 convolution, TF "SAME" padding (1 before, 2 after). */
  private down(x: Float32Array, H: number, W: number, j: number): Float32Array {
    const { b, cin: C, cout: O } = this.w.enc[j], Ho = H >> 1, Wo = W >> 1, R = 25 * C, out = new Float32Array(Ho * Wo * O), f = this.f;
    const rows = Math.max(1, Math.min(Ho, Math.floor(BLOCK / (Wo * R)), Math.floor(BLOCK / (Wo * O))));
    for (let oy0 = 0; oy0 < Ho; oy0 += rows) {
      const n = Math.min(rows, Ho - oy0), M = n * Wo, A = this.aOff, Cc = this.cOff;
      f.fill(0, A, A + M * R);
      for (let r = 0; r < n; r++) {
        const oy = oy0 + r;
        for (let ky = 0; ky < 5; ky++) {
          const iy = 2 * oy + ky - 1; if (iy < 0 || iy >= H) continue;
          for (let ox = 0; ox < Wo; ox++) for (let kx = 0; kx < 5; kx++) {
            const ix = 2 * ox + kx - 1; if (ix < 0 || ix >= W) continue;
            const src = (iy * W + ix) * C, dst = A + (r * Wo + ox) * R + (ky * 5 + kx) * C;
            for (let ci = 0; ci < C; ci++) f[dst + ci] = x[src + ci];
          }
        }
      }
      for (let q = 0; q < M; q++) f.set(b, Cc + q * O);
      this.gemm(M, O, R, A * 4, this.encB[j] * 4, Cc * 4);
      out.set(f.subarray(Cc, Cc + M * O), oy0 * Wo * O);
    }
    return out;
  }
  /** 5x5 stride-2 transposed convolution (the exact gradient of `down`): output 2H x 2W. */
  private up(x: Float32Array, H: number, W: number, j: number): Float32Array {
    const { b, cin: C, cout: O } = this.w.dec[j], Ho = H * 2, Wo = W * 2, N = this.decN[j], Op = N / 25, out = new Float32Array(Ho * Wo * O), f = this.f;
    const rows = Math.max(1, Math.min(H, Math.floor(BLOCK / (W * C)), Math.floor(BLOCK / (W * N))));
    for (let iy0 = 0; iy0 < H; iy0 += rows) {
      const n = Math.min(rows, H - iy0), M = n * W, A = this.aOff, Cc = this.cOff;
      f.set(x.subarray(iy0 * W * C, (iy0 + n) * W * C), A);
      f.fill(0, Cc, Cc + M * N);
      this.gemm(M, N, C, A * 4, this.decB[j] * 4, Cc * 4);
      for (let r = 0; r < n; r++) {
        const iy = iy0 + r;
        for (let ky = 0; ky < 5; ky++) {
          const oy = 2 * iy + ky - 1; if (oy < 0 || oy >= Ho) continue;
          for (let ix = 0; ix < W; ix++) {
            const yb = Cc + (r * W + ix) * N;
            for (let kx = 0; kx < 5; kx++) {
              const ox = 2 * ix + kx - 1; if (ox < 0 || ox >= Wo) continue;
              const ob = (oy * Wo + ox) * O, sb = yb + (ky * 5 + kx) * Op;
              for (let co = 0; co < O; co++) out[ob + co] += f[sb + co];
            }
          }
        }
      }
    }
    for (let i = 0; i < Ho * Wo; i++) for (let co = 0; co < O; co++) out[i * O + co] += b[co];
    return out;
  }
  /** The stem's masked spectrogram for one chunk: x is T x F x 2 magnitudes; returns sigmoid mask * x. */
  run(x: Float32Array, onLayer?: () => void): Float32Array {
    const w = this.w;
    // encoder: conv -> (kept for the skip) -> BN -> ELU
    const skips: Float32Array[] = []; let h = x, H = T, W = F;
    for (let j = 0; j < 6; j++) {
      const c = this.down(h, H, W, j); H >>= 1; W >>= 1; skips.push(c);
      if (j < 5) h = eluNorm(c.slice(), w.bn[j], w.enc[j].cout, false);
      onLayer?.();
    }
    // decoder: deconv -> ELU -> BN, concatenated after the encoder's pre-norm output
    let d = skips[5];
    for (let j = 0; j < 6; j++) {
      const u = this.up(d, H, W, j); H <<= 1; W <<= 1;
      eluNorm(u, w.bn[6 + j], w.dec[j].cout, true);
      d = j < 5 ? concat(skips[4 - j], w.enc[4 - j].cout, u, w.dec[j].cout) : u;
      onLayer?.();
    }
    return lastLayer(w.last, d, x);
  }
}

/** dilated 4x4 conv (dilation 2, SAME: 3 before, 3 after), sigmoid, times the input */
function lastLayer(c: Conv, d: Float32Array, x: Float32Array) {
  const { k, b } = c, out = new Float32Array(T * F * 2);
  for (let y = 0; y < T; y++) for (let xx = 0; xx < F; xx++) {
    let s0 = b[0], s1 = b[1];
    for (let ky = 0; ky < 4; ky++) {
      const iy = y + 2 * ky - 3; if (iy < 0 || iy >= T) continue;
      for (let kx = 0; kx < 4; kx++) {
        const ix = xx + 2 * kx - 3; if (ix < 0 || ix >= F) continue;
        const v = d[iy * F + ix], kk = (ky * 4 + kx) * 2; s0 += v * k[kk]; s1 += v * k[kk + 1];
      }
    }
    const o = (y * F + xx) * 2;
    out[o] = x[o] / (1 + Math.exp(-s0)); out[o + 1] = x[o + 1] / (1 + Math.exp(-s1));
  }
  return out;
}
