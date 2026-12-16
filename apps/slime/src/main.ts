import { CELL, CELL_NAMES, DEFAULT_PARAMS, PARAM_INFO, type Params, type Checkpoint } from "./sim/engine.ts";
import { GLRenderer, CanvasRenderer, type FrameData, type View, type HeatField } from "./render/renderer.ts";
import { DEFAULT_LOOK, PALETTES, VIEW_PRESETS, ART_PRESETS, ROLE, layerColors, type Look } from "./render/look.ts";
import { PRESETS, randomTerrain, mapToJSON, mapFromJSON, mapToHash, mapFromHash, imageToMap, geojsonToMap, type MapData, type MapFood } from "./maps/maps.ts";
import { exportSize, pixelsToPNG, download, record, recorderType, zipStore, RESOLUTIONS, ASPECTS } from "./media.ts";
import * as store from "./store.ts";
import { h, slider, section, chips, toggle, toast, pickFile } from "./ui.ts";
import { Competition } from "./compete.ts";
import type { Net } from "./graph/network.ts";
import { Experimental } from "./exp/index.ts";
import { ExpPanel } from "./exp/panel.ts";
import { renderOffline } from "./exp/offline.ts";

export const VIDEO_URL = "";   // shown on the landing page only once a real video link is supplied

// ---------------- state ----------------
type Mode = "landing" | "build" | "control" | "compete";
/** One "story" (spore → exploration → pruned, reshaping network) is about this many ticks; the duration picker spreads it over 5, 10 or 20 minutes. */
export const STORY_TICKS = 4800;
/** Living Canvas: growth opens as a fan-shaped bloom before tubes and loops condense out of it, and keeps blooming
 *  between the routes afterwards (competition keeps the calibrated defaults). */
export const CANVAS_PARAMS: Partial<Params> = {
  emitRate: 25,
  // agents take turns exploring (300-tick stints, 40% at a time): they wander off the tubes, so blooms keep leaking out between routes
  // while exploring they ignore trail and food (any pull at all would funnel them back along the tubes)
  explorers: 0.4, explorerPeriod: 300, explorerTrail: 0, explorerFood: 0, explorerNoise: 1,
  // fixed material: growth stops at the population cap and nothing starves, so blooming never piles up into lumps;
  // the same biomass keeps flowing out (also inside closed loops) and back into the routes that carry it
  starve: 0, growth: 0.01, crowdMax: 20,
  // gentler pull to food: routes still find it, without piling into large clumps
  foodWeight: 0.15, foodLog: 0.5, foodGrowth: 1,
};
const SPORE = { r: 15, n: 5000 };
const saved = (() => { try { return JSON.parse(localStorage.getItem("slime-look-5") ?? "null"); } catch { return null; } })();
export const S = {
  mode: "landing" as Mode,
  look: { ...DEFAULT_LOOK, ...(saved ?? {}) } as Look,
  params: { ...CANVAS_PARAMS } as Partial<Params>,
  map: PRESETS["Open dish"]() as MapData,
  seed: 1, running: true, rate: 60, duration: 10, advOpen: false, reseed: true, speed: 1,
  view: { cx: 200, cy: 140, zoom: 1, fit: "cover" } as View,
  heat: "none" as HeatField, heatMax: 12,
  overlays: { graph: false, velocity: false, mask: false, labels: true },
  controls: "casual" as "casual" | "scientific",
  tool: "colony" as string, brush: 6, strength: 1,
  exportRes: "1080p" as keyof typeof RESOLUTIONS, exportAspect: "16:9" as keyof typeof ASPECTS, exportFit: "cover" as "cover" | "contain",
  graph: null as Net | null, mask: null as Uint8Array | null,
  series: [] as { tick: number; agents: number; coverage: number; trail: number; netSpeed: number; foodLeft: number }[],
};
const reduced = matchMedia("(prefers-reduced-motion: reduce)").matches;
if (reduced) S.running = false;

// ---------------- worker ----------------
const worker = new Worker(new URL("./sim/worker.ts", import.meta.url), { type: "module" });
let rid = 0;
const pending = new Map<number, { res: (v: any) => void; rej: (e: Error) => void; prog?: (d: number, of: number) => void }>();
export function call(type: string, payload: Record<string, unknown> = {}, prog?: (d: number, of: number) => void): Promise<any> {
  const id = ++rid;
  return new Promise((res, rej) => { pending.set(id, { res, rej, prog }); worker.postMessage({ type, id, ...payload }); });
}
export const send = (type: string, payload: Record<string, unknown> = {}) => worker.postMessage({ type, ...payload });
let frame: FrameData | null = null, fresh = false, frameAt = 0, frameDt = 100;
const frameWaiters: ((f: FrameData) => void)[] = [];
let reseededAt = 0;
/** Fast-forwards the simulation headlessly (same physics, just not drawn), then carries on at the chosen speed. */
async function skip(n: number, b: HTMLButtonElement) { b.disabled = true; try { await call("fast", { ticks: n }); dirty = true; } finally { b.disabled = false; } }
/** Seed control for a running colony: reshape keeps the slime and reorganises it under the chosen (or a random) seed. */
function seedRow() {
  const inp = h("input", { type: "number", value: String(S.seed), min: 1, max: 999999, "aria-label": "Seed" }) as HTMLInputElement;
  const apply = (v: number) => { S.seed = Math.max(1, v | 0); inp.value = String(S.seed); send("reshape", { seed: S.seed }); toast(`Reshaping with seed ${S.seed}`); };
  return h("div", { class: "row" }, h("label", {}, "Seed"), h("span", {}, inp, " ",
    h("button", { class: "btn", type: "button", title: "Keep the slime, reorganise it with this seed", onclick: () => apply(+inp.value) }, "Reshape"), " ",
    h("button", { class: "btn", type: "button", title: "Keep the slime, reorganise it with a random seed", onclick: () => apply(freshSeed()) }, "Random")));
}
function regrow() { loadMap(S.map, freshSeed()); if (S.mode === "control") setRunning(true); toast(`Regrowing from the spores · seed ${S.seed}`); }
worker.onmessage = ev => {
  const m = ev.data;
  if (m.type === "frame") {
    const now = performance.now();
    if (frame && m.tick > frame.tick) frameDt += (Math.min(1000, Math.max(8, now - frameAt)) - frameDt) * 0.3;   // typical gap between new ticks, for interpolation
    frame = m; fresh = true; frameAt = now;
    // Living Canvas loop: when one story has played out, regrow from the same spores with a new seed (toggle in Control)
    if (S.reseed && S.mode === "control" && S.running && m.tick >= STORY_TICKS && now - reseededAt > 3000) { reseededAt = now; regrow(); }
    if (!S.series.length || m.tick - S.series[S.series.length - 1].tick >= 20 || m.tick < S.series[S.series.length - 1].tick) {
      if (S.series.length && m.tick < S.series[S.series.length - 1].tick) S.series = [];
      S.series.push({ tick: m.tick, agents: m.stats.agents, coverage: m.stats.coverage, trail: m.stats.trailTotal, netSpeed: m.stats.netSpeed, foodLeft: m.stats.foodLeft });
      if (S.series.length > 2000) S.series.splice(0, S.series.length - 2000);
    }
    frameWaiters.splice(0).forEach(f => f(m));
  } else if (m.type === "progress") pending.get(m.id)?.prog?.(m.done, m.of);
  else if (m.type === "reply") { const p = pending.get(m.id); pending.delete(m.id); if (!p) return; if (m.error) p.rej(new Error(m.error)); else p.res(m); }
};
worker.onerror = e => toast(`Simulation error: ${e.message}`, 6000);
export const nextFrame = () => new Promise<FrameData>(r => frameWaiters.push(r));
// ---------------- experimental features (Living Canvas only, off by default) ----------------
const exp = new Experimental({ send, frame: () => frame, seed: () => S.seed, dirty: () => { dirty = true; }, rate: () => runRate(), reseed: () => regrow() });
export const currentFrame = () => frame;

export function loadMap(m: MapData, seed = S.seed, fit = true) {
  S.map = m; S.seed = seed; S.series = []; S.graph = null; S.mask = null;
  send("load", { map: { ...m, env: m.env.slice() }, seed, params: S.params });
  send("run", { running: S.running, rate: runRate() });
  if (fit) fitView(); else dirty = true;
}
/** Living Canvas runs get a new seed each time, so the same spores grow a different network; the seed is shown so a run can be repeated (Advanced). Competition keeps its fixed seed. */
const freshSeed = () => 1 + Math.floor(Math.random() * 999998);
export const storyRate = () => (STORY_TICKS / (S.duration * 60)) * S.speed;
/** While experiments run in Living Canvas, "fast response" keeps the simulation at ≥ FAST_TICKS ticks/s so its growth keeps pace with a song
 *  (160 = 20× the 10-minute Living Canvas story rate of 8 ticks/s; was 32). */
export const FAST_TICKS = 160;
const runRate = () => (S.mode === "control" && exp.active && exp.s.fast ? Math.max(S.rate, FAST_TICKS) : S.rate);
let sentRate = 0;
const clock = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}`;
export function setRunning(r: boolean) {
  S.running = r; send("run", { running: r, rate: runRate() });
  document.querySelectorAll<HTMLButtonElement>('[data-act="toggle"]').forEach(b => {
    if (b.classList.contains("btn")) b.textContent = r ? "Pause" : frame?.tick ? "Resume" : "Start growing";
    else { b.textContent = r ? "❚❚" : "▶"; b.setAttribute("aria-label", r ? "Pause (Space)" : "Play (Space)"); }
  });
}
export function setParams(p: Partial<Params>) { Object.assign(S.params, p); send("params", { params: p }); }

// ---------------- rendering ----------------
const art = document.getElementById("art") as HTMLCanvasElement, overlay = document.getElementById("overlay") as HTMLCanvasElement, octx = overlay.getContext("2d")!;
let R: GLRenderer | CanvasRenderer;
function makeRenderer() {
  try { R = new GLRenderer(art); } catch (e) { console.warn("WebGL2 unavailable, using Canvas2D", e); R = new CanvasRenderer(art); toast("WebGL2 is unavailable: using the simpler Canvas renderer."); }
  if (frame) R.setFrame(frame, S.look.particleHistory);
}
makeRenderer();
art.addEventListener("webglcontextlost", e => { e.preventDefault(); toast("Graphics context lost: switching to the Canvas renderer until it returns."); const c = document.createElement("canvas"); c.id = "art"; art.replaceWith(c); });
art.addEventListener("webglcontextrestored", () => makeRenderer());
let dpr = 1;
function resize() {
  dpr = Math.min(2, window.devicePixelRatio || 1);
  for (const c of [art, overlay]) { c.width = Math.round(innerWidth * dpr); c.height = Math.round(innerHeight * dpr); }
  dirty = true; placeCrop();
}
window.addEventListener("resize", resize);
let dirty = true, fpsT = performance.now(), fpsN = 0, fps = 0;
export const markDirty = () => { dirty = true; };
export const compete = new Competition();
function loop() {
  requestAnimationFrame(loop);
  const canvasEl = document.getElementById("art") as HTMLCanvasElement;
  if (canvasEl !== art && !(R instanceof CanvasRenderer)) { R = new CanvasRenderer(canvasEl); if (frame) R.setFrame(frame); }
  if (S.mode === "control") exp.tick(performance.now());
  if (S.running && runRate() !== sentRate) { sentRate = runRate(); send("run", { running: true, rate: sentRate }); }
  if (fresh && frame) { exp.onFrame(frame); R.setFrame(frame, S.look.particleHistory); fresh = false; dirty = true; send("ack", { wantVel: S.overlays.velocity }); }
  const lerp = Math.min(1, (performance.now() - frameAt) / frameDt);
  if (!dirty && !(S.running && lerp < 1)) return;   // keep drawing between ticks so motion stays smooth at the display rate
  dirty = false;
  R.render(S.mode === "control" ? exp.look(S.look) : S.look, S.view, canvasEl.width, canvasEl.height, { heat: S.heat, heatMax: S.heatMax, seed: reduced ? 1 : undefined, lerp, speaker: S.mode === "control" ? exp.speaker(performance.now()) : null });
  drawOverlay();
  fpsN++;
  const now = performance.now();
  if (now - fpsT > 1000) { fps = (fpsN * 1000) / (now - fpsT); fpsN = 0; fpsT = now; }
  if (frame) document.getElementById("readout")!.textContent = S.mode === "build" ? (frame.tick ? `paused at ${clock(frame.tick / S.rate)} for building` : "building · not started") : `${clock(frame.tick / S.rate)} / ${clock(S.duration * 60)} · ${frame.n} agents · ${fps.toFixed(0)} fps`;
}

export function toScreen(gx: number, gy: number) {
  const f = frame ?? { w: S.map.w, h: S.map.h }, t = GLRenderer.transform(f.w, f.h, overlay.width, overlay.height, S.view);
  return [gx * t.scale + t.ox, gy * t.scale + t.oy, t.scale] as const;
}
export function toGrid(clientX: number, clientY: number) {
  const f = frame ?? { w: S.map.w, h: S.map.h }, t = GLRenderer.transform(f.w, f.h, overlay.width, overlay.height, S.view);
  return [(clientX * dpr - t.ox) / t.scale, (clientY * dpr - t.oy) / t.scale] as const;
}
function drawNet(net: Net, color: string, width: number, dash: number[] = []) {
  octx.strokeStyle = color; octx.lineWidth = width * dpr; octx.setLineDash(dash.map(d => d * dpr)); octx.lineCap = "round"; octx.lineJoin = "round";
  for (const e of net.edges) { octx.beginPath(); e.pts.forEach((p, i) => { const [x, y] = toScreen(p.x, p.y); i ? octx.lineTo(x, y) : octx.moveTo(x, y); }); octx.stroke(); }
  octx.setLineDash([]);
}
function drawOverlay() {
  octx.clearRect(0, 0, overlay.width, overlay.height);
  const f = frame; if (!f) return;
  if (S.overlays.mask && S.mask) {
    octx.fillStyle = "rgba(232,230,222,0.18)"; const [, , s] = toScreen(0, 0);
    for (let i = 0; i < S.mask.length; i++) if (S.mask[i]) { const [x, y] = toScreen(i % f.w, Math.floor(i / f.w)); octx.fillRect(x, y, s, s); }
  }
  if (S.overlays.graph && S.graph && S.mode !== "compete") drawNet(S.graph, "rgba(213,237,206,0.9)", 1.4);
  if (S.overlays.velocity && f.fields.vx) {
    octx.strokeStyle = "rgba(181,199,232,0.8)"; octx.lineWidth = dpr; const step = 8;
    for (let y = step / 2; y < f.h; y += step) for (let x = step / 2; x < f.w; x += step) {
      const i = Math.floor(y) * f.w + Math.floor(x), vx = f.fields.vx[i], vy = f.fields.vy[i], occ = f.fields.occ[i];
      if (occ < 0.05) continue;
      const k = 3 / occ, [sx, sy, s] = toScreen(x, y);   // mean velocity = momentum / occupancy, drawn ×3
      octx.beginPath(); octx.moveTo(sx, sy); octx.lineTo(sx + vx * k * s, sy + vy * k * s); octx.stroke();
    }
  }
  if (S.mode === "compete") compete.draw(octx, toScreen, dpr, drawNet);
  if (S.mode === "control") { exp.drawDebug(octx, toScreen, dpr); if (exp.s.sym.enabled) exp.editor.draw(octx, toScreen, dpr); }
  if (S.mode === "build" || (S.mode === "control" && f.tick === 0)) {   // spores that have not grown yet
    octx.strokeStyle = "rgba(188,227,205,0.8)"; octx.fillStyle = "rgba(188,227,205,0.12)"; octx.lineWidth = 1.5 * dpr; octx.setLineDash([3 * dpr, 3 * dpr]);
    for (const c of S.map.colonies) { const [x, y, s] = toScreen(c.x, c.y); octx.beginPath(); octx.arc(x, y, Math.min(c.r, 40) * s, 0, 7); octx.fill(); octx.stroke(); }
    octx.setLineDash([]);
  }
  if (S.mode === "build" && S.overlays.labels) {
    octx.font = `${11 * dpr}px "Clash Display", "BIZ UDMincho", serif`; octx.fillStyle = "rgba(233,213,166,0.85)";
    for (const fo of S.map.food as MapFood[]) if (fo.label) { const [x, y] = toScreen(fo.x, fo.y); octx.fillText(fo.label, x + 7 * dpr, y - 6 * dpr); }
  }
  if (cursor && S.mode === "build") { const [x, y, s] = toScreen(cursor[0], cursor[1]); octx.strokeStyle = "rgba(232,230,222,0.5)"; octx.lineWidth = dpr; octx.beginPath(); octx.arc(x, y, S.brush * s, 0, 7); octx.stroke(); }
}

// ---------------- view & gestures ----------------
export function fitView() {
  S.view = { ...S.view, cx: S.map.w / 2, cy: S.map.h / 2, zoom: 1 };
  // in the Lab and Competition on wide screens, fit the map into the space left of the control panel
  const side = S.mode !== "landing" && innerWidth > 760 && !document.body.classList.contains("panel-closed") ? 360 : 0;
  if (side) {
    const W = innerWidth, H = innerHeight - 70, s0 = Math.min(W / S.map.w, innerHeight / S.map.h), s1 = Math.min((W - side) / S.map.w, H / S.map.h);
    S.view.zoom = s1 / s0; S.view.cx = S.map.w / 2 + side / 2 / s1; S.view.cy = S.map.h / 2 + 10 / s1;
  }
  dirty = true;
}
const pts = new Map<number, { x: number; y: number }>();
let pinch: { d: number; zoom: number; cx: number; cy: number; mx: number; my: number } | null = null, cursor: [number, number] | null = null;
let painting = false, editing = false;
const editTol = () => (12 * dpr) / toScreen(0, 0)[2];   // handle radius: 12 px in cells at the current zoom
function panBy(dx: number, dy: number) { const [, , s] = toScreen(0, 0); S.view.cx -= (dx * dpr) / s; S.view.cy -= (dy * dpr) / s; dirty = true; }
art.parentElement!.addEventListener("pointerdown", e => {
  if (e.target !== document.getElementById("art")) return;
  (e.target as Element).setPointerCapture(e.pointerId);
  pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
  if (pts.size === 2) {
    painting = false; const [a, b] = [...pts.values()];
    pinch = { d: Math.hypot(a.x - b.x, a.y - b.y), zoom: S.view.zoom, cx: S.view.cx, cy: S.view.cy, mx: (a.x + b.x) / 2, my: (a.y + b.y) / 2 };
    return;
  }
  const [gx, gy] = toGrid(e.clientX, e.clientY);
  if (S.mode === "control" && exp.s.sym.enabled && pts.size === 1 && !e.shiftKey && exp.editor.pointer("down", gx, gy, editTol())) { editing = true; dirty = true; return; }   // symbol editor first: never pans or paints
  if (e.shiftKey || e.button === 1 || S.mode === "control" || S.mode === "landing") return;
  if (S.mode === "build") { painting = true; beginStroke(); applyTool(gx, gy); }
  else if (S.mode === "compete") compete.pointer("down", gx, gy, e);
});
window.addEventListener("pointermove", e => {
  const p = pts.get(e.pointerId);
  const [gx, gy] = toGrid(e.clientX, e.clientY);
  if (S.mode === "build") { cursor = [gx, gy]; dirty = true; }
  if (S.mode === "control" && (editing || exp.editor.placing)) { exp.editor.pointer("move", gx, gy, editTol()); dirty = true; if (!pinch) { if (p) pts.set(e.pointerId, { x: e.clientX, y: e.clientY }); return; } }
  if (!p) { if (S.mode === "compete") compete.pointer("hover", gx, gy, e); return; }
  if (pinch && pts.size === 2) {
    pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
    const [a, b] = [...pts.values()], d = Math.hypot(a.x - b.x, a.y - b.y);
    S.view.zoom = Math.min(12, Math.max(0.5, (pinch.zoom * d) / pinch.d));
    S.view.cx = pinch.cx; S.view.cy = pinch.cy; panBy((a.x + b.x) / 2 - pinch.mx, (a.y + b.y) / 2 - pinch.my); return;
  }
  const dx = e.clientX - p.x, dy = e.clientY - p.y; pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
  if (painting) applyTool(gx, gy);
  else if (S.mode === "compete" && !e.shiftKey && compete.pointer("move", gx, gy, e)) return;
  else panBy(dx, dy);
});
const up = (e: PointerEvent) => {
  if (!pts.delete(e.pointerId)) return;
  if (pts.size < 2) pinch = null;
  if (painting) { painting = false; endStroke(); }
  if (editing) { editing = false; const [gx, gy] = toGrid(e.clientX, e.clientY); exp.editor.pointer("up", gx, gy, editTol()); dirty = true; }
  if (S.mode === "compete") { const [gx, gy] = toGrid(e.clientX, e.clientY); compete.pointer("up", gx, gy, e); }
};
window.addEventListener("pointerup", up); window.addEventListener("pointercancel", up);
window.addEventListener("wheel", e => {
  if ((e.target as Element).id !== "art") return;
  e.preventDefault();
  const [gx, gy] = toGrid(e.clientX, e.clientY), z = Math.min(12, Math.max(0.5, S.view.zoom * Math.exp(-e.deltaY * 0.0015)));
  S.view.zoom = z; const [gx2, gy2] = toGrid(e.clientX, e.clientY); S.view.cx += gx - gx2; S.view.cy += gy - gy2; dirty = true;
}, { passive: false });

// ---------------- map editing (Lab) ----------------
const undoStack: string[] = [], redoStack: string[] = [];
const snap = () => JSON.stringify({ env: Array.from(S.map.env), food: S.map.food, colonies: S.map.colonies });
function restoreSnap(sn: string) {
  const o = JSON.parse(sn); S.map.env = Uint8Array.from(o.env); S.map.food = o.food; S.map.colonies = o.colonies;
  if (!frame?.tick) loadMap(S.map, S.seed, false);   // not started yet: reload so spores match exactly
  else send("setworld", { env: S.map.env, food: S.map.food });
}
let strokeStart: string | null = null;
function beginStroke() { strokeStart = snap(); }
function endStroke() { if (strokeStart) { undoStack.push(strokeStart); if (undoStack.length > 60) undoStack.shift(); redoStack.length = 0; strokeStart = null; } }
export function undo() { if (S.mode === "compete") return compete.undo(); const s = undoStack.pop(); if (!s) return toast("Nothing to undo"); redoStack.push(snap()); restoreSnap(s); }
export function redo() { if (S.mode === "compete") return compete.redo(); const s = redoStack.pop(); if (!s) return toast("Nothing to redo"); undoStack.push(snap()); restoreSnap(s); }
export const TOOLS: [string, string, string][] = [
  ["colony", "Spore", "#BCE3CD"], ["food", "Food", ROLE.food], ["wall", "Wall", "#55575a"], ["water", "Water", ROLE.water], ["erase", "Erase", "#777"],
  ["hazard", "Light / hazard", ROLE.hazard], ["rough", "Difficult", "#8a7f6a"], ["fast", "Favourable", "#d5edce"], ["attract", "Attractant", "#F0DFB9"], ["repel", "Repellent", "#B87E9B"], ["damage", "Damage", "#ff9a9a"],
];
const BASIC_TOOLS = 5;   // the first five; the rest live under Advanced
const CELL_OF: Record<string, number> = { wall: CELL.WALL, hazard: CELL.HAZARD, water: CELL.WATER, rough: CELL.ROUGH, fast: CELL.FAST, attract: CELL.ATTRACT, repel: CELL.REPEL, erase: CELL.OPEN };
let lastApply = 0;
function applyTool(gx: number, gy: number) {
  const m = S.map, r = S.brush;
  if (gx < 0 || gy < 0 || gx >= m.w || gy >= m.h) return;
  if (S.tool === "food" || S.tool === "colony" || S.tool === "damage") {
    const now = performance.now(); if (now - lastApply < 250) return; lastApply = now;
  }
  if (S.tool === "food") {
    const fo: MapFood = { x: Math.floor(gx) + 0.5, y: Math.floor(gy) + 0.5, r: Math.max(2, Math.min(10, r * 0.7)), amount: S.strength, max: S.strength, consumable: S.strength < 1 };
    m.food.push(fo); send("setworld", { env: m.env, food: m.food });
  } else if (S.tool === "colony") {
    const c = { x: gx, y: gy, ...SPORE }; m.colonies.push(c);
    if (frame?.tick) send("colony", c); else loadMap(m, S.seed, false);
  } else if (S.tool === "damage") send("damage", { x: gx, y: gy, r });
  else {
    const cell = CELL_OF[S.tool];
    for (let y = Math.max(0, Math.floor(gy - r)); y <= Math.min(m.h - 1, gy + r); y++) for (let x = Math.max(0, Math.floor(gx - r)); x <= Math.min(m.w - 1, gx + r); x++)
      if ((x - gx) ** 2 + (y - gy) ** 2 <= r * r) m.env[y * m.w + x] = cell;
    if (S.tool === "erase") m.food = m.food.filter(f => Math.hypot(f.x - gx, f.y - gy) > r);
    send("setworld", { env: m.env, food: m.food });
  }
}

// ---------------- modes & panel ----------------
const panel = document.getElementById("panel")!;
let canvasMap: MapData | null = null;
/** The world built in the Living Canvas, if the person built one (offered as a competition map). */
export const builtMap = () => canvasMap;
export function go(mode: Mode) {
  const from = S.mode;
  if (from === "compete" && mode !== "compete") compete.leave();
  if (from === "control" && mode !== "control") { expPanel.toggle(false); if (mode !== "build") exp.shutdown(); }   // audio and symbols live only in the Living Canvas
  if (mode === "compete" && (from === "build" || from === "control")) canvasMap = S.map;   // keep the Living Canvas world while competing
  S.mode = mode; document.body.dataset.mode = mode;
  document.querySelectorAll<HTMLButtonElement>(".modes button").forEach(b => b.setAttribute("aria-selected", String(b.dataset.go === mode)));
  if (mode !== "build") { S.heat = "none"; document.getElementById("legend")!.hidden = true; }
  if (mode === "landing") {
    if (from === "build" || from === "control") canvasMap = S.map;   // Home keeps the Living Canvas world for when you come back
    if (from !== "landing") { S.params = { ...CANVAS_PARAMS }; S.rate = storyRate(); loadMap(PRESETS["Open dish"](), 1); setRunning(!reduced); }
  } else if (mode !== "compete") {
    if (from === "compete" || from === "landing") { S.params = { ...CANVAS_PARAMS }; S.rate = storyRate(); }
    if (from === "landing" && (mode === "build" || canvasMap)) { S.running = false; loadMap(canvasMap ?? PRESETS["Empty dish"](), freshSeed()); if (mode === "control") setRunning(true); }   // the Living Canvas starts from an empty dish, or the world you left
    if (from === "compete") { S.running = false; loadMap(canvasMap ?? PRESETS["Empty dish"](), S.seed); }
    if (mode === "build") setRunning(false);
    if (mode === "control" && from === "build") setRunning(true);   // Control is for watching: start as soon as you arrive from Build
  }
  S.view.fit = mode === "landing" ? "cover" : "contain";   // Build and Control show the whole world, so nothing placed is cropped
  fitView();
  if (location.hash !== (mode === "landing" ? "" : `#${mode}`)) history.replaceState(null, "", mode === "landing" ? location.pathname : `#${mode}`);
  buildPanel(); dirty = true;
}
export function buildPanel() {
  panel.replaceChildren();
  if (S.mode === "control") controlPanel();
  else if (S.mode === "build") buildTab();
  else if (S.mode === "compete") compete.panel(panel);
}
/** Moves whatever `fill` appends to the panel into one collapsed "Advanced" section. */
function advanced(fill: () => void, label = "Advanced") {
  const n = panel.children.length; fill();
  const d = h("details", { class: "adv", open: S.advOpen, ontoggle: () => (S.advOpen = d.open) }, h("summary", {}, label));
  d.append(...[...panel.children].slice(n)); panel.append(d);
}
const saveLook = () => { localStorage.setItem("slime-look-5", JSON.stringify(S.look)); dirty = true; };
function setLook(p: Partial<Look>) { Object.assign(S.look, p); saveLook(); }

function controlPanel() {
  const L = S.look;
  panel.append(...section("Growth", "How long one full story takes: the spore explores, branches, links food, then prunes and reshapes its network. It keeps living after that."),
    h("div", { class: "row" }, h("label", {}, "Duration"), chips(["2", "5", "10", "20"], String(S.duration), v => { S.duration = +v; S.rate = storyRate(); send("run", { running: S.running, rate: runRate() }); buildPanel(); }, v => `${v} min`)),
    h("div", { class: "btns" }, h("button", { class: "btn primary", type: "button", "data-act": "toggle" }, S.running ? "Pause" : frame?.tick ? "Resume" : "Start growing"),
      h("button", { class: "btn", type: "button", onclick: regrow }, "New seed now"),
      h("button", { class: "btn", type: "button", "data-act": "exp", "aria-pressed": String(expPanel.open), title: "Audio morphogenesis and symbolic growth (X)" }, "Experimental features")),
    h("div", { class: "row" }, h("label", {}, "Speed"), chips(["0.5", "1", "2", "4"], String(S.speed), v => { S.speed = +v; S.rate = storyRate(); send("run", { running: S.running, rate: runRate() }); }, v => (v === "0.5" ? "½×" : `${v}×`))),
    h("div", { class: "row" }, h("label", {}, "Skip ahead"), h("div", { class: "btns" }, ...[100, 500, 2000].map(n => h("button", { class: "btn", type: "button", onclick: (ev: Event) => skip(n, ev.currentTarget as HTMLButtonElement) }, `+${n} ticks`)))),
    seedRow(),
    h("div", { class: "row" }, h("label", {}, `Regrow every ${S.duration} min`), chips(["on", "off"], S.reseed ? "on" : "off", v => { S.reseed = v === "on"; }, v => (v === "on" ? "On" : "Off"))));
  if (!S.map.colonies.length) panel.append(h("p", { class: "note" }, "There is no spore on this map. Go to Build and place one."));
  panel.append(...section("View", "Which layers are drawn. Visual only."),
    chips(Object.keys(VIEW_PRESETS), "Organism", v => { setLook(VIEW_PRESETS[v]); buildPanel(); }));
  const sw = h("div", { class: "swatches" });
  for (const [name, p] of Object.entries(ART_PRESETS)) sw.append(h("button", { type: "button", onclick: () => { setLook({ ...DEFAULT_LOOK, ...p }); buildPanel(); } },
    h("i", { style: `background:${p.background ?? ROLE.background}` }, ...(PALETTES.find(x => x.name === p.palette) ?? PALETTES[0]).stops.map(c => h("b", { style: `background:${c}` }))), name));
  panel.append(...section("Art presets"), sw);
  const pal = h("div", { class: "swatches" });
  for (const p of PALETTES) pal.append(h("button", { type: "button", "aria-pressed": String(p.name === L.palette), onclick: () => { setLook({ palette: p.name, chemColor: null, biomassColor: null, veinColor: null, particleColor: null, coreColor: null }); buildPanel(); } },
    h("i", {}, ...p.stops.map(c => h("b", { style: `background:${c}` }))), p.name));
  panel.append(...section("Palette"), pal);
  const status = h("p", { class: "progress", "aria-live": "polite" });
  panel.append(...section("Still image"), h("div", { class: "btns" }, h("button", { class: "btn", type: "button", onclick: () => savePNG(status) }, "Save PNG")), status);
  advanced(() => { lookControls(); physicsChem(); exportSection(status); });
}

function lookControls() {
  const L = S.look, col = layerColors(L);
  const customs = h("div", { class: "chips" });
  panel.append(h("div", { class: "btns" }, h("button", { class: "btn", type: "button", onclick: async () => {
    const name = prompt("Name this preset", "My preset"); if (!name) return;
    await store.put("art", name, { ...S.look }, JSON.stringify(S.look).length); toast("Preset saved on this device"); buildPanel();
  } }, "Save current look as preset")), customs);
  store.list<Look>("art").then(items => items.forEach(it => customs.append(h("button", { type: "button", onclick: () => { setLook(it.data); buildPanel(); } }, it.name),
    h("button", { type: "button", "aria-label": `Delete ${it.name}`, onclick: async () => { await store.remove("art", it.id); buildPanel(); } }, "×")))).catch(() => {});
  const layer = (label: string, on: keyof Look, op: keyof Look, color: keyof Look, cur: string) => {
    const cb = h("input", { type: "checkbox", checked: L[on] as boolean, "aria-label": `Show ${label}`, onchange: () => setLook({ [on]: cb.checked } as Partial<Look>) });
    const rng = h("input", { type: "range", min: 0, max: 1, step: 0.01, value: String(L[op]), "aria-label": `${label} opacity`, oninput: () => setLook({ [op]: +rng.value } as Partial<Look>) });
    const cp = h("input", { type: "color", value: cur, "aria-label": `${label} colour`, oninput: () => setLook({ [color]: cp.value } as Partial<Look>) });
    return h("div", { class: "row layer" }, cb, h("label", {}, label), rng, cp);
  };
  panel.append(...section("Layers", "Visibility, opacity and colour of each layer. Never changes the simulation."),
    layer("Biomass", "biomassOn", "biomassOpacity", "biomassColor", col.biomass),
    layer("Particles", "particlesOn", "particleOpacity", "particleColor", col.particle),
    layer("Chemical trail (moving clouds)", "chemOn", "chemOpacity", "chemColor", col.chem),
    layer("Food attractant (moving clouds)", "foodChemOn", "foodChemOpacity", "foodChemColor", col.foodChem),
    h("div", { class: "row layer" }, h("input", { type: "checkbox", checked: L.veinsOn, "aria-label": "Show veins", onchange: (e: Event) => setLook({ veinsOn: (e.target as HTMLInputElement).checked }) }), h("label", {}, "Veins"), h("span"),
      h("input", { type: "color", value: col.vein, "aria-label": "Vein colour", oninput: (e: Event) => setLook({ veinColor: (e.target as HTMLInputElement).value }) })),
    h("div", { class: "row layer" }, h("span"), h("label", {}, "Core glow / background"), h("input", { type: "color", value: col.core, "aria-label": "Core colour", oninput: (e: Event) => setLook({ coreColor: (e.target as HTMLInputElement).value }) }),
      h("input", { type: "color", value: L.background, "aria-label": "Background colour", oninput: (e: Event) => setLook({ background: (e.target as HTMLInputElement).value }) })));
  panel.append(...section("Rendering"),
    slider("Particle size", L.particleSize, 0.3, 4, 0.05, v => setLook({ particleSize: v })),
    slider("Particle trace length", L.particleHistory, 1, 16, 1, v => setLook({ particleHistory: v }), v => `${v} ticks`),
    slider("Trail thickness", L.trailThickness, 0, 4, 0.05, v => setLook({ trailThickness: v })),
    slider("Vein contrast", L.veinContrast, 0.5, 4, 0.05, v => setLook({ veinContrast: v })),
    slider("Edge softness", L.edgeSoftness, 0, 5, 0.05, v => setLook({ edgeSoftness: v }), v => `${v} cells`),
    slider("Bloom", L.bloom, 0, 1.5, 0.01, v => setLook({ bloom: v })),
    slider("Grain (animated)", L.grain, 0, 0.15, 0.005, v => setLook({ grain: v })),
    slider("Vignette", L.vignette, 0, 1, 0.01, v => setLook({ vignette: v })),
    slider("Exposure", L.exposure, 0.3, 2.5, 0.01, v => setLook({ exposure: v })),
    toggle("Terrain tint", L.mapOn, v => setLook({ mapOn: v })), toggle("Food markers", L.markersOn, v => setLook({ markersOn: v })));
}

/** The four chemical controls: these change the simulation itself. */
function physicsChem() {
  const p = { ...DEFAULT_PARAMS, ...S.params };
  panel.append(...section("Physics", "These change the simulation itself, not only its look."),
    slider("Chemical diffusion D", p.diffusion / 4, 0, 0.25, 0.005, v => setParams({ diffusion: v * 4 }), v => `${v.toFixed(3)} cells²/tick`),
    slider("Chemical decay λ", -Math.log(p.persistence), 0.001, 0.2, 0.001, v => setParams({ persistence: Math.exp(-v) }), v => `${v.toFixed(3)} /tick`),
    slider("Deposition", p.deposit, 0, 5, 0.05, v => setParams({ deposit: v }), v => `${v} /agent/tick`),
    slider("Food attractant strength", p.foodWeight, 0, 10, 0.05, v => setParams({ foodWeight: v }), v => `×${v}`),
    h("div", { class: "btns" }, h("button", { class: "btn", type: "button", onclick: () => { resetModel(); buildPanel(); } }, "Default physics")));
}
function resetModel() { S.params = { ...CANVAS_PARAMS }; send("params", { params: { ...DEFAULT_PARAMS, ...CANVAS_PARAMS } }); }

async function savePNG(status: HTMLElement) {
  const { w, h: hh } = exportSize(S.exportRes, S.exportAspect);
  if (Math.max(w, hh) > R.maxSize) return toast(`This device can render at most ${R.maxSize}px. Choose a smaller size.`);
  status.textContent = `Rendering ${w}×${hh}…`; const t0 = performance.now();
  await new Promise(r => setTimeout(r, 30));
  try {
    const px = R.render(S.look, { ...S.view, fit: S.exportFit }, w, hh, { out: "export", seed: 1 })!; dirty = true;
    const blob = await pixelsToPNG(px, w, hh);
    download(blob, `slime-${frame?.tick ?? 0}-${w}x${hh}.png`);
    status.textContent = `Saved ${w}×${hh} PNG (${store.fmtBytes(blob.size)}) in ${((performance.now() - t0) / 1000).toFixed(1)} s`;
    (window as any).__lastExport = { w, h: hh, ms: performance.now() - t0, bytes: blob.size };
  } catch (e) { status.textContent = `Export failed: ${(e as Error).message}`; }
}

let rec: ReturnType<typeof record> | null = null, timelapseCancel = false;
function exportSection(status: HTMLElement) {
  panel.append(...section("Export", "Re-rendered at full resolution from the live simulation data. No stretching: cover crops, contain letterboxes."),
    h("div", { class: "row" }, h("label", {}, "Resolution"), chips(Object.keys(RESOLUTIONS) as (keyof typeof RESOLUTIONS)[], S.exportRes, v => { S.exportRes = v; placeCrop(); })),
    h("div", { class: "row" }, h("label", {}, "Aspect"), chips(Object.keys(ASPECTS) as (keyof typeof ASPECTS)[], S.exportAspect, v => { S.exportAspect = v; placeCrop(); })),
    h("div", { class: "row" }, h("label", {}, "Framing"), chips(["cover", "contain"] as const, S.exportFit, v => { S.exportFit = v; placeCrop(); })),
    toggle("Crop guides", document.body.classList.contains("crop"), v => { document.body.classList.toggle("crop", v); placeCrop(); }),
    h("div", { class: "btns" },
      h("button", { class: "btn", type: "button", onclick: () => timelapse(status) }, "Timelapse"),
      h("button", { class: "btn", type: "button", onclick: () => { rec?.cancel(); timelapseCancel = true; status.textContent = "Cancelled."; } }, "Cancel recording")),
    h("p", { class: "note" }, recorderType() ? `The ● Rec button (top right) records the live canvas as ${recorderType()!.split(";")[0]} at screen resolution, up to ${REC_MAX_MIN} minutes. Timelapse: 240 frames, 6 ticks apart.` : "This browser cannot record video: timelapse saves a zip of PNG frames instead."));
}
const REC_MAX_MIN = 25;
function liveRecord() {
  const btn = document.querySelector<HTMLButtonElement>('[data-act="record"]')!;
  if (rec) { rec.stop(); return; }
  if (!recorderType()) return toast("Recording is not supported in this browser. Use Timelapse to save PNG frames.");
  const c = document.getElementById("art") as HTMLCanvasElement;
  // shortcut: chunks stay in memory, ~1 MB/s at 8 Mbit/s; a 25-minute cap keeps it near 1.5 GB. Stream to disk (File System Access) if longer videos are needed.
  const stream = c.captureStream(30), at = exp.s.recordAudio && S.mode === "control" ? exp.input.recordTrack() : null;   // audio only after explicit opt-in
  if (at) stream.addTrack(at);
  rec = record(stream, REC_MAX_MIN * 60, 2e9, (s, b) => { btn.textContent = `■ ${clock(s)}`; btn.title = `Recording · ${store.fmtBytes(b)} · click to stop`; dirty = true; });
  btn.classList.add("on"); btn.setAttribute("aria-pressed", "true");
  const tick = setInterval(() => (dirty = true), 33);
  rec.done.then(blob => {
    clearInterval(tick); rec = null; btn.textContent = "● Rec"; btn.title = "Record video"; btn.classList.remove("on"); btn.setAttribute("aria-pressed", "false");
    if (blob) { download(blob, `slime-live.${blob.type.includes("mp4") ? "mp4" : "webm"}`); toast(`Saved video (${store.fmtBytes(blob.size)})`); }
  });
}
let offCancel = false, offBusy = false;
/** Offline render from a local audio file: tick-exact, sampled at the chosen fps, independent of how fast this device draws. */
async function offline(file: File, opts: { res: 720 | 1080 | 2160; fps: number; maxSec: number; markers: boolean }, status: HTMLElement) {
  if (rec || offBusy) return toast("Finish the current recording first");
  const wasRunning = S.running; setRunning(false); offCancel = false; offBusy = true; exp.resetForOffline();
  try {
    await renderOffline(file, opts, {
      exp, rate: () => runRate(), maxSize: R.maxSize,
      advance: async (n, now) => {
        const r = await call("step", { n }); let f: FrameData;
        do f = await nextFrame(); while (f.tick !== r.tick);
        exp.onFrame(f, now); R.setFrame(f, S.look.particleHistory); fresh = false; send("ack", {}); return f;
      },
      render: (w, hh, now) => R.render(exp.look(S.look), { ...S.view, fit: "cover" }, w, hh, { out: "export", seed: 1, speaker: exp.speaker(now) })!,
    }, t => (status.textContent = t), () => offCancel);
  } catch (e) { status.textContent = `Offline render stopped: ${(e as Error).message}`; }
  finally { offBusy = false; dirty = true; setRunning(wasRunning); }
}
const expPanel = new ExpPanel(exp, { offline, cancelOffline: () => { offCancel = true; } });
async function timelapse(status: HTMLElement) {
  if (rec) return toast("Finish the current recording first");
  const frames = 240, every = 6, wasRunning = S.running; setRunning(false); timelapseCancel = false;
  const c = document.getElementById("art") as HTMLCanvasElement, useVideo = !!recorderType(), pngs: { name: string; data: Uint8Array }[] = [];
  const stream = useVideo ? c.captureStream(0) : null, track = stream?.getVideoTracks()[0] as CanvasCaptureMediaStreamTrack | undefined;
  const r = stream ? record(stream, 600, 500e6, () => {}) : null;
  rec = r;
  for (let i = 0; i < frames && !timelapseCancel; i++) {
    const nf = nextFrame(); await call("step", { n: every }); await nf; await nextFrame();
    if (fresh && frame) { R.setFrame(frame, S.look.particleHistory); fresh = false; send("ack", {}); }
    R.render(S.look, S.view, c.width, c.height, { seed: 1 });
    if (track) track.requestFrame();
    else { const w = Math.min(1920, c.width), hh = Math.round((w * c.height) / c.width); const px = R.render(S.look, S.view, w, hh, { out: "export", seed: 1 })!; pngs.push({ name: `frame-${String(i).padStart(4, "0")}.png`, data: new Uint8Array(await (await pixelsToPNG(px, w, hh)).arrayBuffer()) }); }
    status.textContent = `Timelapse ${i + 1}/${frames} (${every} ticks per frame)`;
    await new Promise(res => setTimeout(res, 34));
  }
  rec = null;
  if (r) { if (timelapseCancel) r.cancel(); else r.stop(); const blob = await r.done; if (blob) { download(blob, `slime-timelapse.${blob.type.includes("mp4") ? "mp4" : "webm"}`); status.textContent = `Saved timelapse (${store.fmtBytes(blob.size)})`; } }
  else if (!timelapseCancel && pngs.length) { const z = zipStore(pngs); download(z, "slime-timelapse-frames.zip"); status.textContent = `Saved ${pngs.length} PNG frames (${store.fmtBytes(z.size)})`; }
  setRunning(wasRunning);
}

// ---------------- checkpoints ----------------
const b64 = (a: ArrayBufferView) => { const u = new Uint8Array(a.buffer, a.byteOffset, a.byteLength); let s = ""; for (let i = 0; i < u.length; i += 0x8000) s += String.fromCharCode(...u.subarray(i, i + 0x8000)); return btoa(s); };
const unb64 = (s: string, T: typeof Float32Array | typeof Uint8Array) => { const b = atob(s), u = new Uint8Array(b.length); for (let i = 0; i < b.length; i++) u[i] = b.charCodeAt(i); return T === Uint8Array ? u : new Float32Array(u.buffer); };
const TYPED = ["env", "ax", "ay", "ah", "C", "A", "R", "occ", "vein", "vx", "vy"] as const;
function cpToJSON(c: Checkpoint) { const o: Record<string, unknown> = { ...c }; for (const k of TYPED) o[k] = b64(c[k]); return JSON.stringify({ ...o, map: mapToJSON(S.map) }); }
function cpFromJSON(t: string): { cp: Checkpoint; map?: MapData } {
  let o: Record<string, any>; try { o = JSON.parse(t); } catch { throw new Error("Not valid JSON"); }
  if (o.format !== "jryreng-slime-checkpoint") throw new Error("Not a slime checkpoint file");
  for (const k of TYPED) { if (typeof o[k] !== "string") throw new Error(`Checkpoint is missing ${k}`); o[k] = unb64(o[k], k === "env" ? Uint8Array : Float32Array); }
  return { cp: o as Checkpoint, map: o.map ? mapFromJSON(o.map) : undefined };
}
async function restoreCp(cp: Checkpoint, map?: MapData) {
  await call("restore", { checkpoint: cp, terminals: (map ?? S.map).food.map(f => ({ x: f.x, y: f.y })) });
  if (map) S.map = map; S.series = []; S.params = { ...cp.params }; toast(`Resumed at tick ${cp.tick}`); buildPanel();
}
function checkpointSection() {
  const list = h("div"), q = h("p", { class: "note" });
  panel.append(...section("Checkpoints", "Saved on this device (IndexedDB). Resume exactly where the run was."), h("div", { class: "btns" },
    h("button", { class: "btn", type: "button", onclick: async () => { const r = await call("checkpoint"); const cp = r.checkpoint as Checkpoint; await store.put("checkpoints", `${S.map.name} · tick ${cp.tick}`, { cp, map: mapToJSON(S.map) }, cp.C.byteLength * 6); toast("Checkpoint saved"); refresh(); } }, "Save checkpoint"),
    h("button", { class: "btn", type: "button", onclick: async () => { const r = await call("checkpoint"); download(new Blob([cpToJSON(r.checkpoint)], { type: "application/json" }), `slime-checkpoint-${r.checkpoint.tick}.json`); } }, "Export file"),
    h("button", { class: "btn", type: "button", onclick: async () => { const f = await pickFile(".json,application/json"); if (!f) return; try { const { cp, map } = cpFromJSON(await f.text()); await restoreCp(cp, map); } catch (e) { toast(`Could not load: ${(e as Error).message}`, 5000); } } }, "Import file")),
    list, q);
  const refresh = async () => {
    list.replaceChildren();
    try {
      for (const it of await store.list<{ cp: Checkpoint; map: string }>("checkpoints"))
        list.append(h("div", { class: "row" }, h("label", {}, `${it.name} · ${store.fmtBytes(it.size)}`), h("span", {},
          h("button", { class: "btn", type: "button", onclick: () => restoreCp(it.data.cp, mapFromJSON(it.data.map)).catch(e => toast(e.message)) }, "Load"), " ",
          h("button", { class: "btn", type: "button", "aria-label": `Delete ${it.name}`, onclick: async () => { await store.remove("checkpoints", it.id); refresh(); } }, "Delete"))));
      const qq = await store.quota(); q.textContent = qq ? `Storage used ${store.fmtBytes(qq.used)} of ${store.fmtBytes(qq.total)} available.` : "";
    } catch { q.textContent = "Local storage is unavailable in this browser mode."; }
  };
  refresh();
}

// ---------------- Build ----------------
let chartTimer = 0;
function buildTab() {
  const sel = h("select", { class: "full", "aria-label": "Map", onchange: () => { if (sel.value in PRESETS) { setRunning(false); loadMap(PRESETS[sel.value](), S.seed); } buildPanel(); } },
    ...Object.keys(PRESETS).map(n => h("option", { value: n, selected: n === S.map.name || PRESETS[n]().name === S.map.name }, n)), h("option", { value: "", selected: !Object.values(PRESETS).some(f => f().name === S.map.name) }, S.map.name));
  panel.append(...section("World", S.map.note), sel);
  if (S.map.attribution) panel.append(h("p", { class: "note" }, `Map data: ${S.map.attribution}`));
  const toolButtons = (list: typeof TOOLS) => {
    const g = h("div", { class: "tools", role: "group", "aria-label": "Editing tools" });
    for (const [id, label, c] of list) g.append(h("button", { type: "button", "data-tool": id, "aria-pressed": String(S.tool === id), onclick: () => { S.tool = id; panel.querySelectorAll<HTMLElement>("[data-tool]").forEach(b => b.setAttribute("aria-pressed", String(b.dataset.tool === id))); } }, h("i", { style: `background:${c}` }), label));
    return g;
  };
  panel.append(...section("Tools", "Place a spore (where the slime starts) and some food, add walls or water if you like. Nothing grows until you press Start in Control."), toolButtons(TOOLS.slice(0, BASIC_TOOLS)),
    slider("Brush size", S.brush, 1, 30, 1, v => (S.brush = v), v => `${v} cells`),
    h("div", { class: "btns" }, h("button", { class: "btn", type: "button", onclick: undo }, "Undo"), h("button", { class: "btn", type: "button", onclick: redo }, "Redo"),
      h("button", { class: "btn", type: "button", onclick: () => { endStroke(); undoStack.push(snap()); S.map.env.fill(0); S.map.food = []; S.map.colonies = []; loadMap(S.map, S.seed, false); } }, "Clear world"),
      h("button", { class: "btn", type: "button", onclick: () => { endStroke(); undoStack.push(snap()); randomTerrain(S.map, freshSeed()); loadMap(S.map, S.seed, false); toast("Random terrain: lakes, rock walls and rough ground. Undo to go back."); } }, "Random terrain")),
    h("div", { class: "btns" }, h("button", { class: "btn primary", type: "button", "data-go": "control" }, "Next: Control →")));
  advanced(buildAdvanced);
}
function buildAdvanced() {
  const seed = h("input", { type: "number", value: String(S.seed), min: 1, max: 999999, "aria-label": "Seed" });
  panel.append(...section("Map file"), h("div", { class: "row" }, h("label", {}, "Seed"), h("span", {}, seed, " ", h("button", { class: "btn", type: "button", onclick: () => loadMap(S.map, Math.max(1, +seed.value | 0)) }, "Restart"))));
  panel.append(h("div", { class: "btns" },
    h("button", { class: "btn", type: "button", onclick: () => download(new Blob([mapToJSON(S.map)], { type: "application/json" }), `${S.map.name.replace(/\W+/g, "-")}.slime-map.json`) }, "Save map"),
    h("button", { class: "btn", type: "button", onclick: async () => { const f = await pickFile(".json,application/json"); if (!f) return; try { loadMap(mapFromJSON(await f.text())); buildPanel(); } catch (e) { toast(`Could not load map: ${(e as Error).message}`, 5000); } } }, "Load map"),
    h("button", { class: "btn", type: "button", onclick: async () => { try { const hsh = await mapToHash(S.map); const url = `${location.origin}${location.pathname}#map=${hsh}`; history.replaceState(null, "", `#map=${hsh}`); await navigator.clipboard?.writeText(url).catch(() => {}); toast("Share link copied (the map only: no account, no upload)"); } catch (e) { toast((e as Error).message, 6000); } } }, "Share link"),
    h("button", { class: "btn", type: "button", onclick: async () => { await store.put("maps", S.map.name, mapToJSON(S.map), S.map.env.length); toast("Map saved on this device"); buildPanel(); } }, "Keep on device"),
    h("button", { class: "btn", type: "button", onclick: importImage }, "Import image"),
    h("button", { class: "btn", type: "button", onclick: importGeo }, "Import GeoJSON")));
  const kept = h("div", { class: "chips" }); panel.append(kept);
  store.list<string>("maps").then(items => items.forEach(it => kept.append(h("button", { type: "button", onclick: () => { loadMap(mapFromJSON(it.data)); buildPanel(); } }, it.name),
    h("button", { type: "button", "aria-label": `Delete ${it.name}`, onclick: async () => { await store.remove("maps", it.id); buildPanel(); } }, "×")))).catch(() => {});

  const more = h("div", { class: "tools", role: "group", "aria-label": "More tools" });
  for (const [id, label, c] of TOOLS.slice(BASIC_TOOLS)) more.append(h("button", { type: "button", "data-tool": id, "aria-pressed": String(S.tool === id), onclick: () => { S.tool = id; panel.querySelectorAll<HTMLElement>("[data-tool]").forEach(b => b.setAttribute("aria-pressed", String(b.dataset.tool === id))); } }, h("i", { style: `background:${c}` }), label));
  panel.append(...section("More tools", "Terrain types, chemical sources and damage. Damage cuts a grown organism; it can regrow."), more,
    slider("Food strength", S.strength, 0.1, 2, 0.05, v => (S.strength = v), v => (v < 1 ? `${v} (food is eaten)` : `${v}`), "Food below 1 is consumable"));

  panel.append(...section("Model", undefined, ""), h("div", { class: "seg", role: "group" },
    ...(["casual", "scientific"] as const).map(m => h("button", { type: "button", "aria-pressed": String(S.controls === m), onclick: () => { S.controls = m; buildPanel(); } }, m === "casual" ? "Casual" : "Scientific"))));
  const p = { ...DEFAULT_PARAMS, ...S.params };
  if (S.controls === "casual") panel.append(
    slider("Wandering", p.noise, 0, 1.2, 0.01, v => setParams({ noise: v }), v => `${v.toFixed(2)} rad`),
    slider("Sensing reach", p.sensorDistance, 2, 25, 0.5, v => setParams({ sensorDistance: v }), v => `${v} cells`),
    slider("Trail memory", p.persistence, 0.9, 0.995, 0.001, v => setParams({ persistence: v })),
    slider("Trail spread", p.diffusion, 0, 1, 0.01, v => setParams({ diffusion: v })),
    slider("Hunger for food", p.foodWeight, 0, 10, 0.1, v => setParams({ foodWeight: v })),
    slider("Growth on food", p.growth, 0, 0.05, 0.001, v => setParams({ growth: v })),
    slider("Population cap", p.maxAgents, 500, 40000, 500, v => setParams({ maxAgents: v })));
  else for (const k of Object.keys(PARAM_INFO) as (keyof Params)[]) {
    const info = PARAM_INFO[k], v = p[k];
    if (typeof v === "boolean") { panel.append(toggle(info.label, v, b => setParams({ [k]: b } as Partial<Params>))); continue; }
    const inp = h("input", { type: "number", value: String(v), min: info.min, max: info.max, step: info.step, "aria-label": `${info.label} (${info.unit})`,
      onchange: () => { const x = Math.min(info.max, Math.max(info.min, +inp.value)); inp.value = String(x); setParams({ [k]: x } as Partial<Params>); } });
    panel.append(h("div", { class: "row", title: `${info.min} to ${info.max} ${info.unit}` }, h("label", {}, `${info.label}`, h("br"), h("small", { style: "color:var(--dim)" }, info.unit)), inp));
  }
  panel.append(h("div", { class: "btns" }, h("button", { class: "btn", type: "button", onclick: () => { resetModel(); buildPanel(); } }, "Reset model")));

  panel.append(...section("Measure", "Overlays drawn from measured simulation data."),
    h("div", { class: "row" }, h("label", {}, "Heatmap"), chips(["none", "C", "A", "occ"] as HeatField[], S.heat, v => { S.heat = v; S.heatMax = v === "A" ? 50 : v === "occ" ? 8 : 12; legend(); dirty = true; }, v => ({ none: "Off", C: "Trail", A: "Food", occ: "Biomass" })[v])),
    toggle("Measured velocity", S.overlays.velocity, v => { S.overlays.velocity = v; dirty = true; }),
    toggle("Extracted network", S.overlays.graph, v => { S.overlays.graph = v; if (v) refreshGraph(); dirty = true; }),
    toggle("Threshold mask", S.overlays.mask, v => { S.overlays.mask = v; if (v) refreshGraph(); dirty = true; }),
    toggle("Food labels", S.overlays.labels, v => { S.overlays.labels = v; dirty = true; }));
  const stats = h("p", { class: "formula" }), chart = h("canvas", { class: "chart", width: 600, height: 220, "aria-label": "Time series of agents and coverage" });
  panel.append(chart, stats, h("div", { class: "btns" },
    h("button", { class: "btn", type: "button", onclick: () => download(new Blob([["tick,agents,coverage,trail_total,net_speed_lower_bound,food_left", ...S.series.map(s => [s.tick, s.agents, s.coverage.toFixed(5), s.trail.toFixed(3), s.netSpeed.toFixed(5), s.foodLeft.toFixed(4)].join(","))].join("\n")], { type: "text/csv" }), "slime-timeseries.csv") }, "CSV"),
    h("button", { class: "btn", type: "button", onclick: () => download(new Blob([JSON.stringify({ map: S.map.name, seed: S.seed, params: { ...DEFAULT_PARAMS, ...S.params }, units: "grid cells, ticks", series: S.series, network: S.graph }, null, 1)], { type: "application/json" }), "slime-run.json") }, "JSON")));
  clearInterval(chartTimer);
  const draw = () => {
    if (!chart.isConnected) return clearInterval(chartTimer);
    const c = chart.getContext("2d")!, W = chart.width, H = chart.height, s = S.series; c.clearRect(0, 0, W, H);
    if (s.length < 2) return;
    const line = (key: "agents" | "coverage" | "netSpeed", color: string) => {
      const max = Math.max(...s.map(x => x[key])) || 1; c.strokeStyle = color; c.lineWidth = 2; c.beginPath();
      s.forEach((x, i) => { const px = (i / (s.length - 1)) * W, py = H - 8 - (x[key] / max) * (H - 16); i ? c.lineTo(px, py) : c.moveTo(px, py); }); c.stroke();
    };
    line("agents", "#BCE3CD"); line("coverage", "#E9D5A6"); line("netSpeed", "#B5C7E8");
    const l = s[s.length - 1];
    stats.textContent = `tick ${l.tick} · agents ${l.agents} (mint) · coverage ${(l.coverage * 100).toFixed(1)}% (cream) · net speed ≥ ${l.netSpeed.toFixed(3)} cells/tick (blue)`;
    if (S.overlays.graph || S.overlays.mask) refreshGraph();
  };
  chartTimer = window.setInterval(draw, 1000); draw();
  checkpointSection();
}
let graphBusy = false;
async function refreshGraph() {
  if (graphBusy) return; graphBusy = true;
  try { const r = await call("evaluate"); S.graph = r.net; S.mask = r.mask; dirty = true; } catch { /* fewer than two food sources */ } finally { graphBusy = false; }
}
function legend() {
  const el = document.getElementById("legend")!;
  if (S.heat === "none") { el.hidden = true; return; }
  const col = layerColors(S.look), stops = ["#050506", ...col.stops.slice(0, 3), "#FFFFFF"];
  const name = { C: "Trail chemical C", A: "Food attractant A", occ: "Biomass (occupancy, agents/cell)" }[S.heat];
  el.hidden = false;
  el.replaceChildren(h("div", {}, name), h("div", { class: "bar", style: `background:linear-gradient(90deg,${stops.join(",")})` }), h("div", { class: "ends" }, h("span", {}, "0"), h("span", {}, `${S.heatMax / 2}`), h("span", {}, `≥ ${S.heatMax}`)));
}
async function importImage() {
  const f = await pickFile("image/*"); if (!f) return;
  const img = new Image(); img.src = URL.createObjectURL(f);
  try { await img.decode(); } catch { return toast("That file is not an image this browser can read"); }
  const w = Math.min(512, Math.max(64, +(prompt("Grid width in cells (64–512)", "400") ?? 400) || 400)), hh = Math.max(16, Math.round((w * img.height) / img.width));
  if (hh > 1024) return toast("That image is too tall for its width");
  const th = Math.min(1, Math.max(0, +(prompt("Wall threshold 0–1 (darker pixels than this become walls)", "0.45") ?? 0.45)));
  const c = h("canvas", { width: w, height: hh }), ctx = c.getContext("2d")!; ctx.drawImage(img, 0, 0, w, hh);
  const m = imageToMap(ctx.getImageData(0, 0, w, hh).data, w, hh, th, false, f.name);
  loadMap(m); S.tool = "food"; buildPanel(); toast("Imported. Place food and a spore with the tools.", 4000);
}
async function importGeo() {
  const f = await pickFile(".geojson,.json,application/geo+json,application/json"); if (!f) return;
  const attribution = prompt("Data source and licence (required, shown with the map)", "") ?? "";
  try { loadMap(geojsonToMap(await f.text(), attribution)); buildPanel(); toast("GeoJSON imported"); } catch (e) { toast(`Import failed: ${(e as Error).message}`, 5000); }
}

// ---------------- crop guides ----------------
function placeCrop() {
  const el = document.getElementById("crop")!, { w, h: hh } = exportSize(S.exportRes, S.exportAspect), a = w / hh, W = innerWidth, H = innerHeight;
  const [cw, ch] = W / H > a ? [H * a, H] : [W, W / a];
  Object.assign(el.style, { left: `${(W - cw) / 2}px`, top: `${(H - ch) / 2}px`, width: `${cw}px`, height: `${ch}px` });
}

// ---------------- wiring ----------------
/** The Experimental button works from Build too: it opens the Living Canvas, then the panel. */
function openExp() { if (S.mode === "landing" || S.mode === "compete") return; if (S.mode !== "control") { go("control"); expPanel.toggle(true); } else expPanel.toggle(); }
function clean() { const on = document.body.classList.toggle("clean"), b = document.querySelector<HTMLButtonElement>(".top-actions .hide"); if (b) b.textContent = on ? "◐ Show" : "◐ Hide"; }
function dropNow() { toast(exp.drop() ? "Drop" : "Turn on audio (Experimental › Enable audio) to drop"); }
document.addEventListener("click", e => {
  const t = (e.target as Element).closest<HTMLElement>("[data-go],[data-act]"); if (!t) return;
  if (t.dataset.go) return go(t.dataset.go as Mode);
  switch (t.dataset.act) {
    case "toggle": setRunning(!S.running); break;
    case "play": setRunning(true); t.hidden = true; break;
    case "step": setRunning(false); send("step", { n: 1 }); break;
    case "reset": if (S.mode === "compete") compete.reset(); else { loadMap(S.map, freshSeed()); toast(`Restarted from the spores · seed ${S.seed}`); } break;
    case "record": liveRecord(); break;
    case "exp": openExp(); break;
    case "drop": dropNow(); break;
    case "help": (document.getElementById("help") as HTMLDialogElement).showModal(); break;
    case "hide": clean(); break;
    case "fullscreen": document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen?.().catch(() => toast("Fullscreen is not available here")); break;
    case "panel": { const c = document.body.classList.toggle("panel-closed"); t.setAttribute("aria-expanded", String(!c)); fitView(); break; }
  }
});
window.addEventListener("keydown", e => {
  if ((e.target as Element).matches("input,select,textarea")) return;
  if ((e.target as Element).matches("button") && (e.key === " " || e.key === "Enter")) return;   // a focused button handles its own activation
  const symEdit = S.mode === "control" && exp.s.sym.enabled;
  if (symEdit && exp.editor.key(e)) { e.preventDefault(); dirty = true; return; }
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "z") { e.preventDefault(); if (symEdit) { if (!(e.shiftKey ? exp.editor.redo() : exp.editor.undo())) toast(e.shiftKey ? "Nothing to redo" : "Nothing to undo"); return; } return e.shiftKey ? redo() : undo(); }
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "y") { e.preventDefault(); if (symEdit) { if (!exp.editor.redo()) toast("Nothing to redo"); return; } return redo(); }
  if (e.ctrlKey || e.metaKey || e.altKey) return;
  if (S.mode === "compete" && compete.key(e)) return;
  switch (e.key) {
    case " ": e.preventDefault(); if (S.mode !== "build") setRunning(!S.running); break;
    case "s": case "S": setRunning(false); send("step", { n: 1 }); break;
    case "h": case "H": clean(); break;
    case "f": case "F": document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen?.().catch(() => {}); break;
    case "x": case "X": openExp(); break;
    case "d": case "D": if (S.mode === "control") dropNow(); break;
    case "g": case "G": if (S.mode === "control" && exp.s.sym.enabled) exp.request(null); break;
    case "1": go("build"); break; case "2": go("control"); break; case "3": go("compete"); break;
    case "?": (document.getElementById("help") as HTMLDialogElement).showModal(); break;
  }
});
if (VIDEO_URL) { const a = document.getElementById("video-link") as HTMLAnchorElement; a.href = VIDEO_URL; a.hidden = false; }
if (reduced) document.querySelector<HTMLElement>(".play-motion")!.hidden = false;

async function start() {
  resize();
  const hash = location.hash.slice(1);
  if (hash.startsWith("map=")) {
    try { S.params = { ...CANVAS_PARAMS }; S.rate = storyRate(); S.running = false; loadMap(await mapFromHash(hash.slice(4))); S.mode = "build"; go("build"); toast("Loaded a shared map"); } catch (e) { loadMap(S.map); toast(`Shared map could not be read: ${(e as Error).message}`, 6000); go("landing"); }
  } else {
    S.rate = storyRate(); loadMap(S.map);
    const route = ({ canvas: "control", lab: "build" } as Record<string, string>)[hash] ?? hash;   // old links still work
    go((["build", "control", "compete"].includes(route) ? route : "landing") as Mode);
  }
  setRunning(S.running);
  requestAnimationFrame(loop);
  (window as any).__slime = { S, call, send, compete, exp, expPanel, currentFrame, setRunning, go, toScreen: (x: number, y: number) => { const [a, b] = toScreen(x, y); return [a / dpr, b / dpr]; }, renderer: () => (R instanceof GLRenderer ? "webgl2" : "canvas2d"), stopRecording: () => rec?.stop() };
}
start();
void CELL_NAMES;
