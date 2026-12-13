// On-canvas symbol editor (Living Canvas only). The person places words, shapes and imported images directly on the dish:
// a ghost follows the pointer, a click places it, and every placed object can be moved, resized, rotated, edited, recoloured,
// duplicated, locked or removed, with undo/redo. Each object is a guidance source the real agents grow into; its status
// comes from measured coverage (occupied target cells / valid target cells), never from drawing the final shape.
// The ghost, outlines and handles are drawn on the overlay canvas only: never part of recordings or exports.
import { transformMask, proceduralMask, PROCEDURAL, type Mask, type Proc, type Glyph } from "./symbols.ts";

export type SymKind = "text" | "shape" | "custom";
export type SymSource = "recruit" | "spawn" | "both";
export type SymStatus = "recruiting" | "growing" | "mature" | "dissolving" | "resting";
export interface SymObject {
  id: number; kind: SymKind; text: string; proc: Proc; custom?: { w: number; h: number; d: string; label: string };   // custom: mask bytes, base64
  cx: number; cy: number; size: number; rot: number;   // centre (cells), height (cells), rotation (rad)
  color: string | null; locked: boolean; source: SymSource;
  life: number; hold: boolean; regen: boolean;           // seconds after maturity (lifetime starts at maturity), hold forever, regrow after dissolving
}
export interface SymRuntime { mask: Mask; x: number; y: number; status: SymStatus; coverage: number; spill: number; age: number; matureAt: number; endAt: number; spawned: number; valid: number; key: string }
export const MAX_OBJECTS = 24, SPAWN_BUDGET = 900, MATURE = 0.7, DISSOLVE_S = 6, REGEN_COOLDOWN = 4;
export const WORDS = ["SLIME", "GROW", "FLOW", "PULSE", "BLOOM", "DRIFT", "ECHO", "WAVE", "ROOT", "SPORE"];
const clamp = (v: number, a: number, b: number) => Math.max(a, Math.min(b, v));

export interface EditorHost {
  textMask: (t: string, h: number) => Mask;   // browser rasteriser (glyphs.ts); injectable for tests
  spawn: (pts: number[]) => void;             // world cells (x, y, …) where new agents should appear
  changed: () => void;                        // structure changed (panel rebuild, save)
}

export class SymEditor {
  objects: SymObject[] = [];
  rt = new Map<number, SymRuntime>();
  placing: SymObject | null = null;           // the ghost while placing (not yet an object)
  sel: number | null = null;
  private next = 1; private undoS: string[] = []; private redoS: string[] = [];
  private drag: { mode: "move" | "scale" | "rotate"; id: number; ox: number; oy: number; o: SymObject; snap: string } | null = null;
  private host: EditorHost;
  private baseCache = new Map<string, Mask>();
  constructor(host: EditorHost) { this.host = host; }

  // ---------------- objects ----------------
  template(o: Partial<SymObject>): SymObject {
    return { id: 0, kind: "text", text: "SLIME", proc: "spiral", cx: 0, cy: 0, size: 60, rot: 0, color: null, locked: false, source: "both", life: 30, hold: false, regen: false, ...o };
  }
  private base(o: SymObject): Mask {
    const key = o.kind === "text" ? `t|${o.text}|${o.size}` : o.kind === "shape" ? `p|${o.proc}|${o.size}` : `c|${o.id}|${o.custom?.d.length}|${o.size}`;
    let m = this.baseCache.get(key);
    if (!m) {
      if (o.kind === "text") m = this.textLines(o.text, o.size);
      else if (o.kind === "shape") m = proceduralMask(o.proc, o.size, Math.max(2, o.size / 18));
      else { const c = o.custom!, raw = fromB64(c.d), a = new Float32Array(c.w * c.h), ord = new Float32Array(c.w * c.h); for (let i = 0; i < a.length; i++) { a[i] = raw[i] / 255; ord[i] = (i % c.w) / c.w; } m = transformMask({ w: c.w, h: c.h, a, order: ord, label: c.label }, o.size / Math.max(c.w, c.h), 0); }
      if (this.baseCache.size > 64) this.baseCache.clear(); this.baseCache.set(key, m);
    }
    return m;
  }
  /** Multi-line text: one rasterised line per row, stacked and centred. */
  private textLines(text: string, size: number): Mask {
    const lines = text.split(/\n/).map(l => l.trim()).filter(Boolean).slice(0, 4); if (!lines.length) throw new Error("Enter some text first");
    const ms = lines.map(l => this.host.textMask(l, size / lines.length ** 0.5)), w = Math.max(...ms.map(m => m.w)), h = ms.reduce((s, m) => s + m.h, 0);
    const a = new Float32Array(w * h), order = new Float32Array(w * h).fill(1); let oy = 0;
    ms.forEach((m, li) => { const ox = Math.floor((w - m.w) / 2); for (let y = 0; y < m.h; y++) for (let x = 0; x < m.w; x++) { const j = (oy + y) * w + ox + x; a[j] = m.a[y * m.w + x]; order[j] = (li + m.order[y * m.w + x]) / ms.length; } oy += m.h; });
    return { w, h, a, order, label: lines.join(" / ") };
  }
  /** World-space mask of an object (rotated), top-left corner. */
  shape(o: SymObject) { const m = o.rot ? transformMask(this.base(o), 1, o.rot) : this.base(o); return { mask: m, x: Math.round(o.cx - m.w / 2), y: Math.round(o.cy - m.h / 2) }; }
  label(o: SymObject) { return o.kind === "text" ? o.text.replace(/\n/g, " / ") : o.kind === "shape" ? o.proc : o.custom?.label ?? "custom"; }

  private snapshot() { return JSON.stringify(this.objects); }
  private commit(before: string) { if (before === this.snapshot()) return; this.undoS.push(before); if (this.undoS.length > 80) this.undoS.shift(); this.redoS = []; this.host.changed(); }
  undo() { const s = this.undoS.pop(); if (s === undefined) return false; this.redoS.push(this.snapshot()); this.load(JSON.parse(s)); return true; }
  redo() { const s = this.redoS.pop(); if (s === undefined) return false; this.undoS.push(this.snapshot()); this.load(JSON.parse(s)); return true; }
  get canUndo() { return this.undoS.length > 0; } get canRedo() { return this.redoS.length > 0; }
  /** Replaces the objects (undo, load). Runtime state of objects whose shape is unchanged is kept: no growth restarts for nothing. */
  load(objs: SymObject[]) {
    this.objects = objs.slice(0, MAX_OBJECTS); this.next = Math.max(this.next, ...this.objects.map(o => o.id + 1));
    for (const id of [...this.rt.keys()]) if (!this.objects.some(o => o.id === id)) this.rt.delete(id);
    if (this.sel !== null && !this.objects.some(o => o.id === this.sel)) this.sel = null;
    this.host.changed();
  }
  add(o: SymObject) { if (this.objects.length >= MAX_OBJECTS) throw new Error(`At most ${MAX_OBJECTS} objects`); const b = this.snapshot(); const n = { ...o, id: this.next++ }; this.shape(n); this.objects.push(n); this.sel = n.id; this.commit(b); return n; }
  update(id: number, patch: Partial<SymObject>) {
    const o = this.objects.find(q => q.id === id); if (!o) return; const b = this.snapshot(), was = { ...o };
    Object.assign(o, patch); try { this.shape(o); } catch (e) { Object.assign(o, was); throw e; }
    this.commit(b);
  }
  remove(id: number) { const b = this.snapshot(); this.objects = this.objects.filter(o => o.id !== id); this.rt.delete(id); if (this.sel === id) this.sel = null; this.commit(b); }   // only the guidance goes; the biomass stays and moves on
  duplicate(id: number) { const o = this.objects.find(q => q.id === id); if (!o) return null; return this.add({ ...o, cx: o.cx + o.size * 0.4, cy: o.cy + o.size * 0.4, locked: false }); }
  clear() { const b = this.snapshot(); this.objects = []; this.rt.clear(); this.sel = null; this.commit(b); }
  regrow(id: number) { this.rt.delete(id); this.host.changed(); }

  // ---------------- placing and direct manipulation ----------------
  startPlacing(o: Partial<SymObject>) { const g = this.template(o); this.shape(g); this.placing = g; this.sel = null; }
  cancel() { this.placing = null; this.drag = null; }
  /** Handles: corners scale, the knob above rotates. Returned in world cells. */
  handles(o: SymObject) {
    const { mask } = this.shape(o), hw = mask.w / 2, hh = mask.h / 2;
    return { box: [o.cx - hw, o.cy - hh, mask.w, mask.h] as const, scale: [o.cx + hw, o.cy + hh] as const, rotate: [o.cx, o.cy - hh - Math.max(6, o.size * 0.18)] as const };
  }
  private hit(gx: number, gy: number, tol: number) {
    for (let i = this.objects.length - 1; i >= 0; i--) {
      const o = this.objects[i], H = this.handles(o);
      if (o.id === this.sel && !o.locked) {
        if (Math.hypot(gx - H.scale[0], gy - H.scale[1]) < tol) return { o, part: "scale" as const };
        if (Math.hypot(gx - H.rotate[0], gy - H.rotate[1]) < tol) return { o, part: "rotate" as const };
      }
      const [x, y, w, h] = H.box; if (gx >= x && gy >= y && gx <= x + w && gy <= y + h) return { o, part: "move" as const };
    }
    return null;
  }
  /** Pointer input from the canvas in world cells. True = consumed (no panning, no paint tools). `tol` = handle radius in cells. */
  pointer(kind: "down" | "move" | "up", gx: number, gy: number, tol: number): boolean {
    if (this.placing) {
      this.placing.cx = gx; this.placing.cy = gy;
      if (kind === "up") { const p = this.placing; this.placing = null; this.add(p); }
      return true;
    }
    if (kind === "down") {
      const h = this.hit(gx, gy, tol);
      if (!h) { const had = this.sel !== null; this.sel = null; if (had) this.host.changed(); return false; }
      if (this.sel !== h.o.id) { this.sel = h.o.id; this.host.changed(); }
      if (!h.o.locked) this.drag = { mode: h.part, id: h.o.id, ox: gx - h.o.cx, oy: gy - h.o.cy, o: { ...h.o }, snap: this.snapshot() };
      return true;
    }
    const d = this.drag; if (!d) return false;
    const o = this.objects.find(q => q.id === d.id); if (!o) { this.drag = null; return false; }
    if (d.mode === "move") { o.cx = gx - d.ox; o.cy = gy - d.oy; }
    else if (d.mode === "scale") { const r0 = Math.hypot(d.ox, d.oy) || 1, r = Math.hypot(gx - d.o.cx, gy - d.o.cy); o.size = clamp(Math.round(d.o.size * r / r0), 16, 220); }
    else o.rot = Math.atan2(gy - d.o.cy, gx - d.o.cx) + Math.PI / 2;
    if (kind === "up") { this.drag = null; this.commit(d.snap); }
    return true;
  }
  /** Keys while the editor has focus on the canvas. True = handled. */
  key(e: { key: string; ctrlKey?: boolean; metaKey?: boolean; shiftKey?: boolean }): boolean {
    const p = this.placing, s = this.objects.find(o => o.id === this.sel), mod = e.ctrlKey || e.metaKey;
    if (e.key === "Escape") { if (p) { this.cancel(); return true; } if (this.sel !== null) { this.sel = null; this.host.changed(); return true; } return false; }
    if (p) {
      if (e.key === "Enter") { this.placing = null; this.add(p); return true; }
      if (e.key === "[" || e.key === "]") { p.size = clamp(p.size * (e.key === "]" ? 1.1 : 1 / 1.1), 16, 220); return true; }
      if (e.key === "r" || e.key === "R") { p.rot += (e.shiftKey ? -1 : 1) * Math.PI / 12; return true; }
      return false;
    }
    if (!s) return false;
    if (mod && e.key.toLowerCase() === "d") { this.duplicate(s.id); return true; }
    if (e.key === "Delete" || e.key === "Backspace") { if (!s.locked) this.remove(s.id); return true; }
    if (s.locked) return false;
    const step = e.shiftKey ? 10 : 2, mv: Record<string, [number, number]> = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] };
    if (mv[e.key]) { this.update(s.id, { cx: s.cx + mv[e.key][0], cy: s.cy + mv[e.key][1] }); return true; }
    if (e.key === "[" || e.key === "]") { this.update(s.id, { size: clamp(Math.round(s.size * (e.key === "]" ? 1.1 : 1 / 1.1)), 16, 220) }); return true; }
    if (e.key === "r" || e.key === "R") { this.update(s.id, { rot: s.rot + (e.shiftKey ? -1 : 1) * Math.PI / 12 }); return true; }
    return false;
  }

  // ---------------- growth status ----------------
  /** Advances lifetimes and measures coverage from the simulation's occupancy. Returns the glyphs that emit guidance now. */
  measure(dt: number, occ: Float32Array | null, env: Uint8Array | null, W: number, H: number, mature = MATURE): Glyph[] {
    const out: Glyph[] = [], blocked = (i: number) => !!env && (env[i] === 1 || env[i] === 5);
    for (const o of this.objects) {
      let s: { mask: Mask; x: number; y: number }; try { s = this.shape(o); } catch { continue; }
      const key = `${s.x},${s.y},${s.mask.w},${s.mask.h},${o.rot},${o.size},${o.text},${o.proc}`;
      let r = this.rt.get(o.id);
      if (!r || r.key !== key) {   // new or edited: growth starts again from what is there (old biomass retracts by itself)
        r = { ...s, status: "recruiting", coverage: 0, spill: 0, age: 0, matureAt: -1, endAt: -1, spawned: r?.spawned ?? 0, valid: 0, key }; this.rt.set(o.id, r);
      }
      r.age += dt;
      if (occ && env) {
        // a target cell counts as grown when its biomass stands out from the background around the shape (inside its box),
        // so a dish that is already covered everywhere does not read as a finished word
        let bg = 0, bn = 0;
        for (let yy = 0; yy < s.mask.h; yy += 3) for (let xx = 0; xx < s.mask.w; xx += 3) {
          const x = s.x + xx, y = s.y + yy; if (x < 0 || y < 0 || x >= W || y >= H || s.mask.a[yy * s.mask.w + xx] > 0.05) continue;
          const i = y * W + x; if (!blocked(i)) { bg += occ[i]; bn++; }
        }
        const thr = Math.max(0.04, 1.6 * (bn ? bg / bn : 0));
        let valid = 0, hit = 0, out2 = 0, box = 0;
        for (let yy = 0; yy < s.mask.h; yy += 2) for (let xx = 0; xx < s.mask.w; xx += 2) {
          const x = s.x + xx, y = s.y + yy; if (x < 0 || y < 0 || x >= W || y >= H) continue;
          const i = y * W + x; if (blocked(i)) continue;
          const inside = s.mask.a[yy * s.mask.w + xx] > 0.3, live = occ[i] > thr;
          if (inside) { valid++; if (live) hit++; } else { box++; if (live) out2++; }
        }
        r.valid = valid; r.coverage = valid ? hit / valid : 0; r.spill = box ? out2 / box : 0;
      }
      if (r.status === "recruiting" && r.coverage > 0.08) r.status = "growing";
      if ((r.status === "growing" || r.status === "recruiting") && r.coverage >= mature) { r.status = "mature"; r.matureAt = r.age; }
      if (r.status === "mature" && !o.hold && r.age - r.matureAt >= o.life) { r.status = "dissolving"; r.endAt = r.age; }
      if (r.status === "dissolving" && r.age - r.endAt >= DISSOLVE_S) { r.status = "resting"; r.endAt = r.age; }
      if (r.status === "resting" && o.regen && r.age - r.endAt >= REGEN_COOLDOWN) { r.status = "recruiting"; r.age = 0; r.matureAt = -1; }
      const k = r.status === "resting" ? 0 : r.status === "dissolving" ? Math.max(0, 1 - (r.age - r.endAt) / DISSOLVE_S) : 1;
      if (k > 0) out.push({ mask: s.mask, x: s.x, y: s.y, age: 0, life: { seed: 0, grow: 0, hold: 1e9, dissolve: 1, refractory: 0 }, method: "guidance", strength: k, id: -o.id, fixed: k });
    }
    return out;
  }
  /** New agents for objects that ask for them: spawn-only from the start, "both" only once existing agents stall. Bounded per object. */
  spawnRequests(dt: number, rate = 220): number[] {
    const pts: number[] = [];
    for (const o of this.objects) {
      const r = this.rt.get(o.id); if (!r || o.source === "recruit" || r.status === "mature" || r.status === "dissolving" || r.status === "resting") continue;
      if (o.source === "both" && !(r.age > 3 && r.coverage < 0.35)) continue;   // existing agents first
      let n = Math.min(SPAWN_BUDGET - r.spawned, Math.round(rate * dt)); if (n <= 0) continue;
      for (let tries = 0; n > 0 && tries < n * 8; tries++) {
        const xx = Math.floor(Math.random() * r.mask.w), yy = Math.floor(Math.random() * r.mask.h);   // shortcut: Math.random placement, not part of the seeded replay; fine for live use
        if (r.mask.a[yy * r.mask.w + xx] > 0.5) { pts.push(r.x + xx + 0.5, r.y + yy + 0.5); n--; r.spawned++; }
      }
    }
    return pts;
  }
  statusText(o: SymObject) {
    const r = this.rt.get(o.id); if (!r) return "waiting";
    const c = `${Math.round(r.coverage * 100)}% covered`;
    if (r.status === "recruiting" && o.source === "recruit" && r.age > 8 && r.coverage < 0.04) return `recruiting · no agents reaching it yet (try “Spawn” or “Both”)`;
    return `${r.status} · ${c}${r.spawned ? ` · ${r.spawned} new agents` : ""}`;
  }

  // ---------------- drawing (overlay only) ----------------
  draw(g: CanvasRenderingContext2D, toScreen: (x: number, y: number) => readonly [number, number, number], dpr: number) {
    const outline = (o: SymObject, ghost: boolean) => {
      const { mask: m, x, y } = this.shape(o), [sx, sy, s] = toScreen(x, y), col = o.color ?? "#E9D5A6", st = this.rt.get(o.id)?.status;
      // the target is a dotted outline (never filled letters: only the slime draws the shape); shown while placing, selected or still growing
      if (ghost || o.id === this.sel || st === undefined || st === "recruiting" || st === "growing") {
        const on = (xx: number, yy: number) => xx >= 0 && yy >= 0 && xx < m.w && yy < m.h && m.a[yy * m.w + xx] > 0.4, r = Math.max(0.8 * dpr, 0.45 * s);
        g.save(); g.fillStyle = col;
        if (ghost) { g.globalAlpha = 0.16; for (let yy = 0; yy < m.h; yy += 2) for (let xx = 0; xx < m.w; xx += 2) if (on(xx, yy)) g.fillRect(sx + xx * s, sy + yy * s, 2 * s, 2 * s); }
        g.globalAlpha = ghost ? 0.85 : 0.55; g.beginPath();
        for (let yy = 0; yy < m.h; yy++) for (let xx = 0; xx < m.w; xx++) if (on(xx, yy) && (!on(xx - 1, yy) || !on(xx + 1, yy) || !on(xx, yy - 1) || !on(xx, yy + 1)) && (xx * 7 + yy * 3) % 5 < 2) { g.moveTo(sx + (xx + 0.5) * s + r, sy + (yy + 0.5) * s); g.arc(sx + (xx + 0.5) * s, sy + (yy + 0.5) * s, r, 0, 7); }
        g.fill(); g.restore();
      }
      if (ghost || o.id === this.sel) {
        const H = this.handles(o), [bx, by] = toScreen(H.box[0], H.box[1]);
        g.save(); g.strokeStyle = col; g.lineWidth = dpr; g.setLineDash([5 * dpr, 4 * dpr]); g.strokeRect(bx, by, H.box[2] * s, H.box[3] * s); g.setLineDash([]);
        if (!ghost && !o.locked) {
          const [qx, qy] = toScreen(H.scale[0], H.scale[1]), [rx, ry] = toScreen(H.rotate[0], H.rotate[1]), [tx] = toScreen(o.cx, 0);
          g.fillStyle = col; g.fillRect(qx - 5 * dpr, qy - 5 * dpr, 10 * dpr, 10 * dpr);
          g.beginPath(); g.moveTo(tx, by); g.lineTo(rx, ry); g.stroke(); g.beginPath(); g.arc(rx, ry, 6 * dpr, 0, 7); g.fill();
        }
        g.font = `${11 * dpr}px ui-monospace, monospace`; g.fillStyle = col;
        g.fillText(ghost ? "click to place · [ ] size · R rotate · Esc cancel" : `${this.label(o)} · ${this.statusText(o)}${o.locked ? " · locked" : ""}`, bx, by - 6 * dpr);
        g.restore();
      }
    };
    for (const o of this.objects) outline(o, false);
    if (this.placing) outline(this.placing, true);
  }
}

/** Mask bytes for storing imported shapes with the settings. */
export function maskToCustom(m: Mask) { const b = new Uint8Array(m.w * m.h); for (let i = 0; i < b.length; i++) b[i] = Math.round(clamp(m.a[i], 0, 1) * 255); return { w: m.w, h: m.h, d: toB64(b), label: m.label.slice(0, 40) }; }
function toB64(b: Uint8Array) { let s = ""; for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode(...b.subarray(i, i + 0x8000)); return btoa(s); }
function fromB64(s: string) { const t = atob(s), b = new Uint8Array(t.length); for (let i = 0; i < t.length; i++) b[i] = t.charCodeAt(i); return b; }
/** Validates stored objects (localStorage or an imported preset): unknown fields dropped, numbers clamped, sizes capped. */
export function sanitizeObjects(v: unknown): SymObject[] {
  if (!Array.isArray(v)) return [];
  const out: SymObject[] = [];
  for (const x of v.slice(0, MAX_OBJECTS)) {
    if (!x || typeof x !== "object") continue; const o = x as Record<string, unknown>;
    const kind = (["text", "shape", "custom"] as const).find(k => k === o.kind); if (!kind) continue;
    const num = (k: string, a: number, b: number, d: number) => (typeof o[k] === "number" && isFinite(o[k] as number) ? clamp(o[k] as number, a, b) : d);
    const c = o.custom as Record<string, unknown> | undefined;
    const custom = kind === "custom" && c && typeof c.d === "string" && typeof c.w === "number" && typeof c.h === "number" && c.w * c.h <= 400 * 400 && (c.d as string).length < 300_000 ? { w: c.w as number, h: c.h as number, d: c.d as string, label: String(c.label ?? "custom").slice(0, 40) } : undefined;
    if (kind === "custom" && !custom) continue;
    out.push({ id: num("id", 1, 1e6, out.length + 1), kind, text: String(o.text ?? "SLIME").slice(0, 80), proc: (PROCEDURAL as readonly string[]).includes(o.proc as string) ? (o.proc as Proc) : "spiral", custom,
      cx: num("cx", -1e4, 1e4, 100), cy: num("cy", -1e4, 1e4, 100), size: num("size", 16, 220, 60), rot: num("rot", -100, 100, 0),
      color: typeof o.color === "string" && /^#[0-9a-f]{6}$/i.test(o.color) ? o.color : null, locked: o.locked === true,
      source: (["recruit", "spawn", "both"] as const).find(k => k === o.source) ?? "both", life: num("life", 1, 600, 30), hold: o.hold === true, regen: o.regen === true });
  }
  return out;
}
