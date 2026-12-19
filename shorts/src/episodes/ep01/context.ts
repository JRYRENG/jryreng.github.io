import timing from "../../../episodes/ep01-cochlea/timing.json";
import episode from "../../../episodes/ep01-cochlea/episode.json";
import { CaptionCue } from "../../engine/captions";
import { freqColor } from "../../engine/util";

export const FPS = 30;
export const LOOP = 0.8;  // seconds of dissolve from the last shot back into the first frame
export const OUTRO = 4.6;   // seconds of wordless finale (full-ear cutaway) after the last line
export const DURATION = Math.round((timing.duration + OUTRO) * FPS) / FPS;

type Line = { id: string; text: string; caption: string[]; start: number; end: number; gapAfter: number };
export const LINES: Record<string, Line> = {};
for (const l of episode.lines) {
  const tm = timing.lines.find((x) => x.id === l.id)!;
  LINES[l.id] = { ...l, start: tm.start, end: tm.end } as Line;
}

/** Approximate start time of word i of a line (proportional to characters spoken). */
export function wordT(id: string, i: number) {
  const L = LINES[id]; const words = L.text.split(/\s+/);
  const total = L.text.length; let c = 0;
  for (let k = 0; k < Math.min(i, words.length); k++) c += words[k].length + 1;
  return L.start + (L.end - L.start) * (c / total);
}

const ACCENT: Record<string, string> = {
  hook: "#ffd27a", canal: "#ff9db0", bones: "#f3dca6", unroll: "#7fd8ff", treble: "#b58cff",
  bass: "#ff7a5c", place: "#9dffb8", hair: "#ffe14d", reveal: "#ffd27a",
};
export { freqColor };

/** Caption cues: each line's caption chunks spread over the line, weighted by length. */
export function captionCues(): CaptionCue[] {
  const cues: CaptionCue[] = [];
  for (const l of Object.values(LINES)) {
    const span = l.end - l.start + Math.min(0.5, l.gapAfter * 0.8);
    const total = l.caption.reduce((a, c) => a + c.length + 6, 0);
    let t = l.start - 0.05;
    for (const c of l.caption) {
      const d = span * ((c.length + 6) / total);
      cues.push({ text: c, start: t, end: t + d - 0.08, accent: ACCENT[l.id] });
      t += d;
    }
  }
  return cues;
}
