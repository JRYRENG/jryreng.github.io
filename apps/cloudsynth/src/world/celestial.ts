// Sun and moon positions and the time-of-day colour palettes. Pure functions.
// Sky coordinates: x 0..1 across the screen (periodic), y 0 at the horizon to 1 at the top.

export type RGB = [number, number, number];
export interface Palette { zenith: RGB; horizon: RGB; sun: RGB; glow: RGB; lit: RGB; mid: RGB; shadow: RGB; water: RGB; aurora: RGB }

export function sunAngle(t: number) { return (t - 0.25) * Math.PI * 2; }
export function sunPos(t: number) { const a = sunAngle(t); return { x: 0.5 - 0.44 * Math.cos(a), y: 0.06 + 0.82 * Math.sin(a), elevation: Math.sin(a) }; }
export function moonPos(t: number, offset = 0) { const a = sunAngle(t) + Math.PI + offset * Math.PI * 2; return { x: 0.5 - 0.44 * Math.cos(a), y: 0.06 + 0.78 * Math.sin(a), elevation: Math.sin(a) }; }
/** Inverse of sunPos.x on the visible arc: dragging the sun across the sky sets the time of day. */
export function timeFromSunDrag(x: number, y: number) {
  const c = Math.max(-1, Math.min(1, (0.5 - x) / 0.44));
  const a = Math.acos(c); // 0..pi: daytime arc
  return y >= 0 ? 0.25 + a / (Math.PI * 2) : 0.25 - a / (Math.PI * 2) + 1;
}
export const moonIllumination = (phase: number) => 0.5 * (1 - Math.cos(phase * Math.PI * 2));

const hex = (h: string): RGB => { const n = parseInt(h.slice(1), 16); return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255]; };
type Key = { t: number; p: Record<keyof Palette, string> };
// Keyframes drawn from the reference paintings: navy nights, rose dawns, pale days, golden-magenta evenings.
const KEYS: Key[] = [
  { t: 0.0, p: { zenith: "#05071a", horizon: "#1a1f45", sun: "#000000", glow: "#2a2d5e", lit: "#7d86c4", mid: "#3b3f78", shadow: "#141633", water: "#070a1f", aurora: "#6fe0b8" } },
  { t: 0.2, p: { zenith: "#0b1030", horizon: "#3a2f5e", sun: "#ff9a6a", glow: "#5b3f72", lit: "#a99ad0", mid: "#5a4a85", shadow: "#1d1a3d", water: "#0d1029", aurora: "#6fe0b8" } },
  { t: 0.265, p: { zenith: "#33427a", horizon: "#f5a98e", sun: "#ffd2a0", glow: "#ff9e7e", lit: "#ffd9b8", mid: "#ec9aa8", shadow: "#6d5c95", water: "#2b3561", aurora: "#8fe7c8" } },
  { t: 0.33, p: { zenith: "#5f86c4", horizon: "#f3d3c2", sun: "#fff1d6", glow: "#ffd8b0", lit: "#fff4e6", mid: "#e9c9d0", shadow: "#8c8fb8", water: "#4d6aa0", aurora: "#a0f0d0" } },
  { t: 0.5, p: { zenith: "#4f86cf", horizon: "#bfd9ee", sun: "#fffaf0", glow: "#fff3d8", lit: "#fffdf8", mid: "#e4ebf3", shadow: "#8a9cc0", water: "#3d6aa8", aurora: "#a0f0d0" } },
  { t: 0.66, p: { zenith: "#4a74bd", horizon: "#e8d2b4", sun: "#fff0c8", glow: "#ffe2a8", lit: "#fff1d2", mid: "#f0d2c0", shadow: "#8b8db5", water: "#3a5d98", aurora: "#a0f0d0" } },
  { t: 0.735, p: { zenith: "#2e3f7a", horizon: "#f4a36f", sun: "#ffc06a", glow: "#ff9a5e", lit: "#ffd47a", mid: "#f08077", shadow: "#6a4f8c", water: "#2a3468", aurora: "#8fe7c8" } },
  { t: 0.775, p: { zenith: "#24285e", horizon: "#e0707a", sun: "#ff8a5c", glow: "#d2607e", lit: "#ffb08a", mid: "#c45e86", shadow: "#4a3a78", water: "#1d2252", aurora: "#7fe3c0" } },
  { t: 0.83, p: { zenith: "#0e1236", horizon: "#4a3466", sun: "#a04a5a", glow: "#4c3068", lit: "#9b88c6", mid: "#56467e", shadow: "#1b1940", water: "#0c0f2b", aurora: "#6fe0b8" } },
  { t: 1.0, p: { zenith: "#05071a", horizon: "#1a1f45", sun: "#000000", glow: "#2a2d5e", lit: "#7d86c4", mid: "#3b3f78", shadow: "#141633", water: "#070a1f", aurora: "#6fe0b8" } },
];
const PAL = KEYS.map(k => ({ t: k.t, p: Object.fromEntries(Object.entries(k.p).map(([n, h]) => [n, hex(h)])) as unknown as Palette }));

export function palette(t: number): Palette {
  t = ((t % 1) + 1) % 1;
  let i = 0; while (i < PAL.length - 2 && PAL[i + 1].t <= t) i++;
  const a = PAL[i], b = PAL[i + 1], f0 = (t - a.t) / (b.t - a.t), f = f0 * f0 * (3 - 2 * f0);
  const out = {} as Palette;
  for (const k of Object.keys(a.p) as (keyof Palette)[]) out[k] = a.p[k].map((v, j) => v + (b.p[k][j] - v) * f) as RGB;
  return out;
}
