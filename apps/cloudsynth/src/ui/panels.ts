// The side panel. Each mode builds its own content from the shared project; Simple shows the
// essentials and Advanced (.adv) adds everything else, on the same state. Live readouts register a
// tick that runs ~10x per second while their panel is open.
import type { App } from "../app.ts";
import { defaultLightning, type Project, type Sky, type Weather, type Instrument, type Layer, type LightningRegion, type LightningMode } from "../state/project.ts";
import { h, slider, section, note, chips, toggle, select, btn } from "./dom.ts";
import { icon } from "./icons.ts";
import { composePanel } from "./panel-compose.ts";
import { labPanel } from "./panel-lab.ts";
import { visualizePanel } from "./panel-visualize.ts";
import { connectMidi, type MidiStatus } from "../input/midi-in.ts";
import { scaleOf, degreeToMidi } from "../music/theory.ts";

export type Tick = () => void;
export interface PanelCtx { app: App; ticks: Tick[]; rerender: () => void }

let ticks: Tick[] = [];
let tickTimer = 0;
export function renderPanel(app: App) {
  const el = document.getElementById("panel")!;
  const scroll = el.scrollTop;
  ticks = [];
  const ctx: PanelCtx = { app, ticks, rerender: () => renderPanel(app) };
  el.replaceChildren();
  const content: (Node | null)[] =
    app.mode === "sculpt" ? sculptPanel(ctx) :
    app.mode === "compose" ? composePanel(ctx) :
    app.mode === "perform" ? performPanel(ctx) :
    app.mode === "visualize" ? visualizePanel(ctx) :
    app.mode === "lab" ? labPanel(ctx) : [];
  for (const c of content) if (c) el.append(c);
  el.scrollTop = scroll;
  clearInterval(tickTimer);
  tickTimer = window.setInterval(() => { if (!document.body.classList.contains("panel-closed")) for (const t of ticks) t(); }, 100);
}

// ---------- binding helpers: every control edits the project through the store (undoable) ----------
export function skyOf(p: Project, id: string): Sky { return p.skies.find(s => s.id === id) ?? p.skies[0]; }
export function insOf(p: Project, id: string): Instrument | undefined { return p.instruments.find(i => i.id === id); }
type Getter<T> = (p: Project) => T;
/** A slider bound to obj[key] where obj = get(project). */
export function num<T extends object>(app: App, label: string, get: Getter<T>, key: keyof T & string, min: number, max: number, step: number, fmt?: (v: number) => string, opts: { title?: string; cls?: string; log?: boolean; undoLabel?: string } = {}) {
  const v = Number(get(app.project)[key]);
  return slider(label, v, min, max, step, x => app.store.update(opts.undoLabel ?? label, p => { (get(p) as Record<string, unknown>)[key] = x; }), fmt, opts);
}
export function flag<T extends object>(app: App, label: string, get: Getter<T>, key: keyof T & string, cls = "", after?: () => void) {
  return toggle(label, Boolean(get(app.project)[key]), v => { app.store.update(label, p => { (get(p) as Record<string, unknown>)[key] = v; }); after?.(); }, cls);
}
export const pct = (v: number) => `${Math.round(v * 100)}%`;
export const sec = (v: number) => (v < 1 ? `${Math.round(v * 1000)} ms` : `${v.toFixed(2)} s`);
export const hz = (v: number) => (v < 1000 ? `${Math.round(v)} Hz` : `${(v / 1000).toFixed(1)} kHz`);
export const clock = (t: number) => { const m = Math.round(t * 1440) % 1440; return `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`; };

/** A row of labelled live meters. */
export function meters(ctx: PanelCtx, items: [string, () => number][]) {
  const wrap = h("div", { class: "meters" });
  const bars = items.map(([label, get]) => {
    const b = h("b"), v = h("span"); wrap.append(h("div", { class: "meter", title: label }, h("span", {}, label), h("i", {}, b), v));
    return { b, v, get };
  });
  ctx.ticks.push(() => { for (const m of bars) { const x = Math.max(0, Math.min(1, m.get())); m.b.style.width = `${(x * 100).toFixed(1)}%`; m.v.textContent = x.toFixed(2); } });
  return wrap;
}

/** A dBFS meter fed by real analyser readings: peak and RMS bars, numbers, and a clip light that
 *  latches for two seconds. `get` returns linear peak/RMS (or null when there is no audio). */
export function dbMeter(ctx: PanelCtx, label: string, get: () => { peak: number; rms: number; clip?: boolean; note?: string } | null, cls = "") {
  const pk = h("b", { class: "pk" }), rm = h("b", { class: "rm" }), v = h("span"), led = h("em", { class: "clip", title: "Clipping (over 0 dBFS before the limiter)" }, "CLIP");
  const el = h("div", { class: `dbmeter ${cls}`, title: `${label}: peak and RMS in dBFS` }, h("span", {}, label), h("i", {}, rm, pk), v, led);
  let hold = 0, last = performance.now();
  const pos = (lin: number) => { const db = 20 * Math.log10(Math.max(1e-6, lin)); return Math.max(0, Math.min(1, (db + 60) / 60)); };
  ctx.ticks.push(() => {
    const now = performance.now(), dt = (now - last) / 1000; last = now;
    const m = get();
    if (!m) { pk.style.width = rm.style.width = "0%"; v.textContent = "no audio"; return; }
    pk.style.width = `${(pos(m.peak) * 100).toFixed(1)}%`; rm.style.width = `${(pos(m.rms) * 100).toFixed(1)}%`;
    const d = (x: number) => (x < 1e-5 ? "−∞" : (20 * Math.log10(x)).toFixed(1));
    v.textContent = `${d(m.peak)} / ${d(m.rms)} dB${m.note ? ` · ${m.note}` : ""}`;
    if (m.clip || m.peak >= 0.999) hold = 2; else hold = Math.max(0, hold - dt);
    led.classList.toggle("on", hold > 0);
  });
  return el;
}

/** The shared instrument selector (the same state as Notes in Compose and the Laboratory). */
export function insTabs(app: App) {
  const P = app.project;
  return h("div", { class: "ins-tabs", role: "tablist", "aria-label": "Selected instrument" }, h("button", { type: "button", role: "tab", "data-focus": "master", "aria-selected": String(P.view.focus === "master"), onclick: () => app.selectMaster() }, "Master"),
    ...P.instruments.map(i => h("button", { type: "button", role: "tab", "data-ins": i.id, "aria-selected": String(i.id === P.view.focus), onclick: () => app.selectInstrument(i.id) }, h("i", { class: "swatch", style: `background:${i.color}` }), i.name)));
}

// ---------- weather presets (Simple mode tiles) ----------
const PRESETS: { id: string; label: string; icon: string; w: Partial<Weather>; t?: number }[] = [
  { id: "clear", label: "Clear", icon: "sun", w: { humidity: 0.25, wind: 0.2, turbulence: 0.25, rain: 0, fog: 0.05, storm: 0, aurora: 0 } },
  { id: "cumulus", label: "Cumulus", icon: "cloud", w: { humidity: 0.6, wind: 0.32, turbulence: 0.45, rain: 0, fog: 0.1, storm: 0.1 } },
  { id: "overcast", label: "Overcast", icon: "fog", w: { humidity: 0.85, wind: 0.25, turbulence: 0.3, rain: 0.05, fog: 0.3, storm: 0.1 } },
  { id: "rain", label: "Rain", icon: "rain", w: { humidity: 0.9, wind: 0.4, turbulence: 0.5, rain: 0.55, fog: 0.25, storm: 0.25 } },
  { id: "storm", label: "Storm", icon: "lightning", w: { humidity: 0.95, wind: 0.7, turbulence: 0.85, rain: 0.7, fog: 0.2, storm: 1 } },
  { id: "aurora", label: "Aurora night", icon: "aurora", w: { humidity: 0.3, wind: 0.15, turbulence: 0.3, rain: 0, fog: 0.05, storm: 0, aurora: 0.9, stars: 1 }, t: 0.96 },
];

function sculptPanel(ctx: PanelCtx) {
  const { app } = ctx, id = app.project.view.sky, S = (p: Project) => skyOf(p, id), W = (p: Project) => S(p).weather;
  const sky = S(app.project);
  const out: (Node | null)[] = [];
  out.push(section("Sky", sky.name));
  const tiles = h("div", { class: "big-tiles", role: "group", "aria-label": "Weather presets" });
  for (const pr of PRESETS) tiles.append(h("button", { type: "button", title: pr.label, onclick: () => { app.store.update(`Weather: ${pr.label}`, p => { Object.assign(W(p), pr.w); if (pr.t !== undefined) S(p).timeOfDay = pr.t; }); ctx.rerender(); } }, icon(pr.icon), h("span", {}, pr.label)));
  out.push(tiles);
  out.push(num(app, "Time of day", S, "timeOfDay", 0, 0.9999, 0.001, clock, { title: "Dawn morphs the synth to triangle, day to square, evening to sine, night to saw and supersaw" }));
  out.push(dayLength(ctx, id));
  out.push(num(app, "Humidity", W, "humidity", 0, 1, 0.01, pct, { title: "Moisture supply: more humidity condenses more cloud" }));
  out.push(num(app, "Wind", W, "wind", 0, 1, 0.01, pct, { title: "Advects the clouds; drives LFO rate and the wind voice" }));
  out.push(num(app, "Turbulence", W, "turbulence", 0, 1, 0.01, pct, { title: "Curl-noise amplitude; drives pitch drift" }));
  out.push(num(app, "Rain", W, "rain", 0, 1, 0.01, pct));
  out.push(num(app, "Fog", W, "fog", 0, 1, 0.01, pct, { title: "Haze; sets the reverb size and darkens the filter" }));
  out.push(num(app, "Storm", W, "storm", 0, 1, 0.01, pct, { title: "How readily charge builds in tall wet clouds (lightning)" }));
  out.push(num(app, "Birds", W, "birds", 0, 48, 1, v => String(Math.round(v)), { title: "Flock size; birds play the arpeggio" }));
  const adv = h("details", { class: "adv" }, h("summary", {}, "More weather"),
    num(app, "Wind direction", W, "windDir", -Math.PI, Math.PI, 0.01, v => `${Math.round((v * 180) / Math.PI)}°`),
    num(app, "Temperature", W, "temperature", -1, 1, 0.01, v => v.toFixed(2)),
    num(app, "Aurora", W, "aurora", 0, 1, 0.01, pct),
    num(app, "Stars", W, "stars", 0, 1, 0.01, pct),
    num(app, "Meteors", W, "meteors", 0, 1, 0.01, pct),
    num(app, "Sun brightness", p => S(p).sun, "brightness", 0, 1.5, 0.01, pct),
    num(app, "Sun size", p => S(p).sun, "size", 0.2, 1.5, 0.01, v => v.toFixed(2)),
    num(app, "Moon phase", p => S(p).moon, "phase", 0, 1, 0.01, v => (v < 0.03 || v > 0.97 ? "new" : Math.abs(v - 0.5) < 0.03 ? "full" : v < 0.5 ? "waxing" : "waning")),
    num(app, "Moon size", p => S(p).moon, "size", 0.2, 1.5, 0.01, v => v.toFixed(2)),
    select("Horizon", ["sea", "hills", "none"] as const, sky.horizon, v => app.store.update("Horizon", p => { S(p).horizon = v; })),
    h("div", { class: "row" }, h("label", {}, "Seed"), h("output", {}, String(sky.seed)), btn("New seed", () => { app.store.update("Reseed sky", p => { S(p).seed = Math.floor(Math.random() * 100000); }); app.skies.rebuild(app.project.skies); ctx.rerender(); })),
  );
  out.push(adv);

  out.push(section("Clouds", sky.lockClouds ? "locked" : "living"));
  out.push(num(app, "Persistence", p => S(p).physics, "persistence", 0, 1, 0.01, pct, { title: "How strongly dense cloud resists evaporating and raining itself out. Thin edges still erode, so clouds wear away from the outside in." }));
  out.push(num(app, "Lifetime", p => S(p).physics, "cloudLifetime", 15, 900, 5, v => (v < 60 ? `${Math.round(v)} s` : `${(v / 60).toFixed(1)} min`), { title: "About how long the moisture a painted cloud carries keeps it alive" }));
  out.push(flag(app, "Lock clouds (they still drift and deform, but never dissolve)", S, "lockClouds"));

  out.push(stormCells(ctx, id));

  out.push(section("Brush", "drag on the sky"));
  out.push(chips(["0", "1", "2", "3"] as const, String(app.layer) as "0" | "1" | "2" | "3", v => { app.layer = +v as Layer; }, v => ["High", "Middle", "Front", "All"][+v]));
  out.push(slider("Size", app.brushSize, 0.02, 0.3, 0.005, v => { app.brushSize = v; }, v => v.toFixed(2)));
  out.push(slider("Strength", app.brushAmount, 0.1, 3, 0.05, v => { app.brushAmount = v; }, v => v.toFixed(2)));
  out.push(note("Paint and erase write cloud density into the chosen layer. Wind pushes air in the direction you drag. Heat makes updrafts that condense new cloud from moist air. Every brush is a change to the simulated fields, so the result keeps evolving.", "simple-only"));

  // selected cloud object
  const selWrap = h("div");
  const buildSel = () => {
    selWrap.replaceChildren();
    const cl = skyOf(app.project, id).clouds.find(c => c.id === app.selected);
    const C = (p: Project) => skyOf(p, id).clouds.find(c => c.id === app.selected) ?? { x: 0, y: 0, rx: 0, ry: 0, density: 0, layer: 1, kind: "cumulus", anchored: false, id: "" };
    if (!cl) { selWrap.append(section("Cloud objects", `${sky.clouds.length} in this sky`), note("Place clouds with the cloud tool or pick one with the arrow. They gently pull the simulated density toward their shape while wind and rain still act on them."), btn("Remove all cloud objects", () => app.store.update("Clear cloud objects", p => { S(p).clouds = []; S(p).vortices = []; }), "adv")); return; }
    selWrap.append(section("Selected cloud"),
      chips(["cumulus", "stratus", "cirrus"] as const, cl.kind, v => app.store.update("Cloud kind", p => { (C(p) as typeof cl).kind = v; })),
      num(app, "Density", C, "density", 0, 1.5, 0.01, pct),
      num(app, "Width", C, "rx", 0.02, 0.5, 0.005, v => v.toFixed(2)),
      num(app, "Height", C, "ry", 0.02, 0.4, 0.005, v => v.toFixed(2)),
      chips(["0", "1", "2"] as const, String(cl.layer) as "0" | "1" | "2", v => app.store.update("Cloud layer", p => { (C(p) as typeof cl).layer = +v as Layer; }), v => ["High", "Middle", "Front"][+v]),
      flag(app, "Anchored (holds its shape harder)", C, "anchored"),
      h("div", { class: "btnrow" }, btn("Delete", () => { const sid = app.selected; app.store.update("Delete cloud", p => { S(p).clouds = S(p).clouds.filter(c => c.id !== sid); }); app.selected = null; buildSel(); }), btn("Deselect", () => { app.selected = null; buildSel(); })));
  };
  buildSel();
  const off = app.on(w => { if (w === "select") { if (!document.body.contains(selWrap)) off(); else buildSel(); } });
  out.push(selWrap);

  out.push(section("What the sky is doing", "live"));
  const rt = () => app.rt(id);
  out.push(meters(ctx, [
    ["Cloud over sun", () => rt()?.env.cloudDensity ?? 0], ["Sunlight", () => rt()?.env.sunLight ?? 0], ["Cloud cover", () => rt()?.env.cloudCover ?? 0],
    ["Wind", () => rt()?.env.windSpeed ?? 0], ["Turbulence", () => rt()?.env.turbulence ?? 0], ["Rain", () => rt()?.env.rain ?? 0],
    ["Charge", () => rt()?.env.charge ?? 0], ["Pressure waves", () => rt()?.env.pressure ?? 0], ["Music energy", () => rt()?.env.energy ?? 0],
  ]));
  return out;
}

function performPanel(ctx: PanelCtx) {
  const { app } = ctx, P = app.project;
  const out: (Node | null)[] = [section("Perform")];
  out.push(insTabs(app));
  out.push(note("Play the keys at the bottom, your computer keyboard (A–K and W–U, Z/X for octave) or a MIDI controller. Drag on the sky to play it: left to right walks the scale, height opens the filter. Every note sends a pressure wave through the clouds."));
  const status = h("p", { class: "note" }, "MIDI not connected.");
  const show = (s: MidiStatus) => { status.textContent = s.ok ? (s.inputs.length ? `MIDI: ${s.inputs.join(", ")}` : s.reason ?? "") : s.reason ?? "MIDI unavailable"; };
  out.push(h("div", { class: "btnrow" }, btn("Connect MIDI", () => connectMidi(app, show), "primary")), status);
  out.push(section("Gestures", "they act on the simulation"));
  const g = h("div", { class: "btnrow" },
    btn("Lightning", () => { const rt = app.rt(); rt?.world.strike(0.2 + Math.random() * 0.6, 0.5 + Math.random() * 0.3, Math.random() * 0.5); }),
    btn("Gust", () => { const rt = app.rt(); if (rt) { for (let k = 0; k < 6; k++) rt.sim.inject({ x: Math.random(), y: 0.2 + Math.random() * 0.6, r: 0.12, p: 2.2, energy: 0.2, condense: 0, heat: 0 }); } }),
    btn("Updraft", () => { const rt = app.rt(); if (rt) rt.sim.inject({ x: rt.cam.x + rt.cam.aspect * 0.5, y: 0.25, r: 0.15, p: 0.3, energy: 0.3, condense: 1.2, heat: 1.2 }); }),
    btn("Chord", () => { const sc = scaleOf(P.music.scale); for (const d of [0, 2, 4, 6]) { const n = degreeToMidi(P.music.key, sc, app.conductor.chordRoot + d, 60); app.noteOn(n, 0.7, app.instrument, `chord:${n}`); setTimeout(() => app.noteOff(n, app.instrument, `chord:${n}`), 900); } }));
  out.push(g);
  out.push(section("Hands and sky", "live"));
  const rt = () => app.rt();
  out.push(meters(ctx, [["Output", () => app.audio.rms], ["Low", () => app.audio.low], ["Pressure", () => rt()?.env.pressure ?? 0], ["Energy", () => rt()?.env.energy ?? 0]]));
  out.push(h("p", { class: "note adv" }, "Pitch bend: MIDI wheel (±2 semitones). Mod wheel: the same height control as dragging on the sky. Sustain pedal holds notes. MIDI channel 10 plays environmental percussion."));
  if (!app.soundOn) out.push(h("div", { class: "btnrow" }, btn("Start sound", () => app.startSound(), "primary")));
  return out;
}


// ---------- day length ----------
const DAY_LENGTHS: [string, number][] = [["Paused", 0], ["1 min", 1], ["2 min", 2], ["5 min", 5], ["10 min", 10], ["20 min", 20], ["1 hour", 60]];
function dayLength(ctx: PanelCtx, id: string) {
  const { app } = ctx, sky = skyOf(app.project, id), mins = sky.daySpeed > 0 ? 1 / sky.daySpeed : 0;
  const cur = DAY_LENGTHS.find(([, m]) => Math.abs(m - mins) < 0.05)?.[1];
  const wrap = h("div", { class: "day-length" });
  wrap.append(select("Day lasts", [...DAY_LENGTHS.map(([l, m]) => [String(m), l] as [string, string]), ...(cur === undefined ? [["custom", `${mins.toFixed(1)} min`] as [string, string]] : [])], cur === undefined ? "custom" : String(cur), v => {
    if (v === "custom") return; const m = +v; app.store.update("Day length", p => { skyOf(p, id).daySpeed = m ? 1 / m : 0; }); ctx.rerender();
  }));
  wrap.append(slider("Minutes per day", mins, 0, 120, 0.5, v => app.store.update("Day length", p => { skyOf(p, id).daySpeed = v > 0 ? 1 / v : 0; }), v => (v === 0 ? "paused" : `${v.toFixed(1)} min`), { cls: "adv" }));
  return wrap;
}

// ---------- storm cells (persistent lightning regions) ----------
const MODES: [LightningMode, string][] = [["manual", "Manual"], ["auto", "Weather"], ["timed", "Timed"], ["beat", "On the beat"]];
const MODE_NOTE: Record<LightningMode, string> = {
  manual: "Strikes when you click inside it with the lightning tool.",
  auto: "Charge builds by itself (faster under thick, charged cloud) and discharges when full.",
  timed: "Strikes at a fixed rate, plus any strikes cued on the timeline at song beats.",
  beat: "Locked to the transport: strikes every N beats while the music plays, on exact audio time.",
};
function stormCells(ctx: PanelCtx, id: string) {
  const { app } = ctx, sky = skyOf(app.project, id);
  const wrap = h("div", { class: "storm-cells" });
  wrap.append(section("Storm cells", `${sky.lightning.length || "none"}`));
  if (!sky.lightning.some(r => r.id === app.selectedRegion)) app.selectedRegion = sky.lightning[0]?.id ?? null;
  const list = h("div", { class: "chips cell-list", role: "group", "aria-label": "Storm cells" });
  sky.lightning.forEach((r, i) => list.append(h("button", { type: "button", "aria-pressed": String(r.id === app.selectedRegion), "data-region": r.id, onclick: () => { app.selectedRegion = r.id; ctx.rerender(); } }, `Cell ${i + 1} · ${MODES.find(m => m[0] === r.mode)![1]}`)));
  list.append(h("button", { type: "button", class: "add", onclick: () => {
    const rt = app.rt(id); const r = defaultLightning(0.35 + Math.random() * 0.3, 0.6 + Math.random() * 0.15, "auto");
    void rt; app.store.update("Add storm cell", p => { skyOf(p, id).lightning.push(r); }); app.selectedRegion = r.id; ctx.rerender();
  } }, "+ Storm cell"));
  wrap.append(list);
  const sel = sky.lightning.find(r => r.id === app.selectedRegion);
  if (!sel) { wrap.append(note("A storm cell marks part of the sky as electrically active. Draw one with the lightning tool (drag), or add one here. A plain click with the lightning tool strikes once.")); return wrap; }
  const R = (p: Project): LightningRegion => skyOf(p, id).lightning.find(r => r.id === sel.id) ?? sel;
  wrap.append(chips(MODES.map(m => m[0]), sel.mode, v => { app.store.update("Storm cell mode", p => { R(p).mode = v; }); ctx.rerender(); }, v => MODES.find(m => m[0] === v)![1]));
  wrap.append(note(MODE_NOTE[sel.mode]));
  wrap.append(num(app, "Intensity", R, "intensity", 0.05, 1, 0.01, pct, { title: "Flash, crack and thunder strength; strong cells are also nearer (shorter thunder delay)" }));
  if (sel.mode === "auto" || sel.mode === "timed") wrap.append(num(app, "Strikes per minute", R, "rate", 0.5, 60, 0.5, v => v.toFixed(1)));
  if (sel.mode === "auto") wrap.append(num(app, "Charge build-up", R, "accumulation", 0, 1, 0.01, pct, { title: "How quickly charge accumulates between strikes" }));
  if (sel.mode === "beat") {
    wrap.append(num(app, "Every (beats)", R, "every", 0.25, 32, 0.25, v => `${v} beat${v === 1 ? "" : "s"}`));
    wrap.append(num(app, "Offset (beats)", R, "offset", 0, 16, 0.25, v => String(v)));
    wrap.append(num(app, "Probability", R, "chance", 0, 1, 0.01, pct));
  }
  if (sel.mode === "timed") {
    wrap.append(h("div", { class: "btnrow" }, btn("Cue at playhead", () => { const b = Math.round(app.beat() * 4) / 4; app.store.update("Cue strike", p => { const r = R(p); if (!r.cues.includes(b)) r.cues.push(b); r.cues.sort((a, c) => a - c); }); ctx.rerender(); }),
      sel.cues.length ? btn(`Clear ${sel.cues.length} cue${sel.cues.length > 1 ? "s" : ""}`, () => { app.store.update("Clear cues", p => { R(p).cues = []; }); ctx.rerender(); }) : null));
    if (sel.cues.length) wrap.append(note(`Cued at beats ${sel.cues.slice(0, 12).join(", ")}${sel.cues.length > 12 ? "…" : ""} (they also show on the arrangement).`));
  }
  wrap.append(chips(["single", "branched", "sheet"] as const, sel.discharge, v => app.store.update("Discharge", p => { R(p).discharge = v; }), v => ({ single: "Single bolt", branched: "Branched", sheet: "Sheet" })[v]));
  wrap.append(slider("Thunder delay", sel.thunderDelay < 0 ? -0.1 : sel.thunderDelay, -0.1, 4, 0.05, v => app.store.update("Thunder delay", p => { R(p).thunderDelay = v < 0 ? -1 : v; }), v => (v < 0 ? "from distance" : `${v.toFixed(2)} s`)));
  wrap.append(num(app, "Width", R, "rx", 0.03, 0.4, 0.005, v => v.toFixed(2), { cls: "adv" }), num(app, "Height", R, "ry", 0.03, 0.4, 0.005, v => v.toFixed(2), { cls: "adv" }));
  wrap.append(flag(app, "Active", R, "enabled"));
  wrap.append(h("div", { class: "btnrow" },
    btn("Strike now", () => app.regionStrike(id, R(app.project)), "primary"),
    btn("Delete cell", () => { app.store.update("Delete storm cell", p => { const s = skyOf(p, id); s.lightning = s.lightning.filter(r => r.id !== sel.id); }); app.selectedRegion = null; ctx.rerender(); })));
  return wrap;
}
