import React from "react";
import { PixelComposition, Timeline } from "../../engine/PixelComposition";
import { DURATION, LINES, LOOP, captionCues } from "./context";
import { CaptionTrack } from "../../engine/captions";
import { Shot } from "../../engine/pixel";
import { CamPose } from "../../engine/util";
import { hookShot } from "./shots/hook";
import { canalShot, middleEarShot } from "./shots/ear";
import { membraneShot, unrollShot } from "./shots/membrane";
import { hairShot } from "./shots/hair";
import { revealShot } from "./shots/reveal";
import { anatomyShot } from "./shots/anatomy";
import { wordT } from "./context";

export function buildEp01(captions: boolean): Timeline {
  const L = LINES;
  const tCanal = L.canal.start - 0.25, tMid = L.bones.start - 0.1;
  const tUnroll = L.unroll.start - 0.2, tMem = L.treble.start - 0.15;
  const tHair = L.hair.start - 0.15, tReveal = L.reveal.start - 0.2;
  const hook = hookShot();
  const canal = canalShot(tMid - tCanal);
  const middle = middleEarShot(tUnroll - tMid, wordT("bones", 15) - tMid);
  const unroll = unrollShot(tMem - tUnroll);
  const mem = membraneShot({ treble: 0, bass: L.bass.start - tMem, place: L.place.start - tMem, dur: tHair - tMem });
  const hair = hairShot({ tip: wordT("hair", 5) - tHair, gates: wordT("hair", 9) - tHair, signal: wordT("hair", 15) - tHair, dur: tReveal - tHair });
  const tAnat = L.reveal.end + 0.15;
  const reveal = revealShot({ pea: wordT("reveal", 14) - tReveal, sorted: wordT("reveal", 17) - tReveal, dur: tAnat - tReveal });
  const anatomy = anatomyShot({ dur: DURATION - tAnat });
  const entries = [
      { shot: hook, start: 0 },
      { shot: canal, start: tCanal, trans: "dissolve", transDur: 0.5 },
      { shot: middle, start: tMid, trans: "flash", transDur: 0.3 },
      { shot: unroll, start: tUnroll, trans: "dissolve", transDur: 0.45 },
      { shot: mem, start: tMem, trans: "dissolve", transDur: 0.4 },
      { shot: hair, start: tHair, trans: "flash", transDur: 0.35 },
      { shot: reveal, start: tReveal, trans: "dissolve", transDur: 0.5 },
      { shot: anatomy, start: tAnat, trans: "dissolve", transDur: 0.5 },
  ] as { shot: Shot & { cam: (lt: number) => CamPose }; start: number; trans?: "dissolve" | "flash"; transDur?: number }[];

  if (captions) {
    // each caption lives inside the scene of the shot that is on screen at its midpoint
    const cues = captionCues();
    entries.forEach((e, i) => {
      const end = i + 1 < entries.length ? entries[i + 1].start : DURATION;
      const mine = cues.filter((c) => { const m = (c.start + c.end) / 2; return m >= e.start && m < end; });
      if (!mine.length) return;
      const opts: Record<string, { dist: number; screenY: number; follow?: number; onTop?: boolean }> = {
        hook: { dist: 2.6, screenY: 0.27 }, canal: { dist: 1.2, screenY: 0.2 }, middle: { dist: 1.3, screenY: 0.3 },
        unroll: { dist: 2.8, screenY: 0.3, follow: 0.85 }, membrane: { dist: 2.4, screenY: 0.3, follow: 1.0 }, hair: { dist: 0.3, screenY: 0.27, follow: 1.0, onTop: true }, reveal: { dist: 1.3, screenY: 0.4 },
      };
      const track = new CaptionTrack(e.shot.scene, mine, e.shot.cam, e.start, e.shot.camera.fov, opts[e.shot.id] ?? {});
      const upd = e.shot.update.bind(e.shot);
      e.shot.update = (lt: number) => { upd(lt); track.update(lt + e.start); };
    });
  }
  return { entries, loopDur: LOOP };
}

export const Ep01: React.FC<{ captions: boolean }> = ({ captions }) =>
  <PixelComposition build={() => buildEp01(captions)} />;
export { DURATION, LINES };
