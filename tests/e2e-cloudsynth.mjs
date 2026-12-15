// CloudSynth acceptance run against the production build: `npm run build && npm run test:e2e:cloudsynth`.
// Every check measures behaviour (audio output, simulation fields, files written), not just that UI exists.
import { spawn } from "node:child_process";
import { createRequire } from "node:module";
import { mkdirSync, writeFileSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
const require = createRequire(import.meta.url);
const { chromium } = require("playwright");

const PORT = 4175, BASE = `http://localhost:${PORT}/apps/cloudsynth/`, SHOTS = new URL("../docs/screenshots/", import.meta.url).pathname;
mkdirSync(SHOTS, { recursive: true });
const ARGS = ["--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist", "--autoplay-policy=no-user-gesture-required"];
const results = [];
const check = (name, ok, detail = "") => { results.push({ name, ok: !!ok, detail: String(detail) }); console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail !== "" ? `  (${detail})` : ""}`); };
const sleep = ms => new Promise(r => setTimeout(r, ms));
const f3 = x => Number(x).toFixed(3);

const server = spawn(process.execPath, ["node_modules/vite/bin/vite.js", "preview", "--port", String(PORT), "--strictPort", "--bypass-lock"], { stdio: "pipe" });
await new Promise((res, rej) => { server.stdout.on("data", d => String(d).includes("Local") && res()); server.on("exit", rej); setTimeout(res, 8000); });
const browser = await chromium.launch({ args: ARGS });
const errors = [];
const ctx = await browser.newContext({ viewport: { width: 1280, height: 760 }, acceptDownloads: true });
const p = await ctx.newPage();
p.on("pageerror", e => errors.push(`pageerror: ${e.message}`));
p.on("console", m => { if (m.type() === "error" && !/ClashDisplay|Failed to load resource/.test(m.text())) errors.push(m.text()); });
const A = (fn, arg) => p.evaluate(fn, arg);

try {
  // ---------- boot and the living sky ----------
  await p.goto(BASE + "?fresh=1"); await sleep(3500);
  const boot = await A(() => ({ ok: !!window.__cs, steps: window.__cs?.rt()?.sim.steps, panel: document.getElementById("panel").childElementCount }));
  check("boots: app, simulation and panel", boot.ok && boot.steps > 100 && boot.panel > 3, `${boot.steps} sim steps`);
  // ---------- the guided tour opens on the first visit and every step finds its control ----------
  const tourOpen = await p.isVisible(".tour-card");
  const steps = []; let guard = 0;
  while (await p.isVisible(".tour-card") && guard++ < 30) {
    steps.push(await A(() => ({ t: document.querySelector("#tour-title").textContent, centred: document.querySelector(".tour").classList.contains("center") })));
    if (steps.length === 7) await p.screenshot({ path: SHOTS + "cloudsynth-00-tour.png" });
    await p.click(".tour-card .btn.primary"); await sleep(250);
  }
  const lost = steps.slice(1).filter(s => s.centred).map(s => s.t);
  check("tour: opens on the first visit and every step points at its control", tourOpen && steps.length >= 12 && !lost.length && !(await p.isVisible(".tour")), `${steps.length} steps${lost.length ? `; no target for: ${lost.join(", ")}` : ""}`);
  const reopened = await A(async () => { const s = localStorage.getItem("cloudsynth:toured"); document.querySelector('[data-act="help"]').click(); await new Promise(r => setTimeout(r, 200)); document.getElementById("tour-start").click(); await new Promise(r => setTimeout(r, 300)); const open = !!document.querySelector(".tour-card"); document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" })); await new Promise(r => setTimeout(r, 200)); return { s, open, closed: !document.querySelector(".tour") }; });
  check("tour: remembered once seen, reopens from Help, Esc closes it", reopened.s === "1" && reopened.open && reopened.closed, JSON.stringify(reopened));

  const px = async () => p.screenshot({ clip: { x: 0, y: 60, width: 900, height: 420 } });
  const s0 = await px(); await sleep(2500); const s1 = await px();
  check("sky evolves on its own (no input)", !s0.equals(s1));
  await p.screenshot({ path: SHOTS + "cloudsynth-01-sky.png" });

  // ---------- the first gesture starts only the ambience: no melody, no instrument voices ----------
  await p.mouse.click(450, 300); await sleep(4000);
  const instVoices = () => A(() => [...window.__cs.graph.channels.values()].reduce((s, c) => s + c.voices, 0));
  const snd = await A(async () => { const a = window.__cs, g = a.graph; let peak = 0, voices = 0; for (let k = 0; k < 20; k++) { peak = Math.max(peak, g.meter?.peak ?? 0); voices = Math.max(voices, [...g.channels.values()].reduce((s, c) => s + c.voices, 0)); await new Promise(r => setTimeout(r, 100)); } return { on: a.soundOn, playing: a.seq.transport.playing, peak, voices }; });
  check("start: the first gesture brings in the ambience only (no melody, no instrument voices)", snd.on && !snd.playing && snd.voices === 0 && snd.peak > 0.003, `ambience peak ${f3(snd.peak)}, ${snd.voices} voices, transport ${snd.playing ? "playing" : "stopped"}`);
  // ---------- Play: Solo + sky (the default) plays the selected instrument (the pad) only ----------
  await A(() => window.__cs.play()); await sleep(3500);
  const voicesBy = () => A(async () => { const a = window.__cs, by = {}; for (let k = 0; k < 30; k++) { for (const i of a.project.instruments) by[i.role] = Math.max(by[i.role] ?? 0, a.graph.channels.get(i.id)?.voices ?? 0); await new Promise(r => setTimeout(r, 100)); } return by; });
  const calm = await voicesBy();
  check("play: a fresh project is focused on the Master (Full mix) and, with the full tune off, plays only the pad over the ambience", calm.pad > 0 && !calm.arp && !calm.bass, JSON.stringify(calm));

  // ---------- the workspace: Master on the large panel, real scopes, one tile per track ----------
  const ws0 = await A(async () => {
    const a = window.__cs, el = document.getElementById("workspace"), r = el.getBoundingClientRect();
    const tiles = [...el.querySelectorAll(".ws-tile")].map(t => t.dataset.tile);
    // the master scope reads the real post-limiter output: compare with the limiter's own meter
    const b = new Float32Array(2048); let tap = 0, met = 0;
    for (let k = 0; k < 15; k++) { a.graph.masterTap.getFloatTimeDomainData(b); for (const v of b) tap = Math.max(tap, Math.abs(v)); met = Math.max(met, a.graph.meter.peak); await new Promise(r => setTimeout(r, 60)); }
    const cv = el.querySelector(".ws-mcanvas"), x = cv.getContext("2d").getImageData(0, 0, cv.width, cv.height).data; let lit = 0; for (let i = 3; i < x.length; i += 4) if (x[i] > 20) lit++;
    return { mode: a.mode, shown: getComputedStyle(el).display !== "none", focus: a.project.view.focus, aud: a.audition,
      rect: [r.left / innerWidth, r.top / innerHeight, r.right / innerWidth, r.bottom / innerHeight].map(v => +v.toFixed(2)), tiles, n: a.project.instruments.length,
      tap: +tap.toFixed(4), met: +met.toFixed(4), lit: +(lit / (x.length / 4)).toFixed(3), title: el.querySelector(".ws-master .wv-title").textContent };
  });
  check("workspace: shown outside Cinema at x 25–75%, y 13–79%, focused on the Master, one tile per track including the ambience", ws0.shown && ws0.focus === "master" && ws0.aud === "all" && ws0.rect[0] === 0.25 && ws0.rect[2] === 0.75 && ws0.rect[1] === 0.13 && ws0.rect[3] === 0.79 && ws0.tiles[0] === "ambience" && ws0.tiles.length === Math.min(6, ws0.n + 1), JSON.stringify(ws0));
  check("workspace: the Master panel draws the real post-limiter output (its tap agrees with the limiter meter)", ws0.tap > 1e-3 && Math.abs(ws0.tap - ws0.met) < Math.max(0.05, ws0.met * 0.5) && ws0.lit > 0.002 && /post-limiter/.test(ws0.title), JSON.stringify({ tap: ws0.tap, met: ws0.met, lit: ws0.lit, title: ws0.title }));
  // selecting a component tile promotes its editor and solos it; the Master takes its slot
  const padId = await A(() => window.__cs.project.instruments.find(i => i.role === "pad").id);
  await p.click(`#workspace .ws-tile[data-tile="${padId}"]`); await sleep(500);
  const ws1 = await A(() => { const a = window.__cs, el = document.getElementById("workspace"); return { focus: a.project.view.focus, ins: a.instrument, aud: a.audition, wave: document.getElementById("waveview").classList.contains("on"), tiles: [...el.querySelectorAll(".ws-tile")].map(t => t.dataset.tile), head: el.querySelector(".ws-name").textContent }; });
  check("workspace: a component tile focuses it (Solo + sky), promotes its editor and the Master takes its slot", ws1.focus === padId && ws1.ins === padId && ws1.aud === "solo" && ws1.wave && ws1.tiles.includes("master") && !ws1.tiles.includes(padId), JSON.stringify(ws1));
  await p.click(".transport .tune"); await sleep(2500);
  const fullSolo = await voicesBy();
  await p.keyboard.press("2"); await sleep(600);
  await p.click('.audition button:has-text("Full mix")'); await sleep(3500);
  const full = await voicesBy();
  const fullOn = await A(() => ({ full: window.__cs.project.music.full, label: document.querySelector(".transport .tune").textContent, aud: window.__cs.project.view.audition }));
  check("Full mix: with the full tune on, bass and arpeggio join the pad (solo kept them out)", fullOn.full && fullOn.aud === "all" && !fullSolo.bass && !fullSolo.arp && full.pad > 0 && full.bass > 0 && full.arp > 0, `solo ${JSON.stringify(fullSolo)}, together ${JSON.stringify(full)}`);
  // Master tile restores the full enabled mix; editor gestures never reach the sky
  await p.click('#workspace .ws-tile[data-tile="master"]'); await sleep(400);
  const ws2 = await A(() => ({ focus: window.__cs.project.view.focus, aud: window.__cs.audition }));
  check("workspace: the Master tile brings back the master panel and the full mix", ws2.focus === "master" && ws2.aud === "all", JSON.stringify(ws2));
  // drag by the header, resize by the corner, collapse, reset: all persisted in the project
  const hb = await (await p.$("#workspace .ws-name")).boundingBox();
  await p.mouse.move(hb.x + 10, hb.y + hb.height / 2); await p.mouse.down(); await p.mouse.move(hb.x - 118, hb.y + hb.height / 2 + 38, { steps: 6 }); await p.mouse.up(); await sleep(200);
  const gb = await (await p.$("#workspace .ws-resize")).boundingBox();
  await p.mouse.move(gb.x + 8, gb.y + 8); await p.mouse.down(); await p.mouse.move(gb.x + 8 + 64, gb.y + 8 + 40, { steps: 6 }); await p.mouse.up(); await sleep(200);
  const lay1 = await A(() => ({ ...window.__cs.project.view.workspace }));
  await p.click('#workspace [data-ws="collapse"]'); await sleep(250);
  const col = await A(() => ({ collapsed: document.getElementById("workspace").classList.contains("collapsed"), tiles: getComputedStyle(document.querySelector("#workspace .ws-lower")).display }));
  await p.click('#workspace [data-ws="collapse"]'); await p.click('#workspace [data-ws="reset"]'); await sleep(250);
  const lay2 = await A(() => ({ ...window.__cs.project.view.workspace }));
  check("workspace: drag moves it, the corner resizes it, it collapses to its header and Reset restores the default (persisted in the project)",
    lay1.x < 0.2 && lay1.y > 0.16 && lay1.w > 0.53 && lay1.h > 0.68 && col.collapsed && col.tiles === "none" && lay2.x === 0.25 && lay2.w === 0.5,
    JSON.stringify({ lay1: [lay1.x, lay1.y, lay1.w, lay1.h].map(v => +v.toFixed(3)), col, lay2: [lay2.x, lay2.w] }));
  // Cinema bypasses the workspace entirely and the previous state comes back on exit
  await p.click(`#workspace .ws-tile[data-tile="${padId}"]`); await sleep(300);
  await p.keyboard.press("6"); await sleep(500);
  const cin = await A(() => ({ shown: getComputedStyle(document.getElementById("workspace")).display !== "none", wave: getComputedStyle(document.getElementById("waveview")).display !== "none" && document.getElementById("waveview").offsetParent !== null }));
  await p.keyboard.press("1"); await sleep(500);
  const back = await A(() => ({ shown: getComputedStyle(document.getElementById("workspace")).display !== "none", focus: window.__cs.project.view.focus }));
  check("workspace: hidden in Cinema, restored with the same focus afterwards", !cin.shown && !cin.wave && back.shown && back.focus === padId, JSON.stringify({ cin, back }));

  let maxPeak = 0; for (let i = 0; i < 20; i++) { maxPeak = Math.max(maxPeak, await A(() => window.__cs.graph.meter?.peak ?? 0)); await sleep(150); }
  check("master limiter keeps the output below full scale", maxPeak < 0.95 && maxPeak > 0.01, `max peak ${f3(maxPeak)} (ceiling −0.8 dBFS = 0.912)`);

  // ---------- environment -> sound: cloud over the sun closes the filter ----------
  // force the cloud-over-sun reading through the engine's own hook (it runs after every field readback)
  const cutoffAt = async rho => A(async rho => {
    const a = window.__cs, ins = a.project.instruments[0]; const sent = [];
    a.skies.onEnv = rt => { rt.env.cloudDensity = rho; };
    const orig = a.graph.params.bind(a.graph); a.graph.params = (id, pp, w) => { if (id === ins.id) sent.push(pp.cutoff); return orig(id, pp, w); };
    await new Promise(r => setTimeout(r, 2500));
    a.skies.onEnv = null; a.graph.params = orig;
    return sent[sent.length - 1];
  }, rho);
  const clear = await cutoffAt(0), overcast = await cutoffAt(0.9);
  check("sky → sound: cloud over the sun lowers the filter cutoff sent to the synth", clear / overcast > 4, `${Math.round(clear)} Hz clear → ${Math.round(overcast)} Hz overcast`);

  const names = ["sine", "triangle", "square", "saw", "supersaw", "wavetable"];
  const topAt = async t => A(async ([t, names]) => {
    const a = window.__cs, ins = a.project.instruments[0]; let w = null;
    a.store.update("t", p => { p.skies[0].timeOfDay = t; p.skies[0].daySpeed = 0; }, false);
    const orig = a.graph.params.bind(a.graph); a.graph.params = (id, pp, wh) => { if (id === ins.id && pp.weights) w = Array.from(pp.weights); return orig(id, pp, wh); };
    await new Promise(r => setTimeout(r, 600)); a.graph.params = orig;
    return w ? names[w.indexOf(Math.max(...w))] : "none";
  }, [t, names]);
  const morph = { dawn: await topAt(0.27), noon: await topAt(0.5), dusk: await topAt(0.75), night: await topAt(0.02) };
  check("time of day morphs the waveform (dawn triangle, day square, evening sine, night saw/supersaw)", morph.dawn === "triangle" && morph.noon === "square" && morph.dusk === "sine" && /saw/.test(morph.night), JSON.stringify(morph));
  await A(() => window.__cs.store.update("t", p => { p.skies[0].timeOfDay = 0.71; }, false));

  // ---------- sound -> environment: notes push pressure waves through the clouds ----------
  const pressure = async (influence) => A(async inf => {
    const a = window.__cs, rt = a.rt();
    a.store.update("inf", p => { p.mod.influence.sound2env = inf; }, false);
    a.stop(); await new Promise(r => setTimeout(r, 2500));
    for (let k = 0; k < 12; k++) { a.noteOn(48 + k * 3, 1, a.project.instruments[2].id, `t${k}`); await new Promise(r => setTimeout(r, 90)); a.noteOff(48 + k * 3, a.project.instruments[2].id, `t${k}`); }
    let mx = 0; for (let i = 0; i < 10; i++) { await new Promise(r => setTimeout(r, 120)); const V = rt.sim.readback.V; let s = 0; for (let j = 3; j < V.length; j += 4) s += V[j]; mx = Math.max(mx, Math.sqrt(s / (V.length / 4))); }
    return mx;
  }, influence);
  const pOff = await pressure(0), pOn = await pressure(0.9);
  check("sound → sky: notes create real pressure waves in the simulated field", pOn > 3 * pOff + 0.02, `rms p ${f3(pOff)} with sound→sky off, ${f3(pOn)} on`);
  await A(() => { const a = window.__cs; a.store.update("inf", p => { p.mod.influence.sound2env = 0.7; }, false); a.play(); });

  // ---------- sculpting writes into the fields ----------
  // middle-layer cloud mass with the wind and sound -> sky paused, so the only change is the brush;
  // each stroke is compared with the same sky left alone for the same time (control)
  const calmSky = await A(() => { const a = window.__cs, w = a.sky.weather, keep = { wind: w.wind, turbulence: w.turbulence, inf: a.project.mod.influence.sound2env }; a.store.update("t", p => { const W = p.skies[0].weather; W.wind = 0; W.turbulence = 0; p.mod.influence.sound2env = 0; }, false); return keep; });
  await sleep(1500);
  const mass = () => A(() => { const D = window.__cs.rt().sim.readback.D; let s = 0; for (let i = 0; i < D.length; i += 4) s += D[i + 1]; return s / (D.length / 4); });
  const stroke = async () => { await p.mouse.move(300, 260); await p.mouse.down(); for (let k = 0; k < 30; k++) { await p.mouse.move(300 + k * 15, 260 + Math.sin(k / 3) * 30); await sleep(60); } await p.mouse.up(); await sleep(800); };
  const idle = async () => { const t0 = Date.now(); await sleep(30 * 60 + 800 + 30 * 25); return Date.now() - t0; };
  // erase a strip first, then paint back into it (paint adds in proportion to the room left, 1.2 - density)
  await A(() => { window.__cs.tool = "erase"; });
  const e0 = await mass(); await idle(); const e1 = await mass();
  await stroke(); const d2 = await mass();
  check("sculpt: erasing removes cloud from the middle layer (vs the same sky left alone)", d2 - e1 < (e1 - e0) - 0.02, `left alone ${f3(e1 - e0)}, erased ${f3(d2 - e1)}`);
  await A(() => { window.__cs.tool = "paint"; });
  const c0 = await mass(); await idle(); const c1 = await mass();
  await stroke(); const d1 = await mass();
  check("sculpt: painting adds it back (vs left alone)", d1 - c1 > (c1 - c0) + 0.02, `left alone ${f3(c1 - c0)}, painted ${f3(d1 - c1)}`);
  await A(() => { window.__cs.tool = "paint"; });

  // the eraser also deletes the objects it touches: a placed cloud and a star
  const objs = () => A(() => { const s = window.__cs.sky; return { clouds: s.clouds.length, stars: s.stars.length, ids: s.clouds.map(c => c.id) }; });
  await A(() => { window.__cs.tool = "cloud"; }); await p.mouse.click(700, 210); await sleep(200);
  const placed = await A(() => window.__cs.selected);
  await A(() => { window.__cs.tool = "star"; }); await p.mouse.click(560, 150); await sleep(200);
  const o0 = await objs();
  await p.click('#tools [data-tool="erase"]');
  await p.mouse.move(690, 205); await p.mouse.down(); await p.mouse.move(710, 215, { steps: 4 }); await p.mouse.up();
  await p.mouse.click(560, 150); await sleep(300);
  const o1 = await objs();
  check("eraser: deletes the cloud and the star it touches", !!placed && o0.ids.includes(placed) && !o1.ids.includes(placed) && o1.stars === o0.stars - 1, `clouds ${o0.clouds} → ${o1.clouds} (placed one removed: ${!o1.ids.includes(placed)}), stars ${o0.stars} → ${o1.stars}`);

  // ---------- painted clouds persist: moisture-dependent persistence, and Lock clouds ----------
  // each trial on a fresh sky in its own tab (dry, still air), the added cloud measured against the sky's own trend
  const persistTrial = async (pers, lock) => {
    const q = await ctx.newPage(); await q.goto(BASE + "?fresh=1&notour=1"); await sleep(3000);
    const B = (fn, arg) => q.evaluate(fn, arg);
    await B(([pers, lock]) => { const a = window.__cs; a.store.update("t", p => { const s = p.skies[0], W = s.weather; W.wind = 0; W.turbulence = 0; W.humidity = 0.15; p.mod.influence.sound2env = 0; s.physics.persistence = pers; s.lockClouds = lock; }, false); a.tool = "paint"; }, [pers, lock]);
    const M = () => B(() => { const D = window.__cs.rt().sim.readback.D; let s = 0; for (let i = 1; i < D.length; i += 4) s += D[i]; return [s / (D.length / 4), performance.now() / 1000]; });
    await sleep(1000); const a0 = await M(); await sleep(4000); const b0 = await M(); const slope = (b0[0] - a0[0]) / (b0[1] - a0[1]);
    await q.mouse.move(300, 260); await q.mouse.down(); for (let k = 0; k < 30; k++) { await q.mouse.move(300 + k * 15, 260 + Math.sin(k / 3) * 30); await sleep(60); } await q.mouse.up(); await sleep(800);
    const c1 = await M(); await sleep(8000); const c2 = await M();
    await q.close();
    const base = t => b0[0] + slope * (t - b0[1]);
    return { kept: (c2[0] - base(c2[1])) / (c1[0] - base(c1[1])), total: c2[0] / c1[0] };
  };
  const tLow = await persistTrial(0, false), tHigh = await persistTrial(1, false), tLock = await persistTrial(0.75, true);
  check("clouds persist: in dry air, painted cloud lasts longer with high persistence; locked cloud never dissolves", tHigh.kept > tLow.kept + 0.08 && tLock.total > 0.95, `painted cloud kept after 8 s: persistence 0 ${f3(tLow.kept)}, persistence 1 ${f3(tHigh.kept)}; locked sky total ${f3(tLock.total)}`);

  // ---------- storm cells: manual, auto, timed and beat modes all strike (bolt and sound) ----------
  const cells = await A(async () => {
    const a = window.__cs, rt = a.rt(), mk = (x, mode, o) => ({ id: `t-${mode}`, x, y: 0.3, rx: 0.08, ry: 0.06, mode, intensity: 0.7, rate: 30, accumulation: 1, thunderDelay: 0.4, discharge: "branched", every: 1, offset: 0, chance: 1, cues: [], enabled: true, ...o });
    a.store.update("t", p => { p.skies[0].lightning = [mk(0.15, "manual"), mk(0.38, "auto", { rate: 60 }), mk(0.62, "timed", { rate: 40 }), mk(0.85, "beat", { every: 1 })]; }, false);
    const bolts = {}, orig = rt.world.strike.bind(rt.world); rt.world.strike = (x, y, d, o = {}) => { if (o.region) bolts[o.region] = (bolts[o.region] ?? 0) + 1; return orig(x, y, d, o); };
    let cracks = 0; const send = a.graph.send.bind(a.graph); a.graph.send = (id, ev) => { if (id === "weather") cracks += ev.filter(e => e.t === "crack").length; return send(id, ev); };
    a.regionStrike(a.project.skies[0].id, a.project.skies[0].lightning[0]);
    await new Promise(r => setTimeout(r, 9000));
    rt.world.strike = orig; a.graph.send = send;
    const by = Object.fromEntries(["manual", "auto", "timed", "beat"].map(m => [m, bolts[`t-${m}`] ?? 0]));
    return { ...by, cracks, playing: a.seq.transport.playing };
  });
  check("storm cells: manual, auto, timed and beat modes each strike, with sound", cells.manual === 1 && cells.auto >= 1 && cells.timed >= 2 && cells.beat >= 4 && cells.cracks >= cells.manual + cells.auto + cells.timed + cells.beat - 2, JSON.stringify(cells));
  // rapid strikes stay clear: no pile-up into the master limiter
  const rapid = await A(async () => {
    const a = window.__cs, r = a.project.skies[0].lightning[0]; let red = 0, peak = 0;
    for (let k = 0; k < 24; k++) { a.regionStrike(a.project.skies[0].id, r); for (let j = 0; j < 2; j++) { await new Promise(res => setTimeout(res, 100)); red = Math.min(red, a.graph.meter.reduction); peak = Math.max(peak, a.graph.meter.peak); } }
    a.store.update("t", p => { p.skies[0].lightning = []; }, false);
    return { red, peak };
  });
  check("lightning: 24 strikes at 5 per second stay distinct (the limiter is not squashing them)", rapid.red > -6 && rapid.peak < 0.95, `max gain reduction ${rapid.red.toFixed(1)} dB, peak ${f3(rapid.peak)}`);

  // ---------- day length: 5 minutes per day (and paused) ----------
  const day = await A(async () => {
    const a = window.__cs; a.store.update("t", p => { p.skies[0].daySpeed = 1 / 5; }, false);
    const S = () => a.project.skies[0], t0 = S().timeOfDay, n0 = a.rt().sim.steps, w0 = performance.now(); await new Promise(r => setTimeout(r, 6000));
    const simSec = (a.rt().sim.steps - n0) / 30, rate = ((S().timeOfDay - t0 + 1) % 1) / simSec;
    a.store.update("t", p => { p.skies[0].daySpeed = 0; }, false); const p0 = S().timeOfDay; await new Promise(r => setTimeout(r, 2000)); const paused = S().timeOfDay - p0;
    const realtime = simSec / ((performance.now() - w0) / 1000);
    return { minutesPerDay: 1 / rate / 60, paused, realtime: +realtime.toFixed(2) };
  });
  check("day cycle: a 5-minute day takes about 5 minutes, and it can be paused", Math.abs(day.minutesPerDay - 5) < 1.2 && Math.abs(day.paused) < 1e-4, `${day.minutesPerDay.toFixed(2)} min per simulated day (simulation at ${day.realtime}× real time here), paused drift ${day.paused}`);
  await A(() => { window.__cs.tool = "paint"; });

  await A(k => { const a = window.__cs; a.store.update("t", p => { const W = p.skies[0].weather; W.wind = k.wind; W.turbulence = k.turbulence; p.mod.influence.sound2env = k.inf; }, false); }, calmSky);

  // compose: place stars, erase one, clear the rest, undo brings them back
  await p.keyboard.press("2"); await sleep(600);
  // the waveform layer covers the middle of the sky in Compose: its Hide button gives the sky back
  const hid = await A(async () => { const on = document.getElementById("waveview").classList.contains("on"); document.querySelector('#waveview [data-wv="hide"]').click(); await new Promise(r => setTimeout(r, 200)); return { on, off: !document.getElementById("waveview").classList.contains("on") }; });
  check("waveform layer: shown over the sky in Compose and hideable", hid.on && hid.off, JSON.stringify(hid));
  for (const [x, y] of [[520, 180], [600, 140], [680, 200]]) { await p.mouse.click(x, y); await sleep(120); }
  const st0 = (await objs()).stars;
  await p.click('#tools [data-tool="erase"]'); await p.mouse.click(600, 140); await sleep(200);
  const st1 = (await objs()).stars;
  await p.click('#tools [aria-label="Clear all stars"]'); await sleep(200);
  const st2 = (await objs()).stars;
  await p.keyboard.press("Control+z"); await sleep(200);
  const st3 = (await objs()).stars;
  check("compose: stars can be erased one by one and cleared, undo restores them", st1 === st0 - 1 && st2 === 0 && st3 === st1, `${st0} → ${st1} → ${st2} → undo ${st3}`);
  await A(() => { window.__cs.composeTool = "star"; window.__cs.store.update("clear", p => { p.skies[0].stars = []; }, false); });
  await p.keyboard.press("1"); await sleep(400);

  // ---------- undo / redo on the shared project ----------
  await A(() => window.__cs.store.update("Wind", p => { p.skies[0].weather.wind = 0.9; }));
  await p.keyboard.press("Control+z");
  const w1 = await A(() => window.__cs.project.skies[0].weather.wind);
  await p.keyboard.press("Control+Shift+z");
  const w2 = await A(() => window.__cs.project.skies[0].weather.wind);
  check("undo and redo", w1 !== 0.9 && w2 === 0.9, `${w1} → ${w2}`);

  // ---------- every mode opens, Simple and Advanced share state ----------
  const modes = [];
  for (const [k, m] of [["2", "compose"], ["3", "perform"], ["4", "visualize"], ["5", "lab"], ["6", "cinema"], ["1", "sculpt"]]) {
    await p.keyboard.press(k); await sleep(700);
    modes.push(await A(() => document.body.dataset.mode) === m);
    if (m === "compose" || m === "lab") await p.screenshot({ path: SHOTS + `cloudsynth-02-${m}.png` });
  }
  check("all six modes open", modes.every(Boolean));
  await p.click("#level"); const adv = await A(() => document.body.dataset.level); await p.click("#level");
  check("Simple / Advanced toggle", adv === "advanced" && await A(() => document.body.dataset.level) === "simple");

  // ---------- perform: computer keyboard plays notes ----------
  await p.keyboard.press("3"); await sleep(300);
  const v0 = await A(() => window.__cs.held?.size ?? 0);
  await p.keyboard.down("KeyA"); await p.keyboard.down("KeyD"); await sleep(200);
  const v1 = await A(() => window.__cs.held.size);
  await p.keyboard.up("KeyA"); await p.keyboard.up("KeyD"); await sleep(100);
  check("perform: the computer keyboard plays notes", v1 >= v0 + 2 && await A(() => window.__cs.held.size) === v0, `${v1 - v0} held`);
  await p.screenshot({ path: SHOTS + "cloudsynth-03-perform.png" });

  // ---------- compose: freeze generated music into editable clips, then MIDI ----------
  await sleep(9000); // let ~3 bars play
  const frozen = await A(() => { const a = window.__cs; a.store.update("loop", p => { p.music.tempo = 76; }); return a.freeze(2); });
  const clips = await A(() => window.__cs.project.clips.map(c => c.notes.length));
  check("freeze: generated music becomes editable clips", frozen > 0 && clips.some(n => n > 0), `${frozen} instruments, notes ${clips.join(",")}`);
  await p.keyboard.press("2"); await sleep(800);
  const roll = await p.$("canvas.roll");
  if (roll) {
    await roll.scrollIntoViewIfNeeded(); await sleep(200);
    const n0 = await A(() => window.__cs.project.clips.reduce((s, c) => s + c.notes.length, 0));
    const box = await roll.boundingBox(); await p.mouse.click(box.x + box.width * 0.93, box.y + box.height * 0.2); await sleep(300);
    const n1 = await A(() => window.__cs.project.clips.reduce((s, c) => s + c.notes.length, 0));
    check("piano roll: clicking adds a note", n1 === n0 + 1, `${n0} → ${n1}`);
    await p.click('.chips button:has-text("Eraser")'); await sleep(150);
    await roll.scrollIntoViewIfNeeded(); const box2 = await roll.boundingBox();
    await p.mouse.click(box2.x + box2.width * 0.93, box2.y + box2.height * 0.2); await sleep(300);
    const n2 = await A(() => window.__cs.project.clips.reduce((s, c) => s + c.notes.length, 0));
    check("piano roll: the eraser removes a note (works without right-click)", n2 === n0, `${n1} → ${n2}`);
    await p.click('.chips button:has-text("Draw")');
  } else check("piano roll: clicking adds a note", false, "no roll");
  // one instrument at a time: the Notes tabs pick the instrument, the piano roll follows, "+ New part" opens its own part
  const ed1 = await A(async () => {
    const a = window.__cs, bass = a.project.instruments.find(i => i.role === "bass");
    document.querySelector(`.ins-tabs [data-ins="${bass.id}"]`).click(); await new Promise(r => setTimeout(r, 300));
    const before = a.project.clips.filter(c => c.instrumentId === bass.id).length;
    document.querySelector(".clip-chips button.add").click(); await new Promise(r => setTimeout(r, 300));
    const after = a.project.clips.filter(c => c.instrumentId === bass.id).length;
    const heading = document.querySelector(".roll-wrap")?.previousElementSibling?.textContent ?? "";
    return { before, after, heading, selected: a.instrument === bass.id && a.project.view.instrument === bass.id, source: a.project.instruments.find(i => i.id === bass.id).source, name: bass.name, dropdown: !!document.querySelector('#panel select[aria-label="Instrument"]') };
  });
  check("notes: a tab selects the instrument, the piano roll follows it and opens its own part (no Instruments dropdown)", ed1.after === ed1.before + 1 && ed1.heading.includes(ed1.name) && ed1.selected && ed1.source !== "generative" && !ed1.dropdown, JSON.stringify(ed1));
  // the piano roll can take over the workspace's large panel; the tiles stay, Back returns the sound editor
  await p.click('#panel button:has-text("Open in workspace")'); await sleep(500);
  const rollWs = await A(() => ({ inWs: !!document.querySelector("#workspace .ws-roll canvas.roll"), shown: getComputedStyle(document.querySelector("#workspace .ws-roll")).display !== "none", tiles: document.querySelectorAll("#workspace .ws-tile").length, wave: document.getElementById("waveview").classList.contains("on"), pane: window.__cs.project.view.workspace.pane }));
  const wrb = await (await p.$("#workspace .ws-roll canvas.roll")).boundingBox(); const nb0 = await A(() => window.__cs.project.clips.reduce((s, c) => s + c.notes.length, 0));
  await p.mouse.click(wrb.x + wrb.width * 0.55, wrb.y + wrb.height * 0.4); await sleep(250);
  const nb1 = await A(() => window.__cs.project.clips.reduce((s, c) => s + c.notes.length, 0));
  await p.click('#workspace [data-ws="roll-back"]'); await sleep(500);
  const rollBack = await A(() => ({ inPanel: !!document.querySelector("#panel canvas.roll"), inWs: !!document.querySelector("#workspace .ws-roll canvas.roll"), wave: document.getElementById("waveview").classList.contains("on"), pane: window.__cs.project.view.workspace.pane }));
  check("piano roll in the workspace: replaces only the large panel (tiles stay), takes notes, and Back restores the sound editor", rollWs.inWs && rollWs.shown && rollWs.tiles > 1 && !rollWs.wave && rollWs.pane === "roll" && nb1 === nb0 + 1 && rollBack.inPanel && !rollBack.inWs && rollBack.wave && rollBack.pane === "signal", JSON.stringify({ rollWs, nb0, nb1, rollBack }));

  // ---------- Solo + sky follows the Notes selection; the ambience never restarts ----------
  await p.click('.audition button:has-text("Solo + sky")'); await sleep(1500);
  // what is heard per instrument (after the audition gate: taps.heard), not voice counts or the pre-audition scope
  const heardBy = await A(async () => { const a = window.__cs, by = {}, b = new Float32Array(2048); for (let k = 0; k < 40; k++) { for (const i of a.project.instruments) { const t = a.graph.taps(i.id); if (!t) continue; t.heard.getFloatTimeDomainData(b); let m = 0; for (const v of b) m = Math.max(m, Math.abs(v)); by[i.role] = Math.max(by[i.role] ?? 0, m); } await new Promise(r => setTimeout(r, 100)); } return by; });
  check("Solo + sky: selecting an instrument in Notes solos it with the ambience", heardBy.bass > 1e-3 && heardBy.pad < 1e-4 && heardBy.arp < 1e-4, JSON.stringify(Object.fromEntries(Object.entries(heardBy).map(([k, v]) => [k, +v.toExponential(1)]))));
  const amb = await A(async () => {
    const a = window.__cs, g = a.graph, an = g.ctx.createAnalyser(); an.fftSize = 8192; g.buses.ambience.connect(an);
    const ids = { ctx: a.ctx, weather: g.weather, ch: [...g.channels.values()].map(c => c.node) }, buf = new Float32Array(8192);
    const tabs = [...document.querySelectorAll(".ins-tabs [data-ins]")].map(b => b.dataset.ins);
    const run = async sw => { const rms = []; for (let k = 0; k < 60; k++) { if (sw && k % 6 === 0) document.querySelector(`.ins-tabs [data-ins="${tabs[(k / 6) % tabs.length]}"]`)?.click(); an.getFloatTimeDomainData(buf); let s = 0; for (const v of buf) s += v * v; rms.push(Math.sqrt(s / buf.length)); await new Promise(r => setTimeout(r, 50)); } rms.sort((x, y) => x - y); return { min: rms[0], med: rms[30] }; };
    await new Promise(r => setTimeout(r, 400)); // let the analyser fill before the first reading
    const control = await run(false), switching = await run(true);
    g.buses.ambience.disconnect(an);
    const same = ids.ctx === a.ctx && ids.weather === g.weather && [...g.channels.values()].every(c => ids.ch.includes(c.node));
    return { control, switching, same };
  });
  check("ambience: continuous while switching instruments 10 times (same audio graph, no dropouts vs. not switching)", amb.same && amb.switching.med > 1e-4 && amb.switching.min > amb.control.min * 0.5 && amb.switching.med > amb.control.med * 0.6, `ambience rms min/median: not switching ${amb.control.min.toExponential(2)}/${amb.control.med.toExponential(2)}, switching ${amb.switching.min.toExponential(2)}/${amb.switching.med.toExponential(2)}, graph kept ${amb.same}`);

  // ---------- waveform editor over the sky: drawing changes the sound the engine plays ----------
  const wvSpec = () => A(async () => {
    const a = window.__cs, t = a.graph.taps(a.instrument).out, b = new Float32Array(t.frequencyBinCount), acc = new Float32Array(256); let n = 0;
    for (let k = 0; k < 30; k++) { await new Promise(r => setTimeout(r, 70)); if (!(a.graph.channels.get(a.instrument)?.voices)) continue; t.getFloatFrequencyData(b); for (let i = 0; i < 256; i++) acc[i] += 10 ** (b[i] / 20); n++; }
    return { n, spec: [...acc].map(v => v / Math.max(1, n)), sig: a.graph.channels.get(a.instrument)?.tableSig };
  });
  await A(() => { const a = window.__cs; a.selectInstrument(a.project.instruments.find(i => i.role === "pad").id); a.store.update("t", p => { p.view.overlay.show = true; p.view.overlay.view = "osc"; }, false); a.emit("overlay"); });
  await sleep(1500);
  const sp0 = await wvSpec();
  await p.click('[data-wv="view-osc"]'); await p.click('[data-wv="tool-draw"]');
  const cv = await (await p.$(".wv-canvas")).boundingBox();
  await p.mouse.move(cv.x + 20, cv.y + cv.height * 0.2); await p.mouse.down();
  for (let k = 0; k <= 24; k++) { const u = k / 24, x = cv.x + 18 + u * (cv.width - 36) / 2; await p.mouse.move(x, cv.y + (u < 0.5 ? cv.height * 0.15 : cv.height * 0.85)); }
  await p.mouse.up(); await sleep(1500);
  const sp1 = await wvSpec();
  const cos = (x, y) => { let s = 0, a = 0, b = 0; for (let i = 0; i < x.length; i++) { s += x[i] * y[i]; a += x[i] * x[i]; b += y[i] * y[i]; } return s / Math.sqrt(a * b + 1e-30); };
  const wvState = await A(() => { const s = window.__cs.ins().synth; return { table: s.wavetable.table, len: s.wavetable.custom.length, follow: s.morph.follow }; });
  const sim = cos(sp0.spec, sp1.spec);
  check("waveform editor: a drawn cycle reaches the engine and changes the instrument's spectrum", wvState.table === "custom" && wvState.len > 0 && sp1.sig !== sp0.sig && sp0.n > 3 && sp1.n > 3 && sim < 0.97, `${JSON.stringify(wvState)}, spectrum similarity before/after ${sim.toFixed(3)}`);
  const undo = await A(() => { const a = window.__cs; const before = a.ins().synth.wavetable.table; a.store.undo(); const after = a.ins().synth.wavetable.custom.length; a.store.redo(); return { before, afterUndoLen: after, redo: a.ins().synth.wavetable.table }; });
  check("waveform editor: undo and redo", undo.redo === "custom", JSON.stringify(undo));
  await p.screenshot({ path: SHOTS + "cloudsynth-07-waveform.png" });
  // a sample upload becomes this instrument's sound, with trim, loop and slices
  const smpPath = join(tmpdir(), "cs-test-sample.wav");
  { const fs = 44100, n = fs, buf = Buffer.alloc(44 + n * 2); buf.write("RIFF", 0); buf.writeUInt32LE(36 + n * 2, 4); buf.write("WAVEfmt ", 8); buf.writeUInt32LE(16, 16); buf.writeUInt16LE(1, 20); buf.writeUInt16LE(1, 22); buf.writeUInt32LE(fs, 24); buf.writeUInt32LE(fs * 2, 28); buf.writeUInt16LE(2, 32); buf.writeUInt16LE(16, 34); buf.write("data", 36); buf.writeUInt32LE(n * 2, 40);
    for (let i = 0; i < n; i++) buf.writeInt16LE(Math.round(12000 * Math.sin(2 * Math.PI * 261.6 * i / fs) * Math.exp(-i / fs * 2)), 44 + i * 2); writeFileSync(smpPath, buf); }
  await p.click('[data-wv="view-sample"]'); await sleep(200);
  const sfc = p.waitForEvent("filechooser"); await p.click('[data-wv="upload"]'); await (await sfc).setFiles(smpPath); await sleep(2500);
  await p.click('[data-wv="mode-sliced"]'); await sleep(200); await p.selectOption('.wv-sel[aria-label="Slices"]', "8");
  const cvs = await (await p.$(".wv-canvas")).boundingBox(); await p.mouse.move(cvs.x + 2, cvs.y + cvs.height / 2); await p.mouse.down(); await p.mouse.move(cvs.x + cvs.width * 0.2, cvs.y + cvs.height / 2, { steps: 4 }); await p.mouse.up();
  const smp = await A(() => { const a = window.__cs, s = a.ins().synth.sample; return { asset: !!s.assetId, mode: s.mode, slices: s.slices, start: +s.start.toFixed(2), view: a.project.view.overlay.view }; });
  check("samples: an uploaded file becomes the instrument's sample and can be trimmed and sliced", smp.asset && smp.mode === "sliced" && smp.slices === 8 && smp.start > 0.1 && smp.view === "sample", JSON.stringify(smp));
  // modes, undo, the edited WAV and cycle extraction (all on the original asset, which never changes)
  await p.click('[data-wv="mode-oneshot"]'); await sleep(150); await p.click('[data-wv="reverse"]'); await sleep(150);
  const sm2 = await A(() => { const s = window.__cs.ins().synth.sample; return { mode: s.mode, reverse: s.reverse }; });
  await p.keyboard.press("Control+z"); await sleep(150);
  const sm3 = await A(() => window.__cs.ins().synth.sample.reverse);
  const dl = p.waitForEvent("download"); await p.click('[data-wv="export-sample"]'); const d = await dl; const edPath = await d.path();
  const wav = readFileSync(edPath), wavSr = wav.readUInt32LE(24), wavCh = wav.readUInt16LE(22);
  await A(() => window.__cs.store.update("t", p => { const s = p.instruments.find(i => i.id === window.__cs.instrument).synth.sample; s.start = 0; s.end = 1; }));
  await p.click('[data-wv="extract"]'); await sleep(400);
  const ex = await A(() => { const s = window.__cs.ins().synth; return { table: s.wavetable.table, len: s.wavetable.custom.length, view: window.__cs.project.view.overlay.view, asset: !!s.sample.assetId }; });
  check("samples: modes and reverse are undoable edits; Export WAV writes the edited region; Extract cycle makes a wavetable and keeps the sample",
    sm2.mode === "oneshot" && sm2.reverse && sm3 === false && d.suggestedFilename().endsWith("(edited).wav") && wav.toString("ascii", 0, 4) === "RIFF" && (wavSr === 48000 || wavSr === 44100) && wavCh === 1 && wav.length > 44 + 3 * 1000 && ex.table === "custom" && ex.len === 256 && ex.view === "osc" && ex.asset,
    JSON.stringify({ sm2, sm3, file: d.suggestedFilename(), bytes: wav.length, wavSr, wavCh, ex }));
  await A(() => window.__cs.store.update("t", p => { p.view.overlay.view = "osc"; }, false));

  // ---------- piano roll: scale snapping is independent of timing quantize ----------
  const snapT = await A(async () => {
    const a = window.__cs, pad = a.project.instruments.find(i => i.role === "pad");
    a.selectInstrument(pad.id); await new Promise(r => setTimeout(r, 300));
    if (!a.project.clips.some(c => c.instrumentId === pad.id)) { document.querySelector(".clip-chips button.add").click(); await new Promise(r => setTimeout(r, 300)); }
    a.store.update("t", p => { Object.assign(p.music.snap, { follow: false, root: 0, scale: "major", enforce: true, quantize: 0 }); }, false); a.emit("project"); await new Promise(r => setTimeout(r, 300));
    return pad.id;
  });
  const roll2 = await p.$("canvas.roll"); await roll2.scrollIntoViewIfNeeded(); await sleep(200);
  const notesOf = () => A(id => window.__cs.project.clips.filter(c => c.instrumentId === id).flatMap(c => c.notes.map(n => ({ id: n.id, pitch: n.pitch, start: n.start }))), snapT);
  const before2 = await notesOf(); const rb = await roll2.boundingBox();
  for (let k = 0; k < 6; k++) { await p.mouse.click(rb.x + rb.width * (0.33 + k * 0.071), rb.y + rb.height * (0.2 + k * 0.047)); await sleep(150); }
  const added = (await notesOf()).filter(n => !before2.some(b => b.id === n.id));
  const inMajor = added.every(n => [0, 2, 4, 5, 7, 9, 11].includes(n.pitch % 12)), offGrid = added.some(n => Math.abs(n.start * 4 - Math.round(n.start * 4)) > 0.01);
  check("piano roll: pitch snaps to the scale while timing stays free (snap and quantize are separate)", added.length >= 4 && inMajor && offGrid, `${added.length} notes, pitches ${added.map(n => n.pitch).join(",")}, starts ${added.map(n => n.start.toFixed(2)).join(",")}`);
  const conf = await A(async id => { const a = window.__cs; a.store.update("t", p => { p.clips.find(c => c.instrumentId === id).notes.push({ id: "oos", pitch: 61, start: 0, dur: 1, vel: 0.8 }); p.music.snap.scale = "minor"; }, false); a.emit("project"); await new Promise(r => setTimeout(r, 300));
    const untouched = a.project.clips.find(c => c.instrumentId === id).notes.find(n => n.id === "oos").pitch;
    [...document.querySelectorAll("#panel button")].find(b => b.textContent.startsWith("Conform to scale")).click(); await new Promise(r => setTimeout(r, 200));
    return { untouched, after: a.project.clips.find(c => c.instrumentId === id).notes.find(n => n.id === "oos").pitch }; }, snapT);
  check("piano roll: changing the scale never moves notes; Conform to scale does", conf.untouched === 61 && conf.after !== 61, JSON.stringify(conf));
  // ---------- arrangement: duplicate, repeat and combine parts ----------
  const comb = await A(async id => {
    const a = window.__cs, n0 = a.project.clips.filter(c => c.instrumentId === id).reduce((s, c) => s + c.notes.length, 0);
    const click = t => [...document.querySelectorAll("#panel .arrange-ops button")].find(b => b.textContent.startsWith(t)).click();
    click("Duplicate part"); await new Promise(r => setTimeout(r, 300));
    const parts = a.project.clips.filter(c => c.instrumentId === id).length;
    click("Combine parts"); await new Promise(r => setTimeout(r, 300));
    const mine = a.project.clips.filter(c => c.instrumentId === id);
    return { n0, partsAfterDuplicate: parts, partsAfterCombine: mine.length, notes: mine.reduce((s, c) => s + c.notes.length, 0) };
  }, snapT);
  check("arrangement: parts duplicate and combine into one part with every note", comb.partsAfterDuplicate >= 2 && comb.partsAfterCombine === 1 && comb.notes === comb.n0 * 2, JSON.stringify(comb));
  await A(() => { const a = window.__cs; a.store.update("t", p => { for (const i of p.instruments) i.source = "generative"; p.music.autonomy = "auto"; }, false); });
  const midiDl = p.waitForEvent("download", { timeout: 8000 });
  await p.click('[data-act="file"]'); await p.click('text=Export MIDI (clips and drums)');
  const md = await midiDl, mpath = await md.path(), mbytes = readFileSync(mpath);
  check("export: MIDI file is a valid Standard MIDI File with tracks", mbytes.slice(0, 4).toString() === "MThd" && mbytes.readUInt16BE(10) >= 2, `${md.suggestedFilename()}, ${mbytes.length} bytes, ${mbytes.readUInt16BE(10)} tracks`);

  // ---------- recording: WAV mix and deterministic stems ----------
  await p.click('[data-act="file"]'); await p.click("text=Record audio (WAV mix + take)"); await sleep(4000);
  const wavDl = p.waitForEvent("download", { timeout: 10000 });
  await p.click('[data-act="file"]'); await p.click("text=/Stop recording/");
  const wd = await wavDl, wb = readFileSync(await wd.path());
  const dataBytes = wb.length - 44, secs = dataBytes / (48000 * 2 * 3);
  let peak = 0; for (let i = 44; i + 2 < wb.length; i += 3) { const v = Math.abs(((wb[i] | (wb[i + 1] << 8) | (wb[i + 2] << 16)) << 8) >> 8) / 8388608; if (v > peak) peak = v; }
  check("export: WAV mix of the recording contains the music", wb.slice(0, 4).toString() === "RIFF" && secs > 3 && peak > 0.01 && peak < 0.95, `${secs.toFixed(1)} s, peak ${f3(peak)}`);
  const stemDl = [];
  p.on("download", d => stemDl.push(d));
  await p.click('[data-act="file"]'); await p.click("text=Render stems from last take");
  for (let i = 0; i < 60 && stemDl.length < 5; i++) await sleep(500);
  const stemNames = stemDl.map(d => d.suggestedFilename());
  const stemPeaks = [];
  for (const d of stemDl.filter(d => d.suggestedFilename().endsWith(".wav"))) { const b = readFileSync(await d.path()); let pk = 0; for (let i = 44; i + 2 < b.length; i += 9) { const v = Math.abs(((b[i] | (b[i + 1] << 8) | (b[i + 2] << 16)) << 8) >> 8) / 8388608; if (v > pk) pk = v; } stemPeaks.push(+pk.toFixed(3)); }
  check("export: stems, one WAV per instrument plus sky percussion, rendered offline", stemNames.filter(n => n.endsWith(".wav")).length === 4 && stemNames.some(n => n.endsWith("stems.json")) && stemPeaks.filter(x => x > 0.001).length >= 2, `${stemNames.length} files, peaks ${stemPeaks.join(",")}`);

  // ---------- multiple instruments with independent skies, panorama ----------
  await A(() => window.__cs.addInstrument("lead", "synth", true)); await sleep(1500);
  await p.keyboard.press("p"); await sleep(1500);
  const pano = await A(() => ({ skies: window.__cs.project.skies.length, panes: window.__cs.panes().length, tabs: document.querySelectorAll("#skytabs button").length }));
  check("independent skies and the panorama view", pano.skies === 2 && pano.panes === 2 && pano.tabs === 3, JSON.stringify(pano));
  await p.screenshot({ path: SHOTS + "cloudsynth-04-panorama.png" });
  await p.keyboard.press("p"); await sleep(400);

  // ---------- granular: a grain cloud sounds and its grains fall as rain ----------
  const gr = await A(async () => {
    const a = window.__cs; a.addInstrument("texture", "granular", false);
    const id = a.instrument; a.store.update("g", p => { const i = p.instruments.find(x => x.id === id); i.granular.drone = true; i.granular.density = 40; }, false);
    let pk = 0, drops = 0; const rt = a.rt(a.ins(id).skyId);
    for (let k = 0; k < 20; k++) { await new Promise(r => setTimeout(r, 150)); pk = Math.max(pk, a.graph.channels.get(id)?.peak ?? 0); drops = Math.max(drops, rt.world.rain.n); }
    a.store.update("g", p => { p.instruments.find(x => x.id === id).granular.freeze = true; }, false);
    let fz = 0; for (let k = 0; k < 10; k++) { await new Promise(r => setTimeout(r, 150)); fz = Math.max(fz, a.graph.channels.get(id)?.peak ?? 0); }
    a.removeInstrument(id); return { pk, drops, fz };
  });
  check("granular: a grain cloud sounds, holds a spectral freeze, and its grains fall as rain", gr.pk > 0.005 && gr.fz > 0.005 && gr.drops > 0, `peak ${f3(gr.pk)}, frozen ${f3(gr.fz)}, ${gr.drops} drops`);

  // ---------- moods and sounds for songs ----------
  await p.keyboard.press("2"); await sleep(600);
  await p.click('[data-mood="night"]'); await sleep(400);
  const mood = await A(() => { const P = window.__cs.project; return { key: P.music.key, scale: P.music.scale, tempo: P.music.tempo, names: P.instruments.map(i => i.name) }; });
  check("mood: Night haze sets key, scale, tempo and the instruments' sounds", mood.key === 1 && mood.scale === "minor" && mood.tempo === 72 && mood.names.includes("Haze pad") && mood.names.includes("Night bell") && mood.names.includes("Sub glide bass"), JSON.stringify(mood));
  // the psychedelic mood writes its progression; the conductor plays it (chord names from the running conductor)
  const chordsHeard = await A(async () => {
    const a = window.__cs;
    a.store.update("t", p => { p.music.progression = [{ root: 2, quality: "m9", beats: 4 }, { root: 10, quality: "maj7", beats: 4 }, { root: 7, quality: "m9", beats: 4 }, { root: 9, quality: "7sus4", beats: 2 }, { root: 9, quality: "7", beats: 2 }]; p.music.form = "loop"; p.music.full = true; });
    const t0 = a.store.project.music.tempo; a.conductor.reset(); a.play(0); const seen = new Set();
    a.store.update("t", p => { p.music.tempo = 120; }); for (let k = 0; k < 120; k++) { await new Promise(r => setTimeout(r, 100)); seen.add(a.conductor.chordName()); }
    a.stop(); a.store.update("t", p => { p.music.progression = []; p.music.form = "sky"; p.music.tempo = t0; }); return [...seen];
  });
  check("chords: a written progression drives the running conductor (Dm9 B♭maj7 Gm9 A7sus4/A7)", ["Dm9", "B♭maj7", "Gm9"].every(c => chordsHeard.includes(c)) && (chordsHeard.includes("A7sus4") || chordsHeard.includes("A7")), JSON.stringify(chordsHeard));
  await p.keyboard.press("5"); await sleep(600);
  const audition = await A(async () => {
    const a = window.__cs, lead = a.project.instruments.find(i => i.role === "lead"); a.selectInstrument(lead.id); await new Promise(r => setTimeout(r, 300));
    document.querySelector('[data-sound="keys"]').click();
    let v = 0; for (let k = 0; k < 12; k++) { v = Math.max(v, a.graph.channels.get(lead.id)?.voices ?? 0); await new Promise(r => setTimeout(r, 100)); }
    const s = a.project.instruments.find(i => i.id === lead.id).synth; return { fm: s.fm.ratio, follow: s.morph.follow, voices: v };
  });
  check("sounds: picking a preset changes the synth and plays a phrase on it", audition.fm === 1 && audition.follow === false && audition.voices > 0, JSON.stringify(audition));
  await p.screenshot({ path: SHOTS + "cloudsynth-06-sounds.png" });
  await p.keyboard.press("1"); await sleep(300);

  // ---------- persistence: autosave to IndexedDB and restore on reload ----------
  await A(() => window.__cs.store.update("Tempo", p => { p.music.tempo = 123; p.name = "Acceptance sky"; }));
  await sleep(2500);
  await p.goto(BASE); await sleep(3500);
  const restored = await A(() => ({ tempo: window.__cs.project.music.tempo, name: window.__cs.project.name, skies: window.__cs.project.skies.length }));
  check("persistence: the project autosaves and comes back after a reload", restored.tempo === 123 && restored.name === "Acceptance sky" && restored.skies === 2, JSON.stringify(restored));

  // ---------- visualizer: an audio file drives analysis and the sky ----------
  await p.mouse.click(450, 300); await sleep(2500);
  await p.keyboard.press("4"); await sleep(600);
  const wavPath = join(tmpdir(), "cs-test-tone.wav");
  { // 12 s of 2 Hz (120 BPM) pulsed 110 Hz + noise bursts, 16-bit stereo
    const fs = 44100, n = fs * 12, buf = Buffer.alloc(44 + n * 4);
    buf.write("RIFF", 0); buf.writeUInt32LE(36 + n * 4, 4); buf.write("WAVEfmt ", 8); buf.writeUInt32LE(16, 16); buf.writeUInt16LE(1, 20); buf.writeUInt16LE(2, 22); buf.writeUInt32LE(fs, 24); buf.writeUInt32LE(fs * 4, 28); buf.writeUInt16LE(4, 32); buf.writeUInt16LE(16, 34); buf.write("data", 36); buf.writeUInt32LE(n * 4, 40);
    for (let i = 0; i < n; i++) { const t = i / fs, env = Math.exp(-((t * 2) % 1) * 8), v = 0.6 * env * Math.sin(2 * Math.PI * 110 * t) + 0.2 * env * (Math.random() * 2 - 1); const s = Math.round(Math.max(-1, Math.min(1, v)) * 32767); buf.writeInt16LE(s, 44 + i * 4); buf.writeInt16LE(s, 46 + i * 4); }
    writeFileSync(wavPath, buf);
  }
  const fc = p.waitForEvent("filechooser"); await p.click("text=Audio file"); await (await fc).setFiles(wavPath); await sleep(4000);
  const vis = await A(async () => { const a = window.__cs; let low = 0, rms = 0; for (let k = 0; k < 20; k++) { low = Math.max(low, a.extAudio.low); rms = Math.max(rms, a.extAudio.rms); await new Promise(r => setTimeout(r, 100)); } return { src: a.visualSource, low, rms, tempo: a.extAnalyzer?.ex?.tempo ?? 0 }; });
  check("visualizer: an audio file is analysed (level, bass)", vis.src === "external" && vis.rms > 0.05 && vis.low > 0.05, `rms ${f3(vis.rms)}, bass ${f3(vis.low)}`);
  await p.screenshot({ path: SHOTS + "cloudsynth-05-visualize.png" });

  // ---------- tempo: whole-file estimate, then a steady live readout ----------
  const tmp = await A(async () => { const a = window.__cs, seen = []; for (let k = 0; k < 20; k++) { await new Promise(r => setTimeout(r, 250)); if (a.tempo) seen.push(a.tempo.state.bpm); } return { seen: [...new Set(seen)], status: a.tempo?.state.status, conf: a.tempo?.state.confidence, readout: document.querySelector(".tempo-readout")?.textContent }; });
  check("tempo: a 120 BPM file reads 120 and the readout holds steady", tmp.seen.length >= 1 && tmp.seen.every(b => Math.abs(b - 120) < 1.5) && /120/.test(tmp.readout ?? ""), JSON.stringify(tmp));
  // ---------- the two directions are independent; effects are added in parallel, the song is kept ----------
  const dir = await A(async () => {
    const a = window.__cs, g = a.graph, an = g.ctx.createAnalyser(); an.fftSize = 4096; g.buses.imported.connect(an);
    a.stop(); a.store.update("t", p => { p.mod.influence.sound2env = 0.9; }, false); const buf = new Float32Array(4096);
    const lvl = async () => { let m = 0; for (let k = 0; k < 16; k++) { await new Promise(r => setTimeout(r, 100)); an.getFloatTimeDomainData(buf); let s = 0; for (const v of buf) s += v * v; m += Math.sqrt(s / buf.length); } return m / 16; };
    const press = async () => { let mx = 0; const rt = a.rt(); for (let i = 0; i < 14; i++) { await new Promise(r => setTimeout(r, 120)); const V = rt.sim.readback.V; let s = 0; for (let j = 3; j < V.length; j += 4) s += V[j]; mx = Math.max(mx, Math.sqrt(s / (V.length / 4))); } return mx; };
    const toggleBy = t => [...document.querySelectorAll("#panel .row")].find(r => r.querySelector("label")?.textContent === t)?.querySelector("input");
    const out = { fxOff: { ...a.skyFx?.last }, lvlOff: await lvl(), pOn: await press() };
    toggleBy("Sky affects song").click(); await new Promise(r => setTimeout(r, 900));
    out.fxOn = { ...a.skyFx?.last }; out.lvlOn = await lvl(); out.songDrives1 = a.songDrivesSky();
    toggleBy("Song affects sky").click(); await new Promise(r => setTimeout(r, 1500));
    out.pOff = await press(); out.songDrives2 = a.songDrivesSky(); out.skyAffects2 = a.project.visual.skyAffectsSong; out.fxStill = a.skyFx?.last?.wet;
    toggleBy("Song affects sky").click(); g.buses.imported.disconnect(an);
    return out;
  });
  check("Visualize: Sky affects song and Song affects sky switch independently (off = the sky ignores the song)", dir.fxOff.wet === 0 && dir.fxOn.wet > 0 && dir.songDrives1 && !dir.songDrives2 && dir.skyAffects2 && dir.fxStill > 0 && dir.pOff < dir.pOn * 0.5, `wet off ${dir.fxOff.wet} → on ${f3(dir.fxOn.wet)}; field pressure from the song ${f3(dir.pOn)} → ${f3(dir.pOff)} with Song affects sky off`);
  check("Sky FX: effects are added in parallel, the original song is kept at full presence", dir.fxOn.dry >= 0.7 && dir.lvlOn > dir.lvlOff * 0.6 && dir.lvlOn < dir.lvlOff * 1.8, `dry ${f3(dir.fxOn.dry)}, imported level ${f3(dir.lvlOff)} dry only → ${f3(dir.lvlOn)} with effects`);

  // ---------- Laboratory overlays draw the engine's real signals and parameters ----------
  await A(() => { const a = window.__cs; a.selectInstrument(a.project.instruments.find(i => i.role === "pad").id); a.store.update("t", p => { p.view.overlay.show = true; }, false); a.emit("overlay"); a.play(); });
  await p.keyboard.press("5"); await sleep(1200);
  for (const k of ["envelope", "modulation"]) await p.click(`[data-wv="lab-${k}"]`).catch(() => {});
  await sleep(1500);
  const lab = await A(async () => {
    const a = window.__cs, id = a.instrument, t = a.graph.taps(id), sent = [];
    const orig = a.graph.params.bind(a.graph); a.graph.params = (i, pp, w) => { if (i === id) sent.push(pp); return orig(i, pp, w); };
    let raw = 0, out = 0; const b = new Float32Array(2048);
    for (let k = 0; k < 20; k++) { await new Promise(r => setTimeout(r, 100)); t.raw.getFloatTimeDomainData(b); raw = Math.max(raw, ...b.map(Math.abs)); t.out.getFloatTimeDomainData(b); out = Math.max(out, ...b.map(Math.abs)); }
    a.graph.params = orig;
    const last = sent[sent.length - 1], live = a.liveParams;
    const cv = document.querySelector(".wv-canvas"), x = cv.getContext("2d").getImageData(0, 0, cv.width, cv.height).data; let lit = 0; for (let i = 3; i < x.length; i += 4) if (x[i] > 20) lit++;
    return { raw, out, sameParams: !!last && !!live && Math.abs(last.cutoff - live.cutoff) < 1e-6 && last.ampA === live.ampA, lit: lit / (x.length / 4), visible: getComputedStyle(document.getElementById("waveview")).display !== "none", mode: a.mode };
  });
  check("Laboratory overlays: raw and processed taps carry signal, and the drawn filter/envelope use the parameters sent to the DSP", lab.mode === "lab" && lab.visible && lab.raw > 1e-3 && lab.out > 1e-3 && lab.sameParams && lab.lit > 0.01, JSON.stringify(lab));
  // module curves (labelled theory or measured) and the track locks
  for (const k of ["fm", "delay", "reverb"]) await p.click(`[data-wv="lab-${k}"]`).catch(() => {});
  await sleep(500);
  const mod = await A(() => ({ on: ["fm", "delay", "reverb"].map(k => document.querySelector(`[data-wv="lab-${k}"]`)?.getAttribute("aria-pressed")) }));
  const follow0 = await A(() => window.__cs.ins().synth.morph.follow);
  await p.click('#panel [data-lock="effects"]'); await sleep(200); await p.click('#panel [data-lock="waveform"]'); await sleep(300);
  const lk = await A(() => { const i = window.__cs.ins(); return { locks: { ...i.locks }, follow: i.synth.morph.follow, tile: document.querySelector(`#workspace .ws-tile em`)?.textContent ?? "", head: document.querySelector("#workspace .ws-name").textContent }; });
  await p.click('#panel [data-lock="waveform"]'); await sleep(200);
  const lk2 = await A(() => { const i = window.__cs.ins(); return { waveform: i.locks.waveform, follow: i.synth.morph.follow }; });
  check("Laboratory: FM, delay and reverb curves can be shown; the effects and waveform locks hold only their domain and undo cleanly",
    mod.on.every(v => v === "true") && lk.locks.effects && lk.locks.waveform && !lk.locks.notes && !lk.locks.environment && lk.follow === false && /locked/.test(lk.head) && lk2.waveform === false && lk2.follow === follow0,
    JSON.stringify({ mod, lk, lk2, follow0 }));
  await A(() => { const a = window.__cs; a.setLock(a.instrument, "effects", false); });
  await p.screenshot({ path: SHOTS + "cloudsynth-08-lab.png" });

  // ---------- frame budget (SwiftShader software rendering: a floor, not a measure of real GPUs) ----------
  const fps = await A(() => new Promise(r => { let n = 0; const t0 = performance.now(); const f = () => { n++; if (performance.now() - t0 < 3000) requestAnimationFrame(f); else r(n / 3); }; requestAnimationFrame(f); }));
  check("renders continuously in software rendering", fps > 3, `${fps.toFixed(1)} fps in SwiftShader at 1280×760`);
  // ---------- a click on a waveform tile is heard, with the transport stopped ----------
  await A(() => { const a = window.__cs; a.stop(); a.selectMaster(); }); await sleep(400);
  const tileIds = await A(() => window.__cs.project.instruments.filter(i => !i.stem).map(i => i.id));
  const heardTiles = [];
  for (const id of tileIds) {
    await p.click(`#workspace .ws-tile[data-tile="${id}"]`); await sleep(150);
    heardTiles.push(await A(async id => { const a = window.__cs, b = new Float32Array(2048); let m = 0; for (let k = 0; k < 30; k++) { a.graph.taps(id).heard.getFloatTimeDomainData(b); for (const v of b) m = Math.max(m, Math.abs(v)); await new Promise(r => setTimeout(r, 40)); } return { m: +m.toFixed(3), playing: a.seq.transport.playing, focus: a.project.view.focus === id }; }, id));
    await A(() => window.__cs.selectMaster()); await sleep(1500);
  }
  check("clicking a waveform tile plays that sound (transport stopped)", heardTiles.length > 0 && heardTiles.every(r => r.m > 0.01 && !r.playing && r.focus), JSON.stringify(heardTiles));
} catch (e) {
  check("run completed", false, e.message);
}
check("simulation stayed finite (watchdog never had to reset a sky)", await A(() => window.__cs.skies.resets).catch(() => -1) === 0);
try {
  // ---------- Reset everything: projects, settings and history gone; the next load is a first visit ----------
  await A(() => { localStorage.setItem("cloudsynth:level", "advanced"); window.__cs.store.update("Rename", p => { p.name = "Leftover patch"; }); }); await sleep(2500);
  await p.click('[data-act="file"]'); await sleep(300);
  await p.click('button:text-is("Reset everything…")'); await sleep(300);
  await Promise.all([p.waitForNavigation(), p.click('[data-act="reset-all"]')]); await sleep(4000);
  const rs = await A(async () => ({ name: window.__cs.project.name, level: localStorage.getItem("cloudsynth:level"), undo: window.__cs.store.canUndo?.() ?? null, search: location.search, tour: !!document.querySelector(".tour-card, .tour") }));
  check("Reset everything starts from a clean slate (saved project, settings and undo gone; tour shows again)", rs.name !== "Leftover patch" && rs.level !== "advanced" && rs.search === "" && rs.tour, JSON.stringify(rs));
} catch (e) { check("reset completed", false, e.message); }
check("no console errors", errors.length === 0, errors.slice(0, 3).join(" | "));
const passed = results.filter(r => r.ok).length;
console.log(`\n${passed}/${results.length} passed`);
writeFileSync(new URL("../docs/cloudsynth-e2e-results.json", import.meta.url), JSON.stringify({ date: new Date().toISOString(), passed, total: results.length, results }, null, 2));
await browser.close(); server.kill();
process.exit(passed === results.length ? 0 : 1);
