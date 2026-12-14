// Scales, chords, quantisation and voice leading. Pure.
export const SCALES: Record<string, number[]> = {
  major: [0, 2, 4, 5, 7, 9, 11], dorian: [0, 2, 3, 5, 7, 9, 10], phrygian: [0, 1, 3, 5, 7, 8, 10], lydian: [0, 2, 4, 6, 7, 9, 11],
  mixolydian: [0, 2, 4, 5, 7, 9, 10], minor: [0, 2, 3, 5, 7, 8, 10], locrian: [0, 1, 3, 5, 6, 8, 10],
  "harmonic minor": [0, 2, 3, 5, 7, 8, 11], "melodic minor": [0, 2, 3, 5, 7, 9, 11],
  "pentatonic major": [0, 2, 4, 7, 9], "pentatonic minor": [0, 3, 5, 7, 10], hirajoshi: [0, 2, 3, 7, 8], "in sen": [0, 1, 5, 7, 10],
};
export const NOTE_NAMES = ["C", "C♯", "D", "E♭", "E", "F", "F♯", "G", "A♭", "A", "B♭", "B"];
export const noteName = (m: number) => `${NOTE_NAMES[((m % 12) + 12) % 12]}${Math.floor(m / 12) - 1}`;

export function scaleOf(name: string) { return SCALES[name] ?? SCALES.major; }

/** MIDI note of scale degree d (any integer, wraps across octaves) above the key's octave `base`. */
export function degreeToMidi(key: number, scale: number[], d: number, base = 60) {
  const n = scale.length, o = Math.floor(d / n), i = ((d % n) + n) % n;
  return base + key + scale[i] + 12 * o;
}

/** Nearest in-scale MIDI note to a (possibly fractional) MIDI pitch. */
export function quantize(m: number, key: number, scale: number[]) {
  let best = Math.round(m), bd = 1e9;
  for (let o = -1; o <= 1; o++) for (const s of scale) {
    const c = Math.floor((m - key) / 12) * 12 + key + s + o * 12, d = Math.abs(c - m);
    if (d < bd) { bd = d; best = c; }
  }
  return best;
}
export const inScale = (m: number, key: number, scale: number[]) => scale.includes((((m - key) % 12) + 12) % 12);

/** Chord on degree `root` (0-based), stacked in scale thirds: size 3 triad, 4 seventh, 5 ninth. Returns degrees. */
export function chordDegrees(root: number, size = 3) { return Array.from({ length: size }, (_, i) => root + i * 2); }
export function chordPitchClasses(key: number, scale: number[], root: number, size = 3) {
  return chordDegrees(root, size).map(d => (((degreeToMidi(key, scale, d, 0)) % 12) + 12) % 12);
}

/** Voice a chord near the previous voicing: minimises total movement within [lo, hi]. */
export function voiceLead(prev: number[], pcs: number[], lo = 50, hi = 77, voices = 4) {
  const candidates: number[] = [];
  for (let m = lo; m <= hi; m++) if (pcs.includes(m % 12)) candidates.push(m);
  if (!prev.length) {
    const mid = (lo + hi) / 2, out: number[] = [];
    for (let i = 0; i < voices; i++) { const pc = pcs[i % pcs.length]; let best = candidates[0], bd = 1e9; for (const c of candidates) if (c % 12 === pc && !out.includes(c) && Math.abs(c - (mid - 6 + i * 4)) < bd) { bd = Math.abs(c - (mid - 6 + i * 4)); best = c; } out.push(best); }
    return out.sort((a, b) => a - b);
  }
  const out: number[] = [];
  const used = new Set<number>();
  for (const p of [...prev].sort((a, b) => a - b).slice(0, voices)) {
    let best = -1, bd = 1e9;
    for (const c of candidates) { if (out.includes(c)) continue; const pcCount = out.filter(o => o % 12 === c % 12).length; const d = Math.abs(c - p) + pcCount * 3 + (used.has(c % 12) ? 0.5 : 0); if (d < bd) { bd = d; best = c; } }
    if (best >= 0) { out.push(best); used.add(best % 12); }
  }
  // make sure the root and third are present
  for (const pc of pcs.slice(0, 2)) if (!out.some(o => o % 12 === pc)) {
    let wi = 0, wd = -1; out.forEach((o, i) => { const dup = out.filter(x => x % 12 === o % 12).length; if (dup > wd) { wd = dup; wi = i; } });
    let best = out[wi], bd = 1e9; for (const c of candidates) if (c % 12 === pc && Math.abs(c - out[wi]) < bd) { bd = Math.abs(c - out[wi]); best = c; }
    out[wi] = best;
  }
  return out.sort((a, b) => a - b);
}

export const ROMAN = ["I", "ii", "iii", "IV", "V", "vi", "vii°"];
