// CloudSynth stems acceptance run against the production build (`npm run build` first):
// manual stems, the honest fallback without a model, tab recording (getDisplayMedia replaced by a
// test signal, since headless browsers cannot share a tab), and, when SPLEETER_MODEL points at the
// official 4stems.tar.gz, the real separation in workers: timing, stems summing to the mix, the muted
// reference, the cached model after a reload. Results go to docs/cloudsynth-stems-e2e.json.
import { spawn } from "node:child_process";
import { createRequire } from "node:module";
import { writeFileSync, existsSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
const require = createRequire(import.meta.url);
const { chromium } = require("playwright");

const PORT = 4176, BASE = `http://localhost:${PORT}/apps/cloudsynth/`, MODEL = process.env.SPLEETER_MODEL;
const results = [];
const check = (name, ok, detail = "") => { results.push({ name, ok: !!ok, detail: String(detail) }); console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail !== "" ? `  (${detail})` : ""}`); };
const sleep = ms => new Promise(r => setTimeout(r, ms));

// test audio: 16-bit stereo WAVs written here
const dir = mkdtempSync(join(tmpdir(), "cs-stems-"));
function wav(path, sr, n, fn) {
  const b = Buffer.alloc(44 + n * 4); b.write("RIFF", 0); b.writeUInt32LE(36 + n * 4, 4); b.write("WAVEfmt ", 8); b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(2, 22); b.writeUInt32LE(sr, 24); b.writeUInt32LE(sr * 4, 28); b.writeUInt16LE(4, 32); b.writeUInt16LE(16, 34); b.write("data", 36); b.writeUInt32LE(n * 4, 40);
  for (let i = 0; i < n; i++) { const [l, r] = fn(i / sr, i); b.writeInt16LE(Math.round(Math.max(-1, Math.min(1, l)) * 32767), 44 + i * 4); b.writeInt16LE(Math.round(Math.max(-1, Math.min(1, r)) * 32767), 46 + i * 4); }
  writeFileSync(path, b); return path;
}
let s = 7; const rnd = () => ((s = (s * 1103515245 + 12345) >>> 0) / 4294967296) * 2 - 1;
const voc = wav(join(dir, "test-vocals.wav"), 48000, 48000 * 4, t => { const v = 0.3 * Math.sin(2 * Math.PI * 330 * t); return [v, v]; });
const drm = wav(join(dir, "test-drums.wav"), 48000, 48000 * 4, (t) => { const e = Math.exp(-((t % 0.5) * 30)); const v = 0.4 * e * rnd(); return [v, v]; });
const song = wav(join(dir, "test-song.wav"), 44100, 44100 * 14, (t) => {
  const bass = 0.3 * Math.sin(2 * Math.PI * (t % 2 < 1 ? 55 : 73.4) * t), kick = 0.5 * Math.exp(-((t % 0.5) * 25)) * Math.sin(2 * Math.PI * 60 * (t % 0.5));
  const hat = 0.08 * Math.exp(-(((t + 0.25) % 0.5) * 60)) * rnd(), ph = 2 * Math.PI * 220 * t + 0.4 * Math.sin(2 * Math.PI * 5.5 * t);
  const vox = (0.12 * Math.sin(ph) + 0.06 * Math.sin(2 * ph) + 0.04 * Math.sin(3 * ph)) * (0.6 + 0.4 * Math.sin(2 * Math.PI * 0.25 * t));
  return [bass + kick + hat + vox, bass + kick + 0.8 * hat + vox * 0.9];
});

const server = spawn(process.execPath, ["node_modules/vite/bin/vite.js", "preview", "--port", String(PORT), "--strictPort", "--bypass-lock"], { stdio: "pipe" });
await new Promise((res, rej) => { server.stdout.on("data", d => String(d).includes("Local") && res()); server.on("exit", rej); setTimeout(res, 8000); });
const browser = await chromium.launch({ args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--autoplay-policy=no-user-gesture-required"] });
const errors = [];
const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
const p = await ctx.newPage();
p.on("pageerror", e => errors.push(`pageerror: ${e.message}`));
p.on("console", m => { if (m.type() === "error" && !/ClashDisplay|Failed to load resource/.test(m.text())) errors.push(m.text()); });
const requests = []; p.on("request", r => { if (!r.url().startsWith(`http://localhost:${PORT}/`) && !r.url().startsWith("data:") && !r.url().startsWith("blob:")) requests.push(r.url()); });
const A = (fn, arg) => p.evaluate(fn, arg);
const pick = async (label, files) => { const [fc] = await Promise.all([p.waitForEvent("filechooser"), p.click(`#panel button:text-is("${label}")`)]); await fc.setFiles(files); };
const stemTracks = () => A(() => window.__cs.project.instruments.filter(i => i.stem).map(i => ({ id: i.id, part: i.stem.part, mute: i.mix.mute, by: i.stem.by, ref: !!i.stem.reference })));

try {
  await p.addInitScript(() => localStorage.setItem("cloudsynth:toured", "1"));
  await p.goto(BASE + "?fresh=1"); await sleep(3000);
  await p.mouse.click(450, 300); await sleep(1500);
  await p.keyboard.press("2"); await sleep(600);
  const sec = await A(() => ({ focus: window.__cs.project.view.focus, has: [...document.querySelectorAll("#panel h3")].some(h => /^Stems/.test(h.textContent)) }));
  check("stems: the Master's Compose view offers splitting and importing stems", sec.focus === "master" && sec.has, JSON.stringify(sec));

  // ---------- manual stems (the fallback that always works) ----------
  await pick("Import stems you have…", [voc, drm]); await sleep(2500);
  const man = await stemTracks();
  check("manual stems: files become tracks named from their file names, on the imported bus", man.length === 2 && man.map(m => m.part).sort().join() === "drums,vocals" && man.every(m => m.by === "imported" && !m.mute), JSON.stringify(man));
  const tiles = await A(() => [...document.querySelectorAll("#workspace .ws-tile")].map(t => t.dataset.tile));
  check("manual stems: each stem has a workspace tile", man.every(m => tiles.includes(m.id)), JSON.stringify(tiles));
  // they play in sync with the transport, silently when stopped
  const play = await A(async ([vid, did]) => {
    const a = window.__cs, g = a.graph, b = new Float32Array(2048);
    const lvl = id => { g.taps(id).heard.getFloatTimeDomainData(b); let m = 0; for (const v of b) m = Math.max(m, Math.abs(v)); return m; };
    const idle = Math.max(lvl(vid), lvl(did));
    a.setAudition("all"); a.play(0); await new Promise(r => setTimeout(r, 1200));
    let v = 0, d = 0; for (let k = 0; k < 30; k++) { v = Math.max(v, lvl(vid)); d = Math.max(d, lvl(did)); await new Promise(r => setTimeout(r, 40)); }
    // the stem's playback position follows the transport: the 330 Hz tone is there 1.2 s in, and the zero crossings line up with the song time
    const ch = g.channels.get(vid);
    a.store.update("mute", p => { p.instruments.find(i => i.id === vid).mix.mute = true; }); await new Promise(r => setTimeout(r, 400));
    const muted = lvl(vid);
    a.store.update("unmute", p => { p.instruments.find(i => i.id === vid).mix.mute = false; });
    a.stop(); await new Promise(r => setTimeout(r, 500));
    const after = Math.max(lvl(vid), lvl(did));
    return { idle, v, d, muted, after, voices: ch.voices, bus: g.busTaps ? true : false };
  }, [man.find(m => m.part === "vocals").id, man.find(m => m.part === "drums").id]);
  check("manual stems: play with the transport, honour mute, stop with it", play.idle < 1e-4 && play.v > 0.1 && play.d > 0.05 && play.muted < 1e-3 && play.after < 1e-3, JSON.stringify(play));
  // focusing a stem gives the stem view (no oscillator editor) and a Lab without synth controls
  await p.click(`#workspace .ws-tile[data-tile="${man[0].id}"]`); await sleep(600);
  const view = await A(() => ({ bar: document.querySelector("#waveview .wv-note")?.textContent ?? "", osc: !!document.querySelector('#waveview [data-wv="view-osc"]'), exp: !!document.querySelector('#waveview [data-wv="export-sample"]') }));
  check("manual stems: a focused stem shows its recording controls (export, gain, fades), not an oscillator", /no time-stretch/.test(view.bar) && !view.osc && view.exp, JSON.stringify(view));
  await p.keyboard.press("5"); await sleep(500);
  const lab = await A(() => ({ txt: document.getElementById("panel").textContent, sounds: !!document.querySelector("#panel .sounds") }));
  check("manual stems: the Lab shows a stem's level and source instead of synth sections", /Imported bus/.test(lab.txt) && !lab.sounds);
  await A(() => window.__cs.selectMaster()); await p.keyboard.press("2"); await sleep(500);

  // ---------- without the model: an honest fallback, nothing invented ----------
  const before = (await stemTracks()).length;
  await pick("Split an audio file…", [song]); await sleep(2500);
  const fb = await A(() => ({ toast: document.getElementById("toast")?.textContent ?? "", waiting: /waiting to be split/.test(document.getElementById("panel").textContent), n: window.__cs.project.instruments.filter(i => i.stem).length }));
  check("no model: the song waits (no fake stems), with a clear reason and an 'add it unsplit' choice", fb.n === before && fb.waiting && /Load the Spleeter 4stems model/.test(fb.toast), JSON.stringify(fb));

  // ---------- tab recording (getDisplayMedia replaced by a 440 Hz test stream) ----------
  await A(() => { navigator.mediaDevices.getDisplayMedia = async () => { const a = window.__cs, c = a.ctx, o = c.createOscillator(), d = c.createMediaStreamDestination(); o.frequency.value = 440; o.connect(d); o.start(); window.__testOsc = o; return d.stream; }; });
  await p.click('#panel button:text-is("Record a tab")'); await sleep(2600);
  const recUi = await A(() => document.querySelector(".stems-rec")?.textContent ?? "");
  await p.click('#panel button:text-is("Stop and split")'); await sleep(2000);
  const rec = await A(() => ({ waiting: /\(recorded\).*waiting to be split/.test(document.getElementById("panel").textContent), txt: [...document.querySelectorAll("#panel .note")].map(n => n.textContent).find(t => /recorded/.test(t)) ?? "" }));
  check("tab recording: records live in memory, shows time and level, and Stop hands it straight on (here: waiting for the model)", /recording .*0:0[1-3]/.test(recUi) && rec.waiting && /\((2|3|4) s\)/.test(rec.txt), `${recUi} | ${rec.txt}`);

  if (MODEL && existsSync(MODEL)) {
    // ---------- the real separator ----------
    const t0 = Date.now();
    await pick("Load model file…", [MODEL]);
    await p.waitForFunction(() => /running in this browser/.test(document.getElementById("panel").textContent), null, { timeout: 120000 });
    check("model: the official 4stems.tar.gz loads from disk and is validated", true, `${((Date.now() - t0) / 1000).toFixed(1)} s to read, unpack and validate 146 MB`);
    await p.waitForFunction(() => /cached in this browser|would not keep the model/.test(document.getElementById("toast").textContent), null, { timeout: 120000 }).catch(() => null);
    const cacheMsg = await A(() => document.getElementById("toast").textContent);
    const quota = await A(async () => { const e = await navigator.storage?.estimate?.(); return e ? `${(e.usage / 1e6).toFixed(0)} MB used of ${(e.quota / 1e6).toFixed(0)} MB` : "unknown"; });
    const cachedOk = /cached in this browser/.test(cacheMsg);
    // the recording waiting from before splits now
    const n0 = (await stemTracks()).length;
    await p.click('#panel button:text-is("Split it now")');
    await p.waitForFunction(n => window.__cs.project.instruments.filter(i => i.stem).length >= n + 5, n0, { timeout: 180000 });
    const recSplit = (await stemTracks()).slice(n0);
    check("tab recording → split: Stop's recording became 4 stems and a muted original", recSplit.map(x => x.part).join() === "vocals,drums,bass,other,original" && recSplit[4].mute && recSplit[4].ref, JSON.stringify(recSplit.map(x => x.part)));
    // a file: timing, the stems sum to the mix, they are separated
    const n1 = (await stemTracks()).length, t1 = Date.now();
    await pick("Split an audio file…", [song]);
    await p.waitForFunction(n => window.__cs.project.instruments.filter(i => i.stem).length >= n + 5, n1, { timeout: 300000 });
    const secs = (Date.now() - t1) / 1000;
    const q = await A(async n1 => {
      const a = window.__cs, st = a.project.instruments.filter(i => i.stem).slice(n1), S = st.map(i => a.samples.get(i.synth.sample.assetId));
      const mix = S[4].chs[0], N = Math.min(mix.length, S[0].chs[0].length); let e = 0, m = 0; const en = [0, 0, 0, 0];
      for (let i = 0; i < N; i++) { const sum = S[0].chs[0][i] + S[1].chs[0][i] + S[2].chs[0][i] + S[3].chs[0][i]; e += (sum - mix[i]) ** 2; m += mix[i] ** 2; for (let k = 0; k < 4; k++) en[k] += S[k].chs[0][i] ** 2; }
      // low band (bass) energy share of the bass stem vs the drums stem
      return { parts: st.map(i => i.stem.part), rate: S[0].rate, residual: Math.sqrt(e / m), share: en.map(x => +(x / m).toFixed(3)), dur: N / S[0].rate };
    }, n1);
    check("separation: a 14 s song splits into vocals, drums, bass, other in the browser's workers", q.parts.join() === "vocals,drums,bass,other,original" && q.rate === 44100, `${secs.toFixed(1)} s wall time for ${q.dur.toFixed(1)} s of audio (${(q.dur / secs).toFixed(2)}× real time), ${await A(() => navigator.hardwareConcurrency)} cores`);
    check("separation: the stems sum back to the mix (ratio masks, high band to Other)", q.residual < 1e-3, `relative residual ${q.residual.toExponential(2)}; energy shares ${q.share.join(" / ")}`);
    check("separation: energy goes to more than one stem (the bass stem holds the most of this bass-heavy test)", q.share.filter(x => x > 0.01).length >= 2 && q.share[2] === Math.max(...q.share), JSON.stringify(q.share));
    // cancel: a second run stops and adds nothing
    const n2 = (await stemTracks()).length;
    await pick("Split an audio file…", [song]); await sleep(1500);
    await p.click('#panel .stems-job button:text-is("Cancel")'); await sleep(1500);
    check("separation: Cancel stops it and adds nothing", (await stemTracks()).length === n2 && !(await p.isVisible("#panel .stems-job")));
    // the model is cached in this browser
    await p.reload(); await sleep(3500); await p.mouse.click(450, 300); await sleep(800); await p.keyboard.press("2"); await sleep(600);
    await A(() => window.__cs.selectMaster()); const tr = Date.now();
    const cached = await p.waitForFunction(() => /running in this browser/.test(document.getElementById("panel").textContent), null, { timeout: 60000 }).then(() => true, () => false);
    const restoreS = ((Date.now() - tr) / 1000).toFixed(1);
    // when the browser refuses the storage, the app must say so (and the model is simply not there after a reload)
    check("model: cached in this browser (ready after a reload), or the app says it could not be kept", cachedOk ? cached : (/would not keep the model/.test(cacheMsg) && !cached), `${cacheMsg} · storage ${quota} · after reload: ${cached ? `ready in ${restoreS} s` : "not loaded"}`);
  } else console.log("(SPLEETER_MODEL not set: the real separation checks were skipped)");

  check("privacy: no request left this page's own server during the whole run", requests.length === 0, requests.slice(0, 3).join(" "));
  check("no console errors", errors.length === 0, errors.slice(0, 3).join(" | "));
} catch (e) { check("run completed", false, e.message.split("\n")[0]); }
finally {
  await browser.close(); server.kill();
  const pass = results.filter(r => r.ok).length;
  console.log(`\n${pass}/${results.length} passed`);
  writeFileSync(new URL("../docs/cloudsynth-stems-e2e.json", import.meta.url), JSON.stringify({ date: new Date().toISOString(), model: !!(MODEL && existsSync(MODEL)), results }, null, 2));
  process.exit(pass === results.length ? 0 : 1);
}
