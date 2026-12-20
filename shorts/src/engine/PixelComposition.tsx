// Remotion wrapper: one WebGL canvas at 360x640, shown at 1080x1920 with nearest-neighbour scaling.
import React, { useLayoutEffect, useRef, useState } from "react";
import { AbsoluteFill, continueRender, delayRender, staticFile, useCurrentFrame, useVideoConfig } from "remotion";
import { LOW_H, LOW_W, PixelRenderer, Shot } from "./pixel";
import { TEX } from "./textures";
import { OverlayItem } from "./overlay";
import { Overlay } from "./OverlayLayer";

export interface TimelineEntry { shot: Shot; start: number; trans?: "dissolve" | "flash"; transDur?: number }
export interface Timeline { entries: TimelineEntry[]; loopTo?: number; loopDur?: number; look?: (t: number) => { exposure?: number; bloom?: number; fade?: number } }

let fontReady: Promise<void> | null = null;
function loadFont() {
  if (!fontReady) {
    const f = new FontFace("PixelifySans", `url(${staticFile("fonts/PixelifySans-Bold.woff2")})`, { weight: "700" });
    const g = new FontFace("InterUI", `url(${staticFile("fonts/Inter-latin.woff2")})`, { weight: "100 900" });
    fontReady = Promise.all([f.load(), g.load()]).then((ff) => { ff.forEach((x) => (document.fonts as any).add(x)); });
  }
  return fontReady;
}

export const PixelComposition: React.FC<{ build: () => Timeline; overlay?: (t: number) => OverlayItem[]; diag?: boolean }> = ({ build, overlay, diag }) => {
  const frame = useCurrentFrame();
  const { fps, durationInFrames } = useVideoConfig();
  const canvas = useRef<HTMLCanvasElement>(null);
  const state = useRef<{ pr: PixelRenderer; tl: Timeline } | null>(null);
  const [handle] = useState(() => delayRender("init three"));
  const [ready, setReady] = useState(false);

  useLayoutEffect(() => {
    loadFont().then(() => {
      state.current = { pr: new PixelRenderer(canvas.current!, TEX.paper()), tl: build() };
      setReady(true);
      continueRender(handle);
    });
  }, []);

  useLayoutEffect(() => {
    if (!ready || !state.current) return;
    const { pr, tl } = state.current;
    const t = frame / fps;
    const total = durationInFrames / fps;
    const E = tl.entries;
    let i = E.length - 1;
    while (i > 0 && E[i].start > t) i--;
    const cur = E[i];
    let a = cur.shot, lta = t - cur.start, b: Shot | null = null, ltb = 0, mix = 0, mode: "dissolve" | "flash" = "dissolve";
    // transition into the current entry from the previous one
    const td = cur.transDur ?? 0.4;
    if (i > 0 && t < cur.start + td / 2) {
      const prev = E[i - 1];
      a = prev.shot; lta = t - prev.start; b = cur.shot; ltb = t - cur.start;
      mix = (t - (cur.start - td / 2)) / td; mode = cur.trans ?? "dissolve";
    } else if (i < E.length - 1 && t > E[i + 1].start - (E[i + 1].transDur ?? 0.4) / 2) {
      const nx = E[i + 1]; const ntd = nx.transDur ?? 0.4;
      b = nx.shot; ltb = t - nx.start; mix = (t - (nx.start - ntd / 2)) / ntd; mode = nx.trans ?? "dissolve";
    }
    // seamless loop: dissolve the final seconds into the opening shot
    if (tl.loopDur && t > total - tl.loopDur) {
      b = E[0].shot; ltb = t - total; mix = (t - (total - tl.loopDur)) / tl.loopDur; mode = "dissolve";
    }
    pr.frame(a, lta, b, ltb, Math.max(0, Math.min(1, mix)), mode, t, tl.look ? tl.look(t) : {});
  }, [frame, ready]);

  return (
    <AbsoluteFill style={{ backgroundColor: "#000" }}>
      <canvas ref={canvas} width={LOW_W} height={LOW_H}
        style={{ width: "100%", height: "100%", imageRendering: "pixelated" }} />
      {overlay && ready && <Overlay items={overlay(frame / fps)} diag={diag} />}
    </AbsoluteFill>
  );
};
