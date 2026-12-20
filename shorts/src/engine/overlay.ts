// Screen-space text layer, drawn at full 1080x1920 on top of the pixel canvas (never pixel-upscaled,
// never in the 3D scene), so captions and labels stay sharp and cannot be clipped by geometry.
// Pure data + style functions: the Remotion composition and the framing audit use the same layout.
export const FRAME_W = 1080, FRAME_H = 1920;
/** Conservative working safe area (handoff gate C). */
export const SAFE = { x0: 108, x1: 972, y0: 180, y1: 1560 };
/** Reserved bands: emphasis labels on top, captions at the bottom; 3D focal action lives between. */
export const BAND = { labelTop: 200, labelBottom: 380, captionTop: 1290, captionBottom: 1540 };

export type Kind = "caption" | "label" | "sub" | "source" | "callout" | "tag" | "title";
export interface OverlayItem {
  key: string; kind: Kind; text: string;
  x: number; y: number; anchor?: "top" | "bottom" | "middle"; align?: "center" | "left" | "right";
  opacity: number; rise?: number; accent?: string; maxW?: number;
}
export const FONT = "InterUI";

const BASE: Record<Kind, Record<string, string | number>> = {
  caption: { fontSize: 56, fontWeight: 800, lineHeight: 1.16, color: "#ffffff", background: "rgba(12,14,20,0.82)", padding: "12px 26px 14px", borderRadius: 16 },
  label: { fontSize: 38, fontWeight: 800, lineHeight: 1.15, letterSpacing: "0.04em", color: "#0f1116", padding: "10px 20px 11px", borderRadius: 10 },
  sub: { fontSize: 36, fontWeight: 600, lineHeight: 1.2, color: "#e9e4d6", background: "rgba(12,14,20,0.78)", padding: "8px 18px 10px", borderRadius: 10 },
  callout: { fontSize: 36, fontWeight: 700, lineHeight: 1.18, color: "#0f1116", padding: "8px 16px 9px", borderRadius: 10 },
  source: { fontSize: 34, fontWeight: 600, lineHeight: 1.25, color: "#e9e4d6", background: "rgba(12,14,20,0.8)", padding: "10px 18px 12px", borderRadius: 10 },
  title: { fontSize: 50, fontWeight: 800, lineHeight: 1.15, letterSpacing: "0.03em", color: "#ffffff", background: "rgba(12,14,20,0.82)", padding: "14px 24px 16px", borderRadius: 14 },
  tag: { fontSize: 36, fontWeight: 700, letterSpacing: "0.18em", color: "rgba(233,228,214,0.85)", padding: "6px 12px" },
};

export function itemStyle(it: OverlayItem): Record<string, string | number> {
  const b = { ...BASE[it.kind] };
  if (it.kind === "label" || it.kind === "callout") b.background = it.accent ?? "#ffd27a";
  if (it.kind === "tag") b.fontFamily = "PixelifySans"; else b.fontFamily = FONT;
  const ax = it.align ?? "center", ay = it.anchor ?? "top";
  const tx = ax === "center" ? "-50%" : ax === "right" ? "-100%" : "0";
  const ty = ay === "middle" ? "-50%" : ay === "bottom" ? "-100%" : "0";
  const maxW = it.maxW ?? (SAFE.x1 - SAFE.x0);
  return {
    ...b, position: "absolute", left: it.x, top: it.y, width: "max-content", maxWidth: maxW, boxSizing: "border-box",
    textAlign: ax, whiteSpace: "pre-wrap", wordBreak: "normal",
    transform: `translate(${tx}, ${ty}) translateY(${(it.rise ?? 0).toFixed(1)}px)`,
    opacity: Math.max(0, Math.min(1, it.opacity)),
    boxShadow: it.kind === "caption" || it.kind === "title" ? "0 6px 0 rgba(0,0,0,0.35)" : "none",
  };
}

/** Phrase caption cues -> items (one on screen at a time; quick ease in, held until the next phrase). */
export interface Cue { text: string; start: number; end: number }
export function captionItems(cues: Cue[], t: number): OverlayItem[] {
  const out: OverlayItem[] = [];
  for (const [i, c] of cues.entries()) {
    if (t < c.start || t >= c.end) continue;
    const a = Math.min(1, (t - c.start) / 0.12), z = Math.min(1, (c.end - t) / 0.1);
    const nextStartsNow = i + 1 < cues.length && Math.abs(cues[i + 1].start - c.end) < 0.02;
    out.push({ key: "cap" + i, kind: "caption", text: c.text, x: FRAME_W / 2, y: BAND.captionBottom, anchor: "bottom",
      opacity: nextStartsNow ? a : a * z, rise: (1 - a) * 10 });
  }
  return out;
}
