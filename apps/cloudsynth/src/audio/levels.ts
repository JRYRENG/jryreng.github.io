// Level measurement and bounded audition level matching. Pure functions, unit-tested.

/** Peak and RMS of a buffer (no allocation). */
export function measure(buf: Float32Array): { peak: number; rms: number } {
  let pk = 0, s = 0;
  for (let i = 0; i < buf.length; i++) { const v = buf[i], a = v < 0 ? -v : v; if (a > pk) pk = a; s += v * v; }
  return { peak: pk, rms: Math.sqrt(s / Math.max(1, buf.length)) };
}
export const toDb = (x: number) => (x > 1e-9 ? 20 * Math.log10(x) : -180);
export const fromDb = (db: number) => Math.pow(10, db / 20);

export const LEVEL_MATCH = { target: -20, maxBoost: 9, maxCut: -6, silence: -60 };

/** Gain that brings a soloed track's measured loudness to a common target. Bounded both ways; on silence
 *  (below -60 dBFS RMS) it returns `hold` (the previous gain), so gaps between notes never pump. */
export function levelMatchGain(rmsDb: number, hold = 1, o = LEVEL_MATCH): number {
  if (!(rmsDb > o.silence)) return hold;
  return fromDb(Math.max(o.maxCut, Math.min(o.maxBoost, o.target - rmsDb)));
}

/** Smoothed loudness follower over ~1.5 s, on power, ignoring silent reads. */
export class LoudnessFollower {
  power = 0; seen = false;
  push(rms: number, dt: number, tau = 1.5) {
    if (toDb(rms) <= LEVEL_MATCH.silence) return this.db();
    const a = 1 - Math.exp(-dt / tau), p = rms * rms;
    this.power = this.seen ? this.power + (p - this.power) * a : p; this.seen = true;
    return this.db();
  }
  db() { return this.seen ? 10 * Math.log10(Math.max(1e-18, this.power)) : -180; }
  reset() { this.power = 0; this.seen = false; }
}
