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

  // ---------- sound starts on the first gesture and is real audio ----------
  await p.mouse.click(450, 300); await sleep(5000);
  const snd = await A(async () => { const a = window.__cs, g = a.graph; let peak = 0, voices = 0; for (let k = 0; k < 20; k++) { peak = Math.max(peak, g.meter?.peak ?? 0); voices = Math.max(voices, [...g.channels.values()].reduce((s, c) => s + c.voices, 0)); await new Promise(r => setTimeout(r, 100)); } return { on: a.soundOn, playing: a.seq.transport.playing, peak, voices }; });
  check("first gesture starts sound and the sky plays music", snd.on && snd.playing && snd.peak > 0.02, `max peak over 2 s ${f3(snd.peak)}, up to ${snd.voices} voices`);
  // ---------- a new sky starts with only the pad; the full-tune switch brings in every instrument ----------
  const voicesBy = () => A(async () => { const a = window.__cs, by = {}; for (let k = 0; k < 30; k++) { for (const i of a.project.instruments) by[i.role] = Math.max(by[i.role] ?? 0, a.graph.channels.get(i.id)?.voices ?? 0); await new Promise(r => setTimeout(r, 100)); } return by; });
  const calm = await voicesBy();
  check("first start: only the pad plays (no bass, arpeggio or percussion)", calm.pad > 0 && !calm.arp && !calm.bass, JSON.stringify(calm));
  await p.click(".transport .tune"); await sleep(4000);
  const full = await voicesBy();
  const fullOn = await A(() => ({ full: window.__cs.project.music.full, label: document.querySelector(".transport .tune").textContent }));
  check("full-tune switch: bass and arpeggio join the pad", fullOn.full && fullOn.label === "Full tune" && full.pad > 0 && full.bass > 0 && full.arp > 0, `${JSON.stringify(full)}, button "${fullOn.label}"`);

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
  await A(() => { window.__cs.tool = "paint"; });

  await A(k => { const a = window.__cs; a.store.update("t", p => { const W = p.skies[0].weather; W.wind = k.wind; W.turbulence = k.turbulence; p.mod.influence.sound2env = k.inf; }, false); }, calmSky);

  // compose: place stars, erase one, clear the rest, undo brings them back
  await p.keyboard.press("2"); await sleep(600);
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
  // one instrument at a time: tabs pick the instrument, "+ New part" opens its own piano roll
  const ed1 = await A(async () => {
    const a = window.__cs, bass = a.project.instruments.find(i => i.role === "bass");
    document.querySelector(`.ins-tabs [data-ins="${bass.id}"]`).click(); await new Promise(r => setTimeout(r, 200));
    const before = a.project.clips.filter(c => c.instrumentId === bass.id).length;
    [...document.querySelectorAll(".clip-chips button.add")][0].click(); await new Promise(r => setTimeout(r, 200));
    const after = a.project.clips.filter(c => c.instrumentId === bass.id).length;
    const heading = [...document.querySelectorAll(".note-editor h3")].map(e => e.textContent).join(" | ");
    [...document.querySelectorAll(".edit-opts .chips button")].find(b => b.textContent === "Only my notes").click();
    const hear = document.querySelector(".edit-opts input[type=checkbox]"); hear.click(); await new Promise(r => setTimeout(r, 100));
    const solo = a.project.instruments.filter(i => i.mix.solo).map(i => i.id);
    hear.click();
    return { before, after, heading, source: a.project.instruments.find(i => i.id === bass.id).source, solo: solo.length === 1 && solo[0] === bass.id, unsolo: !a.project.instruments.some(i => i.mix.solo), name: bass.name };
  });
  check("notes: an instrument tab opens that instrument's own part, with only-my-notes and hear-only", ed1.after === ed1.before + 1 && ed1.heading.includes(ed1.name) && ed1.source === "arrangement" && ed1.solo && ed1.unsolo, JSON.stringify(ed1));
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
  await p.keyboard.press("5"); await sleep(600);
  const audition = await A(async () => {
    const a = window.__cs, lead = a.project.instruments.find(i => i.role === "lead"); a.instrument = lead.id; a.emit("project"); await new Promise(r => setTimeout(r, 300));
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
  { // 4 s of 2 Hz pulsed 110 Hz + noise bursts, 16-bit stereo
    const fs = 44100, n = fs * 4, buf = Buffer.alloc(44 + n * 4);
    buf.write("RIFF", 0); buf.writeUInt32LE(36 + n * 4, 4); buf.write("WAVEfmt ", 8); buf.writeUInt32LE(16, 16); buf.writeUInt16LE(1, 20); buf.writeUInt16LE(2, 22); buf.writeUInt32LE(fs, 24); buf.writeUInt32LE(fs * 4, 28); buf.writeUInt16LE(4, 32); buf.writeUInt16LE(16, 34); buf.write("data", 36); buf.writeUInt32LE(n * 4, 40);
    for (let i = 0; i < n; i++) { const t = i / fs, env = Math.exp(-((t * 2) % 1) * 8), v = 0.6 * env * Math.sin(2 * Math.PI * 110 * t) + 0.2 * env * (Math.random() * 2 - 1); const s = Math.round(Math.max(-1, Math.min(1, v)) * 32767); buf.writeInt16LE(s, 44 + i * 4); buf.writeInt16LE(s, 46 + i * 4); }
    writeFileSync(wavPath, buf);
  }
  const fc = p.waitForEvent("filechooser"); await p.click("text=Audio file"); await (await fc).setFiles(wavPath); await sleep(4000);
  const vis = await A(async () => { const a = window.__cs; let low = 0, rms = 0; for (let k = 0; k < 20; k++) { low = Math.max(low, a.extAudio.low); rms = Math.max(rms, a.extAudio.rms); await new Promise(r => setTimeout(r, 100)); } return { src: a.visualSource, low, rms, tempo: a.extAnalyzer?.ex?.tempo ?? 0 }; });
  check("visualizer: an audio file is analysed (level, bass)", vis.src === "external" && vis.rms > 0.05 && vis.low > 0.05, `rms ${f3(vis.rms)}, bass ${f3(vis.low)}`);
  await p.screenshot({ path: SHOTS + "cloudsynth-05-visualize.png" });

  // ---------- frame budget (SwiftShader software rendering: a floor, not a measure of real GPUs) ----------
  const fps = await A(() => new Promise(r => { let n = 0; const t0 = performance.now(); const f = () => { n++; if (performance.now() - t0 < 3000) requestAnimationFrame(f); else r(n / 3); }; requestAnimationFrame(f); }));
  check("renders continuously in software rendering", fps > 3, `${fps.toFixed(1)} fps in SwiftShader at 1280×760`);
} catch (e) {
  check("run completed", false, e.message);
}
check("simulation stayed finite (watchdog never had to reset a sky)", await A(() => window.__cs.skies.resets).catch(() => -1) === 0);
check("no console errors", errors.length === 0, errors.slice(0, 3).join(" | "));
const passed = results.filter(r => r.ok).length;
console.log(`\n${passed}/${results.length} passed`);
writeFileSync(new URL("../docs/cloudsynth-e2e-results.json", import.meta.url), JSON.stringify({ date: new Date().toISOString(), passed, total: results.length, results }, null, 2));
await browser.close(); server.kill();
process.exit(passed === results.length ? 0 : 1);
