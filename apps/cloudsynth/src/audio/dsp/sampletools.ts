// Offline sample tools: pull one band-limited, phase-continuous cycle out of a recording (the
// "extract cycle" action), and render the edited region (trim, reverse, fades, gain) for WAV export.
// Both read the original asset; nothing here changes it.
import { CYCLE, harmonics, additive, normalizeCycle } from "./views.ts";

/** Estimate the period (in frames) of x[a..a+n) by normalised autocorrelation between minHz and maxHz. */
export function estimatePeriod(x: ArrayLike<number>, a: number, n: number, sr: number, minHz = 40, maxHz = 2000) {
  const lo = Math.max(2, Math.floor(sr / maxHz)), hi = Math.min(Math.floor(n / 2), Math.ceil(sr / minHz));
  let best = 0, bestLag = 0;
  const corr = (lag: number) => { let s = 0, e1 = 0, e2 = 0; for (let i = 0; i + lag < n; i++) { const u = x[a + i], v = x[a + i + lag]; s += u * v; e1 += u * u; e2 += v * v; } return s / Math.sqrt(e1 * e2 + 1e-12); };
  const c = new Float64Array(hi + 2);
  for (let lag = lo; lag <= hi; lag++) c[lag] = corr(lag);
  // the first strong peak (avoids octave errors at multiples of the period)
  for (let lag = lo; lag <= hi; lag++) if (c[lag] > best) { best = c[lag]; bestLag = lag; }
  for (let lag = lo + 1; lag < hi; lag++) if (c[lag] > 0.9 * best && c[lag] >= c[lag - 1] && c[lag] >= c[lag + 1]) { bestLag = lag; break; }
  if (!bestLag) return null;
  // parabolic refinement
  const y0 = c[bestLag - 1] ?? 0, y1 = c[bestLag], y2 = c[bestLag + 1] ?? 0, d = y0 - 2 * y1 + y2;
  return { period: bestLag + (Math.abs(d) > 1e-12 ? 0.5 * (y0 - y2) / d : 0), confidence: best };
}

/** One cycle from a sample region: the loudest stretch, its period by autocorrelation, resampled to
 *  CYCLE points from a rising zero crossing, then rebuilt from its first `H` harmonics so the result is
 *  band-limited and wraps without a jump. */
export function extractCycle(x: Float32Array, sr: number, start: number, end: number, H = 48) {
  const st = Math.max(0, Math.floor(start)), en = Math.min(x.length, Math.floor(end)), win = Math.min(en - st, Math.floor(sr * 0.25));
  if (win < 256) return null;
  // loudest window of the region
  let a = st, bestE = -1;
  for (let p = st; p + win <= en; p += Math.max(1, Math.floor(win / 4))) { let e = 0; for (let i = p; i < p + win; i += 4) e += x[i] * x[i]; if (e > bestE) { bestE = e; a = p; } }
  const est = estimatePeriod(x, a, win, sr); if (!est) return null;
  let z = a; for (let i = a + 1; i < a + win - est.period * 2; i++) if (x[i - 1] <= 0 && x[i] > 0) { z = i; break; }
  const cyc = new Array<number>(CYCLE);
  for (let i = 0; i < CYCLE; i++) { const p = z + (i / CYCLE) * est.period, i0 = Math.floor(p), f = p - i0; cyc[i] = (x[i0] ?? 0) * (1 - f) + (x[i0 + 1] ?? 0) * f; }
  const { amp, ph } = harmonics(cyc, H);
  return { cycle: normalizeCycle(additive(amp, ph)), hz: sr / est.period, confidence: est.confidence };
}

export interface RegionEdit { start: number; end: number; reverse: boolean; fadeIn: number; fadeOut: number; gainDb: number }
/** The edited region as new channel data (for export): trim, reverse, linear fades, gain. */
export function renderRegion(chs: Float32Array[], sr: number, e: RegionEdit): Float32Array[] {
  const len = chs[0].length, a = Math.max(0, Math.floor(e.start * len)), b = Math.max(a + 1, Math.min(len, Math.floor(e.end * len)));
  const n = b - a, fi = Math.floor(e.fadeIn * sr), fo = Math.floor(e.fadeOut * sr), g = Math.pow(10, e.gainDb / 20);
  return chs.map(c => {
    const out = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      const v = e.reverse ? c[b - 1 - i] : c[a + i];
      let k = g; if (fi > 0 && i < fi) k *= i / fi; if (fo > 0 && n - 1 - i < fo) k *= (n - 1 - i) / fo;
      out[i] = v * k;
    }
    return out;
  });
}
