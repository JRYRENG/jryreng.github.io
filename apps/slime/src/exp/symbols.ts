// Symbolic Growth: an artistic extension, not a biological claim. Shapes are turned into a bounded attractant *source*
// that the simulation diffuses and the agents sense locally (sim/engine.ts field E). Nothing here draws a finished glyph
// or moves an agent: the biomass has to grow into the shape, and it dissolves back into ordinary dynamics afterwards.
// This file is pure (no DOM): masks arrive as arrays, so placement, lifetimes, cues, SVG checks and recognition run in Node tests.

export type Method = "guidance" | "scaffold" | "emergence";
export type Content = "random" | "text" | "procedural" | "custom" | "collage";
export const PROCEDURAL = ["circle", "spiral", "star", "triangle", "wave", "lissajous", "cross", "hexagon"] as const;
export type Proc = (typeof PROCEDURAL)[number];

/** A shape at grid resolution: alpha 0..1 and a reveal order 0..1 (the direction the shape grows in). */
export interface Mask { w: number; h: number; a: Float32Array; order: Float32Array; label: string }

export interface Life { seed: number; grow: number; hold: number; dissolve: number; refractory: number }   // seconds
export const DEFAULT_LIFE: Life = { seed: 1.5, grow: 10, hold: 12, dissolve: 8, refractory: 4 };
export type Stage = "seed" | "grow" | "hold" | "dissolve" | "refractory" | "done";
/** Stage at `age` seconds: intensity of the attractant and how much of the shape is revealed. */
export function lifeStage(age: number, L: Life): { stage: Stage; intensity: number; reveal: number } {
  let t = age;
  if (t < L.seed) return { stage: "seed", intensity: 0.3 * (t / L.seed), reveal: 0.04 };
  t -= L.seed;
  if (t < L.grow) { const k = t / L.grow; return { stage: "grow", intensity: 0.3 + 0.7 * k, reveal: 0.04 + 0.96 * k }; }
  t -= L.grow;
  if (t < L.hold) return { stage: "hold", intensity: 1, reveal: 1 };
  t -= L.hold;
  if (t < L.dissolve) { const k = t / L.dissolve; return { stage: "dissolve", intensity: (1 - k) ** 1.5, reveal: 1 }; }
  t -= L.dissolve;
  return t < L.refractory ? { stage: "refractory", intensity: 0, reveal: 1 } : { stage: "done", intensity: 0, reveal: 1 };
}

// ---------------- safe SVG (allowlisted geometry only) ----------------
const SVG_TAGS = new Set(["svg", "g", "path", "circle", "ellipse", "rect", "line", "polyline", "polygon", "title", "desc", "defs", "?xml"]);
export const SVG_MAX_BYTES = 200_000;
/** Parses only allowlisted geometry from an SVG file. Rejects scripts, external references, embedded HTML, entities and event handlers.
 *  shortcut: transforms are ignored (shapes use their own coordinates); add matrix support if real files need it. */
export function sanitizeSVG(text: string): { viewBox: [number, number, number, number]; paths: string[] } {
  if (text.length > SVG_MAX_BYTES) throw new Error("SVG is larger than 200 kB");
  if (/<!DOCTYPE|<!ENTITY|<!\[CDATA\[/i.test(text)) throw new Error("SVG with DOCTYPE, entities or CDATA is not accepted");
  const paths: string[] = []; let viewBox: [number, number, number, number] | null = null, W = 0, H = 0;
  const num = (v: string | undefined) => { const x = parseFloat(v ?? ""); return Number.isFinite(x) ? x : 0; };
  const tagRe = /<\s*(\/?)\s*([a-zA-Z?][\w:.-]*)([^>]*)>/g; let m: RegExpExecArray | null;
  const stripped = text.replace(/<!--[\s\S]*?-->/g, "");
  if (/<\s*[a-zA-Z]/.test(stripped.replace(tagRe, ""))) throw new Error("Malformed SVG");
  while ((m = tagRe.exec(stripped))) {
    const name = m[2].toLowerCase(); if (m[1]) continue;
    if (!SVG_TAGS.has(name)) throw new Error(`SVG element <${name}> is not allowed`);
    const attrs: Record<string, string> = {}, aRe = /([a-zA-Z_:][\w:.-]*)\s*=\s*("([^"]*)"|'([^']*)')/g; let a: RegExpExecArray | null;
    while ((a = aRe.exec(m[3]))) {
      const k = a[1].toLowerCase(), v = a[3] ?? a[4] ?? "";
      if (k.startsWith("on") || k.includes("href") || /url\s*\(|javascript:|data:/i.test(v)) throw new Error(`SVG attribute ${k} is not allowed`);
      attrs[k] = v;
    }
    if (name === "svg") {
      const vb = (attrs.viewbox ?? "").trim().split(/[\s,]+/).map(Number);
      if (vb.length === 4 && vb.every(Number.isFinite) && vb[2] > 0 && vb[3] > 0) viewBox = vb as [number, number, number, number];
      W = num(attrs.width); H = num(attrs.height);
    } else if (name === "path") {
      const d = attrs.d ?? "";
      if (!/^[MmLlHhVvCcSsQqTtAaZz0-9eE.,+\-\s]*$/.test(d)) throw new Error("SVG path data contains unexpected characters");
      if (d.trim()) paths.push(d);
    } else if (name === "circle" || name === "ellipse") {
      const cx = num(attrs.cx), cy = num(attrs.cy), rx = num(attrs.rx ?? attrs.r), ry = num(attrs.ry ?? attrs.r);
      if (rx > 0 && ry > 0) paths.push(`M${cx - rx} ${cy}A${rx} ${ry} 0 1 0 ${cx + rx} ${cy}A${rx} ${ry} 0 1 0 ${cx - rx} ${cy}Z`);
    } else if (name === "rect") {
      const x = num(attrs.x), y = num(attrs.y), w = num(attrs.width), h = num(attrs.height);
      if (w > 0 && h > 0) paths.push(`M${x} ${y}H${x + w}V${y + h}H${x}Z`);
    } else if (name === "line") paths.push(`M${num(attrs.x1)} ${num(attrs.y1)}L${num(attrs.x2)} ${num(attrs.y2)}`);
    else if (name === "polyline" || name === "polygon") {
      const p = (attrs.points ?? "").trim().split(/[\s,]+/).map(Number);
      if (p.length >= 4 && p.every(Number.isFinite)) paths.push(`M${p.slice(0, 2).join(" ")}L${p.slice(2).join(" ")}${name === "polygon" ? "Z" : ""}`);
    }
    if (paths.length > 400) throw new Error("SVG has more than 400 shapes");
  }
  if (!paths.length) throw new Error("No drawable geometry found in the SVG");
  return { viewBox: viewBox ?? [0, 0, W || 100, H || 100], paths };
}

// ---------------- cue sheets ----------------
export interface Cue { t: number; text?: string; shape?: Proc; dur?: number }
export const CUE_MAX = 500;
/** Timed text cues from local JSON ([{t, text|shape, dur}]) or CSV (t,text[,dur]). No lyrics are bundled or fetched. */
export function parseCues(src: string): Cue[] {
  let rows: Cue[] = [];
  const s = src.trim();
  if (s.startsWith("[") || s.startsWith("{")) {
    let j: unknown; try { j = JSON.parse(s); } catch { throw new Error("Cue file is not valid JSON"); }
    const arr = Array.isArray(j) ? j : (j as { cues?: unknown }).cues;
    if (!Array.isArray(arr)) throw new Error("Cue JSON must be an array of {t, text}");
    rows = arr.map((o: any) => ({ t: Number(o?.t), text: o?.text != null ? String(o.text) : undefined, shape: PROCEDURAL.includes(o?.shape) ? o.shape : undefined, dur: o?.dur != null ? Number(o.dur) : undefined }));
  } else {
    rows = s.split(/\r?\n/).filter(l => l.trim() && !/^\s*#/.test(l)).map(l => {
      const [t, text, dur] = l.split(",").map(x => x.trim());
      return { t: Number(t), text, dur: dur ? Number(dur) : undefined };
    }).filter((r, i) => !(i === 0 && !Number.isFinite(r.t)));   // optional header row
  }
  const out = rows.filter(r => Number.isFinite(r.t) && r.t >= 0 && (r.text || r.shape)).map(r => ({ ...r, text: r.text?.slice(0, 24), dur: r.dur && Number.isFinite(r.dur) && r.dur > 0 ? Math.min(120, r.dur) : undefined }));
  if (!out.length) throw new Error("No valid cues found");
  if (out.length > CUE_MAX) throw new Error(`More than ${CUE_MAX} cues`);
  return out.sort((a, b) => a.t - b.t);
}
/** Fires each cue once as playback passes it. Seeking or looping repositions without firing; a large forward jump skips. */
export class CueClock {
  private last = -1; private cues: Cue[];
  constructor(cues: Cue[]) { this.cues = cues; }
  advance(now: number): Cue[] {
    const prev = this.last; this.last = now;
    if (prev < 0 || now < prev - 0.05 || now - prev > 1) return prev < 0 ? this.cues.filter(c => c.t <= now && c.t > now - 0.05) : [];
    return this.cues.filter(c => c.t > prev && c.t <= now);
  }
}

// ---------------- shapes (pure geometry; text glyphs are rasterised by the browser) ----------------
/** Procedural motif as an alpha mask of size×size cells with stroke thickness `th` (cells) and a reveal order along the stroke. */
export function proceduralMask(kind: Proc, size: number, th: number): Mask {
  const n = Math.max(8, Math.round(size)), a = new Float32Array(n * n), order = new Float32Array(n * n).fill(1), c = (n - 1) / 2, R = n / 2 - th - 1;
  const pts: [number, number, number][] = [];   // x, y, order
  const add = (f: (u: number) => [number, number], steps = 400) => { for (let i = 0; i <= steps; i++) { const [x, y] = f(i / steps); pts.push([c + x * R, c + y * R, i / steps]); } };
  const poly = (k: number, rot: number, inner = 1) => add(u => { const s = u * k, i = Math.floor(s) % k, f = s - Math.floor(s), r0 = i % 2 && inner < 1 ? inner : 1, r1 = (i + 1) % 2 && inner < 1 ? inner : 1;
    const a0 = rot + (i / k) * Math.PI * 2, a1 = rot + ((i + 1) / k) * Math.PI * 2; return [Math.cos(a0) * r0 * (1 - f) + Math.cos(a1) * r1 * f, Math.sin(a0) * r0 * (1 - f) + Math.sin(a1) * r1 * f]; });
  switch (kind) {
    case "circle": add(u => [Math.cos(u * 6.283), Math.sin(u * 6.283)]); break;
    case "spiral": add(u => [Math.cos(u * 18.85) * u, Math.sin(u * 18.85) * u]); break;
    case "star": poly(10, -Math.PI / 2, 0.42); break;
    case "triangle": poly(3, -Math.PI / 2); break;
    case "hexagon": poly(6, 0); break;
    case "wave": add(u => [u * 2 - 1, Math.sin(u * 12.57) * 0.45]); break;
    case "lissajous": add(u => [Math.sin(u * 6.283 * 3 + 1.57), Math.sin(u * 6.283 * 2)], 800); break;
    case "cross": add(u => (u < 0.5 ? [u * 4 - 1, 0] : [0, (u - 0.5) * 4 - 1])); break;
  }
  for (const [px, py, o] of pts) for (let y = Math.floor(py - th); y <= Math.ceil(py + th); y++) for (let x = Math.floor(px - th); x <= Math.ceil(px + th); x++) {
    if (x < 0 || y < 0 || x >= n || y >= n) continue;
    const d = Math.hypot(x - px, y - py), v = Math.max(0, 1 - d / th), i = y * n + x;
    if (v > a[i]) a[i] = v; if (v > 0) order[i] = Math.min(order[i], o);
  }
  return { w: n, h: n, a, order, label: kind };
}

/** Rotated, scaled copy of a mask (nearest neighbour; the field is diffused afterwards anyway). */
export function transformMask(m: Mask, scale: number, rot: number): Mask {
  const cs = Math.cos(rot), sn = Math.sin(rot), W = Math.ceil((Math.abs(m.w * cs) + Math.abs(m.h * sn)) * scale), H = Math.ceil((Math.abs(m.w * sn) + Math.abs(m.h * cs)) * scale);
  const a = new Float32Array(W * H), order = new Float32Array(W * H).fill(1);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const dx = (x - W / 2) / scale, dy = (y - H / 2) / scale, sx = Math.floor(dx * cs + dy * sn + m.w / 2), sy = Math.floor(-dx * sn + dy * cs + m.h / 2);
    if (sx >= 0 && sy >= 0 && sx < m.w && sy < m.h) { a[y * W + x] = m.a[sy * m.w + sx]; order[y * W + x] = m.order[sy * m.w + sx]; }
  }
  return { w: W, h: H, a, order, label: m.label };
}

// ---------------- placement ----------------
export interface Placed { mask: Mask; x: number; y: number }
/** Seeded placement in free space near live biomass. Blocked cells under the shape: up to 6% is tolerated (they emit nothing);
 *  otherwise the shape is shrunk, then moved, then rejected. Overlap with active shapes is avoided unless `overlap`. */
export function place(m: Mask, W: number, H: number, blocked: (i: number) => boolean, bio: (x: number, y: number) => number, active: Placed[], rnd: () => number, overlap = false): Placed | null {
  let best: Placed | null = null, bestScore = -Infinity, mask = m;
  for (let shrink = 0; shrink < 3 && !best; shrink++) {
    if (shrink) mask = transformMask(m, 1 - 0.22 * shrink, 0);
    for (let k = 0; k < 24; k++) {
      const x = Math.floor(rnd() * (W - mask.w - 4)) + 2, y = Math.floor(rnd() * (H - mask.h - 4)) + 2;
      if (x < 0 || y < 0) break;
      let ink = 0, bad = 0;
      for (let yy = 0; yy < mask.h; yy += 2) for (let xx = 0; xx < mask.w; xx += 2) if (mask.a[yy * mask.w + xx] > 0.3) { ink++; if (blocked((y + yy) * W + x + xx)) bad++; }
      if (!ink || bad / ink > 0.06) continue;
      if (!overlap && active.some(p => x < p.x + p.mask.w && x + mask.w > p.x && y < p.y + p.mask.h && y + mask.h > p.y)) continue;
      const score = bio(x + mask.w / 2, y + mask.h / 2) + rnd() * 0.15;
      if (score > bestScore) { bestScore = score; best = { mask, x, y }; }
    }
  }
  return best;
}

// ---------------- composing the attractant source ----------------
export interface Glyph extends Placed { age: number; life: Life; method: Method; strength: number; id: number; fixed?: number }   // fixed: editor objects (intensity set by their status, whole shape revealed)
/** Writes every active shape into `src` (world-sized). Guidance: the revealed shape emits, softened so agents feel a gradient.
 *  Scaffold: only a short moving segment of the stroke emits (a temporary, deformable guide the agents have to colonise). */
export function compose(src: Float32Array, W: number, H: number, glyphs: Glyph[], blocked: (i: number) => boolean, gain = 1) {
  for (const g of glyphs) {
    if (g.method === "emergence") continue;
    const L = g.fixed !== undefined ? { intensity: g.fixed, reveal: 1, stage: "hold" } : lifeStage(g.age, g.life); if (L.intensity <= 0) continue;
    const { mask: m } = g, k = L.intensity * g.strength * gain;
    for (let yy = 0; yy < m.h; yy++) for (let xx = 0; xx < m.w; xx++) {
      const j = yy * m.w + xx, a = m.a[j]; if (a <= 0.02) continue;
      const o = m.order[j]; if (o > L.reveal) continue;
      const band = g.method === "scaffold" ? (L.stage === "hold" || L.stage === "dissolve" ? 0.35 : Math.max(0, 1 - (L.reveal - o) / 0.18)) : 1;
      if (band <= 0) continue;
      const x = g.x + xx, y = g.y + yy; if (x < 0 || y < 0 || x >= W || y >= H) continue;
      const i = y * W + x; if (blocked(i)) continue;
      src[i] = Math.min(4, src[i] + a * band * k);
    }
  }
}

/** The glyph's channel, relative to the mask and cached per mask (masks never change once made):
 *  halo, a margin HALO cells wide around the strokes where agents may float but no trail or tube forms (nothing drawn: the
 *  word shows only as the slime inside it), cut by a corridor at each port (a stroke end or corner). */
const HALO = 6;
const CHANNEL = new WeakMap<Mask, { halo: number[]; ports: number[] }>();
export function channel(m: Mask) {
  let c = CHANNEL.get(m); if (c) return c;
  const ink = (x: number, y: number) => x >= 0 && y >= 0 && x < m.w && y < m.h && m.a[y * m.w + x] > 0.3;
  const near = (x: number, y: number, r: number) => { for (let dy = -Math.floor(r); dy <= r; dy++) for (let dx = -Math.floor(r); dx <= r; dx++) if (dx * dx + dy * dy <= r * r && ink(x + dx, y + dy)) return true; return false; };
  const halo: number[] = [], ends: { x: number; y: number; n: number }[] = [];
  for (let y = -HALO; y < m.h + HALO; y++) for (let x = -HALO; x < m.w + HALO; x++) {
    if (ink(x, y)) {   // stroke ends and corners have the fewest inked cells around them
      let n = 0; for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) if (ink(x + dx, y + dy)) n++;
      ends.push({ x, y, n }); continue;
    }
    if (near(x, y, HALO)) halo.push(x, y);
  }
  ends.sort((p, q) => p.n - q.n);
  const ports: number[] = [], sep = Math.max(6, Math.max(m.w, m.h) / 3);
  for (const e of ends) { if (ports.length >= 8 || e.n > 12) break; let ok = true;   // > 12: a straight edge, not an end or corner
    for (let i = 0; i < ports.length; i += 2) if (Math.hypot(ports[i] - e.x, ports[i + 1] - e.y) < sep) { ok = false; break; } if (ok) ports.push(e.x, e.y); }
  const dirs: number[] = [];   // each port's corridor points away from the ink around it
  for (let j = 0; j < ports.length; j += 2) {
    let sx = 0, sy = 0; for (let dy = -3; dy <= 3; dy++) for (let dx = -3; dx <= 3; dx++) if (ink(ports[j] + dx, ports[j + 1] + dy)) { sx -= dx; sy -= dy; }
    const l = Math.hypot(sx, sy) || 1; dirs.push(sx / l, sy / l);
  }
  const open = (x: number, y: number) => { for (let j = 0; j < ports.length; j += 2) {
    const dx = x - ports[j], dy = y - ports[j + 1], along = dx * dirs[j] + dy * dirs[j + 1];
    if ((along > -2 && along < HALO + 2 && Math.abs(dx * dirs[j + 1] - dy * dirs[j]) < 2.5)) return true; } return false; };
  c = { halo: [], ports };
  for (let i = 0; i < halo.length; i += 2) if (!open(halo[i], halo[i + 1])) c.halo.push(halo[i], halo[i + 1]);
  CHANNEL.set(m, c); return c;
}
/** Barrier cells (world-sized; 2 = floating-only margin) for every shape that is present: the slime fills the glyph
 *  and joins it only at its ports; around it, agents drift but no tube forms. */
export function barrier(out: Uint8Array, W: number, H: number, glyphs: Glyph[]) {
  for (const g of glyphs) {
    if (g.method === "emergence") continue;
    const L = g.fixed !== undefined ? { intensity: g.fixed } : lifeStage(g.age, g.life); if (L.intensity < 0.15) continue;
    const { halo } = channel(g.mask);
    for (let i = 0; i < halo.length; i += 2) { const x = g.x + halo[i], y = g.y + halo[i + 1]; if (x >= 1 && y >= 1 && x < W - 1 && y < H - 1 && !out[y * W + x]) out[y * W + x] = 2; }
  }
}

// ---------------- pure emergence: compare biomass against templates ----------------
export const TPL = 20;
/** Downsamples a w×h window of `occ` (biomass) at (x, y) to a TPL×TPL grid, thresholded at its own mean so the result does not depend on density. */
export function sampleWindow(occ: Float32Array, W: number, x: number, y: number, w: number, h: number) {
  const out = new Float32Array(TPL * TPL); let sum = 0;
  for (let j = 0; j < TPL; j++) for (let i = 0; i < TPL; i++) {
    let s = 0, n = 0;
    for (let yy = Math.floor(y + (j * h) / TPL); yy < Math.floor(y + ((j + 1) * h) / TPL); yy++) for (let xx = Math.floor(x + (i * w) / TPL); xx < Math.floor(x + ((i + 1) * w) / TPL); xx++) { s += occ[yy * W + xx] ?? 0; n++; }
    out[j * TPL + i] = n ? s / n : 0; sum += out[j * TPL + i];
  }
  const mean = sum / out.length, bin = new Float32Array(out.length);
  for (let k = 0; k < out.length; k++) bin[k] = out[k] > mean * 1.3 ? 1 : 0;
  // 3×3 blur: a shape a few cells off the template still correlates
  for (let j = 0; j < TPL; j++) for (let i = 0; i < TPL; i++) {
    let s = 0; for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) { const y = j + dy, x = i + dx; if (x >= 0 && y >= 0 && x < TPL && y < TPL) s += bin[y * TPL + x] * (dx || dy ? 1 : 2); }
    out[j * TPL + i] = s / 10;
  }
  return out;
}
/** Normalised correlation (−1..1) of two equal-length binary/continuous vectors; 0 when either is flat. */
export function ncc(a: Float32Array, b: Float32Array) {
  let ma = 0, mb = 0; for (let i = 0; i < a.length; i++) { ma += a[i]; mb += b[i]; } ma /= a.length; mb /= b.length;
  let ab = 0, aa = 0, bb = 0; for (let i = 0; i < a.length; i++) { const x = a[i] - ma, y = b[i] - mb; ab += x * y; aa += x * x; bb += y * y; }
  return aa < 1e-9 || bb < 1e-9 ? 0 : ab / Math.sqrt(aa * bb);
}
export interface Match { label: string; score: number; x: number; y: number; w: number; h: number }
/** Scans windows of the biomass for glyph-like structure. Returns the best match above `minScore`, or null ("no match"). The
 *  result is a similarity score against local templates, not reading: the organism is not spelling anything. */
export function recognise(occ: Float32Array, W: number, H: number, templates: { label: string; v: Float32Array }[], win = 60, minScore = 0.55): Match | null {
  let best: Match | null = null;
  for (const size of [win * 0.75, win, win * 1.3].map(Math.round)) for (let y = 0; y + size <= H; y += Math.max(4, size >> 3)) for (let x = 0; x + size <= W; x += Math.max(4, size >> 3)) {
    const v = sampleWindow(occ, W, x, y, size, size);
    let ink = 0; for (const q of v) ink += q; if (ink < 10 || ink > TPL * TPL * 0.55) continue;
    for (const t of templates) { const s = ncc(v, t.v); if (s > (best?.score ?? minScore)) best = { label: t.label, score: s, x, y, w: size, h: size }; }
  }
  return best;
}
/** Template vector from a mask (same downsampling as the biomass windows). */
export function templateOf(m: Mask) {
  const side = Math.max(m.w, m.h), sq = new Float32Array(side * side);
  for (let y = 0; y < m.h; y++) for (let x = 0; x < m.w; x++) sq[(y + ((side - m.h) >> 1)) * side + x + ((side - m.w) >> 1)] = m.a[y * m.w + x];
  const v = sampleWindow(sq, side, 0, 0, side, side);
  return v;
}
