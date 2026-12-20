import React from "react";
import * as THREE from "three";
import { PixelComposition, Timeline } from "../../engine/PixelComposition";
import { BAND, FRAME_H, FRAME_W, OverlayItem, SAFE, captionItems } from "../../engine/overlay";
import { applyCam, clamp } from "../../engine/util";
import { DURATION, LINES, LOOP, captionCues, wordOf } from "./context";
import { S, HEX } from "./shots/kit";
import { chatShot, sendShot } from "./shots/phone";
import { dormShot } from "./shots/dorm";
import { curveShot } from "./shots/curve";
import { splitShot, SPLIT } from "./shots/split";
import { weekendShot } from "./shots/weekend";

export interface Entry { shot: S; start: number; trans?: "dissolve" | "flash"; transDur?: number }
const L = LINES;
export const T = {
  dorm: L.cram.start - 0.3, curve: L.curve.start - 0.3, split: L.study.start - 0.3, week: L.plan.start - 0.3, send: L.send.start - 0.3,
};
export const B = {
  group: wordOf("chat", "group"), sunday: wordOf("sunday", "we'll"),
  cram: wordOf("cram", "sunday"), amazing: wordOf("cram", "amazing"), genius: wordOf("cram", "genius"),
  jenga: wordOf("jenga", "jenga"), slippery: wordOf("jenga", "slippery"), blocks: wordOf("jenga", "blocks"),
  brain: wordOf("then", "brain"), thisW: wordOf("then", "this"),
  later: wordOf("curve", "later"), redo: wordOf("curve", "redo"), work: wordOf("curve", "work"),
  known: wordOf("known", "known"), since: wordOf("known", "since"), brain2: wordOf("known", "brain"), updated: wordOf("known", "updated"),
  spreading: wordOf("study", "spreading"), beat: wordOf("study", "beat"), nine: wordOf("study", "nine"),
  most: wordOf("swore", "most"), swore: wordOf("swore", "swore"), confidently: wordOf("swore", "confidently"), incorrectly: wordOf("swore", "incorrectly"),
  plan: wordOf("plan", "plan"), friday: wordOf("plan", "friday"), sleep: wordOf("plan", "sleep"), actually: wordOf("plan", "actually"),
  saturday: wordOf("sat", "saturday"), quiz: wordOf("sat", "quiz"), notes: wordOf("sat", "notes"), sundayW: wordOf("sat", "sunday"), again: wordOf("sat", "again"),
  same: wordOf("stick", "same"), sticks: wordOf("stick", "sticks"),
  send: wordOf("send", "send"), chat: wordOf("send", "chat"), someone: wordOf("send", "someone"),
};
const MONDAY = B.thisW + 0.75;
const rel = (o: Record<string, number>, t0: number) => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, v - t0])) as Record<string, number>;

export function buildEntries(): Entry[] {
  return [
    { shot: chatShot({ group: B.group, sunday: B.sunday, dur: T.dorm }), start: 0 },
    { shot: dormShot({ ...rel({ cram: B.cram, amazing: B.amazing, genius: B.genius, jenga: B.jenga, slippery: B.slippery, blocks: B.blocks, brain: B.brain, thisW: B.thisW, monday: MONDAY }, T.dorm), dur: T.curve - T.dorm } as any), start: T.dorm, trans: "dissolve", transDur: 0.3 },
    { shot: curveShot({ ...rel({ later: B.later, redo: B.redo, work: B.work, known: B.known, since: B.since, brain: B.brain2, updated: B.updated }, T.curve), dur: T.split - T.curve } as any), start: T.curve, trans: "dissolve", transDur: 0.35 },
    { shot: splitShot({ ...rel({ spreading: B.spreading, beat: B.beat, nine: B.nine, most: B.most, swore: B.swore, confidently: B.confidently, incorrectly: B.incorrectly }, T.split), dur: T.week - T.split } as any), start: T.split, trans: "dissolve", transDur: 0.35 },
    { shot: weekendShot({ ...rel({ plan: B.plan, friday: B.friday, sleep: B.sleep, actually: B.actually, saturday: B.saturday, quiz: B.quiz, notes: B.notes, sunday: B.sundayW, again: B.again, same: B.same, sticks: B.sticks }, T.week), dur: T.send - T.week } as any), start: T.week, trans: "dissolve", transDur: 0.35 },
    { shot: sendShot({ send: B.send - T.send, chat: B.chat - T.send, dur: DURATION - T.send }), start: T.send, trans: "dissolve", transDur: 0.35 },
  ];
}

const tmpCam = new THREE.PerspectiveCamera(30, 9 / 16, 0.1, 200);
export function proj(shot: S, lt: number, p: THREE.Vector3) {
  tmpCam.fov = shot.camera.fov; tmpCam.updateProjectionMatrix(); applyCam(tmpCam, shot.cam(lt));
  const v = p.clone().project(tmpCam); return { x: (v.x * 0.5 + 0.5) * FRAME_W, y: (-v.y * 0.5 + 0.5) * FRAME_H };
}
const fade = (t: number, a: number, b: number, d = 0.15) => clamp((t - a) / d) * clamp((b - t) / d);
const CX = FRAME_W / 2, SUB_Y = BAND.labelTop + 78;

export function overlayAt(t: number, entries: Entry[]): OverlayItem[] {
  const it: OverlayItem[] = [];
  const label = (key: string, text: string, a: number, b: number, accent = HEX.amber) => { const o = fade(t, a, b); if (o > 0) it.push({ key, kind: "label", text, x: CX, y: BAND.labelTop, opacity: o, accent, rise: (1 - o) * 8 }); };
  const sub = (key: string, text: string, a: number, b: number) => { const o = fade(t, a, b); if (o > 0) it.push({ key, kind: "sub", text, x: CX, y: SUB_Y, opacity: o }); };
  const chipAt = (key: string, text: string, a: number, b: number, accent: string, e: Entry, p: THREE.Vector3, dy = 0) => {
    const o = fade(t, a, b, 0.12); if (o <= 0) return; const q = proj(e.shot, t - e.start, p);
    it.push({ key, kind: "callout", text, x: Math.min(SAFE.x1 - 150, Math.max(SAFE.x0 + 150, q.x)), y: q.y + dy, anchor: "middle", opacity: o, accent, rise: (1 - o) * 6 });
  };
  const E = entries;
  // chat
  label("l-chat", "FINALS GROUP CHAT", 0.1, T.dorm + 0.15, HEX.blue);
  chipAt("msg", "we'll start sunday", B.sunday - 0.1, T.dorm + 0.15, HEX.blue, E[0], new THREE.Vector3(0.15, -0.3, 0.3));
  // dorm
  label("l-sun", "SUNDAY · 3:00 AM", T.dorm + 0.15, MONDAY);
  label("l-mon", "MONDAY", MONDAY, T.curve + 0.15, HEX.red);
  chipAt("jenga", "memory Jenga", B.jenga - 0.1, B.brain - 0.1, HEX.violet, E[1], new THREE.Vector3(0.95, 3.75, 0.05));
  // curve
  label("l-day", "1 DAY LATER", B.later - 0.25, B.known - 0.1, HEX.cyan);
  chipAt("redo", "2/3 TO REDO", B.redo - 0.05, B.known - 0.1, HEX.red, E[2], new THREE.Vector3(-0.75, 2.05, 0));
  label("l-ebb", "EBBINGHAUS · 1885", B.since - 0.15, T.split + 0.15, HEX.amber);
  chipAt("upd", "brain update: still 1885", B.updated - 0.35, T.split + 0.15, HEX.amber, E[2], new THREE.Vector3(-0.3, 2.35, 0));
  // split
  chipAt("cram", "CRAM", T.split + 0.15, T.week + 0.15, HEX.red, E[3], new THREE.Vector3(SPLIT.L, 3.3, 0));
  chipAt("spaced", "SPACED", T.split + 0.15, T.week + 0.15, HEX.green, E[3], new THREE.Vector3(SPLIT.R, 3.3, 0));
  label("l-nine", "9 / 10: SPACED WON", B.nine - 0.15, B.most - 0.1, HEX.green);
  label("l-72", "72% STILL PICKED CRAMMING", B.most - 0.1, T.week + 0.15, HEX.red);
  chipAt("conf", "confidently", B.confidently - 0.1, B.incorrectly - 0.05, HEX.amber, E[3], new THREE.Vector3(SPLIT.L - 0.55, 2.6, -0.9));
  chipAt("inc", "incorrectly", B.incorrectly - 0.05, T.week + 0.15, HEX.red, E[3], new THREE.Vector3(SPLIT.L - 0.55, 2.6, -0.9));
  // weekend
  label("l-fri", "FRIDAY", T.week + 0.15, B.saturday - 0.2, HEX.blue);
  sub("s-fri", "study a bit → sleep (actually sleep)", B.friday, B.saturday - 0.2);
  label("l-sat", "SATURDAY", B.saturday - 0.2, B.sundayW - 0.2, HEX.amber);
  sub("s-sat", "quiz each other · notes closed", B.quiz - 0.1, B.sundayW - 0.2);
  label("l-sun2", "SUNDAY", B.sundayW - 0.2, B.same - 0.15, HEX.green);
  sub("s-sun2", "do it again", B.again - 0.1, B.same - 0.15);
  label("l-same", "SAME HOURS · IT STICKS", B.same - 0.15, T.send + 0.15, HEX.green);
  // send + end card
  label("l-send", "SEND IT TO THE CHAT", T.send + 0.15, DURATION + 1, HEX.blue);
  {
    const a = B.someone + 0.2; const so = fade(t, a, DURATION + 1, 0.3);
    if (so > 0) it.push({ key: "src", kind: "source", text: "Ebbinghaus (1885) · Kornell (2009),\nApplied Cognitive Psychology", x: CX, y: 1080, opacity: so, maxW: 864 });
    const to = fade(t, a + 0.6, DURATION + 1, 0.3);
    if (to > 0) it.push({ key: "tag", kind: "tag", text: "JRYRENG", x: CX, y: 1210, opacity: to * 0.9 });
  }
  it.push(...captionItems(captionCues(), t));
  const lf = 1 - clamp((t - (DURATION - LOOP)) / 0.45);
  return it.map((x) => ({ ...x, opacity: x.opacity * lf }));
}

export const Ep04: React.FC<{ diag?: boolean }> = ({ diag }) => {
  const ref = React.useRef<Entry[] | null>(null);
  const build = () => { const e = buildEntries(); ref.current = e; return { entries: e, loopDur: LOOP } as Timeline; };
  const overlay = (t: number) => (ref.current ? overlayAt(t, ref.current) : []);
  return <PixelComposition build={build} overlay={overlay} diag={diag} />;
};
export { DURATION };
