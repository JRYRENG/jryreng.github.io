// Evidence videos for patch 03: the real app (Living Canvas › Control) renders a fixture offline to WebM with its audio muxed in.
// Same seed and the same warm-up for every clip, so clips differ only by the music settings (and by the build when BASE is set).
//   npm run build && node tests/evidence-p03.mjs <out.webm> <fixture.wav> [preset] [physical] [visual] [seconds] [warmTicks]
// BASE=http://localhost:4177/apps/slime/ renders with another build (e.g. the previous preview, for "before").
import { spawn } from "node:child_process";
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
const { chromium } = require("playwright");

const [out, fixture, preset = "auto", phys = "1", vis = "0.7", secs = "12", warm = "1500"] = process.argv.slice(2);
const PORT = 4178, BASE = process.env.BASE ?? `http://localhost:${PORT}/apps/slime/`;
const sleep = ms => new Promise(r => setTimeout(r, ms));
let server = null;
if (!process.env.BASE) {
  server = spawn("npx", ["vite", "preview", "--port", String(PORT), "--strictPort", "--bypass-lock"], { stdio: "ignore", detached: true });
  for (let i = 0; i < 60; i++) { try { if ((await fetch(BASE)).ok) break; } catch { } await sleep(500); }
}
const browser = await chromium.launch({ args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist", "--autoplay-policy=no-user-gesture-required"] });
try {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, acceptDownloads: true });
  const p = await ctx.newPage(); p.on("pageerror", e => console.error("pageerror", String(e)));
  await p.goto(BASE + "#control"); await p.waitForFunction(() => window.__slime?.currentFrame()?.n > 0, null, { timeout: 30000 });
  await p.evaluate(async t => { const s = window.__slime; s.setRunning(false); await s.call("fast", { ticks: t }); }, +warm);
  await p.click('[data-act="exp"]:visible');
  await p.evaluate(([preset, phys, vis]) => { const e = window.__slime.exp; e.s.audioOn = true; Object.assign(e.s.mod, { preset, physical: +phys, visual: +vis, master: 1 }); e.apply(); window.__slime.expPanel.build(); }, [preset, phys, vis]);
  await p.evaluate(() => document.querySelectorAll("#exp details").forEach(d => { d.open = true; }));
  await p.click('#exp .chips button:text-is("720p")');
  await p.evaluate(s => { const r = [...document.querySelectorAll("#exp input[type=range]")].find(i => i.closest(".row")?.textContent?.includes("Duration cap")); if (r) { r.max = "600"; r.value = String(s); r.dispatchEvent(new Event("input", { bubbles: true })); } }, +secs);
  const t0 = Date.now();
  const [fc] = await Promise.all([p.waitForEvent("filechooser"), p.click('#exp button:text-is("Render from audio file…")')]);
  const [dl] = await Promise.all([p.waitForEvent("download", { timeout: 3600000 }), fc.setFiles(fixture)]);
  await dl.saveAs(out);
  console.log(JSON.stringify({ out, fixture, preset, phys: +phys, vis: +vis, secs: +secs, warm: +warm, renderMs: Date.now() - t0, meta: await p.evaluate(() => window.__lastOffline) }));
} finally { await browser.close(); if (server) process.kill(-server.pid); }
