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
  const px = async () => p.screenshot({ clip: { x: 0, y: 60, width: 900, height: 420 } });
  const s0 = await px(); await sleep(2500); const s1 = await px();
  check("sky evolves on its own (no input)", !s0.equals(s1));
  await p.screenshot({ path: SHOTS + "cloudsynth-01-sky.png" });

  // ---------- sound starts on the first gesture and is real audio ----------
  await p.mouse.click(450, 300); await sleep(5000);
  const snd = await A(async () => { const a = window.__cs, g = a.graph; let peak = 0, voices = 0; for (let k = 0; k < 20; k++) { peak = Math.max(peak, g.meter?.peak ?? 0); voices = Math.max(voices, [...g.channels.values()].reduce((s, c) => s + c.voices, 0)); await new Promise(r => setTimeout(r, 100)); } return { on: a.soundOn, playing: a.seq.transport.playing, peak, voices }; });
  check("first gesture starts sound and the sky plays music", snd.on && snd.playing && snd.peak > 0.02, `max peak over 2 s ${f3(snd.peak)}, up to ${snd.voices} voices`);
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
  const dens = () => A(() => { const D = window.__cs.rt().sim.readback.D; let s = 0; for (let i = 0; i < D.length; i += 4) s += D[i + 1]; return s / (D.length / 4); });
  const d0 = await dens();
  await p.mouse.move(300, 260); await p.mouse.down(); for (let k = 0; k < 30; k++) { await p.mouse.move(300 + k * 15, 260 + Math.sin(k / 3) * 30); await sleep(60); } await p.mouse.up(); await sleep(800);
  const d1 = await dens();
  check("sculpt: painting adds cloud density to the middle layer", d1 > d0 * 1.05, `${f3(d0)} → ${f3(d1)}`);
  await A(() => { window.__cs.tool = "erase"; });
  await p.mouse.move(300, 260); await p.mouse.down(); for (let k = 0; k < 30; k++) { await p.mouse.move(300 + k * 15, 260 + Math.sin(k / 3) * 30); await sleep(60); } await p.mouse.up(); await sleep(800);
  const d2 = await dens();
  check("sculpt: erasing removes it again", d2 < d1, `${f3(d1)} → ${f3(d2)}`);
  await A(() => { window.__cs.tool = "paint"; });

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
  } else check("piano roll: clicking adds a note", false, "no roll");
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
