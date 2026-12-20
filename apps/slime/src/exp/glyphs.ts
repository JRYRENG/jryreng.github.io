// Browser rasterisers for Symbolic Growth masks: text (with an explicit font fallback), sanitised SVG geometry and raster
// images. Output is a grid-resolution Mask; nothing here touches the simulation or the screen.
import { sanitizeSVG, type Mask } from "./symbols.ts";

/** Fonts tried in order; the canvas falls back to the next when a glyph is missing. No web font is fetched for this. */
export const GLYPH_FONT = `"Clash Display", "BIZ UDMincho", system-ui, sans-serif`;
export const TEXT_MAX = 24, IMAGE_MAX_BYTES = 4e6, IMAGE_MAX_PX = 4096;

function canvas(w: number, h: number) {
  const c = typeof OffscreenCanvas !== "undefined" ? new OffscreenCanvas(w, h) : Object.assign(document.createElement("canvas"), { width: w, height: h });
  return { c, g: c.getContext("2d", { willReadFrequently: true }) as CanvasRenderingContext2D };
}
/** Alpha mask from a drawn canvas; `order(x, y)` gives the growth direction (0 first, 1 last). */
function toMask(g: CanvasRenderingContext2D, w: number, h: number, label: string, order: (x: number, y: number) => number, lum = false): Mask {
  const px = g.getImageData(0, 0, w, h).data, a = new Float32Array(w * h), o = new Float32Array(w * h);
  for (let i = 0; i < w * h; i++) {
    a[i] = lum ? (px[4 * i + 3] / 255) * (1 - (px[4 * i] + px[4 * i + 1] + px[4 * i + 2]) / 765) : px[4 * i + 3] / 255;
    o[i] = order(i % w, Math.floor(i / w));
  }
  return { w, h, a, order: o, label };
}

/** A word, letter or short phrase, `height` cells tall, growing in writing direction (left to right, top to bottom). */
export function textMask(text: string, height: number, weight = 600): Mask {
  const t = text.trim().slice(0, TEXT_MAX); if (!t) throw new Error("Enter some text first");
  const size = Math.round(height), probe = canvas(8, 8).g; probe.font = `${weight} ${size}px ${GLYPH_FONT}`;
  const w = Math.min(1200, Math.ceil(probe.measureText(t).width + size * 0.3)), h = Math.ceil(size * 1.25);
  const { g } = canvas(w, h);
  g.font = `${weight} ${size}px ${GLYPH_FONT}`; g.textBaseline = "middle"; g.fillStyle = "#fff"; g.fillText(t, size * 0.15, h / 2);
  return toMask(g, w, h, t, (x, y) => Math.min(1, x / w + (y / h) * 0.08));
}

/** Sanitised SVG geometry, stroked at `thick` cells and fitted into size×size cells. */
export function svgMask(text: string, size: number, thick = 3): Mask {
  const { viewBox: [vx, vy, vw, vh], paths } = sanitizeSVG(text);
  const s = size / Math.max(vw, vh), w = Math.ceil(vw * s) + 2 * thick, h = Math.ceil(vh * s) + 2 * thick, { g } = canvas(w, h);
  g.translate(thick, thick); g.scale(s, s); g.translate(-vx, -vy);
  g.lineWidth = thick / s; g.lineCap = "round"; g.lineJoin = "round"; g.strokeStyle = "#fff";
  for (const d of paths) { try { g.stroke(new Path2D(d)); } catch { throw new Error("SVG path could not be drawn"); } }
  return toMask(g, w, h, "custom shape", (x, y) => Math.min(1, (x / w) * 0.8 + (y / h) * 0.2));
}

/** Raster image (PNG/JPEG/WebP): dark opaque pixels become the shape. Size and resolution are capped. */
export async function imageMask(file: File, size: number): Promise<Mask> {
  if (file.size > IMAGE_MAX_BYTES) throw new Error("Image is larger than 4 MB");
  let bmp: ImageBitmap; try { bmp = await createImageBitmap(file); } catch { throw new Error("That file is not an image this browser can read"); }
  if (bmp.width > IMAGE_MAX_PX || bmp.height > IMAGE_MAX_PX) { bmp.close(); throw new Error(`Image is larger than ${IMAGE_MAX_PX} px`); }
  const s = size / Math.max(bmp.width, bmp.height), w = Math.max(4, Math.round(bmp.width * s)), h = Math.max(4, Math.round(bmp.height * s)), { g } = canvas(w, h);
  g.drawImage(bmp, 0, 0, w, h); bmp.close();
  const m = toMask(g, w, h, "custom image", (x, y) => Math.min(1, (x / w) * 0.8 + (y / h) * 0.2), true);
  for (let i = 0; i < m.a.length; i++) m.a[i] = m.a[i] > 0.35 ? Math.min(1, (m.a[i] - 0.35) * 2) : 0;
  if (!m.a.some(v => v > 0.5)) throw new Error("No dark shape found in that image (dark shapes on a light or transparent background work best)");
  return m;
}
