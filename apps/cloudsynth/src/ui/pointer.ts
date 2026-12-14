// Pointer interaction with the sky canvas. What a drag does depends on the mode and tool:
// Sculpt tools write into the simulated fields (a brush applied on every simulation step while held)
// or edit objects (clouds, vortices, stars, sun, moon); Perform turns the sky into a playing surface.
import type { App } from "../app.ts";
import { uid, defaultLightning, type Layer } from "../state/project.ts";
import { inRegion } from "../world/lightning.ts";
import { fieldX, PARALLAX } from "../world/objects.ts";
import { timeFromSunDrag, sunPos, moonPos } from "../world/celestial.ts";
import { scaleOf, degreeToMidi } from "../music/theory.ts";
import { hint } from "./dom.ts";
import { skyOf } from "./panels.ts";

const BRUSH_MODE: Record<string, number> = { paint: 0, erase: 1, wind: 2, heat: 3, moisture: 4 };

export function bindPointer(app: App) {
  const c = app.renderer.canvas;
  let drag: null | { id: number; kind: string; sx: number; sy: number; lx: number; ly: number; lt: number; obj?: string; skyId: string; note?: number; ox?: number; oy?: number } = null;
  const toField = (rt: NonNullable<ReturnType<App["pick"]>>["rt"], sx: number, layer: number) => { const x = fieldX(rt.cam, sx, layer); return x - Math.floor(x); };

  c.addEventListener("pointerdown", e => {
    if (e.button > 0) return;
    const p = app.pick(e.clientX, e.clientY); if (!p) return;
    const skyId = p.pane.sky.id;
    if (skyId !== app.project.view.sky && !app.project.view.panorama) return;
    if (app.project.view.panorama && skyId !== app.project.view.sky) app.viewSky(skyId);
    c.setPointerCapture(e.pointerId);
    const sky = p.pane.sky, base = { id: e.pointerId, sx: p.sx, sy: p.sy, lx: p.sx, ly: p.sy, lt: performance.now(), skyId };
    if (app.mode === "perform") { drag = { ...base, kind: "play" }; playAt(p.sx, p.sy, true); return; }
    if (app.mode === "compose") { // compose: click adds a constellation star; the eraser (or Shift) removes stars, also by dragging
      if (app.composeTool === "erase" || e.shiftKey) { drag = { ...base, kind: "erase-stars" }; eraseAt(p.rt, skyId, p.sx, p.sy, true); return; }
      app.store.update("Constellation", pr => { pr.skies.find(x => x.id === skyId)!.stars.push({ id: uid("st"), x: p.sx, y: Math.max(0.05, p.sy), brightness: 0.6 + Math.random() * 0.4 }); });
      return;
    }
    if (app.mode !== "sculpt") return;
    const t = app.tool;
    // the sun and moon can always be grabbed directly
    const sun = sunPos(sky.timeOfDay), moon = moonPos(sky.timeOfDay, sky.moon.offset);
    const near = (o: { x: number; y: number }) => Math.hypot((o.x - p.sx) * p.rt.cam.aspect * 2, o.y - p.sy) < 0.07;
    if (t === "sun" || (t === "select" && near(sun))) { drag = { ...base, kind: "sun" }; return; }
    if (t === "moon" || (t === "select" && near(moon))) { drag = { ...base, kind: "moon" }; return; }
    if (t in BRUSH_MODE) { drag = { ...base, kind: "brush" }; brush(p.rt, p.sx, p.sy, 0, 0); if (t === "erase") eraseAt(p.rt, skyId, p.sx, p.sy, false); return; }
    if (t === "cloud") {
      const id = uid("c"), layer = app.layer;
      app.store.update("Place cloud", pr => { pr.skies.find(x => x.id === skyId)!.clouds.push({ id, x: toField(p.rt, p.sx, layer), y: p.sy, rx: 0.07, ry: 0.08, density: 0.9, layer, kind: layer === 0 ? "cirrus" : "cumulus", anchored: false }); });
      app.selected = id; app.emit("select"); drag = { ...base, kind: "size", obj: id }; return;
    }
    if (t === "vortex") {
      const id = uid("v");
      app.store.update("Place vortex", pr => { pr.skies.find(x => x.id === skyId)!.vortices.push({ id, x: toField(p.rt, p.sx, 1), y: p.sy, radius: 0.08, strength: 1 }); });
      drag = { ...base, kind: "vortex", obj: id }; return;
    }
    // lightning: a click strikes (inside a storm cell it uses the cell's settings); a drag draws a new cell
    if (t === "lightning") { drag = { ...base, kind: "bolt" }; return; }
    if (t === "star") { app.store.update("Constellation", pr => { pr.skies.find(x => x.id === skyId)!.stars.push({ id: uid("st"), x: p.sx, y: p.sy, brightness: 0.8 }); }); return; }
    if (t === "select") {
      // nearest cloud object in screen space (accounting for each layer's parallax)
      let best: string | null = null, bd = 1e9;
      for (const cl of sky.clouds) {
        let sx = (p.rt.sim.objX(cl) - p.rt.cam.x * PARALLAX[cl.layer]) / p.rt.cam.aspect; sx -= Math.floor(sx);
        const d = Math.hypot((sx - p.sx) / Math.max(0.02, cl.rx / p.rt.cam.aspect), (cl.y - p.sy) / Math.max(0.02, cl.ry));
        if (d < bd) { bd = d; best = cl.id; }
      }
      app.selected = bd < 1.6 ? best : null; app.emit("select");
      if (app.selected) { const cl = sky.clouds.find(x => x.id === app.selected)!; const ox = p.rt.sim.objX(cl); p.rt.sim.drift.delete(cl.id); const sel = cl.id; app.store.update("Move cloud", pr => { const c2 = skyOf(pr, skyId).clouds.find(x => x.id === sel); if (c2) c2.x = ox; }); drag = { ...base, kind: "move", obj: app.selected, ox, oy: cl.y }; }
    }
  });

  c.addEventListener("pointermove", e => {
    if (!drag || e.pointerId !== drag.id) {
      if (app.mode === "sculpt" && app.tool in BRUSH_MODE) c.style.cursor = "crosshair"; else c.style.cursor = "";
      return;
    }
    const p = app.pick(e.clientX, e.clientY); if (!p || p.pane.sky.id !== drag.skyId) return;
    const now = performance.now(), dtm = Math.max(1, now - drag.lt) / 1000;
    const vx = (p.sx - drag.lx) / dtm, vy = (p.sy - drag.ly) / dtm;
    switch (drag.kind) {
      case "brush": brush(p.rt, p.sx, p.sy, vx, vy); if (app.tool === "erase") eraseAt(p.rt, drag.skyId, p.sx, p.sy, false); break;
      case "erase-stars": eraseAt(p.rt, drag.skyId, p.sx, p.sy, true); break;
      case "sun": app.store.update("Move the sun", pr => { pr.skies.find(x => x.id === drag!.skyId)!.timeOfDay = timeFromSunDrag(p.sx, Math.max(-0.2, p.sy)); }); break;
      case "moon": app.store.update("Move the moon", pr => { const s = pr.skies.find(x => x.id === drag!.skyId)!; const base = timeFromSunDrag(p.sx, Math.max(-0.2, p.sy)); s.moon.offset = (((base - s.timeOfDay) % 1) + 1) % 1 - 0.5; }); break;
      case "size": app.store.update("Shape cloud", pr => { const cl = pr.skies.find(x => x.id === drag!.skyId)!.clouds.find(x => x.id === drag!.obj); if (cl) { cl.rx = Math.max(0.03, Math.abs(p.sx - drag!.sx) * p.rt.cam.aspect + 0.03); cl.ry = Math.max(0.03, Math.abs(p.sy - drag!.sy) + 0.03); } }); break;
      case "vortex": app.store.update("Shape vortex", pr => { const v = pr.skies.find(x => x.id === drag!.skyId)!.vortices.find(x => x.id === drag!.obj); if (v) { const dx = p.sx - drag!.sx, dy = p.sy - drag!.sy; v.radius = Math.max(0.04, Math.hypot(dx * p.rt.cam.aspect, dy) + 0.04); v.strength = dx >= 0 ? 1 : -1; } }); break;
      case "move": app.store.update("Move cloud", pr => { const cl = pr.skies.find(x => x.id === drag!.skyId)!.clouds.find(x => x.id === drag!.obj); if (cl) { const nx = drag!.ox! + (p.sx - drag!.sx) * p.rt.cam.aspect; cl.x = nx - Math.floor(nx); cl.y = Math.min(0.95, Math.max(0.05, drag!.oy! + p.sy - drag!.sy)); } }); break;
      case "play": playAt(p.sx, p.sy, false); break;
      case "bolt": {
        const dx = Math.abs(p.sx - drag.sx) * p.rt.cam.aspect, dy = Math.abs(p.sy - drag.sy);
        if (!drag.obj && Math.hypot(dx, dy) > 0.025) {
          const r = defaultLightning(drag.sx, Math.max(0.15, drag.sy), "auto"); drag.obj = r.id;
          app.store.update("Draw storm cell", pr => { pr.skies.find(x => x.id === drag!.skyId)!.lightning.push(r); });
          app.selectedRegion = r.id;
        }
        if (drag.obj) app.store.update("Draw storm cell", pr => { const r = pr.skies.find(x => x.id === drag!.skyId)!.lightning.find(x => x.id === drag!.obj); if (r) { r.rx = Math.max(0.03, Math.abs(p.sx - drag!.sx)); r.ry = Math.max(0.03, Math.abs(p.sy - drag!.sy)); } });
        break;
      }
    }
    drag.lx = p.sx; drag.ly = p.sy; drag.lt = now;
  });

  const end = (e: PointerEvent) => {
    if (!drag || e.pointerId !== drag.id) return;
    if (drag.kind === "brush") { const rt = app.rt(drag.skyId); if (rt) rt.sim.brush = null; }
    if (drag.kind === "play" && drag.note !== undefined) app.noteOff(drag.note, app.instrument, "pointer");
    if (drag.kind === "bolt") {
      const sky = app.project.skies.find(s => s.id === drag!.skyId), rt = app.rt(drag.skyId);
      if (drag.obj) app.emit("region");
      else if (sky && rt) {
        const r = sky.lightning.find(x => inRegion(x, drag!.sx, drag!.sy, rt.cam.aspect));
        if (r) { app.selectedRegion = r.id; app.regionStrike(sky.id, r, { x: drag.sx, y: Math.max(0.15, drag.sy) }); app.emit("region"); }
        else rt.world.strike(drag.sx, Math.max(0.2, drag.sy), 0.15);
      }
    }
    drag = null;
  };
  c.addEventListener("pointerup", end); c.addEventListener("pointercancel", end);

  function brush(rt: NonNullable<ReturnType<App["pick"]>>["rt"], sx: number, sy: number, vx: number, vy: number) {
    const layer = app.layer as Layer | 3;
    const lay = layer === 3 ? 1 : layer;
    const mode = BRUSH_MODE[app.tool];
    // wind brush: drag velocity becomes a wind impulse (field units per second, clamped)
    const k = 6, wx = Math.max(-40, Math.min(40, vx * rt.cam.aspect * k * 10)), wy = Math.max(-20, Math.min(20, vy * k * 10));
    rt.sim.brush = { x: toField(rt, sx, lay), y: sy, r: app.brushSize, amount: app.brushAmount, mode, layer, vx: wx, vy: wy };
  }

  /** Delete whatever lies under the eraser: stars (screen space), cloud objects and vortices (field space,
   *  through each layer's parallax). One undo step per drag ("Erase" edits coalesce). */
  function eraseAt(rt: NonNullable<ReturnType<App["pick"]>>["rt"], skyId: string, sx: number, sy: number, starsOnly: boolean) {
    const sky = app.project.skies.find(s => s.id === skyId); if (!sky) return;
    const r = starsOnly ? 0.035 : Math.max(0.03, app.brushSize * 0.8), asp = rt.cam.aspect;
    const scr = (fx: number, layer: number) => { let x = (fx - rt.cam.x * PARALLAX[layer]) / asp; x -= Math.floor(x); return x; };
    const dx = (a: number) => { const d = Math.abs(a - sx); return Math.min(d, 1 - d) * asp; };
    const stars = sky.stars.filter(s => Math.hypot(dx(s.x), s.y - sy) < r).map(s => s.id);
    const clouds = starsOnly ? [] : sky.clouds.filter(c => { const ex = dx(scr(rt.sim.objX(c), c.layer)) / Math.max(0.03, c.rx), ey = (c.y - sy) / Math.max(0.03, c.ry); return Math.hypot(ex, ey) < 0.85 + r * 2; }).map(c => c.id);
    const vorts = starsOnly ? [] : sky.vortices.filter(v => Math.hypot(dx(scr(v.x, 1)), v.y - sy) < Math.max(r, v.radius * 0.6)).map(v => v.id);
    if (!stars.length && !clouds.length && !vorts.length) return;
    app.store.update("Erase", pr => { const s = pr.skies.find(x => x.id === skyId)!; s.stars = s.stars.filter(x => !stars.includes(x.id)); s.clouds = s.clouds.filter(x => !clouds.includes(x.id)); s.vortices = s.vortices.filter(x => !vorts.includes(x.id)); });
    for (const id of clouds) rt.sim.drift.delete(id);
    if (app.selected && clouds.includes(app.selected)) { app.selected = null; app.emit("select"); }
  }

  function playAt(sx: number, sy: number, first: boolean) {
    // horizontal position picks a scale degree across two octaves, height opens the filter
    const P = app.project, sc = scaleOf(P.music.scale), deg = Math.floor(sx * 15);
    const ins = app.ins(); const oct = (ins?.octave ?? 0) * 12;
    const note = degreeToMidi(P.music.key, sc, deg, 48 + oct);
    app.setPerformY(sy);
    if (!drag) return;
    if (first || note !== drag.note) {
      if (drag.note !== undefined) app.noteOff(drag.note, app.instrument, "pointer");
      app.noteOn(note, 0.55 + sy * 0.4, app.instrument, "pointer"); drag.note = note;
    }
  }

  // touch hint once
  if (matchMedia("(pointer: coarse)").matches) setTimeout(() => hint("Drag on the sky to shape it. Two fingers are not needed: pick a tool on the left."), 1200);
}
