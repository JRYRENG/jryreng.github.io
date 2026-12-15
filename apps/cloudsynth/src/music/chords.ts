// Chord symbols for explicit progressions. Chords are absolute (a root pitch class and a quality), so a
// progression can borrow tones from outside the song's scale (the C♯ of A7 in D minor). The piano roll's
// pitch snap never applies to them: it only constrains notes you write by hand.

/** a chord in a progression: root pitch class, quality, optional slash bass, and its length in beats */
export interface ChordSpec { root: number; quality: string; bass?: number; beats: number }

/** semitones above the root: [chord tones], [extensions used by the keys voicing] */
export const QUALITIES: Record<string, { tones: number[]; ext: number[] }> = {
  "": { tones: [0, 4, 7], ext: [0, 4, 7, 14] },
  m: { tones: [0, 3, 7], ext: [0, 3, 7, 14] },
  "5": { tones: [0, 7], ext: [0, 7, 14] },
  dim: { tones: [0, 3, 6], ext: [0, 3, 6, 9] },
  aug: { tones: [0, 4, 8], ext: [0, 4, 8, 14] },
  sus2: { tones: [0, 2, 7], ext: [0, 2, 7, 14] },
  sus4: { tones: [0, 5, 7], ext: [0, 5, 7, 14] },
  "6": { tones: [0, 4, 7, 9], ext: [0, 4, 7, 9, 14] },
  m6: { tones: [0, 3, 7, 9], ext: [0, 3, 7, 9, 14] },
  // dominants get no natural 9th: in minor keys it clashes with the scale (A7 in D minor: B♮ vs B♭)
  "7": { tones: [0, 4, 7, 10], ext: [0, 4, 7, 10] },
  maj7: { tones: [0, 4, 7, 11], ext: [0, 4, 7, 11, 14] },
  m7: { tones: [0, 3, 7, 10], ext: [0, 3, 7, 10, 14] },
  m7b5: { tones: [0, 3, 6, 10], ext: [0, 3, 6, 10] },
  "9": { tones: [0, 4, 7, 10, 14], ext: [0, 4, 7, 10, 14] },
  maj9: { tones: [0, 4, 7, 11, 14], ext: [0, 4, 7, 11, 14] },
  m9: { tones: [0, 3, 7, 10, 14], ext: [0, 3, 7, 10, 14] },
  add9: { tones: [0, 4, 7, 14], ext: [0, 4, 7, 14] },
  "7sus4": { tones: [0, 5, 7, 10], ext: [0, 5, 7, 10] },
};
const NOTES: Record<string, number> = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };
const NAMES = ["C", "C♯", "D", "E♭", "E", "F", "F♯", "G", "A♭", "A", "B♭", "B"];

function parseNote(s: string): [number, string] | null {
  const m = /^([A-G])([#♯b♭]?)/.exec(s); if (!m) return null;
  return [(NOTES[m[1]] + (m[2] === "#" || m[2] === "♯" ? 1 : m[2] === "b" || m[2] === "♭" ? -1 : 0) + 12) % 12, s.slice(m[0].length)];
}
/** "Dm9", "Bbmaj7", "A7sus4", "A7/C#" (slash bass) → a chord; null if not understood */
export function parseChord(sym: string, beats = 4): ChordSpec | null {
  const s = sym.trim().replace("Δ", "maj7").replace(/^([A-G][#♯b♭]?)min/, "$1m").replace(/^([A-G][#♯b♭]?)-/, "$1m");
  const r = parseNote(s); if (!r) return null;
  let [root, rest] = r, bass: number | undefined;
  const slash = rest.indexOf("/");
  if (slash >= 0) { const b = parseNote(rest.slice(slash + 1)); if (!b || b[1]) return null; bass = b[0]; rest = rest.slice(0, slash); }
  if (!(rest in QUALITIES)) return null;
  return { root, quality: rest, bass, beats };
}
/** A progression, one bar per space-separated item; "X/Y" with a full chord after the slash splits the
 *  bar between two chords (A7sus4/A7), while a bare note after it is a slash bass (A7/C#). */
export function parseProgression(text: string, beatsPerBar = 4): ChordSpec[] | null {
  const out: ChordSpec[] = [];
  for (const bar of text.trim().split(/\s+|\s*[|,]\s*/).filter(Boolean)) {
    const whole = parseChord(bar, beatsPerBar);
    if (whole) { out.push(whole); continue; }
    const parts = bar.split("/").map(p => parseChord(p, beatsPerBar / bar.split("/").length));
    if (parts.some(p => !p)) return null;
    out.push(...(parts as ChordSpec[]));
  }
  return out.length ? out : null;
}
export function chordSymbol(c: ChordSpec) { return `${NAMES[c.root]}${c.quality}${c.bass !== undefined ? `/${NAMES[c.bass]}` : ""}`; }
export function progressionText(p: ChordSpec[], beatsPerBar = 4) {
  const out: string[] = []; let i = 0;
  while (i < p.length) { if (p[i].beats < beatsPerBar && p[i + 1] && p[i].beats + p[i + 1].beats === beatsPerBar) { out.push(`${chordSymbol(p[i])}/${chordSymbol(p[i + 1])}`.replace(/♯/g, "#").replace(/♭/g, "b")); i += 2; } else { out.push(chordSymbol(p[i]).replace(/♯/g, "#").replace(/♭/g, "b")); i++; } }
  return out.join(" ");
}
/** pitch classes of the chord tones and of the extended voicing */
export function chordPcs(c: ChordSpec) { const q = QUALITIES[c.quality] ?? QUALITIES[""]; return { tones: q.tones.map(t => (c.root + t) % 12), ext: q.ext.map(t => (c.root + t) % 12) }; }
/** the chord sounding at `beat` in a looping progression */
export function chordAt(p: ChordSpec[], beat: number): { chord: ChordSpec; index: number; start: number; end: number } {
  const total = p.reduce((s, c) => s + c.beats, 0), lap = Math.floor(beat / total), b = beat - lap * total;
  let acc = 0;
  for (let i = 0; i < p.length; i++) { if (b < acc + p[i].beats - 1e-9) return { chord: p[i], index: i, start: lap * total + acc, end: lap * total + acc + p[i].beats }; acc += p[i].beats; }
  return { chord: p[p.length - 1], index: p.length - 1, start: lap * total + total - p[p.length - 1].beats, end: (lap + 1) * total };
}
