import React from "react";
import * as THREE from "three";
import { PixelComposition, Timeline } from "../../engine/PixelComposition";
import { BAND, FRAME_H, FRAME_W, OverlayItem, SAFE, captionItems } from "../../engine/overlay";
import { applyCam, clamp } from "../../engine/util";
import { DURATION, LINES, LOOP, captionCues, wordOf } from "./context";
import { S, HEX } from "./shots/kit";
import { hookShot, gistShot } from "./shots/hook";
import { labShot, brainShot } from "./shots/lab";
import { decoderShot } from "./shots/decoder";
import { bciShot } from "./shots/bci";
import { outroShot } from "./shots/outro";

export interface Entry { shot: S; start: number; trans?: "dissolve" | "flash"; transDur?: number }
const L = LINES;
export const T = {
  lab: L.meta.start - 0.3, brain: wordOf("scan", "which") - 0.15, dec: L.learn.start - 0.3, gist: L.gist.start - 0.3,
  bci: L.imagine.start - 0.3, out: L.outro.start - 0.3,
};
export const B = {
  cut: wordOf("hook", "parts") - 0.15, scan0: wordOf("hook", "recorded"),
  four: wordOf("scan", "four"), watched: wordOf("scan", "watched"), movies: wordOf("scan", "movies"), blood: wordOf("scan", "blood"),
  revealed: wordOf("meta", "revealed"), december: wordOf("meta", "december"),
  learned: wordOf("learn", "learned"), given: wordOf("generate", "given"), generated: wordOf("generate", "generated"),
  rough: wordOf("generate", "rough"), audio: wordOf("generate", "audio"), meaning: wordOf("generate", "meaning"),
  exact: wordOf("gist", "exact"), gistW: wordOf("gist", "gist"),
  bciW: wordOf("imagine", "brain-computer"), every: wordOf("instead", "every"), person: wordOf("instead", "person"), limited: wordOf("instead", "limited"),
  context: wordOf("instead", "context"), interpret: wordOf("instead", "interpret"), go: wordOf("transform", "this") + 0.1,
  comm: wordOf("transform", "communication"), prost: wordOf("transform", "prosthetics"), but: wordOf("outro", "but"),
};
const CONFIRM = B.go - 0.85;

export function buildEntries(): Entry[] {
  return [
    { shot: hookShot({ cut: B.cut, scan0: B.scan0, scan1: L.hook.end + 0.15, dur: T.lab }), start: 0 },
    { shot: labShot({ meta: B.december - T.lab, four: B.four - T.lab, watched: B.watched - T.lab, movies: B.movies - T.lab, dur: T.brain - T.lab }), start: T.lab, trans: "dissolve", transDur: 0.5 },
    { shot: brainShot({ blood: B.blood - T.brain, dur: T.dec - T.brain }), start: T.brain, trans: "dissolve", transDur: 0.6 },
    { shot: decoderShot({ learned: B.learned - T.dec, given: B.given - T.dec, generated: B.generated - T.dec, rough: B.rough - T.dec, audio: B.audio - T.dec, meaning: B.meaning - T.dec, dur: T.gist - T.dec }), start: T.dec, trans: "dissolve", transDur: 0.5 },
    { shot: gistShot({ exact: B.exact - T.gist, gist: B.gistW - T.gist, dur: T.bci - T.gist }), start: T.gist, trans: "dissolve", transDur: 0.5 },
    { shot: bciShot({ bci: B.bciW - T.bci, instead: B.every - T.bci, person: B.person - T.bci, limited: B.limited - T.bci, context: B.context - T.bci, interpret: B.interpret - T.bci,
      confirm: CONFIRM - T.bci, go: B.go - T.bci, comm: B.comm - T.bci, prost: B.prost - T.bci, dur: T.out - T.bci }), start: T.bci, trans: "dissolve", transDur: 0.5 },
    { shot: outroShot({ but: B.but - T.out, dur: DURATION - T.out }), start: T.out, trans: "dissolve", transDur: 0.6 },
  ];
}

// ---------- screen-space text ----------
const tmpCam = new THREE.PerspectiveCamera(30, 9 / 16, 0.1, 200);
/** Project a world point of `shot` at shot-time lt to frame pixels (pure: recomputes the camera). */
export function proj(shot: S, lt: number, p: THREE.Vector3) {
  tmpCam.fov = shot.camera.fov; tmpCam.updateProjectionMatrix(); applyCam(tmpCam, shot.cam(lt));
  const v = p.clone().project(tmpCam); return { x: (v.x * 0.5 + 0.5) * FRAME_W, y: (-v.y * 0.5 + 0.5) * FRAME_H };
}
const fade = (t: number, a: number, b: number, d = 0.2) => clamp((t - a) / d) * clamp((b - t) / d);
const CX = FRAME_W / 2, SUB_Y = BAND.labelTop + 78, CHIP_Y = BAND.labelBottom + 14;

export function overlayAt(t: number, entries: Entry[]): OverlayItem[] {
  const it: OverlayItem[] = [];
  const label = (key: string, text: string, a: number, b: number, accent = HEX.amber) => { const o = fade(t, a, b); if (o > 0) it.push({ key, kind: "label", text, x: CX, y: BAND.labelTop, opacity: o, accent, rise: (1 - o) * 8 }); };
  const sub = (key: string, text: string, a: number, b: number, y = SUB_Y) => { const o = fade(t, a, b); if (o > 0) it.push({ key, kind: "sub", text, x: CX, y, opacity: o }); };
  const chip = (key: string, text: string, a: number, b: number, accent: string, x = CX, y = CHIP_Y, align: "center" | "left" = "center") => { const o = fade(t, a, b, 0.15); if (o > 0) it.push({ key, kind: "callout", text, x, y, opacity: o, accent, align, rise: (1 - o) * 6 }); };
  // hook
  label("l-hook", "BRAIN ACTIVITY → VIDEO", 0.15, T.lab + 0.2);
  sub("s-hook0", "the movie · illustration", 0.15, B.cut, SUB_Y);
  sub("s-hook1", "rough reconstruction · illustration", B.cut, T.lab + 0.2, SUB_Y);
  // lab: research card
  label("l-meta", "META RESEARCH · DEC 10, 2026", B.december - 0.15, B.four - 0.25);
  sub("s-meta", "preprint · not a product", B.december, B.four - 0.25);
  {
    const a = B.revealed - 0.1, b = L.meta.end + 0.35; const o = fade(t, a, b, 0.3);
    if (o > 0) { const slide = (1 - clamp((t - a) / 0.35)) + (1 - clamp((b - t) / 0.35));
      it.push({ key: "card", kind: "source", text: "Brain Perception Decoder\nvideo, sound and language\nfrom fMRI · Careil et al. 2026", x: CX + slide * 60, y: CHIP_Y + 10, opacity: o, maxW: 700 }); }
  }
  label("l-scan", "4 VOLUNTEERS · fMRI", B.four - 0.1, T.dec + 0.2, HEX.cyan);
  sub("s-scan", "measures blood-oxygen changes", B.blood - 0.15, T.dec + 0.2);
  // decoder
  label("l-dec", "BRAIN PATTERNS → DECODER", T.dec + 0.25, B.generated, HEX.cyan);
  label("l-out", "VIDEO · SOUND · MEANING", B.rough - 0.2, T.gist + 0.2, HEX.amber);
  sub("s-dec", "illustration, not study output", T.dec + 0.25, T.gist + 0.2);
  {
    const e = entries[3]; const lt = t - e.start;
    if (lt > B.generated - T.dec + 1.0 && t < T.gist + 0.2) {
      const plate = proj(e.shot, lt, new THREE.Vector3(0, 1.75, 0.2)), wave = proj(e.shot, lt, new THREE.Vector3(0, 0.55, 0.2)), card = proj(e.shot, lt, new THREE.Vector3(0, -0.45, 0.25));
      chip("c-video", "video", B.rough - 0.1, T.gist + 0.2, HEX.amber, SAFE.x0 + 4, plate.y - 26, "left");
      chip("c-sound", "sound", B.audio - 0.1, T.gist + 0.2, HEX.amber, SAFE.x0 + 4, wave.y - 26, "left");
      chip("c-mean", "meaning", B.meaning - 0.1, T.gist + 0.2, HEX.violet, SAFE.x0 + 4, card.y - 26, "left");
      const o = fade(t, B.meaning + 0.1, T.gist + 0.2);
      if (o > 0) it.push({ key: "mean-text", kind: "sub", text: "someone walking\nbeside water", x: card.x, y: card.y, anchor: "middle", opacity: o, maxW: 470 });
    }
  }
  // gist
  label("l-gist", "GIST ≠ EXACT RECONSTRUCTION", B.exact - 0.25, T.bci + 0.1, HEX.amber);
  {
    const e = entries[4]; const lt = t - e.start;
    const top = proj(e.shot, lt, new THREE.Vector3(-4.3, 0.5, -7.2 - 2.8)), bot = proj(e.shot, lt, new THREE.Vector3(-4.3, 0.5, 0.4 - 2.8));
    chip("c-orig", "original · illustration", T.gist + 0.2, T.bci + 0.1, HEX.ivory, SAFE.x0 + 4, top.y - 52, "left");
    chip("c-rec", "reconstruction · illustration", T.gist + 0.35, T.bci + 0.1, HEX.cyan, SAFE.x0 + 4, bot.y - 52, "left");
  }
  // BCI concept (one step chip at a time)
  label("l-bci", "FUTURE CONCEPT", T.bci + 0.15, T.out + 0.2, HEX.violet);
  sub("s-bci", "intent + context → assisted action", T.bci + 0.3, T.out + 0.2);
  const steps: [string, number, number, string][] = [
    ["brain-computer interface", B.bciW - 0.1, B.every - 0.1, HEX.cyan],
    ["no step-by-step commands", B.every - 0.1, B.limited - 0.15, HEX.violet],
    ["limited neural signal", B.limited - 0.15, B.context - 0.15, HEX.cyan],
    ["camera sees the scene", B.context - 0.15, B.interpret - 0.1, HEX.cyan],
    ["AI proposes: pick up cube?", B.interpret - 0.1, CONFIRM, HEX.amber],
    ["person confirms", CONFIRM, B.comm - 0.15, HEX.cyan],
    ["communication aids", B.comm - 0.15, B.prost - 0.15, HEX.amber],
    ["prosthetics", B.prost - 0.15, T.out + 0.2, HEX.amber],
  ];
  steps.forEach(([s, a, b, c], i) => chip("step" + i, s, a, b, c));
  // outro
  {
    const a = B.but - 0.2; const o = fade(t, a, DURATION + 1);
    if (o > 0) it.push({ key: "title", kind: "title", text: "NOT MIND READING\nNEURAL DECODING", x: CX, y: BAND.labelTop, opacity: o });
    const so = fade(t, a + 1.2, DURATION + 1);
    if (so > 0) it.push({ key: "src", kind: "source", text: "Careil et al. (2026), Brain Perception Decoder\n— preprint. Scenes are illustrations.", x: CX, y: 1060, opacity: so, maxW: 864 });
    const to = fade(t, a + 2.6, DURATION + 1);
    if (to > 0) it.push({ key: "tag", kind: "tag", text: "JRYRENG", x: CX, y: 1212, opacity: to * 0.9 });
  }
  it.push(...captionItems(captionCues(), t));
  // loop: everything fades as the last shot dissolves back into the first
  const lf = 1 - clamp((t - (DURATION - LOOP)) / 0.45);
  return it.map((x) => ({ ...x, opacity: x.opacity * lf }));
}

export function buildEp03(): Timeline {
  return { entries: buildEntries(), loopDur: LOOP };
}

export const Ep03: React.FC<{ diag?: boolean }> = ({ diag }) => {
  const ref = React.useRef<Entry[] | null>(null);
  const build = () => { const e = buildEntries(); ref.current = e; return { entries: e, loopDur: LOOP } as Timeline; };
  const overlay = (t: number) => (ref.current ? overlayAt(t, ref.current) : []);
  return <PixelComposition build={build} overlay={overlay} diag={diag} />;
};
export { DURATION };
