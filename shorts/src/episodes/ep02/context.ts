import timing from "../../../episodes/ep02-muscle-robots/timing.json";
import episode from "../../../episodes/ep02-muscle-robots/episode.json";
import { CaptionCue } from "../../engine/captions";
import { freqColor } from "../../engine/util";

export const FPS = 30;
export const LOOP = 0.8;  // seconds of dissolve from the last shot back into the first frame
export const OUTRO = 0.45;   // seconds held after the last line before/into the loop
export const DURATION = Math.round((timing.duration + OUTRO) * FPS) / FPS;

type Line = { id: string; text: string; caption: string[]; start: number; end: number; gapAfter: number; words?: number[] };
export const LINES: Record<string, Line> = {};
for (const l of episode.lines) {
  const tm = timing.lines.find((x) => x.id === l.id)!;
  LINES[l.id] = { ...l, start: tm.start, end: tm.end, words: (tm as { words?: number[] }).words } as Line;
}

/** Start time of word i of a line (from tts.py's pause-snapped word timings, else by characters). */
export function wordT(id: string, i: number) {
  const L = LINES[id]; const words = L.text.split(/\s+/);
  if (L.words && L.words.length === words.length) return L.words[Math.min(i, words.length - 1)];
  const total = L.text.length; let c = 0;
  for (let k = 0; k < Math.min(i, words.length); k++) c += words[k].length + 1;
  return L.start + (L.end - L.start) * (c / total);
}

/** Start time of the first word of a line that starts with `w` (case/punctuation ignored). */
export function wordOf(id: string, w: string, nth = 0) {
  const words = LINES[id].text.split(/\s+/).map((x) => x.toLowerCase().replace(/[^a-z']/g, ""));
  let n = -1;
  const i = words.findIndex((x) => x === w.toLowerCase() && ++n === nth);
  if (i < 0) throw new Error(`word ${w} not in line ${id}`);
  return wordT(id, i);
}

const ACCENT: Record<string, string> = {
  hook: "#ff9db0", cyber: "#7fd8ff", robots: "#ffd27a", design: "#7fd8ff", fibres: "#ff7a8c",
  bigger: "#ffd27a", diffuse: "#8fd0ff", vessels: "#ff6b6b", arm: "#9dffb8", outro: "#ffd27a",
};
export { freqColor };

/** Caption cues: each chunk is an exact run of the line's words, shown from its first spoken word
 *  until the next chunk starts (the last one lingers a little into the gap). */
export function captionCues(): CaptionCue[] {
  const cues: CaptionCue[] = [];
  for (const l of Object.values(LINES)) {
    let wi = 0;
    // lead the voice slightly: the chunk is fully built by the time its first word is heard
    const starts = l.caption.map((c) => { const s = wordT(l.id, wi) - 0.18; wi += c.split(/\s+/).length; return s; });
    l.caption.forEach((c, k) => {
      const end = k + 1 < starts.length ? starts[k + 1] : l.end + Math.min(0.45, l.gapAfter * 0.8);
      cues.push({ text: c, start: starts[k], end, accent: ACCENT[l.id] });
    });
  }
  return cues;
}
