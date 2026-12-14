// Arrangement timeline: one lane per instrument plus environmental percussion. Click a clip to edit it,
// drag it to move (snapped to bars), double-click an empty lane to create a clip, drag on the ruler
// to set the loop region.
import type { App } from "../app.ts";
import { uid } from "../state/project.ts";
import { songPos } from "../music/sequencer.ts";

export class Timeline {
  canvas: HTMLCanvasElement; app: App; bars = 16;
  selected: string | null = null; onSelect: ((clipId: string) => void) | null = null;
  private drag: null | { kind: "clip" | "loop"; id?: string; b0: number; start0: number } = null;
  private raf = 0;
  constructor(app: App) {
    this.app = app; this.canvas = document.createElement("canvas"); this.canvas.className = "timeline";
    this.canvas.setAttribute("aria-label", "Arrangement: clips per instrument over bars");
    this.bind();
    const loop = () => { if (!this.canvas.isConnected && this.raf) return; this.draw(); this.raf = requestAnimationFrame(loop); };
    this.raf = requestAnimationFrame(loop);
  }
  private g() {
    const r = this.canvas.getBoundingClientRect(), P = this.app.project, lanes = P.instruments.length + 2, ruler = 14, lw = 0;
    const bl = this.app.conductor.barLen(), beats = this.bars * bl, laneH = (r.height - ruler) / lanes;
    return { r, P, lanes, ruler, lw, bl, beats, laneH, bx: (b: number) => (b / beats) * r.width, xb: (x: number) => (x / r.width) * beats };
  }
  private bind() {
    const cv = this.canvas;
    cv.addEventListener("pointerdown", e => {
      const g = this.g(), x = e.clientX - g.r.left, y = e.clientY - g.r.top, b = g.xb(x);
      cv.setPointerCapture(e.pointerId);
      if (y < g.ruler) { const s = Math.floor(b / g.bl) * g.bl; this.app.store.update("Loop region", p => { p.music.loop = { on: true, start: s, end: s + g.bl }; }); this.drag = { kind: "loop", b0: s, start0: s }; return; }
      const lane = Math.floor((y - g.ruler) / g.laneH), ins = g.P.instruments[lane];
      if (lane === g.P.instruments.length + 1) { // sky track: jump the sky to the nearest key
        const k = g.P.skyTrack.reduce<{ id: string; d: number } | null>((best, k) => { const d = Math.abs(k.beat - b); return d < (best?.d ?? 1e9) ? { id: k.id, d } : best; }, null);
        if (k && k.d < g.bl / 2) this.app.applySkyKey(k.id); return;
      }
      if (!ins) return;
      const clip = g.P.clips.find(c => c.instrumentId === ins.id && b >= c.start && b < c.start + c.length);
      if (clip) { this.selected = clip.id; this.onSelect?.(clip.id); this.drag = { kind: "clip", id: clip.id, b0: b, start0: clip.start }; }
      else if (ins.id !== this.app.instrument) this.app.selectInstrument(ins.id);
    });
    cv.addEventListener("dblclick", e => {
      const g = this.g(), x = e.clientX - g.r.left, y = e.clientY - g.r.top, b = g.xb(x);
      const ins = g.P.instruments[Math.floor((y - g.ruler) / g.laneH)]; if (!ins) return;
      if (g.P.clips.some(c => c.instrumentId === ins.id && b >= c.start && b < c.start + c.length)) return;
      const id = uid("clip"), start = Math.floor(b / g.bl) * g.bl;
      this.app.store.update("New clip", p => { p.clips.push({ id, instrumentId: ins.id, start, length: g.bl * 2, loop: false, notes: [], automation: [], name: "Clip" }); const i = p.instruments.find(i => i.id === ins.id); if (i && i.source === "generative") i.source = "both"; });
      this.selected = id; this.onSelect?.(id);
    });
    cv.addEventListener("pointermove", e => {
      const d = this.drag; if (!d) return;
      const g = this.g(), b = g.xb(e.clientX - g.r.left);
      if (d.kind === "loop") { const e2 = Math.max(d.b0 + g.bl, Math.ceil(b / g.bl) * g.bl); this.app.store.update("Loop region", p => { p.music.loop.end = e2; }); }
      else { const ns = Math.max(0, d.start0 + Math.round((b - d.b0) / g.bl) * g.bl); this.app.store.update("Move clip", p => { const c = p.clips.find(c => c.id === d.id); if (c) c.start = ns; }); }
    });
    const up = () => { this.drag = null; };
    cv.addEventListener("pointerup", up); cv.addEventListener("pointercancel", up);
  }
  draw() {
    const cv = this.canvas, dpr = Math.min(2, devicePixelRatio || 1), r = cv.getBoundingClientRect(); if (!r.width) return;
    if (cv.width !== Math.round(r.width * dpr) || cv.height !== Math.round(r.height * dpr)) { cv.width = Math.round(r.width * dpr); cv.height = Math.round(r.height * dpr); }
    const x = cv.getContext("2d")!; x.setTransform(dpr, 0, 0, dpr, 0, 0); x.clearRect(0, 0, r.width, r.height);
    const g = this.g(), P = g.P, loop = P.music.loop;
    if (loop.on) { x.fillStyle = "rgba(237,197,173,.12)"; x.fillRect(g.bx(loop.start), 0, g.bx(loop.end) - g.bx(loop.start), r.height); x.fillStyle = "rgba(237,197,173,.7)"; x.fillRect(g.bx(loop.start), 0, g.bx(loop.end) - g.bx(loop.start), 3); }
    x.font = "9px system-ui"; x.fillStyle = "rgba(255,255,255,.45)";
    for (let bar = 0; bar <= this.bars; bar++) { const bx = g.bx(bar * g.bl); x.fillStyle = "rgba(255,255,255,.1)"; x.fillRect(bx, g.ruler, 1, r.height); if (bar < this.bars && bar % 2 === 0) { x.fillStyle = "rgba(255,255,255,.45)"; x.fillText(String(bar + 1), bx + 2, 10); } }
    P.instruments.forEach((ins, i) => {
      const y = g.ruler + i * g.laneH;
      x.fillStyle = ins.id === this.app.instrument ? "rgba(237,197,173,.08)" : "rgba(255,255,255,.03)"; if (i % 2 || ins.id === this.app.instrument) x.fillRect(0, y, r.width, g.laneH);
      for (const c of P.clips.filter(c => c.instrumentId === ins.id)) {
        const reps = c.loop ? Math.ceil((g.beats - c.start) / c.length) : 1;
        for (let k = 0; k < reps; k++) {
          const s = c.start + k * c.length; if (s >= g.beats) break;
          x.globalAlpha = k ? 0.3 : 0.85; x.fillStyle = ins.color; x.fillRect(g.bx(s) + 1, y + 2, g.bx(c.length) - 2, g.laneH - 4);
          x.globalAlpha = 1;
          if (!k) { x.fillStyle = "rgba(10,12,30,.75)"; for (const n of c.notes) { const ny = y + 2 + (1 - ((n.pitch % 36) / 36)) * (g.laneH - 6); x.fillRect(g.bx(s + n.start) + 1, ny, Math.max(1, g.bx(n.dur) - 1), 1.5); } }
          if (!k && c.id === this.selected) { x.strokeStyle = "#fff"; x.strokeRect(g.bx(s) + 1.5, y + 2.5, g.bx(c.length) - 3, g.laneH - 5); }
        }
      }
      x.fillStyle = "rgba(255,255,255,.6)"; x.fillText(ins.name, 3, y + 11);
    });
    const dy = g.ruler + P.instruments.length * g.laneH;
    x.fillStyle = "rgba(255,255,255,.6)"; x.fillText("Sky percussion", 3, dy + 11);
    for (const d of P.drums) { if (d.beat >= g.beats) continue; x.fillStyle = d.kind === "kick" ? "#E8BACB" : d.kind === "snare" ? "#C4B5E5" : "#B7D9EA"; x.fillRect(g.bx(d.beat), dy + g.laneH * (d.kind === "kick" ? 0.7 : d.kind === "snare" ? 0.45 : 0.2), 2, 4); }
    // sky track: weather keys and the lightning cues of storm cells
    const ky = g.ruler + (P.instruments.length + 1) * g.laneH;
    x.fillStyle = "rgba(255,255,255,.6)"; x.fillText("Sky track", 3, ky + 11);
    for (const k of P.skyTrack) { if (k.beat >= g.beats) continue; const kx = g.bx(k.beat), cy = ky + g.laneH * 0.6; x.fillStyle = "#B7D9EA"; x.beginPath(); x.moveTo(kx, cy - 4); x.lineTo(kx + 4, cy); x.lineTo(kx, cy + 4); x.lineTo(kx - 4, cy); x.closePath(); x.fill(); }
    for (const sk of P.skies) for (const rg of sk.lightning ?? []) for (const c of rg.mode === "timed" ? rg.cues : []) if (c < g.beats) { x.fillStyle = "#E8DDAE"; x.fillRect(g.bx(c), ky + 2, 1.5, g.laneH - 4); }
    const s = songPos(this.app.beat(), loop);
    if (s < g.beats) { x.fillStyle = "#EDC5AD"; x.fillRect(g.bx(s), 0, 1.5, r.height); }
  }
}
