// The side panel. Each mode builds its own content from the shared project; Simple shows the
// essentials and Advanced (.adv) adds everything else, on the same state. Live readouts register a
// tick that runs ~10x per second while their panel is open.
import type { App } from "../app.ts";
import type { Project, Sky, Weather, Instrument, Layer } from "../state/project.ts";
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
  out.push(num(app, "Day speed", S, "daySpeed", 0, 1, 0.01, v => (v === 0 ? "paused" : `${(1 / v).toFixed(1)} min/day`)));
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
  out.push(select("Instrument", P.instruments.map(i => [i.id, `${i.name} (${i.role})`] as [string, string]), app.instrument, v => { app.instrument = v; }));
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
