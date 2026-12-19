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
import { wordOf } from "./context";

export function buildEp01(captions: boolean): Timeline {
  const L = LINES;
  // hook -> the whole-ear map -> dive down the canal -> the close-ups -> pea-sized reveal -> loop
  const tMap = L.map.start - 0.3, tCanal = L.bones.start - 0.25, tMid = wordOf("bones", "bones") - 0.25;
  const tUnroll = L.unroll.start - 0.2, tMem = L.treble.start - 0.15;
  const tHair = L.hair.start - 0.15, tReveal = L.reveal.start - 0.2;
  const hook = hookShot();
  const m = (w: string) => wordOf("map", w) - tMap;
  const map = anatomyShot({ pinna: 0.35, canal: m("ear"), drum: m("eardrum"), bones: m("three"), coch: m("spiral"), nerve: m("nerve"), brain: m("brain"), dur: tCanal - tMap });
  const canal = canalShot(tMid - tCanal);
  const middle = middleEarShot(tUnroll - tMid, wordOf("bones", "cochlea") - tMid);
  const unroll = unrollShot(tMem - tUnroll);
  const mem = membraneShot({ treble: 0, bass: L.bass.start - tMem, place: L.place.start - tMem, dur: tHair - tMem });
  const hair = hairShot({ tip: wordOf("hair", "bend") - tHair, gates: wordOf("hair", "gates") - tHair, signal: wordOf("hair", "electrical") - tHair, dur: tReveal - tHair });
  const reveal = revealShot({ pea: wordOf("reveal", "pea") - tReveal, sorted: wordOf("reveal", "sorted") - tReveal, dur: DURATION - tReveal });
  const entries = [
      { shot: hook, start: 0 },
      { shot: map, start: tMap, trans: "dissolve", transDur: 0.5 },
      { shot: canal, start: tCanal, trans: "dissolve", transDur: 0.35 },
      { shot: middle, start: tMid, trans: "flash", transDur: 0.3 },
      { shot: unroll, start: tUnroll, trans: "dissolve", transDur: 0.45 },
      { shot: mem, start: tMem, trans: "dissolve", transDur: 0.4 },
      { shot: hair, start: tHair, trans: "flash", transDur: 0.35 },
      { shot: reveal, start: tReveal, trans: "dissolve", transDur: 0.5 },
  ] as { shot: Shot & { cam: (lt: number) => CamPose }; start: number; trans?: "dissolve" | "flash"; transDur?: number }[];

  if (captions) {
    // each caption lives inside the scene of the shot that is on screen at its midpoint
    const cues = captionCues();
    entries.forEach((e, i) => {
      const end = i + 1 < entries.length ? entries[i + 1].start : DURATION;
      const mine = cues.filter((c) => { const m = (c.start + c.end) / 2; return m >= e.start && m < end; });
      if (!mine.length) return;
      const opts: Record<string, { dist: number; screenY: number; follow?: number; onTop?: boolean }> = {
        hook: { dist: 2.6, screenY: 0.27 }, anatomy: { dist: 2.0, screenY: 0.355, follow: 1.0, onTop: true }, canal: { dist: 1.2, screenY: 0.2 }, middle: { dist: 1.3, screenY: 0.3 },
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
