// End-to-end acceptance run for the slime app against the production build:
//   npm run build && npm run test:e2e:slime
// Starts `vite preview`, drives Chromium (SwiftShader WebGL2) with Playwright, saves screenshots to
// docs/slime/screenshots/ and measurements to docs/slime/e2e-results.json. Set BASE to test a deployed URL.
import { spawn } from "node:child_process";
import { createRequire } from "node:module";
import { mkdirSync, writeFileSync, statSync, readdirSync } from "node:fs";
const require = createRequire(import.meta.url);
const { chromium, devices } = require("playwright");

const PORT = 4174, BASE = process.env.BASE ?? `http://localhost:${PORT}/apps/slime/`;
const OUT = new URL("../docs/slime/", import.meta.url).pathname, SHOTS = OUT + "screenshots/";
mkdirSync(SHOTS, { recursive: true });
const ARGS = ["--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"];
const sleep = ms => new Promise(r => setTimeout(r, ms));
const results = [], metrics = {};
const check = (name, ok, detail = "") => { results.push({ name, ok: !!ok, detail: String(detail) }); console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? `  (${detail})` : ""}`); };

let server = null;
if (!process.env.BASE) {
  server = spawn("npx", ["vite", "preview", "--port", String(PORT), "--strictPort"], { stdio: "ignore", detached: true });
  for (let i = 0; i < 60; i++) { try { if ((await fetch(BASE)).ok) break; } catch { } await sleep(500); }
}
const browser = await chromium.launch({ args: ARGS, proxy: process.env.BASE && process.env.HTTPS_PROXY ? { server: process.env.HTTPS_PROXY } : undefined });

async function page(opts = {}, hash = "") {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, acceptDownloads: true, ...opts });
  const p = await ctx.newPage(), errors = [];
  p.on("console", m => m.type() === "error" && errors.push(m.text())); p.on("pageerror", e => errors.push(String(e)));
  p.on("response", r => r.status() >= 400 && errors.push(`${r.status()} ${r.url()}`));
  await p.goto(BASE + hash); await p.waitForFunction(() => window.__slime?.currentFrame());
  return { p, ctx, errors };
}
const tick = p => p.evaluate(() => window.__slime.currentFrame().tick);

try {
  // ---------- landing, live colony ----------
  {
    const { p, ctx, errors } = await page();
    const t0 = await tick(p); await sleep(3000); const t1 = await tick(p);
    check("landing: live colony runs behind the title", t1 > t0 && await p.isVisible("#landing h2"), `ticks ${t0}→${t1}`);
    const fonts = await p.evaluate(async () => { await document.fonts.ready; return document.fonts.check('16px "BIZ UDMincho"'); });
    check("landing: BIZ UDMincho loaded; three entries; back link to the hub", fonts && (await p.locator(".entries button").count()) === 3 && (await p.getAttribute(".back", "href")) === "../../#/project/this-slime-has-no-brain");
    check("landing: no video link while no URL is supplied", await p.locator("#video-link").isHidden());
    check("renderer: WebGL2 in use", (await p.evaluate(() => window.__slime.renderer())) === "webgl2");
    await sleep(9000);
    await p.screenshot({ path: SHOTS + "01-landing.png" });
    // throughput and frame rate (SwiftShader software GPU: a floor, not a device measurement)
    const a = await p.evaluate(() => ({ t: window.__slime.currentFrame().tick, n: window.__slime.currentFrame().n, ms: performance.now() }));
    await p.evaluate(() => { window.__fr = 0; const f = () => { window.__fr++; requestAnimationFrame(f); }; requestAnimationFrame(f); });
    await sleep(5000);
    const b = await p.evaluate(() => ({ t: window.__slime.currentFrame().tick, ms: performance.now(), fr: window.__fr, heap: performance.memory?.usedJSHeapSize ?? null }));
    metrics.landing = { ticksPerSecond: +((b.t - a.t) / ((b.ms - a.ms) / 1000)).toFixed(1), rafPerSecond: +(b.fr / ((b.ms - a.ms) / 1000)).toFixed(1), agents: a.n, jsHeapMB: b.heap && +(b.heap / 1e6).toFixed(1), target: "60 ticks/s at 1×" };
    console.log("      metrics", JSON.stringify(metrics.landing));
    check("landing: no console errors or failed requests", errors.length === 0, errors.join(" | "));
    await ctx.close();
  }

  // ---------- Living Canvas ----------
  {
    const { p, ctx, errors } = await page({}, "#canvas");
    await sleep(12000);
    check("canvas: opens from the hash with the art panel", (await p.getAttribute("body", "data-mode")) === "canvas" && await p.isVisible("#panel"));
    check("canvas: five view presets incl. combined, eight palettes, five art presets", (await p.locator('#panel .chips').first().locator("button").count()) === 5 && (await p.locator(".swatches button").count()) === 8 && (await p.locator(".thumbs button").count()) === 5);
    await p.waitForSelector(".thumbs img", { timeout: 15000 }).catch(() => {});
    check("canvas: art preset thumbnails rendered from the live run", (await p.locator(".thumbs img").count()) === 5);
    await p.screenshot({ path: SHOTS + "02-canvas-panel.png" });
    // physics vs look separation: changing a colour does not change the simulation parameters
    const before = await p.evaluate(() => JSON.stringify(window.__slime.S.params));
    await p.locator('.swatches button:has-text("Lavender")').click();
    const after = await p.evaluate(() => JSON.stringify(window.__slime.S.params));
    check("canvas: palette change is visual only (physics untouched)", before === after);
    await p.keyboard.press("h"); await sleep(600);
    await p.screenshot({ path: SHOTS + "03-art-fullscreen-lavender.png" });
    for (const [v, f] of [["Chemical only", "04-view-chemical"], ["Biomass only", "05-view-biomass"], ["Particles only", "06-view-particles"], ["Transport network only", "07-view-veins"]]) {
      await p.keyboard.press("h"); await p.click(`#panel .chips button:text-is("${v}")`); await p.keyboard.press("h"); await sleep(500);
      await p.screenshot({ path: SHOTS + f + ".png" });
    }
    await p.keyboard.press("h"); await p.click('#panel .chips button:text-is("Combined")');
    // exports: 1080p landscape, 4K portrait
    for (const [res, asp] of [["1080p", "16:9"], ["4K", "9:16"]]) {
      await p.click(`#panel .chips button:text-is("${res}")`); await p.click(`#panel .chips button:text-is("${asp}")`);
      const [dl] = await Promise.all([p.waitForEvent("download", { timeout: 60000 }), p.click('button:text-is("Save PNG")')]);
      const path = SHOTS + `export-${res}-${asp.replace(":", "x")}.png`; await dl.saveAs(path);
      const info = await p.evaluate(() => window.__lastExport);
      const png = await import("node:fs").then(fs => fs.readFileSync(path)), w = png.readUInt32BE(16), hh = png.readUInt32BE(20);
      metrics[`export_${res}_${asp}`] = { width: w, height: hh, ms: Math.round(info.ms), bytes: statSync(path).size };
      check(`canvas: ${res} ${asp} PNG export has the right size`, (res === "1080p" ? w === 1920 && hh === 1080 : w === 2160 && hh === 3840), `${w}×${hh}, ${Math.round(info.ms)} ms, ${(statSync(path).size / 1e6).toFixed(1)} MB`);
    }
    // recording with cancel and with completion
    const canRec = await p.evaluate(() => typeof MediaRecorder !== "undefined");
    if (canRec) {
      await p.click('button:text-is("Record live")'); await sleep(2500);
      const [dl] = await Promise.all([p.waitForEvent("download", { timeout: 20000 }).catch(() => null), p.evaluate(() => window.__slime.stopRecording())]);
      await p.click('button:text-is("Record live")'); await sleep(1200);
      const cancelled = await Promise.race([p.waitForEvent("download", { timeout: 3000 }).then(() => false).catch(() => true), p.click('#panel button:text-is("Cancel")').then(() => new Promise(r => setTimeout(() => r(true), 3500)))]);
      check("canvas: cancelling a recording saves nothing", cancelled);
      check("canvas: live recording produces a video file", !!dl, dl ? await dl.suggestedFilename() : "no download (see limitations)");
    }
    check("canvas: no console errors", errors.length === 0, errors.join(" | "));
    await ctx.close();
  }

  // ---------- Laboratory ----------
  {
    const { p, ctx, errors } = await page({}, "#lab");
    await sleep(4000);
    const box = await p.evaluate(() => { const [x, y] = window.__slime.toScreen(120, 140); const [x2] = window.__slime.toScreen(160, 140); return { x, y, x2 }; });
    await p.click('.tools button:has-text("Wall")');
    const wallsBefore = await p.evaluate(() => window.__slime.S.map.env.reduce((s, v) => s + (v === 1), 0));
    await p.mouse.move(box.x, box.y); await p.mouse.down(); await p.mouse.move(box.x2, box.y, { steps: 8 }); await p.mouse.up();
    const wallsAfter = await p.evaluate(() => window.__slime.S.map.env.reduce((s, v) => s + (v === 1), 0));
    await p.keyboard.press("Control+z");
    const wallsUndo = await p.evaluate(() => window.__slime.S.map.env.reduce((s, v) => s + (v === 1), 0));
    await p.keyboard.press("Control+Shift+z");
    const wallsRedo = await p.evaluate(() => window.__slime.S.map.env.reduce((s, v) => s + (v === 1), 0));
    check("lab: wall tool paints; undo and redo restore", wallsAfter > wallsBefore && wallsUndo === wallsBefore && wallsRedo === wallsAfter, `${wallsBefore}→${wallsAfter}→${wallsUndo}→${wallsRedo}`);
    await sleep(800);
    const blockedAgents = await p.evaluate(() => { const f = window.__slime.currentFrame(), env = window.__slime.S.map.env; let n = 0; for (let i = 0; i < f.agents.length; i += 2) if (env[Math.floor(f.agents[i + 1]) * f.w + Math.floor(f.agents[i])] === 1) n++; return n; });
    check("lab: no agent stands inside a wall after painting", blockedAgents === 0, `${blockedAgents}`);
    await p.click('button:text-is("Scientific")');
    check("lab: scientific mode shows every model parameter with units", (await p.locator('#panel input[type="number"]').count()) >= 25);
    await p.click('#panel .chips button:text-is("Trail")'); await sleep(300);
    check("lab: concentration heatmap with legend", await p.isVisible("#legend") && /Trail chemical/.test(await p.textContent("#legend")));
    await p.check('label:text-is("Extracted network") + input'); await p.check('label:text-is("Measured velocity") + input');
    await sleep(2500);
    await p.screenshot({ path: SHOTS + "08-lab-scientific.png" });
    await p.click('#panel .chips button:text-is("Off")');
    const [csv] = await Promise.all([p.waitForEvent("download"), p.click('button:text-is("CSV")')]);
    const csvPath = SHOTS + "../timeseries-sample.csv"; await csv.saveAs(csvPath);
    check("lab: CSV time series export", statSync(csvPath).size > 50);
    // checkpoint: save to IndexedDB, load, resumes at saved tick
    await p.evaluate(() => window.__slime.setRunning(false)); await sleep(300);
    const saved = await tick(p);
    await p.click('button:text-is("Save checkpoint")'); await sleep(800);
    await p.evaluate(() => window.__slime.setRunning(true)); await sleep(1500);
    await p.evaluate(() => window.__slime.setRunning(false)); await sleep(300);
    await p.click('#panel button:text-is("Load")'); await sleep(800);
    const resumed = await tick(p);
    check("lab: checkpoint saved on device and resumed at the saved tick", resumed === saved, `saved ${saved}, resumed ${resumed}`);
    // map presets
    for (const n of ["Tokyo-inspired (schematic)", "Maze"]) { await p.selectOption('#panel select.full', n); await sleep(1200); }
    await p.selectOption('#panel select.full', "Tokyo-inspired (schematic)"); await p.evaluate(() => window.__slime.setRunning(true)); await sleep(6000);
    check("lab: Tokyo map labelled as a schematic reconstruction, not surveyed", /schematic/i.test(await p.evaluate(() => window.__slime.S.map.name)) && /not surveyed/i.test(await p.textContent("#panel")));
    await p.screenshot({ path: SHOTS + "09-lab-tokyo.png" });
    check("lab: no console errors", errors.length === 0, errors.join(" | "));
    await ctx.close();
  }

  // ---------- Competition ----------
  {
    const { p, ctx, errors } = await page({}, "#compete");
    await p.evaluate(() => { window.__slime.compete.tickCap = 1500; window.__slime.compete.minTicks = 600; });
    await p.click('button:text-is("Start")'); await sleep(1500);
    await p.click('[data-act="panel"]'); await sleep(300);   // close the controls so every terminal is clickable
    const terms = await p.evaluate(() => window.__slime.compete.terminals.map(t => window.__slime.toScreen(t.x, t.y)));
    for (const [x, y] of terms) { await p.mouse.click(x, y); await sleep(700); }
    await p.keyboard.press("Enter");
    const hs = await p.evaluate(() => window.__slime.compete.scoreHuman());
    check("compete: human network drawn by clicking terminals connects all pairs", hs.K === 100 && hs.invalidEdges === 0, `K ${hs.K}, L ${hs.L.toFixed(1)}`);
    await p.screenshot({ path: SHOTS + "10-compete-draw.png" });
    await p.click('[data-act="panel"]'); await sleep(300);
    await p.click('button:has-text("Done: let the slime grow")');
    const t0 = Date.now();
    await p.waitForFunction(() => window.__slime.compete.phase === "results", null, { timeout: 240000 });
    metrics.competitionSeconds = Math.round((Date.now() - t0) / 1000);
    const r = await p.evaluate(() => ({ v: window.__slime.compete.verdict(), h: window.__slime.compete.humanScore, s: window.__slime.compete.slimeScore, tick: window.__slime.compete.convergedAt, to: window.__slime.compete.timedOut }));
    check("compete: slime run finishes, both scored with the same formula, verdict shown", !!r.v && (await p.isVisible("table.scores")) && r.h.formula === r.s.formula, `${r.v}; you S ${r.h.S.toFixed(2)} K ${r.h.K}; slime S ${r.s.S.toFixed(2)} K ${r.s.K}; tick ${r.tick}${r.to ? " (cap)" : ""}`);
    metrics.competition = { verdict: r.v, human: { S: r.h.S, K: r.h.K, L: r.h.L }, slime: { S: r.s.S, K: r.s.K, L: r.s.L }, tick: r.tick, timedOut: r.to };
    await p.click('button:text-is("Benchmark routes")'); await sleep(400);
    await p.screenshot({ path: SHOTS + "11-compete-results.png" });
    const [dl] = await Promise.all([p.waitForEvent("download"), p.click('button:text-is("Export results JSON")')]);
    await dl.saveAs(OUT + "competition-sample.json");
    check("compete: results JSON export", statSync(OUT + "competition-sample.json").size > 500);
    await p.click('button:text-is("Damage challenge")');
    await p.waitForFunction(() => window.__slime.compete.recovery, null, { timeout: 180000 });
    check("compete: damage and recovery scored separately", await p.isVisible('text=S after recovery'));
    await p.screenshot({ path: SHOTS + "12-compete-recovery.png" });
    check("compete: no console errors", errors.length === 0, errors.join(" | "));
    await ctx.close();
  }

  // ---------- mobile, touch, orientation, keyboard, reduced motion ----------
  {
    const { p, ctx, errors } = await page({ ...devices["iPhone 13"] });
    await sleep(6000);
    await p.screenshot({ path: SHOTS + "13-mobile-landing.png" });
    await p.tap('#landing [data-go="canvas"]'); await sleep(2500);
    const z0 = await p.evaluate(() => window.__slime.S.view.zoom);
    const cdp = await ctx.newCDPSession(p);
    const touch = (type, pts) => cdp.send("Input.dispatchTouchEvent", { type, touchPoints: pts });
    await touch("touchStart", [{ x: 150, y: 300, id: 1 }, { x: 230, y: 300, id: 2 }]);
    for (let k = 1; k <= 6; k++) await touch("touchMove", [{ x: 150 - k * 12, y: 300, id: 1 }, { x: 230 + k * 12, y: 300, id: 2 }]);
    await touch("touchEnd", []);
    const z1 = await p.evaluate(() => window.__slime.S.view.zoom);
    check("mobile: pinch zooms the canvas", z1 > z0 * 1.3, `${z0.toFixed(2)}→${z1.toFixed(2)}`);
    await p.screenshot({ path: SHOTS + "14-mobile-canvas.png" });
    await p.setViewportSize({ width: 844, height: 390 }); await sleep(1200);
    const ok = await p.evaluate(() => { const d = document.getElementById("dock").getBoundingClientRect(); return d.right <= innerWidth + 1 && d.bottom <= innerHeight + 1 && window.__slime.currentFrame().tick > 0; });
    check("mobile: landscape resize keeps the dock on screen and the run alive", ok);
    await p.screenshot({ path: SHOTS + "15-mobile-landscape.png" });
    check("mobile: no console errors", errors.length === 0, errors.join(" | "));
    await ctx.close();
  }
  {
    const { p, ctx, errors } = await page({ reducedMotion: "reduce" });
    const t0 = await tick(p); await sleep(2000); const t1 = await tick(p);
    check("reduced motion: starts paused with an explicit play button", t1 === t0 && await p.isVisible(".play-motion"));
    await p.click(".play-motion"); await sleep(1500);
    check("reduced motion: play starts the simulation", (await tick(p)) > t1);
    await p.evaluate(() => document.activeElement?.blur());
    await p.keyboard.press("2"); check("keyboard: 2 opens the Lab", (await p.getAttribute("body", "data-mode")) === "lab");
    await p.keyboard.press(" "); await sleep(400); const a = await tick(p); await sleep(800); check("keyboard: Space pauses", (await tick(p)) === a);
    await p.keyboard.press("s"); await sleep(600); check("keyboard: S steps one tick", (await tick(p)) === a + 1);
    await p.keyboard.press("?"); check("keyboard: ? opens help with the science explanation", await p.isVisible("#help") && /no brain/i.test(await p.textContent("#help")));
    check("reduced motion: no console errors", errors.length === 0, errors.join(" | "));
    await ctx.close();
  }
  // ---------- without WebGL ----------
  {
    const b2 = await chromium.launch({ args: ["--disable-webgl", "--disable-3d-apis"], proxy: process.env.BASE && process.env.HTTPS_PROXY ? { server: process.env.HTTPS_PROXY } : undefined });
    const ctx = await b2.newContext({ viewport: { width: 1200, height: 800 } }), p = await ctx.newPage(), errors = [];
    p.on("pageerror", e => errors.push(String(e)));
    await p.goto(BASE + "#canvas"); await p.waitForFunction(() => window.__slime?.currentFrame()); await sleep(5000);
    check("no WebGL: Canvas2D fallback renders and the run continues", (await p.evaluate(() => window.__slime.renderer())) === "canvas2d" && (await tick(p)) > 0 && errors.length === 0, errors.join(" | "));
    await p.screenshot({ path: SHOTS + "16-fallback-canvas2d.png" });
    await b2.close();
  }
} catch (e) {
  check("run completed without an exception", false, e.stack ?? e);
}
const dist = new URL("../dist/assets/", import.meta.url).pathname;
try { metrics.bundle = Object.fromEntries(readdirSync(dist).filter(f => /^(slime|worker)-.*\.(js|css)$/.test(f)).map(f => [f, statSync(dist + f).size])); } catch { }
writeFileSync(OUT + "e2e-results.json", JSON.stringify({ when: new Date().toISOString(), base: BASE, environment: "Chromium (Playwright) with SwiftShader software WebGL2 in a Linux container; not a physical device", results, metrics }, null, 1));
await browser.close(); if (server) process.kill(-server.pid);
const failed = results.filter(r => !r.ok).length;
console.log(`\n${results.length - failed}/${results.length} checks passed`);
process.exit(failed ? 1 : 0);
