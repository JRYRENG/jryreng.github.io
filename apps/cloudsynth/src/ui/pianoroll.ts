// Canvas piano roll for one clip. Tools: draw (click to add, drag a note to move, drag its right
// edge to resize, right-click or Alt-click to delete), path (draw a freehand melody line that is
// turned into scale notes on the grid) and velocity (drag up/down on notes).
import type { App } from "../app.ts";
import type { Clip, Note, Project } from "../state/project.ts";
import { uid } from "../state/project.ts";
import { noteName } from "../music/theory.ts";
import { snapGrid, snapPitch, inGrid } from "../music/snap.ts";
import { songPos } from "../music/sequencer.ts";

export type RollTool = "draw" | "path" | "velocity" | "erase";

export class PianoRoll {
  canvas: HTMLCanvasElement; app: App; clipId: string;
  tool: RollTool = "draw"; lo = 48; rows = 30;
  /** timing grid, pitch enforcement and highlighting come from the project's pitch snap (independent) */
  get grid() { return this.app.project.music.snap.quantize; }
  get snapScale() { return this.app.project.music.snap.enforce; }
  selected: string | null = null;
  onSelect: ((n: Note | null) => void) | null = null;
  private drag: null | { kind: "move" | "resize" | "path" | "vel" | "erase"; id?: string; b0: number; p0: number; start0: number; pitch0: number; dur0: number; vel0: number; y0: number; path: { b: number; p: number }[] } = null;
  private raf = 0;

  constructor(app: App, clipId: string) {
    this.app = app; this.clipId = clipId;
    this.canvas = document.createElement("canvas"); this.canvas.className = "roll";
    this.canvas.setAttribute("aria-label", "Piano roll: click to add notes, drag to move or resize, right-click to delete");
    const c = this.clip(app.project);
    if (c?.notes.length) { const mid = c.notes.reduce((a, n) => a + n.pitch, 0) / c.notes.length; this.lo = Math.round(mid - this.rows / 2); }
    this.bind();
    const loop = () => { if (!this.canvas.isConnected && this.raf) { this.raf = 0; return; } this.draw(); this.raf = requestAnimationFrame(loop); };
    this.raf = requestAnimationFrame(loop);
  }
  clip(p: Project): Clip | undefined { return p.clips.find(c => c.id === this.clipId); }

  private geom() {
    const r = this.canvas.getBoundingClientRect(), c = this.clip(this.app.project)!;
    const kw = 34, W = r.width - kw, H = r.height, len = Math.max(1, c.length);
    return { r, kw, W, H, len, bx: (b: number) => kw + (b / len) * W, py: (p: number) => H - ((p - this.lo + 1) / this.rows) * H, rowH: H / this.rows };
  }
  private at(e: PointerEvent) {
    const g = this.geom(), x = e.clientX - g.r.left, y = e.clientY - g.r.top;
    return { b: ((x - g.kw) / g.W) * g.len, p: this.lo + Math.floor(((g.H - y) / g.H) * this.rows), x, y, g };
  }
  private snapB(b: number) { return this.grid > 0 ? Math.round(b / this.grid) * this.grid : b; }
  private floorB(b: number) { return this.grid > 0 ? Math.floor(b / this.grid) * this.grid : b; }
  private snapP(p: number) { const m = this.app.project.music; return this.snapScale ? snapPitch(p, snapGrid(m.snap, m)) : p; }
  private hit(b: number, p: number, x: number) {
    const c = this.clip(this.app.project); if (!c) return null;
    const g = this.geom();
    // the exact row first, then the scale note a click on this row snaps to (where a click here would have added it)
    for (const want of [p, this.snapP(p)]) for (const n of c.notes) if (n.pitch === want && b >= n.start && b <= n.start + n.dur) return { n, edge: Math.abs(g.bx(n.start + n.dur) - x) < 7 };
    return null;
  }
  private edit(label: string, fn: (c: Clip) => void) { this.app.store.update(label, p => { const c = this.clip(p); if (c) fn(c); }); }

  private bind() {
    const cv = this.canvas;
    cv.addEventListener("contextmenu", e => e.preventDefault());
    cv.addEventListener("wheel", e => { e.preventDefault(); this.lo = Math.max(12, Math.min(108 - this.rows, this.lo + (e.deltaY > 0 ? -2 : 2))); }, { passive: false });
    cv.addEventListener("pointerdown", e => {
      const a = this.at(e); if (a.x < a.g.kw) { this.app.noteOn(a.p, 0.7, this.clip(this.app.project)!.instrumentId, "roll"); setTimeout(() => this.app.noteOff(a.p, this.clip(this.app.project)!.instrumentId, "roll"), 250); return; }
      cv.setPointerCapture(e.pointerId);
      const hit = this.hit(a.b, a.p, a.x);
      const base = { b0: a.b, p0: a.p, start0: 0, pitch0: 0, dur0: 0, vel0: 0, y0: a.y, path: [] as { b: number; p: number }[] };
      if (e.button === 2 || e.altKey) { if (hit) { this.edit("Delete note", c => { c.notes = c.notes.filter(n => n.id !== hit.n.id); }); this.select(null); } return; }
      if (this.tool === "erase") { this.drag = { ...base, kind: "erase" }; if (hit) { this.edit("Erase notes", c => { c.notes = c.notes.filter(n => n.id !== hit.n.id); }); this.select(null); } return; }
      if (this.tool === "path") { this.drag = { ...base, kind: "path", path: [{ b: a.b, p: a.p }] }; return; }
      if (this.tool === "velocity") { if (hit) { this.drag = { ...base, kind: "vel", id: hit.n.id, vel0: hit.n.vel }; this.select(hit.n.id); } return; }
      if (hit) {
        this.select(hit.n.id);
        this.drag = { ...base, kind: hit.edge ? "resize" : "move", id: hit.n.id, start0: hit.n.start, pitch0: hit.n.pitch, dur0: hit.n.dur, vel0: hit.n.vel };
        this.preview(hit.n.pitch);
        return;
      }
      const p = this.snapP(a.p), id = uid("n"), dur = this.grid > 0 ? Math.max(this.grid, 0.25) : 0.5;
      this.edit("Add note", c => { c.notes.push({ id, pitch: p, start: Math.max(0, this.floorB(a.b)), dur, vel: 0.75 }); });
      this.select(id); this.preview(p);
      this.drag = { ...base, kind: "resize", id, start0: Math.max(0, this.floorB(a.b)), pitch0: p, dur0: dur, vel0: 0.75 };
    });
    cv.addEventListener("pointermove", e => {
      const d = this.drag; if (!d) return;
      const a = this.at(e);
      if (d.kind === "path") { d.path.push({ b: a.b, p: a.p }); return; }
      if (d.kind === "erase") { const hit = this.hit(a.b, a.p, a.x); if (hit) this.edit("Erase notes", c => { c.notes = c.notes.filter(n => n.id !== hit.n.id); }); return; }
      if (d.kind === "vel") { const v = Math.max(0.05, Math.min(1, d.vel0 + (d.y0 - a.y) / 120)); this.edit("Velocity", c => { const n = c.notes.find(n => n.id === d.id); if (n) n.vel = v; }); return; }
      if (d.kind === "move") {
        const db = this.grid > 0 ? Math.round((a.b - d.b0) / this.grid) * this.grid : a.b - d.b0, np = this.snapP(d.pitch0 + (a.p - d.p0));
        this.edit("Move note", c => { const n = c.notes.find(n => n.id === d.id); if (n) { if (n.pitch !== np) this.preview(np); n.start = Math.max(0, Math.min(c.length - 0.05, d.start0 + db)); n.pitch = np; } });
      }
      if (d.kind === "resize") { const end = this.snapB(a.b); this.edit("Resize note", c => { const n = c.notes.find(n => n.id === d.id); if (n) n.dur = Math.max(this.grid > 0 ? this.grid / 2 : 0.05, end - n.start); }); }
    });
    const up = () => {
      const d = this.drag; this.drag = null;
      if (d?.kind === "path" && d.path.length > 1) this.commitPath(d.path);
    };
    cv.addEventListener("pointerup", up); cv.addEventListener("pointercancel", up);
  }

  /** A freehand line becomes notes: one per grid step (1/8 when the grid is off), pitch from the line's height, snapped to the scale, repeated pitches tied. */
  private commitPath(path: { b: number; p: number }[]) {
    const step = this.grid > 0 ? this.grid : 0.5;
    const b0 = Math.max(0, this.floorB(Math.min(...path.map(q => q.b)))), b1 = Math.max(...path.map(q => q.b));
    const notes: Note[] = [];
    for (let b = b0; b < b1; b += step) {
      const pts = path.filter(q => q.b >= b && q.b < b + step); if (!pts.length) continue;
      const p = this.snapP(Math.round(pts.reduce((s, q) => s + q.p, 0) / pts.length));
      const last = notes[notes.length - 1];
      if (last && last.pitch === p && Math.abs(last.start + last.dur - b) < 1e-6) last.dur += step;
      else notes.push({ id: uid("n"), pitch: p, start: b, dur: step, vel: 0.7 });
    }
    if (notes.length) this.edit("Draw melody", c => { c.notes = c.notes.filter(n => !(n.start >= b0 && n.start < b1)); c.notes.push(...notes.filter(n => n.start < c.length)); });
  }

  select(id: string | null) { this.selected = id; this.onSelect?.(id ? this.clip(this.app.project)?.notes.find(n => n.id === id) ?? null : null); }
  private preview(p: number) { const c = this.clip(this.app.project); if (!c || !this.app.soundOn) return; this.app.noteOn(p, 0.6, c.instrumentId, "roll"); setTimeout(() => this.app.noteOff(p, c.instrumentId, "roll"), 180); }

  draw() {
    const c = this.clip(this.app.project); if (!c) return;
    const cv = this.canvas, dpr = Math.min(2, devicePixelRatio || 1), r = cv.getBoundingClientRect();
    if (!r.width) return;
    if (cv.width !== Math.round(r.width * dpr) || cv.height !== Math.round(r.height * dpr)) { cv.width = Math.round(r.width * dpr); cv.height = Math.round(r.height * dpr); }
    const x = cv.getContext("2d")!; x.setTransform(dpr, 0, 0, dpr, 0, 0); x.clearRect(0, 0, r.width, r.height);
    const g = this.geom(), m = this.app.project.music, grid = snapGrid(m.snap, m), hl = m.snap.highlight, bl = this.app.conductor.barLen();
    for (let i = 0; i < this.rows; i++) {
      const p = this.lo + i, y = g.py(p);
      const black = [1, 3, 6, 8, 10].includes(((p % 12) + 12) % 12);
      x.fillStyle = !hl ? (black ? "rgba(0,0,0,.08)" : "rgba(255,255,255,.02)") : inGrid(p, grid) ? "rgba(196,181,229,.08)" : "rgba(0,0,0,.14)"; x.fillRect(g.kw, y, g.W, g.rowH);
      x.fillStyle = black ? "#1d2140" : "#d9d6ea"; x.fillRect(0, y + 0.5, g.kw - 4, g.rowH - 1);
      if (((p - grid.root) % 12 + 12) % 12 === 0) { x.fillStyle = "#EDC5AD"; x.font = "9px system-ui"; x.fillText(noteName(p), 2, y + g.rowH - 2); }
    }
    for (let b = 0; b <= g.len + 1e-6; b += this.grid > 0 ? this.grid : 0.25) {
      const isBar = Math.abs(b / bl - Math.round(b / bl)) < 1e-6, isBeat = Math.abs(b - Math.round(b)) < 1e-6;
      x.strokeStyle = isBar ? "rgba(255,255,255,.28)" : isBeat ? "rgba(255,255,255,.12)" : "rgba(255,255,255,.04)";
      x.beginPath(); x.moveTo(g.bx(b) + 0.5, 0); x.lineTo(g.bx(b) + 0.5, g.H); x.stroke();
    }
    const ins = this.app.ins(c.instrumentId);
    for (const n of c.notes) {
      if (n.pitch < this.lo || n.pitch >= this.lo + this.rows) continue;
      const nx = g.bx(n.start), w = Math.max(3, g.bx(n.start + n.dur) - nx), y = g.py(n.pitch);
      x.globalAlpha = 0.35 + 0.65 * n.vel; x.fillStyle = ins?.color ?? "#EDC5AD"; x.fillRect(nx + 1, y + 1, w - 2, g.rowH - 2); x.globalAlpha = 1;
      if (n.id === this.selected) { x.strokeStyle = "#fff"; x.lineWidth = 1.5; x.strokeRect(nx + 1, y + 1, w - 2, g.rowH - 2); }
      if (n.bend?.length) { x.strokeStyle = "rgba(255,255,255,.8)"; x.beginPath(); n.bend.forEach((bp, i) => { const px = nx + bp.t * w, py = y + g.rowH / 2 - (bp.cents / 100) * g.rowH; if (i) x.lineTo(px, py); else x.moveTo(px, py); }); x.stroke(); }
    }
    if (this.drag?.kind === "path") { x.strokeStyle = "#EDC5AD"; x.lineWidth = 2; x.beginPath(); this.drag.path.forEach((q, i) => { const px = g.bx(q.b), py = g.py(q.p) + g.rowH / 2; if (i) x.lineTo(px, py); else x.moveTo(px, py); }); x.stroke(); }
    // playhead (position within this clip)
    const s = songPos(this.app.beat(), this.app.project.music.loop);
    if (this.app.seq.transport.playing && s >= c.start) {
      const local = c.loop ? (s - c.start) % c.length : s - c.start;
      if (local <= c.length) { x.fillStyle = "rgba(237,197,173,.9)"; x.fillRect(g.bx(local), 0, 1.5, g.H); }
    }
  }
}
