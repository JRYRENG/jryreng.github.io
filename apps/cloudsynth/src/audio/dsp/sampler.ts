// Sampler geometry shared by the instrument worklet and the editor: the play region of a voice (the
// trimmed sample, or one slice of it), its loop span and the fade gain at a position. All positions
// are in source frames; the stored parameters are fractions of the whole file, so edits never touch
// the original audio (non-destructive).
export const SAMPLE_MODES = ["pitched", "oneshot", "loop", "sliced"] as const;
export type SampleModeName = (typeof SAMPLE_MODES)[number];
/** engine number for a mode name */
export const sampleModeIndex = (m: SampleModeName) => SAMPLE_MODES.indexOf(m);

export interface SamplerParams {
  sampleMode: number;       // 0 pitched, 1 one-shot, 2 loop, 3 sliced
  sampleStart: number; sampleEnd: number;   // trim, 0..1 of the file
  sampleLoopStart: number; sampleLoopEnd: number; // loop span, 0..1 of the file (clamped into the trim)
  sampleSlices: number; sampleReverse: number;
  sampleFadeIn: number; sampleFadeOut: number;   // seconds
}

/** The frames a voice plays: [start, end) of the trimmed sample or of one slice. */
export function playRegion(P: SamplerParams, len: number, slice: number): [number, number] {
  const st = Math.max(0, Math.min(len - 2, P.sampleStart * len)), en = Math.max(st + 64, Math.min(len, P.sampleEnd * len));
  if (P.sampleMode === 3 && P.sampleSlices > 1) { const sl = (en - st) / P.sampleSlices; return [st + sl * slice, st + sl * (slice + 1)]; }
  return [st, en];
}
/** The loop span inside the play region (loop mode only). */
export function loopSpan(P: SamplerParams, len: number, rs: number, re: number): [number, number] {
  let a = Math.max(rs, Math.min(re - 32, P.sampleLoopStart * len)), b = Math.min(re, Math.max(a + 32, P.sampleLoopEnd * len));
  if (!(b > a)) { a = rs; b = re; }
  return [a, b];
}
/** Linear fades at the start and the end of the region, in the direction of play. A looping voice
 *  only fades in (its end is the loop, not a cut). */
export function fadeGain(pos: number, rs: number, re: number, fi: number, fo: number, reverse: boolean, looping: boolean) {
  const fromStart = reverse ? re - pos : pos - rs, toEnd = reverse ? pos - rs : re - pos;
  let g = 1;
  if (fi > 0 && fromStart < fi) g *= Math.max(0, fromStart / fi);
  if (!looping && fo > 0 && toEnd < fo) g *= Math.max(0, toEnd / fo);
  return g;
}
