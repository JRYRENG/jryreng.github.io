// Audio feature extraction for the visualizer and sound->environment routes. The math is in
// FeatureExtractor (pure, fed with spectra and waveforms); `Analyzer` reads them from AnalyserNodes.
import type { AudioFeatures } from "../mod/matrix.ts";

export class FeatureExtractor {
  fs: number; bins: number;
  prevMag: Float32Array; fluxHist: number[] = []; onsetTimes: number[] = []; envHist: number[] = [];
  f: AudioFeatures = { rms: 0, low: 0, mid: 0, high: 0, centroid: 0, flux: 0, onset: 0, beat: 0, width: 0 };
  tempo = 0; beatConfidence = 0; time = 0; lastOnset = -1; beatPhase = 0;
  private agc = { low: 1e-3, mid: 1e-3, high: 1e-3, rms: 1e-3, flux: 1e-3 };
  constructor(fs: number, bins: number) { this.fs = fs; this.bins = bins; this.prevMag = new Float32Array(bins); }

  /** mag: linear magnitudes for bins 0..bins-1 (bin width fs/(2*bins)); L/R: time-domain frames. */
  update(mag: Float32Array, L: Float32Array, R: Float32Array | null, dt: number) {
    this.time += dt;
    const hz = this.fs / 2 / this.bins;
    let low = 0, mid = 0, high = 0, num = 0, den = 0, flux = 0;
    for (let i = 1; i < this.bins; i++) {
      const m = mag[i], f = i * hz, e = m * m;
      if (f < 250) low += e; else if (f < 2500) mid += e; else if (f < 12000) high += e;
      num += f * m; den += m;
      const d = m - this.prevMag[i]; if (d > 0) flux += d;
      this.prevMag[i] = m;
    }
    let rms = 0; for (let i = 0; i < L.length; i++) rms += L[i] * L[i]; rms = Math.sqrt(rms / L.length);
    let width = 0;
    if (R) { let s = 0, d = 0; for (let i = 0; i < L.length; i++) { const m = L[i] + R[i], sd = L[i] - R[i]; s += m * m; d += sd * sd; } width = s + d > 1e-9 ? Math.min(1, (d / (s + 1e-12)) * 2) : 0; }
    // automatic gain: each band is normalised against a slowly decaying peak, so any input level works
    const norm = (k: keyof typeof this.agc, v: number) => { this.agc[k] = Math.max(v, this.agc[k] * Math.exp(-dt / 6), 1e-6); return Math.min(1, v / this.agc[k]); };
    const F = this.f;
    F.low = norm("low", Math.sqrt(low)); F.mid = norm("mid", Math.sqrt(mid)); F.high = norm("high", Math.sqrt(high));
    F.rms = norm("rms", rms); F.flux = norm("flux", flux);
    F.centroid = den > 0 ? Math.min(1, Math.log2(1 + num / den / 100) / 7) : 0;
    F.width = width;
    // onset: flux above an adaptive threshold (median of recent history + margin), with a refractory period
    this.fluxHist.push(flux); if (this.fluxHist.length > 43) this.fluxHist.shift();
    const sorted = [...this.fluxHist].sort((a, b) => a - b), median = sorted[sorted.length >> 1] ?? 0;
    const isOnset = flux > median * 1.6 + 1e-4 && this.time - this.lastOnset > 0.1 && rms > 1e-4;
    F.onset = isOnset ? 1 : F.onset * Math.exp(-dt * 9);
    if (isOnset) { this.lastOnset = this.time; this.onsetTimes.push(this.time); }
    // tempo: autocorrelation of the onset envelope over ~8 s, 60..180 BPM
    this.envHist.push(isOnset ? 1 : 0); if (this.envHist.length > Math.round(8 / dt)) this.envHist.shift();
    if (this.envHist.length > 2 / dt && Math.round(this.time / dt) % 15 === 0) this.estimateTempo(dt);
    if (this.tempo > 0) { this.beatPhase += (dt * this.tempo) / 60; if (isOnset && this.beatConfidence > 0.3) this.beatPhase = Math.round(this.beatPhase); }
    const bp = this.beatPhase - Math.floor(this.beatPhase);
    F.beat = this.tempo > 0 ? Math.exp(-bp * 8) * this.beatConfidence : 0;
    return F;
  }

  private estimateTempo(dt: number) {
    const e = this.envHist, n = e.length;
    let best = 0, bestLag = 0, total = 0;
    for (let i = 0; i < n; i++) total += e[i];
    if (total < 4) { this.beatConfidence *= 0.8; return; }
    const lo = Math.round(60 / 180 / dt), hi = Math.round(60 / 60 / dt);
    for (let lag = lo; lag <= hi; lag++) {
      let s = 0; for (let i = lag; i < n; i++) s += e[i] * (e[i - lag] + 0.5 * (e[i - lag + 1] ?? 0) + 0.5 * (e[i - lag - 1] ?? 0));
      // prefer musical tempos around 90-130
      const bpm = 60 / (lag * dt); const w = 1 - 0.25 * Math.abs(Math.log2(bpm / 110));
      if (s * w > best) { best = s * w; bestLag = lag; }
    }
    if (bestLag) { this.tempo = 60 / (bestLag * dt); this.beatConfidence = Math.min(1, best / total); }
  }
}

export class Analyzer {
  ex: FeatureExtractor; private fd: Float32Array<ArrayBuffer>; private mag: Float32Array; private L: Float32Array<ArrayBuffer>; private R: Float32Array<ArrayBuffer>;
  node: AnalyserNode; nodeL: AnalyserNode | null; nodeR: AnalyserNode | null;
  constructor(node: AnalyserNode, nodeL: AnalyserNode | null, nodeR: AnalyserNode | null) {
    this.node = node; this.nodeL = nodeL; this.nodeR = nodeR;
    this.ex = new FeatureExtractor(node.context.sampleRate, node.frequencyBinCount);
    this.fd = new Float32Array(node.frequencyBinCount); this.mag = new Float32Array(node.frequencyBinCount);
    this.L = new Float32Array(nodeL?.fftSize ?? node.fftSize); this.R = new Float32Array(nodeR?.fftSize ?? node.fftSize);
  }
  update(dt: number) {
    this.node.getFloatFrequencyData(this.fd);
    for (let i = 0; i < this.fd.length; i++) this.mag[i] = Number.isFinite(this.fd[i]) ? Math.pow(10, this.fd[i] / 20) : 0;
    if (this.nodeL && this.nodeR) { this.nodeL.getFloatTimeDomainData(this.L); this.nodeR.getFloatTimeDomainData(this.R); }
    else this.node.getFloatTimeDomainData(this.L);
    return this.ex.update(this.mag, this.L, this.nodeL ? this.R : null, dt);
  }
  spectrum() { return this.fd; }
  waveform() { return this.L; }
}
