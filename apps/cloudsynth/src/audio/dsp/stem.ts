// A stem player for the audio thread: one stereo recording (already at the context's rate) that follows
// the transport. The main thread sends "seek" events (the song position, in seconds from the stem's
// start, at an audio time) every scheduler window; the player jumps only when it has drifted (a loop
// wrap, a relocation, a tempo change), with a short crossfade so jumps never click. Trim, gain, fades
// and reverse are applied on the fly: the recording itself is never changed. Speed is always 1:1
// (there is no time-stretch). Pure code, unit-tested.

export interface StemSettings { start: number; end: number; gain: number; fadeIn: number; fadeOut: number; reverse: boolean }
export type StemEvent =
  | { t: "seek"; time: number; pos: number }
  | { t: "allOff"; time: number }
  | { t: "stem"; time: number; s: StemSettings };

const XFADE = 128; // samples

export class StemCore {
  readonly sr: number; L: Float32Array | null = null; R: Float32Array | null = null;
  events: StemEvent[] = [];
  s: StemSettings = { start: 0, end: 1, gain: 0, fadeIn: 0, fadeOut: 0, reverse: false };
  playing = false; pos = 0; // samples into the region
  private fade = 0; private fadeDir = 0; private lin = 1;
  peak = 0;
  constructor(sr: number) { this.sr = sr; }
  setBuffer(chs: Float32Array[] | null) { this.L = chs?.[0] ?? null; this.R = chs?.[1] ?? chs?.[0] ?? null; }
  push(e: StemEvent) {
    const ev = this.events; let i = ev.length;
    while (i > 0 && ev[i - 1].time > e.time) i--;
    ev.splice(i, 0, e);
  }
  private apply(e: StemEvent) {
    if (e.t === "stem") { this.s = e.s; this.lin = Math.pow(10, e.s.gain / 20); return; }
    if (e.t === "allOff") { if (this.playing) { this.fadeDir = -1; } return; }
    const target = e.pos * this.sr;
    if (this.playing && this.fadeDir >= 0 && Math.abs(target - this.pos) < this.sr * 0.002) return; // in step: keep going
    this.pos = target; this.playing = true; this.fade = 0; this.fadeDir = 1;
  }
  private sample(ch: Float32Array, i: number, n: number) {
    if (i < 0 || i >= n) return 0;
    const len = ch.length, a = Math.floor(this.s.start * len), b = Math.max(a, Math.floor(this.s.end * len));
    const j = this.s.reverse ? b - 1 - i : a + i;
    return j >= a && j < b ? ch[j] : 0;
  }
  /** fills L/R (and an optional mono raw output) for n frames starting at audio time t0 */
  process(oL: Float32Array, oR: Float32Array, raw: Float32Array | null, n: number, t0: number) {
    const L = this.L, R = this.R, sr = this.sr;
    const len = L ? L.length : 0, region = L ? Math.max(0, Math.floor(this.s.end * len) - Math.floor(this.s.start * len)) : 0;
    const fi = Math.max(1, this.s.fadeIn * sr), fo = Math.max(1, this.s.fadeOut * sr);
    for (let k = 0; k < n; k++) {
      const t = t0 + k / sr;
      while (this.events.length && this.events[0].time <= t) this.apply(this.events.shift()!);
      let l = 0, r = 0;
      if (this.playing && L && R) {
        const i = Math.floor(this.pos);
        if (i >= 0 && i < region) {
          const env = Math.min(1, (i + 1) / fi, (region - i) / fo) * this.lin * (this.fade / XFADE);
          l = this.sample(L, i, region) * env; r = this.sample(R, i, region) * env;
        }
        this.pos += 1;
        if (this.fadeDir > 0 && this.fade < XFADE) this.fade++;
        else if (this.fadeDir < 0) { if (--this.fade <= 0) { this.fade = 0; this.fadeDir = 0; this.playing = false; } }
      }
      oL[k] = l; oR[k] = r; if (raw) raw[k] = 0.5 * (l + r);
      const a = Math.abs(l) > Math.abs(r) ? Math.abs(l) : Math.abs(r); if (a > this.peak) this.peak = a;
    }
  }
}
