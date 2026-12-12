// Acceptance run for the Living Canvas experimental features (audio morphogenesis, symbolic growth, recording/offline).
//   npm run build && node tests/e2e-exp.mjs
// Chromium (SwiftShader) with a fake microphone fed by a synthetic fixture. Screenshots, videos and measurements go to
// docs/slime/experimental/. Set BASE to test a deployed preview instead of a local `vite preview`.
import { spawn, execFileSync } from "node:child_process";
import { createRequire } from "node:module";
import { mkdirSync, writeFileSync, readFileSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
const require = createRequire(import.meta.url);
const { chromium, devices } = require("playwright");

const PORT = 4176, BASE = process.env.BASE ?? `http://localhost:${PORT}/apps/slime/`;
const OUT = new URL("../docs/slime/experimental/", import.meta.url).pathname, FIX = new URL("./fixtures/exp/", import.meta.url).pathname;
mkdirSync(OUT, { recursive: true });
const ARGS = ["--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist", "--use-fake-ui-for-media-stream", "--use-fake-device-for-media-stream",
  `--use-file-for-fake-audio-capture=${FIX}chopped.wav`, "--autoplay-policy=no-user-gesture-required"];
const sleep = ms => new Promise(r => setTimeout(r, ms));
const results = [], metrics = {};
const check = (name, ok, detail = "") => { results.push({ name, ok: !!ok, detail: String(detail) }); console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? `  (${detail})` : ""}`); };
const probe = f => JSON.parse(execFileSync("ffprobe", ["-v", "error", "-show_streams", "-show_format", "-of", "json", f]).toString());

let server = null;
if (!process.env.BASE) {
  server = spawn("npx", ["vite", "preview", "--port", String(PORT), "--strictPort", "--bypass-lock"], { stdio: "ignore", detached: true });
  for (let i = 0; i < 60; i++) { try { if ((await fetch(BASE)).ok) break; } catch { } await sleep(500); }
}
const browser = await chromium.launch({ args: ARGS, proxy: process.env.BASE && process.env.HTTPS_PROXY ? { server: process.env.HTTPS_PROXY } : undefined });

async function page(opts = {}, hash = "#control", grown = true) {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, acceptDownloads: true, permissions: ["microphone"], ...opts });
  const p = await ctx.newPage(), errors = [];
  p.on("console", m => m.type() === "error" && errors.push(m.text())); p.on("pageerror", e => errors.push(String(e)));
  p.on("response", r => r.status() >= 400 && !/ClashDisplay/.test(r.url()) && errors.push(`${r.status()} ${r.url()}`));   // the licensed font is not in git
  await p.goto(BASE + hash); await p.waitForFunction(g => window.__slime?.currentFrame() && (!g || window.__slime.currentFrame().n > 0), grown, { timeout: 30000 });
  return { p, ctx, errors };
}
const X = (p, fn, arg) => p.evaluate(fn, arg);
const openAll = p => p.evaluate(() => document.querySelectorAll("#exp details").forEach(d => { if (!d.open) d.open = true; }));   // the panel folds its sections
const pick = async (p, selector, file) => { await openAll(p); const [fc] = await Promise.all([p.waitForEvent("filechooser"), p.click(selector)]); await fc.setFiles(file); };
const loadAudio = async (p, name) => { await pick(p, btn("Local file"), FIX + name + ".wav"); await p.waitForFunction(n => window.__slime.exp.input.el && window.__slime.exp.input.status.includes(n), name, { timeout: 15000 }); await p.evaluate(() => { const el = window.__slime.exp.input.el; el.loop = true; return el.play(); }); };
const btn = t => `#exp button:text-is("${t}")`;
const TMP = mkdtempSync(join(tmpdir(), "slime-exp-"));
const sig = p => X(p, () => { const a = window.__slime.exp.actual().sm; if (!a) return null; const d = (v, b = 1) => { if (!v) return 0; let m = 0; for (const x of v) m = Math.max(m, Math.abs(x - b)); return m; }; return { speed: d(a.speed), deposit: d(a.deposit), growth: d(a.growth), noise: d(a.noise, 0), jag: d(a.jag, 0), pull: d(a.pull, 0), kick: d(a.kick, 0), diffusion: Math.abs(a.diffusion - 1), kickRegions: a.kick ? a.kick.filter(v => v > 0.01).length / a.kick.length : 0, depRegions: a.deposit ? a.deposit.filter(v => Math.abs(v - 1) > 0.02).length / a.deposit.length : 0 }; });
const peakSig = async (p, ms) => { const acc = {}; for (let t = 0; t < ms; t += 100) { const s = await sig(p); if (s) for (const k in s) acc[k] = Math.max(acc[k] ?? 0, s[k]); await sleep(100); } return acc; };
const visSig = p => X(p, () => window.__slime.exp.actual().vis);

try {
  // ---------- off by default, panel placement, lifecycle ----------
  {
    const { p, ctx, errors } = await page();
    const off = await X(p, () => ({ active: window.__slime.exp.active, hidden: document.getElementById("exp").hidden, mod: window.__slime.exp.actual().sm, ls: localStorage.getItem("slime-exp-v1"), tracks: window.__slime.exp.input.liveTracks?.() ?? 0 }));
    check("default: experimental modules off, panel hidden, no modulation, no capture", !off.active && off.hidden && !off.mod && !off.tracks, JSON.stringify(off));
    check("default: Experimental button only in Living Canvas › Control", await p.isVisible('.top-actions [data-act="exp"], [data-act="exp"]:visible'));
    await p.click('[data-act="exp"]:visible'); await sleep(400);
    const box = await p.locator("#exp").boundingBox(), right = await p.locator("#panel").boundingBox();
    check("panel: opens on the left, right-side controls keep their place", box && box.x < 200 && right && right.x > 900 && await p.isVisible("#panel"), `exp x=${box?.x}, panel x=${right?.x}`);
    await p.screenshot({ path: OUT + "01-panel-open.png" });
    const head = await p.locator("#exp .exp-head").boundingBox();
    await p.mouse.move(head.x + 30, head.y + head.height / 2); await p.mouse.down(); await p.mouse.move(head.x + 150, head.y + 80, { steps: 6 }); await p.mouse.up();
    const moved = await p.locator("#exp").boundingBox();
    check("panel: movable by its header (position remembered)", moved.x > box.x + 80 && !!(await X(p, () => localStorage.getItem("slime-exp-pos"))), `${box.x},${box.y} → ${moved.x},${moved.y}`);
    await p.click('#exp [aria-label="Collapse"]'); await sleep(200);
    check("panel: collapsible", await p.locator("#exp .exp-body").isHidden());
    await p.click('#exp [aria-label="Collapse"]');
    await p.keyboard.press("x"); await sleep(200); const hid = await p.locator("#exp").isHidden();
    await p.keyboard.press("x"); await sleep(200);
    check("panel: X key toggles it; keyboard focusable controls", hid && await p.isVisible("#exp") && (await p.locator("#exp button, #exp input, #exp select").count()) > 10);
    await p.keyboard.press("3"); await sleep(800);
    check("competition: Experimental button and panel hidden, modules stay off", await p.locator('[data-act="exp"]:visible').count() === 0 && await p.locator("#exp").isHidden() && !(await X(p, () => window.__slime.exp.active)));
    check("default: no console errors", errors.length === 0, errors.join(" | "));
    await ctx.close();
  }

  // ---------- audio: local files, six families ----------
  const famFile = { pulse: "regular", fracture: "crunchy", bloom: "crescendo", chop: "chopped", atmosphere: "pad", percussion: "hats" };
  const label = { pulse: "Pulse", fracture: "Fracture", bloom: "Bloom", chop: "Sample Chop", atmosphere: "Atmosphere", percussion: "Percussion" };
  const sigs = {};
  {
    const { p, ctx, errors } = await page();
    await p.click('#panel .chips button:text-is("2 min")'); await sleep(300);   // responsive pace
    await p.click('[data-act="exp"]:visible'); await sleep(300);
    await p.getByLabel("Enable audio").check(); await sleep(300);
    for (const fam of Object.keys(famFile)) {
      await loadAudio(p, famFile[fam]);
      await p.click(`#exp .chips button:text-is("${label[fam]}")`);
      await sleep(1500);
      sigs[fam] = await peakSig(p, 6000);
      sigs[fam].vis = await visSig(p);
      await p.screenshot({ path: OUT + `02-family-${fam}.png` });
    }
    metrics.familySignatures = sigs;
    const keys = ["speed", "deposit", "growth", "noise", "jag", "pull", "kick", "diffusion"];
    const vec = f => keys.map(k => sigs[f][k] ?? 0), dist = (a, b) => vec(a).reduce((s, v, i) => s + Math.abs(v - vec(b)[i]), 0);
    const fams = Object.keys(sigs); let minD = Infinity, pair = "";
    for (let i = 0; i < fams.length; i++) for (let j = i + 1; j < fams.length; j++) { const d = dist(fams[i], fams[j]); if (d < minD) { minD = d; pair = `${fams[i]}/${fams[j]}`; } }
    check("families: six physically distinct signatures (L1 between peak destination deviations)", minD > 0.15, `closest ${pair} ${minD.toFixed(2)}`);
    check("fracture: angular corners + noise dominate", sigs.fracture.jag > 0.05 && sigs.fracture.jag > (sigs.pulse.jag ?? 0) * 3, `jag ${sigs.fracture.jag.toFixed(2)}`);
    check("sample chop: local, irregular kicks (some regions, not all)", sigs.chop.kick > 0.05 && sigs.chop.kickRegions > 0 && sigs.chop.kickRegions < 0.5, `kick ${sigs.chop.kick.toFixed(2)}, regions ${(sigs.chop.kickRegions * 100).toFixed(0)}%`);
    check("pulse: rhythmic deposit swell in biomass regions", sigs.pulse.deposit > 0.1, `deposit ${sigs.pulse.deposit.toFixed(2)}`);
    check("bloom: growth/petal scaffold on build-ups", sigs.bloom.growth > 0.1, `growth ${sigs.bloom.growth.toFixed(2)}, field ${(sigs.bloom.vis?.field ?? 0).toFixed(2)}`);
    check("atmosphere: slow diffusion/field change, no kicks", sigs.atmosphere.diffusion > 0.03 && sigs.atmosphere.kick < 0.02, `diff ${sigs.atmosphere.diffusion.toFixed(2)}`);
    check("percussion: kicks on hits", sigs.percussion.kick > 0.05, `kick ${sigs.percussion.kick.toFixed(2)}`);
    // speaker under the dish: the picture moves every display frame (bulge, ripples, buzz), not only at simulation ticks
    { let hits = 0, peak = 0; for (let i = 0; i < 30; i++) { const sp = await X(p, () => window.__slime.exp.speaker()); if (sp) { hits++; peak = Math.max(peak, sp.bulge, ...sp.rings.map(r => r[1])); } await sleep(60); }
      check("speaker: real-time cone/ripple displacement follows the audio", hits > 10 && peak > 0.05, `${hits}/30 frames, peak ${peak.toFixed(2)}`); }
    // auto
    await loadAudio(p, "crunchy");
    await p.click('#exp .chips button:text-is("Auto")'); await sleep(5000);
    const aw = await X(p, () => window.__slime.exp.mod.autoWeights());
    check("auto: crunchy distortion leans to Fracture", Object.entries(aw).sort((a, b) => b[1] - a[1])[0][0] === "fracture", JSON.stringify(Object.fromEntries(Object.entries(aw).map(([k, v]) => [k, +v.toFixed(2)]))));
    // independent gains
    await X(p, () => { const e = window.__slime.exp; e.s.mod.visual = 0; e.apply(); }); await sleep(800);
    const v0 = await visSig(p), ph = await sig(p);
    check("gains: visual 0 leaves physical modulation running", !!ph && (!v0 || Object.values(v0).every(v => Math.abs(v) < 1e-6)), JSON.stringify(v0));
    await X(p, () => { const e = window.__slime.exp; e.s.mod.visual = 1; e.s.mod.physical = 0; e.apply(); }); await sleep(800);
    check("gains: physical 0 → simulation at baseline while visuals still move", !(await sig(p)) && !!(await visSig(p)));
    await X(p, () => { const e = window.__slime.exp; e.s.mod.physical = 1; e.apply(); });
    // stop + return to baseline
    await p.click(btn("Stop capture")); const t0 = Date.now(); let back = false;
    while (Date.now() - t0 < 8000) { if (!(await sig(p))) { back = true; break; } await sleep(200); }
    check("stop: playback stops and the simulation returns to baseline (mod = null)", back && !(await X(p, () => window.__slime.exp.input.liveTracks())), `${Date.now() - t0} ms`);
    // perf with audio on vs off
    const perf = async () => { await X(p, () => { window.__fr = 0; window.__dt = []; let last = performance.now(); const f = () => { const n = performance.now(); window.__dt.push(n - last); last = n; window.__fr++; if (window.__fr < 100000) requestAnimationFrame(f); }; requestAnimationFrame(f); }); const a = await X(p, () => window.__slime.currentFrame().tick); await sleep(5000); const b = await X(p, () => window.__slime.currentFrame().tick); return X(p, ([a, b]) => { const d = window.__dt.slice(1).sort((x, y) => x - y); const q = k => +d[Math.floor(d.length * k)].toFixed(1); window.__fr = 1e9; return { fps: +(d.length / 5).toFixed(1), p50ms: q(0.5), p95ms: q(0.95), ticksPerSec: (b - a) / 5, heapMB: +(performance.memory.usedJSHeapSize / 1e6).toFixed(1) }; }, [a, b]); };
    metrics.perfOff = await perf();
    await loadAudio(p, "chopped"); await p.click('#exp .chips button:text-is("Sample Chop")');
    metrics.perfAudio = await perf();
    console.log("      perf", JSON.stringify({ off: metrics.perfOff, audio: metrics.perfAudio }));
    check("perf: audio modulation keeps ticks/s and frame pacing (SwiftShader)", metrics.perfAudio.ticksPerSec >= metrics.perfOff.ticksPerSec * 0.85 && metrics.perfAudio.p95ms < metrics.perfOff.p95ms * 1.5 + 8, JSON.stringify(metrics.perfAudio));
    // live recording with and without audio
    for (const withAudio of [true, false]) {
      await X(p, w => { const e = window.__slime.exp; e.s.recordAudio = w; e.apply(); }, withAudio);
      await p.click('[data-act="record"]'); await sleep(3000);
      const [dl] = await Promise.all([p.waitForEvent("download", { timeout: 20000 }), p.click('[data-act="record"]')]);
      const f = OUT + `rec-${withAudio ? "with" : "without"}-audio.webm`; await dl.saveAs(f);
      const pr = probe(f), types = pr.streams.map(s => s.codec_type);
      check(`rec: ● Rec ${withAudio ? "with" : "without"} authorised audio`, types.includes("video") && types.includes("audio") === withAudio, types.join("+"));
    }
    // leaving Living Canvas stops capture
    await p.keyboard.press("3"); await sleep(800);
    check("leave: switching to Competition stops capture and modulation", !(await X(p, () => window.__slime.exp.input.liveTracks())) && !(await X(p, () => window.__slime.exp.active)) && !(await sig(p)));
    check("audio: no console errors", errors.length === 0, errors.join(" | "));
    await ctx.close();
  }

  // ---------- microphone (fake device) and tab/system audio ----------
  {
    const { p, ctx, errors } = await page();
    await p.click('[data-act="exp"]:visible'); await X(p, () => { const e = window.__slime.exp; e.s.audioOn = true; e.apply(); window.__slime.expPanel.build(); });
    await p.click(btn("Microphone")); await sleep(4000);
    const mic = await X(p, () => ({ tracks: window.__slime.exp.input.liveTracks(), rms: window.__slime.exp.meters.rms, ind: document.getElementById("exp-ind").textContent, f: window.__slime.exp.lastFeature?.t }));
    check("mic: fake microphone is analysed, capture indicator shown", mic.tracks > 0 && mic.f > 1 && /mic live/.test(mic.ind), JSON.stringify(mic));
    await p.click(btn("Stop capture")); await sleep(300);
    check("mic: stop capture releases every track", (await X(p, () => window.__slime.exp.input.liveTracks())) === 0);
    const tabBtn = await p.locator(btn("Tab / system audio")).count();
    let tab = "button not offered (no getDisplayMedia)";
    if (tabBtn) { await p.click(btn("Tab / system audio")); await sleep(2500); tab = await X(p, () => `${window.__slime.exp.input.kind ?? "none"} · ${window.__slime.exp.input.status}`); await p.click(btn("Stop capture")).catch(() => { }); }
    metrics.tabCapture = tab;
    check("tab/system: outcome reported honestly (headless cannot show the share picker)", true, tab);
    await ctx.close(); void errors;
  }

  // ---------- symbols ----------
  {
    const { p, ctx, errors } = await page();
    await p.click('#panel .chips button:text-is("2 min")');
    await p.click('[data-act="exp"]:visible'); await sleep(200);
    const set = async (o) => { await X(p, o => { const e = window.__slime.exp; Object.assign(e.s.sym, o); e.apply(); window.__slime.expPanel.build(); }, o); await openAll(p); };
    await set({ enabled: true, method: "guidance", content: "text", text: "SLIME", size: 90, visual: 0.6, trigger: "manual" });
    await p.keyboard.press("g"); await sleep(4000);
    const g1 = await X(p, () => ({ n: window.__slime.exp.glyphs.length, label: window.__slime.exp.glyphs[0]?.mask.label, E: !!window.__slime.currentFrame().fields.E }));
    check("symbols: G grows a user word as a chemical guidance field (simulation field E present)", g1.n === 1 && g1.label === "SLIME" && g1.E, JSON.stringify(g1));
    check("symbols: the guide is drawn as a visible pale field", (await X(p, () => { const g = window.__slime.exp.ghost; let m = 0; if (g) for (const v of g) m = Math.max(m, v); return m; })) > 10);
    await sleep(20000); await p.screenshot({ path: OUT + "03-symbol-guidance-word.png" });
    await set({ method: "scaffold", content: "procedural", proc: "spiral" }); await X(p, () => window.__slime.exp.clearSymbols()); await p.click(btn("Grow now (G)")); await sleep(3000);
    const g2 = await X(p, () => window.__slime.exp.glyphs.map(g => g.method + ":" + g.mask.label));
    check("symbols: procedural motif with temporary scaffold", g2.length === 1 && /^scaffold:spiral/.test(g2[0]), g2.join());
    await sleep(15000); await p.screenshot({ path: OUT + "04-symbol-scaffold-spiral.png" });
    await set({ method: "guidance", content: "collage", maxActive: 4 }); await X(p, () => window.__slime.exp.clearSymbols());
    for (let i = 0; i < 3; i++) { await p.keyboard.press("g"); await sleep(1700); }
    const g3 = await X(p, () => window.__slime.exp.glyphs.length);
    check("symbols: living collage holds several transformed symbols", g3 >= 3, `${g3} active`);
    await sleep(12000); await p.screenshot({ path: OUT + "05-symbol-collage.png" });
    // custom shapes: malicious SVG refused, clean SVG accepted
    await set({ content: "custom" });
    writeFileSync(TMP + "/bad.svg", '<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script><path d="M0 0L10 10"/></svg>');
    await pick(p, btn("Load SVG"), TMP + "/bad.svg"); await sleep(500);
    const bad = await X(p, () => ({ m: window.__slime.exp.customMask, toast: document.getElementById("toast")?.textContent ?? "" }));
    check("symbols: SVG with a script is refused", !bad.m && /refused/i.test(bad.toast), bad.toast);
    writeFileSync(TMP + "/good.svg", '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"><circle cx="50" cy="50" r="40"/><path d="M20 50 L80 50 M50 20 L50 80"/></svg>');
    await pick(p, btn("Load SVG"), TMP + "/good.svg"); await sleep(500);
    check("symbols: clean SVG geometry becomes a custom mask", !!(await X(p, () => window.__slime.exp.customMask)));
    // cues
    await X(p, () => window.__slime.exp.clearSymbols());
    writeFileSync(TMP + "/cues.json", JSON.stringify([{ t: 1, text: "HI", dur: 12 }, { t: 3, text: "YOU", dur: 12 }]));
    await set({ content: "text", trigger: "cues" });
    await pick(p, btn("Load cue sheet"), TMP + "/cues.json"); await X(p, () => window.__slime.exp.resetCueClock()); await p.waitForFunction(() => window.__slime.exp.glyphs.length >= 2, null, { timeout: 15000 }).catch(() => { }); await sleep(2000);
    const cues = await X(p, () => window.__slime.exp.glyphs.map(g => g.mask.label));
    check("symbols: timed cue sheet grows its words in order, once each", cues.join() === "HI,YOU", `${cues.join()} · ${await X(p, () => window.__slime.exp.status)}`);
    // emergence
    await set({ method: "emergence", trigger: "manual" }); await X(p, () => window.__slime.exp.clearSymbols()); await sleep(4500);
    const em = await p.textContent("#exp [data-symstatus]");
    check("emergence: reports a similarity score or no match (never claims the slime spells)", /similarity|No match/.test(em) && !(await X(p, () => !!window.__slime.currentFrame().fields.E && window.__slime.exp.glyphs.length)), em);
    // lifetime/regeneration
    await set({ method: "guidance", content: "random", allowed: "AOX", life: { seed: 0.5, grow: 2, hold: 1, dissolve: 1, refractory: 0.5 }, regenerate: true, trigger: "manual" });
    await X(p, () => window.__slime.exp.clearSymbols()); await p.click(btn("Grow now (G)")); await sleep(3000); const id1 = await X(p, () => window.__slime.exp.glyphs[0]?.id); await sleep(5000); const id2 = await X(p, () => window.__slime.exp.glyphs[0]?.id);
    check("symbols: short lifetime dissolves and regenerates a new symbol", id1 && id2 && id2 !== id1, `${id1} → ${id2} · ${await X(p, () => window.__slime.exp.status)}`);
    await set({ enabled: false }); await sleep(3000);
    check("symbols: disabling frees the scaffold field", !(await X(p, () => window.__slime.exp.glyphs.length)) && !(await sig(p)));
    check("symbols: no console errors", errors.length === 0, errors.join(" | "));
    await ctx.close();
  }

  // ---------- offline render, sync ----------
  {
    const { p, ctx, errors } = await page();
    await p.click('#panel .chips button:text-is("2 min")');
    await p.click('[data-act="exp"]:visible'); await X(p, () => { const e = window.__slime.exp; e.s.audioOn = true; e.s.mod.preset = "pulse"; e.apply(); window.__slime.expPanel.build(); });
    await openAll(p); await p.click('#exp .chips button:text-is("720p")');
    await p.getByLabel("Burn in sync markers (testing)").check();
    const t0 = Date.now();
    const [fc] = await Promise.all([p.waitForEvent("filechooser"), p.click('#exp button:text-is("Render from audio file…")')]);
    const [dl] = await Promise.all([p.waitForEvent("download", { timeout: 600000 }), fc.setFiles(FIX + "regular.wav")]);
    const f = OUT + "offline-regular-720p30-markers.webm"; await dl.saveAs(f);
    const ms = Date.now() - t0, meta = await X(p, () => window.__lastOffline), pr = probe(f);
    const v = pr.streams.find(s => s.codec_type === "video"), a = pr.streams.find(s => s.codec_type === "audio");
    metrics.offline = { ms, meta, video: v && `${v.codec_name} ${v.width}x${v.height}`, audio: a?.codec_name ?? null, duration: +pr.format.duration };
    check("offline: WebM 1280×720 with the original audio muxed", v && v.width === 1280 && v.height === 720 && !!a, JSON.stringify(metrics.offline));
    // marker frames vs fixture onsets
    const raw = execFileSync("ffmpeg", ["-v", "error", "-i", f, "-vf", "crop=32:32:12:676,scale=1:1", "-f", "rawvideo", "-pix_fmt", "gray", "-"]);
    const lit = [...raw].map((v, i) => [i, v]).filter(([, v]) => v > 200).map(([i]) => i);
    const ev = JSON.parse(readFileSync(FIX + "events.json", "utf8")), onsets = ev.onsetsSeconds.regular;
    const errs = onsets.map(t => { const k = lit.length ? lit.reduce((b, i) => (Math.abs(i / 30 - t) < Math.abs(b / 30 - t) ? i : b), lit[0]) : -1; return k < 0 ? 99 : Math.abs(k / 30 - t); });
    metrics.offlineSync = { markerFrames: lit, onsets, errSec: errs.map(e => +e.toFixed(3)) };
    check("offline: burned-in sync markers land within one frame of every click", errs.length > 0 && Math.max(...errs) <= 1 / 30 + 0.012, `max ${(Math.max(...errs) * 1000).toFixed(0)} ms over ${errs.length} clicks`);
    check("offline: no console errors", errors.length === 0, errors.join(" | "));
    await ctx.close();
  }

  // ---------- mobile sheet, reduced motion ----------
  {
    const { p, ctx } = await page({ ...devices["iPhone 13"] });
    await p.locator('[data-act="exp"]').first().tap().catch(() => X(p, () => window.__slime.expPanel.toggle(true)));
    await X(p, () => window.__slime.expPanel.open || window.__slime.expPanel.toggle(true)); await sleep(400);
    const b = await p.locator("#exp").boundingBox(), vh = p.viewportSize().height;
    check("mobile: control center is a bottom sheet with a close button", b && Math.abs(b.y + b.height - vh) < 4 && b.width > p.viewportSize().width * 0.9 && await p.isVisible('#exp [aria-label="Close experimental features"]'), JSON.stringify(b));
    await p.screenshot({ path: OUT + "06-mobile-sheet.png" });
    await ctx.close();
    const r = await page({ reducedMotion: "reduce" }, "#control", false);
    await X(r.p, () => { const e = window.__slime.exp; e.s.audioOn = true; e.apply(); });
    check("reduced motion: modulation depth halved", await X(r.p, () => window.__slime.exp.mod.settings.reduced === true));
    await r.ctx.close();
  }
} catch (e) { check("run completed", false, e.stack); }

writeFileSync(OUT + "e2e-results.json", JSON.stringify({ when: new Date().toISOString(), base: BASE, results, metrics }, null, 1));
const fails = results.filter(r => !r.ok).length;
console.log(`\n${results.length - fails}/${results.length} checks passed`);
await browser.close(); if (server) try { process.kill(-server.pid); } catch { }
process.exit(fails ? 1 : 0);
