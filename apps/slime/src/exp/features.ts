// Audio feature extraction for Audio Morphogenesis. Pure module (no DOM, no Web Audio): it takes PCM samples with
// their timestamps and returns timestamped feature frames and a separate queue of transient events. The same code
// runs on live input (AudioWorklet chunks) and on decoded local files for offline rendering, so both see identical features.
// Nothing here recognises instruments or stems: the roughness value is a spectral proxy, the event classes are confidences.

export interface FeatureFrame {
  t: number;            // seconds, centre of the analysis window, from the audio timestamps (not render frames)
  rms: number; peak: number;                     // 0..1 normalised against a rolling maximum
  level: number;        // raw RMS and raw low-band energy (not normalised: only their ratios over time mean anything, e.g. a beat drop)
  lowRaw: number;
  low: number; mid: number; high: number;        // band energies 20–120 Hz, 120–2000 Hz, 2–10 kHz (Nyquist limited), normalised
  centroid: number;     // spectral centroid / Nyquist, 0..1
  flux: number;         // normalised positive log-spectral flux
  onset: number;        // onset strength above the adaptive threshold, 0..1 (0 between onsets)
  rough: number;        // roughness proxy: spectral flatness 1–8 kHz gated by level (noisy, crunchy sounds score high)
  deriv: number;        // envelope derivative, −1..1
  silence: number;      // 1 when the input is below the adaptive noise floor
  beatPhase: number; beatConf: number;           // optional beat estimate: phase 0..1 and confidence 0..1, never forced
  ioiVar: number;       // coefficient of variation of recent inter-onset intervals (0 = metronomic)
  sim: number;          // short-term spectral similarity of this frame to the frame ~0.5 s ago, 0..1
  section: number;      // section energy change: short-term energy over long-term energy, mapped to 0..1 (0.5 = steady)
  build: number;        // sustained energy rise over the last few seconds, 0..1
}
export interface AudioEvent {
  t: number; strength: number;                   // seconds; 0..1
  cls: { pulse: number; fracture: number; chop: number; perc: number; section: number };   // class confidences, not labels
  motif: number;        // stable id: events with nearly the same spectrum within 8 s share it (repeated fragments)
}

const EPS = 1e-9;
/** FFT size and hop adapted to the sample rate: ~23 ms windows (1024 at 44.1/48 kHz, 512 at 22.05 kHz), 50% hop. */
export function frameSizes(sampleRate: number) {
  const N = 2 ** Math.round(Math.log2(sampleRate * 0.023));
  return { N, hop: N / 2 };
}

function fft(re: Float64Array, im: Float64Array) {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1; for (; j & bit; bit >>= 1) j ^= bit; j ^= bit;
    if (i < j) { let t = re[i]; re[i] = re[j]; re[j] = t; t = im[i]; im[i] = im[j]; im[j] = t; }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const a = (-2 * Math.PI) / len, wr = Math.cos(a), wi = Math.sin(a);
    for (let i = 0; i < n; i += len) {
      let cr = 1, ci = 0;
      for (let k = 0; k < len / 2; k++) {
        const ur = re[i + k], ui = im[i + k], vr = re[i + k + len / 2] * cr - im[i + k + len / 2] * ci, vi = re[i + k + len / 2] * ci + im[i + k + len / 2] * cr;
        re[i + k] = ur + vr; im[i + k] = ui + vi; re[i + k + len / 2] = ur - vr; im[i + k + len / 2] = ui - vi;
        const t = cr * wr - ci * wi; ci = cr * wi + ci * wr; cr = t;
      }
    }
  }
}

/** Rolling maximum that decays with time constant tau (s) toward `floor`, so quiet passages are not amplified without limit. */
class RollMax {
  v: number; private tau: number; private floor: number;
  constructor(tau: number, floor: number) { this.tau = tau; this.floor = floor; this.v = floor; }
  norm(x: number, dt: number) { this.v = Math.max(x, this.floor + (this.v - this.floor) * Math.exp(-dt / this.tau)); return Math.min(1, x / Math.max(this.v, this.floor)); }
}

export class FeatureExtractor {
  readonly N: number; readonly hop: number;
  private win: Float64Array; private buf: Float32Array; private fill = 0; private bufT = 0;   // time of buf[0]
  private re: Float64Array; private im: Float64Array; private mag: Float64Array; private prevLog: Float64Array; private prevMag: Float64Array;
  private bins: { low: [number, number]; mid: [number, number]; high: [number, number]; rough: [number, number] };
  private nRms = new RollMax(8, 0.02); private nPeak = new RollMax(8, 0.05); private nLow = new RollMax(8, 1e-3); private nMid = new RollMax(8, 1e-3); private nHigh = new RollMax(8, 1e-4); private nFlux = new RollMax(6, 0.5);
  private floor = 1e-3;                    // adaptive noise floor (RMS)
  private odf: number[] = [];              // onset detection function history (~0.6 s)
  private odfT: number[] = [];
  private lastOnset = -1e9; private onsets: number[] = [];
  private fps: { t: number; v: Float64Array; id: number }[] = [];   // spectral fingerprints of recent events (motifs)
  private motifN = 0;
  private hist: { t: number; v: Float64Array }[] = [];  // coarse spectra of recent frames (similarity)
  private eShort = 0; private eLong = 0; private eMid = 0; private eMidT: number[] = []; private eMidV: number[] = [];
  private prevRms = 0; private lastT = -1; private loud: number[] = []; private en: number[] = [];
  readonly events: AudioEvent[] = [];      // transient event queue, consumed by the caller

  readonly sampleRate: number;
  constructor(sampleRate: number, sizes = frameSizes(sampleRate)) {
    this.sampleRate = sampleRate; this.N = sizes.N; this.hop = sizes.hop;
    const N = this.N;
    this.win = new Float64Array(N); for (let i = 0; i < N; i++) this.win[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (N - 1));
    this.buf = new Float32Array(N); this.re = new Float64Array(N); this.im = new Float64Array(N); this.mag = new Float64Array(N / 2); this.prevLog = new Float64Array(N / 2); this.prevMag = new Float64Array(N / 2);
    const nyq = sampleRate / 2, bin = (hz: number) => Math.max(1, Math.min(N / 2 - 1, Math.round((hz / nyq) * (N / 2))));
    this.bins = { low: [bin(20), bin(120)], mid: [bin(120), bin(2000)], high: [bin(2000), bin(Math.min(10000, nyq * 0.95))], rough: [bin(1000), bin(Math.min(8000, nyq * 0.95))] };
  }

  /** Feeds mono samples whose first sample plays at time t0 (seconds). Returns the frames completed by these samples. */
  push(samples: Float32Array, t0: number): FeatureFrame[] {
    const out: FeatureFrame[] = [];
    if (this.fill === 0) this.bufT = t0;
    // a gap or a seek in the timestamps restarts the window instead of mixing unrelated audio
    else if (Math.abs(this.bufT + this.fill / this.sampleRate - t0) > 0.05) { this.fill = 0; this.bufT = t0; this.prevLog.fill(0); this.prevMag.fill(0); }
    for (let i = 0; i < samples.length; i++) {
      this.buf[this.fill++] = samples[i];
      if (this.fill === this.N) {
        out.push(this.analyse(this.bufT + this.N / 2 / this.sampleRate));
        this.buf.copyWithin(0, this.hop); this.fill -= this.hop; this.bufT += this.hop / this.sampleRate;
      }
    }
    return out;
  }

  /** Clears all history (used on seek, loop and source change) so no event is carried across a discontinuity. */
  reset() {
    this.fill = 0; this.prevLog.fill(0); this.odf = []; this.odfT = []; this.onsets = []; this.lastOnset = -1e9; this.fps = []; this.motifN = 0; this.hist = [];
    this.eShort = this.eLong = this.eMid = 0; this.eMidT = []; this.eMidV = []; this.loud = []; this.en = []; this.prevMag.fill(0); this.prevRms = 0; this.lastT = -1; this.events.length = 0;
  }

  private analyse(t: number): FeatureFrame {
    const { N, re, im, mag, win, buf, bins } = this, dt = this.lastT < 0 ? this.hop / this.sampleRate : Math.max(1e-4, t - this.lastT);
    this.lastT = t;
    let sq = 0, pk = 0;
    for (let i = 0; i < N; i++) { const v = buf[i]; sq += v * v; pk = Math.max(pk, Math.abs(v)); re[i] = v * win[i]; im[i] = 0; }
    const rms = Math.sqrt(sq / N);
    fft(re, im);
    for (let k = 0; k < N / 2; k++) mag[k] = Math.hypot(re[k], im[k]) / N;
    const band = ([a, b]: [number, number]) => { let s = 0; for (let k = a; k < b; k++) s += mag[k] * mag[k]; return Math.sqrt(s); };
    let wsum = 0, msum = 0, flux = 0, rise = 0, prevSum = 0;
    for (let k = 1; k < N / 2; k++) {
      wsum += k * mag[k]; msum += mag[k]; prevSum += this.prevMag[k]; rise += Math.max(0, mag[k] - this.prevMag[k]); this.prevMag[k] = mag[k];
      const l = Math.log1p(1000 * mag[k]); flux += Math.max(0, l - this.prevLog[k] - 0.1); this.prevLog[k] = l;   // dead zone: window jitter on steady tones is not flux
    }
    // spectral flatness 1–8 kHz: geometric over arithmetic mean
    let gl = 0, ar = 0; const [ra, rb] = bins.rough;
    for (let k = ra; k < rb; k++) { gl += Math.log(mag[k] + EPS); ar += mag[k]; }
    // flatness only counts when that band actually carries energy (an empty band is "flat" noise floor, not roughness)
    const flat = (Math.exp(gl / (rb - ra)) / (ar / (rb - ra) + EPS)) * Math.min(1, (ar / (msum + EPS)) * 3);
    // adaptive noise floor: falls quickly, rises slowly, never above the level of real music
    this.floor = rms < this.floor ? this.floor + (rms - this.floor) * Math.min(1, dt / 0.3) : this.floor + (rms - this.floor) * Math.min(1, dt / 20);
    this.floor = Math.min(Math.max(this.floor, 1e-4), 0.05);
    const silent = rms < Math.max(1e-3, this.floor * 2.2) ? 1 : 0;
    const gate = silent ? 0 : 1;
    const fluxN = this.nFlux.norm(flux, dt) * gate;
    // onset detection: peak of the flux curve above an adaptive threshold over the last ~0.6 s, with a 60 ms refractory period
    // onset function: relative linear spectral rise (slow swells and window jitter stay small, transients approach 1)
    const odf = (gate * rise) / (prevSum + msum * 0.25 + 1e-6);
    this.odf.push(odf); this.odfT.push(t); this.en.push(rms * rms); if (this.en.length > 6) this.en.shift();
    while (this.odfT.length && t - this.odfT[0] > 0.6) { this.odf.shift(); this.odfT.shift(); }
    let onset = 0; const n = this.odf.length;
    if (n >= 3) {
      // median + MAD: robust to the previous peaks, so two hits 70 ms apart are both found
      const srt = [...this.odf].sort((x, y) => x - y), med = srt[n >> 1], mad = [...srt].map(v => Math.abs(v - med)).sort((x, y) => x - y)[n >> 1];
      const thr = Math.max(0.22, med + 3 * mad), a = this.odf[n - 3], b = this.odf[n - 2], c = this.odf[n - 1], tb = this.odfT[n - 2];
      // ...and a real transient also lifts the broadband energy (≥ ~2 dB over the quietest of the previous frames)
      const en = this.en, eb = en[en.length - 2] ?? 0, before = Math.min(...en.slice(0, -2), Infinity), lift = eb / (before + 1e-10);
      if (b > a && b >= c && b > thr && lift > 1.6 && tb - this.lastOnset > 0.06) {
        onset = Math.min(1, (b - thr) / 0.6 + 0.3);
        this.onEvent(tb, onset, band(bins.low), band(bins.mid), band(bins.high), flat);
      }
    }
    // inter-onset statistics and an optional beat estimate (no tempo is imposed)
    const ioi = this.onsets.slice(1).map((v, i) => v - this.onsets[i]);
    let ioiVar = 0, beatConf = 0, beatPhase = 0;
    if (ioi.length >= 2) {
      const m = ioi.reduce((s, v) => s + v, 0) / ioi.length, sd = Math.sqrt(ioi.reduce((s, v) => s + (v - m) ** 2, 0) / ioi.length);
      ioiVar = Math.min(1, sd / Math.max(m, EPS));
      if (ioi.length >= 3 && t - this.lastOnset < 2.5 * m) { beatConf = Math.max(0, 1 - ioiVar * 4); beatPhase = ((t - this.lastOnset) / m) % 1; }
    }
    // similarity to the spectrum ~0.5 s ago (coarse 16-band vectors)
    const v = this.coarse(); this.hist.push({ t, v });
    while (this.hist.length && t - this.hist[0].t > 0.55) this.hist.shift();
    const sim = silent ? 0 : cos(v, this.hist[0].v);
    // section energy: 1 s against 8 s; build: rise of the 2 s energy over the last 4 s
    const e = rms * rms;
    this.eShort += (e - this.eShort) * Math.min(1, dt / 1); this.eLong += (e - this.eLong) * Math.min(1, dt / 8); this.eMid += (e - this.eMid) * Math.min(1, dt / 2);
    this.eMidT.push(t); this.eMidV.push(this.eMid); this.loud.push(silent ? 0 : 1);
    while (this.eMidT.length && t - this.eMidT[0] > 4) { this.eMidT.shift(); this.eMidV.shift(); this.loud.shift(); }
    const sustained = this.loud.reduce((s2, v) => s2 + v, 0) / this.loud.length;   // a build needs sound most of the time, not clicks in silence
    const ratio = this.eShort / (this.eLong + 1e-8), section = Math.min(1, Math.max(0, 0.5 + 0.5 * Math.log2(Math.max(ratio, 1e-3)) / 2)) * gate + 0.5 * (1 - gate);
    const build = Math.min(1, Math.max(0, Math.log2((this.eMid + 1e-8) / (this.eMidV[0] + 1e-8)) / 2)) * gate * Math.max(0, (sustained - 0.6) / 0.4);
    const deriv = Math.max(-1, Math.min(1, ((rms - this.prevRms) / dt) / Math.max(this.nRms.v, 0.02) / 20)) * gate;
    this.prevRms = rms;
    return {
      t, level: rms * gate, lowRaw: Math.sqrt(band(bins.low)) * gate, rms: this.nRms.norm(rms, dt) * gate, peak: this.nPeak.norm(pk, dt) * gate,
      low: this.nLow.norm(band(bins.low), dt) * gate, mid: this.nMid.norm(band(bins.mid), dt) * gate, high: this.nHigh.norm(band(bins.high), dt) * gate,
      centroid: msum > EPS ? Math.min(1, wsum / msum / (N / 2)) * gate : 0, flux: fluxN, onset, rough: Math.min(1, flat * 1.6) * gate * Math.min(1, rms / Math.max(this.nRms.v * 0.3, 1e-3)),
      deriv, silence: silent, beatPhase, beatConf, ioiVar, sim, section, build,
    };
  }

  private coarse() {
    const v = new Float64Array(16), N2 = this.N / 2;
    for (let k = 1; k < N2; k++) v[Math.min(15, Math.floor(Math.log2(k) * 16 / Math.log2(N2)))] += this.mag[k];
    return v;
  }

  private onEvent(t: number, strength: number, lo: number, mi: number, hi: number, flat: number) {
    this.lastOnset = t; this.onsets.push(t); if (this.onsets.length > 9) this.onsets.shift();
    const tot = lo + mi + hi + EPS, ioi = this.onsets.slice(1).map((v, i) => v - this.onsets[i]);
    let cv = 0; if (ioi.length >= 3) { const m = ioi.reduce((s, x) => s + x, 0) / ioi.length; cv = Math.sqrt(ioi.reduce((s, x) => s + (x - m) ** 2, 0) / ioi.length) / m; }
    const v = this.coarse();
    let motif = -1, best = 0.92;   // a repeated fragment: an earlier event in the last 8 s with nearly the same spectrum keeps its id
    for (const f of this.fps) { const s = cos(v, f.v); if (s > best) { best = s; motif = f.id; } }
    if (motif < 0) motif = this.motifN++;
    this.fps.push({ t, v, id: motif }); while (this.fps.length && t - this.fps[0].t > 8) this.fps.shift();
    this.events.push({ t, strength, motif, cls: {
      pulse: Math.min(1, (lo / tot) * 1.5), perc: Math.min(1, (hi / tot) * 1.4) * (1 - Math.min(1, flat * 1.6) * 0.5),
      fracture: Math.min(1, flat * 1.6) * Math.min(1, ((mi + hi) / tot) * 1.2), chop: Math.min(1, cv * 2), section: 0,
    } });
    if (this.events.length > 64) this.events.shift();   // bounded: a caller that stops draining loses the oldest events, never memory
  }
}

function cos(a: Float64Array, b: Float64Array) {
  let ab = 0, aa = 0, bb = 0; for (let i = 0; i < a.length; i++) { ab += a[i] * b[i]; aa += a[i] * a[i]; bb += b[i] * b[i]; }
  return aa < EPS || bb < EPS ? 0 : ab / Math.sqrt(aa * bb);
}

/** Offline analysis of a whole decoded file: every frame and every event, with the same extractor the live path uses. */
export function analyseBuffer(samples: Float32Array, sampleRate: number, chunk = 2048) {
  const fx = new FeatureExtractor(sampleRate), frames: FeatureFrame[] = [], events: AudioEvent[] = [];
  for (let i = 0; i < samples.length; i += chunk) { frames.push(...fx.push(samples.subarray(i, i + chunk), i / sampleRate)); events.push(...fx.events.splice(0)); }
  return { frames, events, hop: fx.hop / sampleRate, N: fx.N };
}

/** Attack/release envelope follower on real time steps: y += (1 − e^(−dt/τ))·(x − y), τ = attack when rising, release when falling. */
export function follow(y: number, x: number, dt: number, attack: number, release: number) {
  const tau = Math.max(1e-3, x > y ? attack : release);
  return y + (1 - Math.exp(-dt / tau)) * (x - y);
}
