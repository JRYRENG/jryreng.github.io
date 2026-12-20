import timing from "../../../episodes/ep03-brain-decoder/timing.json";
import episode from "../../../episodes/ep03-brain-decoder/episode.json";
import { Cue } from "../../engine/overlay";

export const FPS = 30;
export const LOOP = 0.8;
export const OUTRO = 0.45;
export const DURATION = Math.round((timing.duration + OUTRO) * FPS) / FPS;

type Line = { id: string; text: string; caption: string[]; start: number; end: number; gapAfter: number; words: number[] };
export const LINES: Record<string, Line> = {};
for (const l of episode.lines) {
  const tm = timing.lines.find((x) => x.id === l.id)!;
  LINES[l.id] = { ...(l as object), start: tm.start, end: tm.end, words: tm.words } as Line;
}
const norm = (x: string) => x.toLowerCase().replace(/[^a-z0-9'-]/g, "");
/** Start time of the nth word in line `id` equal to `w` (punctuation/case ignored). */
export function wordOf(id: string, w: string, nth = 0) {
  const words = LINES[id].text.split(/\s+/).map(norm); let n = -1;
  const i = words.findIndex((x) => x === norm(w) && ++n === nth);
  if (i < 0) throw new Error(`word ${w} not in line ${id}`);
  return LINES[id].words[i];
}
/** Phrase cues: exact splits of each line, built 0.18 s before the first word is heard, held until the next. */
export function captionCues(): Cue[] {
  const cues: Cue[] = []; const L = Object.values(LINES);
  L.forEach((l, li) => {
    let wi = 0;
    const starts = l.caption.map((c) => { const s = l.words[wi] - 0.18; wi += c.split(/\s+/).length; return s; });
    l.caption.forEach((c, k) => {
      const nextLine = L[li + 1];
      const end = k + 1 < starts.length ? starts[k + 1] : Math.min(l.end + 0.5, nextLine ? nextLine.words[0] - 0.18 : DURATION - 0.3);
      cues.push({ text: c, start: starts[k], end });
    });
  });
  return cues;
}
