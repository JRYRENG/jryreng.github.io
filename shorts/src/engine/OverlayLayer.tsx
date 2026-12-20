import React from "react";
import { BAND, FRAME_H, FRAME_W, OverlayItem, SAFE, itemStyle } from "./overlay";

export const Overlay: React.FC<{ items: OverlayItem[]; diag?: boolean }> = ({ items, diag }) => (
  <div style={{ position: "absolute", left: 0, top: 0, width: FRAME_W, height: FRAME_H, pointerEvents: "none" }}>
    {items.map((it) => <div key={it.key} style={itemStyle(it) as React.CSSProperties}>{it.text}</div>)}
    {diag && <>
      <div style={{ position: "absolute", left: SAFE.x0, top: SAFE.y0, width: SAFE.x1 - SAFE.x0, height: SAFE.y1 - SAFE.y0, border: "3px dashed #0f0" }} />
      <div style={{ position: "absolute", left: 0, top: BAND.labelTop, width: FRAME_W, height: BAND.labelBottom - BAND.labelTop, background: "rgba(255,0,255,0.12)" }} />
      <div style={{ position: "absolute", left: 0, top: BAND.captionTop, width: FRAME_W, height: BAND.captionBottom - BAND.captionTop, background: "rgba(0,255,255,0.12)" }} />
    </>}
  </div>
);
