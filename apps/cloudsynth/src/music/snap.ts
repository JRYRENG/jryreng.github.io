// Piano-roll pitch grid: root and scale for highlighting and snapping. Three independent ideas:
//   highlight  shade the rows that belong to the scale (visual only)
//   enforce    new and moved notes land on scale tones
//   quantize   timing grid (beats), unrelated to pitch
// Changing the scale never edits notes; `conform` is the explicit operation that does. Pure.
import type { Music, Note, PitchSnap, SnapScale } from "../state/project.ts";
import { scaleOf } from "./theory.ts";

export const SNAP_SCALES: Record<Exclude<SnapScale, "custom">, number[]> = {
  major: [0, 2, 4, 5, 7, 9, 11], minor: [0, 2, 3, 5, 7, 8, 10],
  harmonicMinor: [0, 2, 3, 5, 7, 8, 11], melodicMinor: [0, 2, 3, 5, 7, 9, 11],
  pentatonic: [0, 2, 4, 7, 9], minorPentatonic: [0, 3, 5, 7, 10],
  dorian: [0, 2, 3, 5, 7, 9, 10], phrygian: [0, 1, 3, 5, 7, 8, 10], lydian: [0, 2, 4, 6, 7, 9, 11],
  mixolydian: [0, 2, 4, 5, 7, 9, 10], locrian: [0, 1, 3, 5, 6, 8, 10],
  chromatic: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11],
};
export const SNAP_LABEL: Record<SnapScale, string> = {
  major: "Major", minor: "Natural minor", harmonicMinor: "Harmonic minor", melodicMinor: "Melodic minor",
  pentatonic: "Major pentatonic", minorPentatonic: "Minor pentatonic", dorian: "Dorian (mode)", phrygian: "Phrygian (mode)",
  lydian: "Lydian (mode)", mixolydian: "Mixolydian (mode)", locrian: "Locrian (mode)", chromatic: "Chromatic", custom: "Custom",
};

/** Root pitch class and the scale's intervals, following the song when `follow` is on. */
export function snapGrid(s: PitchSnap, m: Pick<Music, "key" | "scale">): { root: number; intervals: number[] } {
  if (s.follow) return { root: m.key, intervals: scaleOf(m.scale) };
  if (s.scale === "custom") { const iv = s.custom.map((on, i) => (on ? i : -1)).filter(i => i >= 0); return { root: s.root, intervals: iv.length ? iv : [0] }; }
  return { root: s.root, intervals: SNAP_SCALES[s.scale] ?? SNAP_SCALES.major };
}

export const pcOf = (p: number) => ((p % 12) + 12) % 12;
export function inGrid(p: number, g: { root: number; intervals: number[] }) { return g.intervals.includes(pcOf(p - g.root)); }

/** Nearest scale tone (ties go down, so a click between two tones is predictable). */
export function snapPitch(p: number, g: { root: number; intervals: number[] }) {
  if (inGrid(p, g)) return p;
  for (let d = 1; d <= 6; d++) { if (inGrid(p - d, g)) return p - d; if (inGrid(p + d, g)) return p + d; }
  return p;
}

/** Timing quantization on its own grid (beats). 0 = free. */
export const quantizeBeat = (b: number, grid: number) => (grid > 0 ? Math.round(b / grid) * grid : b);

/** The explicit "conform to scale": every out-of-scale note moves to the nearest scale tone. Returns how many moved. */
export function conform(notes: Note[], g: { root: number; intervals: number[] }) {
  let moved = 0;
  for (const n of notes) { const q = snapPitch(n.pitch, g); if (q !== n.pitch) { n.pitch = q; moved++; } }
  return moved;
}
