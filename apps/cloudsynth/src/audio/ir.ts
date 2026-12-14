/** Synthetic stereo impulse response, shared by the main reverb, the ambience reverb and Sky FX. */
export function makeIR(ctx: BaseAudioContext, seconds: number, damp: number, seed = 3) {
  const fs = ctx.sampleRate, n = Math.max(1, Math.round(seconds * fs)), buf = ctx.createBuffer(2, n, fs);
  let s = seed;
  const rnd = () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296 * 2 - 1; };
  for (let c = 0; c < 2; c++) {
    const d = buf.getChannelData(c); let lp = 0;
    for (let i = 0; i < n; i++) {
      const t = i / fs, decay = Math.exp(-t * 6.9 / seconds);
      const a = 0.25 + 0.7 * damp * Math.min(1, t * 2); // gets darker as it decays
      lp = lp + (rnd() - lp) * (1 - a);
      d[i] = lp * decay * (t < 0.012 ? t / 0.012 : 1) * 0.5;
    }
  }
  return buf;
}
