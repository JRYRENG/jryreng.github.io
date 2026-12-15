// The Spleeter separation pipeline around the U-Nets: stereo STFT (4096-sample periodic Hann frames,
// hop 1024, at 44.1 kHz), magnitudes of the lowest 1024 bins in chunks of 512 frames, one net per
// stem, Wiener-style ratio masks (s_i^2 / sum s^2, as the released graph computes them), the masks
// applied to the complex mixture and an overlap-add inverse STFT. Chunks are independent, so the output
// is written progressively and the whole song never sits in memory as a spectrogram. Pure code.
import { T, F } from "./unet.ts";

export const SEP_RATE = 44100, FRAME = 4096, HOP = 1024, BINS = FRAME / 2 + 1;

/** In-place radix-2 complex FFT of size FRAME (inverse without the 1/N, which the caller applies). */
export class FFT {
  readonly n: number; private cos: Float64Array; private sin: Float64Array; private rev: Uint32Array;
  constructor(n = FRAME) {
    this.n = n; this.cos = new Float64Array(n / 2); this.sin = new Float64Array(n / 2); this.rev = new Uint32Array(n);
    for (let i = 0; i < n / 2; i++) { this.cos[i] = Math.cos((2 * Math.PI * i) / n); this.sin[i] = Math.sin((2 * Math.PI * i) / n); }
    const bits = Math.log2(n); for (let i = 0; i < n; i++) { let r = 0; for (let b = 0; b < bits; b++) r |= ((i >> b) & 1) << (bits - 1 - b); this.rev[i] = r; }
  }
  run(re: Float64Array, im: Float64Array, inverse: boolean) {
    const n = this.n, rev = this.rev;
    for (let i = 0; i < n; i++) { const j = rev[i]; if (j > i) { let t = re[i]; re[i] = re[j]; re[j] = t; t = im[i]; im[i] = im[j]; im[j] = t; } }
    const sg = inverse ? 1 : -1;
    for (let size = 2; size <= n; size <<= 1) {
      const half = size >> 1, step = n / size;
      for (let s = 0; s < n; s += size) for (let k = 0; k < half; k++) {
        const wr = this.cos[k * step], wi = sg * this.sin[k * step], a = s + k, b = a + half;
        const xr = re[b] * wr - im[b] * wi, xi = re[b] * wi + im[b] * wr;
        re[b] = re[a] - xr; im[b] = im[a] - xi; re[a] += xr; im[a] += xi;
      }
    }
  }
}

export const hann = (n = FRAME) => Float64Array.from({ length: n }, (_, i) => 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / n));

export interface SepOptions {
  /** pad the start so the first samples get full overlap (off reproduces the released graph's framing) */
  pad?: boolean;
  /** the model leaves every bin above 1024 (about 11 kHz) empty; true gives that band to "other" so the stems still sum to the mix */
  highToOther?: boolean;
  /** which stems to synthesise (all four are still needed for the masks) */
  want?: boolean[];
  onProgress?: (done: number, total: number) => void;
  signal?: AbortSignal;
}

/** nets(mag) returns, for one chunk, each stem's masked magnitude (T x F x 2), in STEMS order. */
export type ChunkNets = (mag: Float32Array) => Promise<Float32Array[]>;

/** Separate a stereo signal at 44.1 kHz into stems ([stem][channel]). */
export async function separate(L: Float32Array, R: Float32Array, nets: ChunkNets, nStems: number, o: SepOptions = {}): Promise<Float32Array[][]> {
  const pad = o.pad ?? true ? FRAME - HOP : 0, N = L.length;
  // frames start every HOP up to the last sample (the end zero-padded, as tf.signal.stft with pad_end):
  // with the start padded too, every sample is covered by four frames
  const nFrames = Math.max(1, Math.ceil((N + pad) / HOP)), nChunks = Math.ceil(nFrames / T);
  const want = o.want ?? Array(nStems).fill(true);
  const out = Array.from({ length: nStems }, (_, s) => want[s] ? [new Float32Array(N), new Float32Array(N)] : []);
  const fft = new FFT(), win = hann(), norm = 1 / 1.5; // sum of hann^2 at hop N/4
  const at = (x: Float32Array, i: number) => { const j = i - pad; return j >= 0 && j < N ? x[j] : 0; };
  // the chunk's complex spectra (both channels at once: z = l + i r) and magnitudes
  const re = new Float64Array(FRAME), im = new Float64Array(FRAME);
  const specL = new Float32Array(T * BINS * 2), specR = new Float32Array(T * BINS * 2);
  for (let c = 0; c < nChunks; c++) {
    if (o.signal?.aborted) throw new DOMException("Separation cancelled", "AbortError");
    const mag = new Float32Array(T * F * 2), frames = Math.min(T, nFrames - c * T);
    specL.fill(0); specR.fill(0);
    for (let t = 0; t < frames; t++) {
      const s0 = (c * T + t) * HOP;
      for (let i = 0; i < FRAME; i++) { re[i] = at(L, s0 + i) * win[i]; im[i] = at(R, s0 + i) * win[i]; }
      fft.run(re, im, false);
      for (let k = 0; k < BINS; k++) {
        const k2 = (FRAME - k) % FRAME, zr = re[k], zi = im[k], cr = re[k2], ci = -im[k2];
        const lr = (zr + cr) / 2, li = (zi + ci) / 2, rr = (zi - ci) / 2, ri = -(zr - cr) / 2;
        const o2 = (t * BINS + k) * 2; specL[o2] = lr; specL[o2 + 1] = li; specR[o2] = rr; specR[o2 + 1] = ri;
        if (k < F) { const m = (t * F + k) * 2; mag[m] = Math.hypot(lr, li); mag[m + 1] = Math.hypot(rr, ri); }
      }
    }
    const est = await nets(mag);
    if (o.signal?.aborted) throw new DOMException("Separation cancelled", "AbortError");
    // ratio masks, then each wanted stem back to the time domain
    for (let s = 0; s < nStems; s++) {
      if (!want[s]) continue;
      for (let t = 0; t < frames; t++) {
        for (let k = 0; k < BINS; k++) {
          let mL = 0, mR = 0;
          if (k < F) {
            const m = (t * F + k) * 2; let sL = 1e-10, sR = 1e-10;
            for (let q = 0; q < nStems; q++) { sL += est[q][m] ** 2; sR += est[q][m + 1] ** 2; }
            mL = (est[s][m] ** 2 + 1e-10 / nStems) / sL; mR = (est[s][m + 1] ** 2 + 1e-10 / nStems) / sR;
          } else if (o.highToOther && s === nStems - 1) { mL = 1; mR = 1; }
          const o2 = (t * BINS + k) * 2;
          // Z = L + iR from the two Hermitian spectra
          const lr = specL[o2] * mL, li = specL[o2 + 1] * mL, rr = specR[o2] * mR, ri = specR[o2 + 1] * mR;
          re[k] = lr - ri; im[k] = li + rr;
          if (k > 0 && k < FRAME / 2) { re[FRAME - k] = lr + ri; im[FRAME - k] = -li + rr; }
        }
        fft.run(re, im, true);
        const s0 = (c * T + t) * HOP - pad, [oL, oR] = out[s];
        for (let i = 0; i < FRAME; i++) {
          const j = s0 + i; if (j < 0 || j >= N) continue;
          const g = (win[i] / FRAME) * norm; oL[j] += re[i] * g; oR[j] += im[i] * g;
        }
      }
    }
    o.onProgress?.(c + 1, nChunks);
  }
  return out;
}

/** Linear-phase-free resampling by windowed sinc (for sources not at 44.1 kHz, and back). */
export function resample(x: Float32Array, from: number, to: number): Float32Array {
  if (from === to) return x;
  const ratio = to / from, n = Math.round(x.length * ratio), out = new Float32Array(n), cut = Math.min(1, ratio), half = 16;
  for (let i = 0; i < n; i++) {
    const c = i / ratio, i0 = Math.floor(c); let s = 0, ws = 0;
    for (let j = i0 - half + 1; j <= i0 + half; j++) {
      if (j < 0 || j >= x.length) continue;
      const d = c - j, w = 0.5 + 0.5 * Math.cos((Math.PI * d) / half), sinc = d === 0 ? 1 : Math.sin(Math.PI * d * cut) / (Math.PI * d * cut);
      s += x[j] * sinc * w * cut; ws += sinc * w * cut;
    }
    out[i] = ws ? s / ws : 0;
  }
  return out;
}
