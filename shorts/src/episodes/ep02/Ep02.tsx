import React from "react";
import { PixelComposition, Timeline } from "../../engine/PixelComposition";
import { CaptionTrack } from "../../engine/captions";
import { Shot } from "../../engine/pixel";
import { CamPose } from "../../engine/util";
import { DURATION, LINES, LOOP, captionCues, wordOf } from "./context";
import { dishShot, robotsShot } from "./shots/bench";
import { designShot } from "./shots/design";
import { fibresShot } from "./shots/fibres";
import { diffusionShot } from "./shots/diffusion";
import { armShot } from "./shots/arm";

type S = Shot & { cam: (lt: number) => CamPose };

export function buildEp02(captions: boolean): Timeline {
  const L = LINES;
  // dish (hook) -> concept arm tease -> the four ETH robots -> co-design sim -> fibres -> diffusion/vessels -> concept arm -> dish wide (loops)
  const tCyber = L.cyber.start - 0.15, tRobots = L.robots.start - 0.25, tDesign = L.design.start - 0.25, tFib = L.fibres.start - 0.25;
  const tDif = L.bigger.start - 0.25, tArm = L.arm.start - 0.3, tOut = L.outro.start - 0.25;
  const w = (id: string, word: string, t0: number) => wordOf(id, word) - t0;
  const entries: { shot: S; start: number; trans?: "dissolve" | "flash"; transDur?: number }[] = [
    { shot: dishShot("hook", tCyber), start: 0 },
    { shot: armShot({ nerve: 0, grow: 0, thoughts: 0, exercise: 0, repair: 0, dur: tRobots - tCyber }, "tease"), start: tCyber, trans: "flash", transDur: 0.3 },
    { shot: robotsShot({ cite: w("robots", "eth", tRobots) - 0.2, muscle: w("robots", "powered", tRobots), walk: w("robots", "walking", tRobots), swim: w("robots", "swimming", tRobots), jump: w("robots", "jumping", tRobots), grab: w("robots", "grabbing", tRobots), dur: tDesign - tRobots }), start: tRobots, trans: "dissolve", transDur: 0.5 },
    { shot: designShot({ computer: w("design", "computer", tDesign), achieved: w("design", "achieved", tDesign), eleven: w("design", "eleven", tDesign), movement: w("design", "movement", tDesign), previous: w("design", "previous", tDesign), dur: tFib - tDesign }), start: tDesign, trans: "dissolve", transDur: 0.45 },
    { shot: fibresShot({ signals: w("fibres", "signals", tFib), contract: w("fibres", "contract", tFib), nutrients: w("fibres", "nutrients", tFib), mechanical: w("fibres", "mechanical", tFib), body: w("fibres", "just", tFib), dur: tDif - tFib }), start: tFib, trans: "flash", transDur: 0.3 },
    { shot: diffusionShot({ bigger: w("bigger", "bigger", tDif), oxygen: w("diffuse", "oxygen", tDif), fraction: w("diffuse", "fraction", tDif), dying: w("diffuse", "dying", tDif), larger: w("vessels", "larger", tDif), circulatory: w("vessels", "circulatory", tDif), dur: tArm - tDif }), start: tDif, trans: "dissolve", transDur: 0.45 },
    { shot: armShot({ nerve: w("arm", "nervecontrolled", tArm), grow: w("arm", "grow", tArm), thoughts: w("arm", "thoughts", tArm), exercise: w("arm", "exercise", tArm), repair: w("arm", "repair", tArm), dur: tOut - tArm }), start: tArm, trans: "dissolve", transDur: 0.5 },
    { shot: dishShot("outro", DURATION - tOut, { wide: true, placard: true }), start: tOut, trans: "dissolve", transDur: 0.5 },
  ];
  if (captions) {
    const cues = captionCues();
    entries.forEach((e, i) => {
      const end = i + 1 < entries.length ? entries[i + 1].start : DURATION;
      const mine = cues.filter((c) => { const m = (c.start + c.end) / 2; return m >= e.start && m < end; });
      if (!mine.length) return;
      const track = new CaptionTrack(e.shot.scene, mine, e.shot.cam, e.start, e.shot.camera.fov, { dist: 1.2, screenY: 0.33, follow: 1.0, onTop: true });
      const upd = e.shot.update.bind(e.shot);
      e.shot.update = (lt: number) => { upd(lt); track.update(lt + e.start); };
    });
  }
  return { entries, loopDur: LOOP };
}

export const Ep02: React.FC<{ captions: boolean }> = ({ captions }) => <PixelComposition build={() => buildEp02(captions)} />;
export { DURATION, LINES };
