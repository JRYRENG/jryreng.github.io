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

const ticksPerSecond = async (p, ms) => { const a = await p.evaluate(() => ({ t: window.__slime.currentFrame().tick, ms: performance.now() })); await sleep(ms); const b = await p.evaluate(() => ({ t: window.__slime.currentFrame().tick, ms: performance.now() })); return (b.t - a.t) / ((b.ms - a.ms) / 1000); };
const gridClick = async (p, x, y) => { const [sx, sy] = await p.evaluate(([x, y]) => window.__slime.toScreen(x, y), [x, y]); await p.mouse.click(sx, sy); await sleep(350); };

try {
  // ---------- landing, live colony ----------
  {
    const { p, ctx, errors } = await page();
    const t0 = await tick(p); await sleep(3000); const t1 = await tick(p);
    check("landing: live colony grows slowly behind the title", t1 > t0 && await p.isVisible("#landing h2"), `ticks ${t0}→${t1}`);
    const fonts = await p.evaluate(async () => { await document.fonts.ready; return document.fonts.check('16px "BIZ UDMincho"'); });
    const entries = await p.locator(".entries button").allTextContents();
    check("landing: BIZ UDMincho; two entries (Living Canvas, Competition), no Laboratory; back link to the hub", fonts && entries.length === 2 && /Living Canvas/.test(entries[0]) && /Competition/.test(entries[1]) && (await p.getAttribute(".back", "href")) === "../../#/project/this-slime-has-no-brain", entries.join(" / "));
    check("landing: no video link while no URL is supplied", await p.locator("#video-link").isHidden());
    check("renderer: WebGL2 in use", (await p.evaluate(() => window.__slime.renderer())) === "webgl2");
    await sleep(6000);
    await p.screenshot({ path: SHOTS + "01-landing.png" });
    await p.evaluate(() => { window.__fr = 0; const f = () => { window.__fr++; requestAnimationFrame(f); }; requestAnimationFrame(f); });
    const t2 = performance.now(), tps = await ticksPerSecond(p, 5000), fr = await p.evaluate(() => window.__fr), heap = await p.evaluate(() => performance.memory?.usedJSHeapSize ?? null);
    metrics.landing = { ticksPerSecond: +tps.toFixed(1), rafPerSecond: +(fr / ((performance.now() - t2) / 1000)).toFixed(1), agents: await p.evaluate(() => window.__slime.currentFrame().n), jsHeapMB: heap && +(heap / 1e6).toFixed(1), target: "8 ticks/s (one 4,800-tick story over 10 minutes)" };
    console.log("      metrics", JSON.stringify(metrics.landing));
    check("landing: no console errors or failed requests", errors.length === 0, errors.join(" | "));
    await ctx.close();
  }

  // ---------- Living Canvas: Build ----------
  {
    const { p, ctx, errors } = await page();
    await p.click('#landing [data-go="build"]'); await sleep(1000);
    const empty = await p.evaluate(() => { const S = window.__slime.S, f = window.__slime.currentFrame(); return { mode: S.mode, colonies: S.map.colonies.length, food: S.map.food.length, n: f.n, tick: f.tick, running: S.running }; });
    check("build: Living Canvas opens on Build with an empty, paused dish (no slime)", empty.mode === "build" && !empty.colonies && !empty.food && !empty.n && !empty.tick && !empty.running, JSON.stringify(empty));
    check("build: tabs are Build and Control only", (await p.locator(".modes button").allTextContents()).join() === "Build,Control");
    await p.click('[data-act="panel"]'); await sleep(300);   // close the controls so every point is clickable
    await gridClick(p, 200, 140);   // spore is the default tool
    await p.click('[data-act="panel"]'); await sleep(300); await p.click('[data-tool="food"]'); await p.click('[data-act="panel"]'); await sleep(300);
    for (const [x, y] of [[80, 60], [320, 70], [340, 210], [70, 220], [200, 250]]) await gridClick(p, x, y);
    await p.click('[data-act="panel"]'); await sleep(300);
    const placed = await p.evaluate(() => ({ c: window.__slime.S.map.colonies.length, f: window.__slime.S.map.food.length }));
    check("build: places a spore and food", placed.c === 1 && placed.f === 5, JSON.stringify(placed));
    await p.click('[data-tool="wall"]');
    const box = await p.evaluate(() => { const [x, y] = window.__slime.toScreen(110, 150); const [x2] = window.__slime.toScreen(150, 150); return { x, y, x2 }; });
    const walls = () => p.evaluate(() => window.__slime.S.map.env.reduce((s, v) => s + (v === 1), 0));
    const w0 = await walls(); await p.mouse.move(box.x, box.y); await p.mouse.down(); await p.mouse.move(box.x2, box.y, { steps: 8 }); await p.mouse.up();
    const w1 = await walls(); await p.keyboard.press("Control+z"); const w2 = await walls(); await p.keyboard.press("Control+Shift+z"); const w3 = await walls();
    check("build: wall tool paints; undo and redo restore", w1 > w0 && w2 === w0 && w3 === w1, `${w0}→${w1}→${w2}→${w3}`);
    const tb = await tick(p); await sleep(1500);
    const terr = () => p.evaluate(() => window.__slime.S.map.env.reduce((s, v) => s + (v !== 0), 0));
    const tBefore = await terr(); await p.click('#panel button:text-is("Random terrain")'); await sleep(400); const tAfter = await terr();
    await p.click('#panel button:text-is("Undo")'); await sleep(300);
    check("build: random terrain adds lakes and walls; undo removes them", tAfter > tBefore + 1000 && (await terr()) === tBefore, `${tBefore} → ${tAfter} → ${await terr()}`);
    check("build: nothing grows while building", (await tick(p)) === tb && tb === 0);
    await p.screenshot({ path: SHOTS + "02-build.png" });
    check("build: scientific extras are collapsed under Advanced", !(await p.isVisible('button:text-is("Scientific")')) && await p.isVisible("details.adv > summary"));

    // ---------- Control ----------
    await p.click('button:has-text("Next: Control")'); await sleep(600);
    check("control: starts growing on arrival from Build, with the duration picker", (await p.getAttribute("body", "data-mode")) === "control" && await p.evaluate(() => window.__slime.S.running) && await p.isVisible('#panel button:text-is("Pause")') && await p.isVisible('#panel .chips button:text-is("10 min")'));
    const look = await p.evaluate(() => window.__slime.S.look);
    check("control: flat, still background by default (no chemical clouds, no animated grain)", !look.chemOn && !look.foodChemOn && look.grain === 0);
    const tps10 = await ticksPerSecond(p, 6000);
    await p.click('#panel .chips button:text-is("5 min")'); const tps5 = await ticksPerSecond(p, 4000);
    await p.click('#panel .chips button:text-is("10 min")');
    metrics.pacing = { "10 min": +tps10.toFixed(1), "5 min": +tps5.toFixed(1), storyTicks: 4800 };
    check("control: 10-minute pace ≈ 8 ticks/s, 5-minute ≈ 16 ticks/s", Math.abs(tps10 - 8) < 1.5 && Math.abs(tps5 - 16) < 2.5, `${tps10.toFixed(1)} / ${tps5.toFixed(1)} ticks/s`);
    const n = await p.evaluate(() => window.__slime.currentFrame().n);
    check("control: the spore releases agents and the colony grows", n > 100, `${n} agents`);
    const tk0 = await tick(p); await p.click('#panel button:text-is("+500 ticks")'); await sleep(8000);
    check("control: skip ahead fast-forwards the run", (await tick(p)) - tk0 >= 500, `${tk0} → ${await tick(p)}`);
    await p.click('#panel .chips button:text-is("2×")'); const tps2x = await ticksPerSecond(p, 3000); await p.click('#panel .chips button:text-is("1×")');
    check("control: 2× speed doubles the pace", Math.abs(tps2x - 16) < 3, `${tps2x.toFixed(1)} ticks/s`);
    const rs = await p.evaluate(() => ({ seed: window.__slime.S.seed, n: window.__slime.currentFrame().n }));
    await p.click('#panel button:text-is("Random")'); await sleep(1500);
    const rs2 = await p.evaluate(() => ({ seed: window.__slime.S.seed, n: window.__slime.currentFrame().n, tick: window.__slime.currentFrame().tick }));
    check("control: Reshape changes the seed of the running slime without restarting it", rs2.seed !== rs.seed && rs2.tick > 0 && rs2.n >= rs.n * 0.9, `${JSON.stringify(rs)} → ${JSON.stringify(rs2)}`);
    check("control: 2-minute duration and regrow toggle are offered", await p.isVisible('#panel .chips button:text-is("2 min")') && await p.isVisible('#panel .chips button:text-is("On")') && await p.isVisible('#panel button:text-is("New seed now")'));
    const before = await p.evaluate(() => JSON.stringify(window.__slime.S.params));
    await p.locator('.swatches button:has-text("Lavender")').click();
    check("control: palette change is visual only (physics untouched)", before === await p.evaluate(() => JSON.stringify(window.__slime.S.params)));
    check("control: six view presets, five art presets and eight palettes", (await p.locator('#panel .chips').nth(3).locator("button").count()) === 6 && (await p.locator(".swatches button").count()) === 13);
    await p.locator('.swatches button:has-text("Mint")').click();
    await sleep(20000);
    await p.screenshot({ path: SHOTS + "03-control.png" });
    await p.keyboard.press("h"); await sleep(400); await p.screenshot({ path: SHOTS + "04-art-fullscreen.png" }); await p.keyboard.press("h");
    for (const [v, f] of [["Biomass only", "05-view-biomass"], ["Particles only", "06-view-particles"], ["Transport network only", "07-view-veins"], ["Combined", "08-view-combined"]]) {
      await p.click(`#panel .chips button:text-is("${v}")`); await p.keyboard.press("h"); await sleep(500);
      await p.screenshot({ path: SHOTS + f + ".png" }); await p.keyboard.press("h");
    }
    await p.click('#panel .chips button:text-is("Organism")');
    // exports (under Advanced): 1080p landscape, 4K portrait
    await p.click("details.adv > summary");
    for (const [res, asp] of [["1080p", "16:9"], ["4K", "9:16"]]) {
      await p.click(`#panel .chips button:text-is("${res}")`); await p.click(`#panel .chips button:text-is("${asp}")`);
      const [dl] = await Promise.all([p.waitForEvent("download", { timeout: 60000 }), p.click('button:text-is("Save PNG")')]);
      const path = SHOTS + `export-${res}-${asp.replace(":", "x")}.png`; await dl.saveAs(path);
      const info = await p.evaluate(() => window.__lastExport);
      const png = await import("node:fs").then(fs => fs.readFileSync(path)), w = png.readUInt32BE(16), hh = png.readUInt32BE(20);
      metrics[`export_${res}_${asp}`] = { width: w, height: hh, ms: Math.round(info.ms), bytes: statSync(path).size };
      check(`control: ${res} ${asp} PNG export has the right size`, (res === "1080p" ? w === 1920 && hh === 1080 : w === 2160 && hh === 3840), `${w}×${hh}, ${Math.round(info.ms)} ms, ${(statSync(path).size / 1e6).toFixed(1)} MB`);
    }
    // the record button (top right): start, stop → file; start, cancel → nothing
    if (await p.evaluate(() => typeof MediaRecorder !== "undefined")) {
      await p.click('[data-act="record"]'); await sleep(2500);
      const label = await p.textContent('[data-act="record"]');
      const [dl] = await Promise.all([p.waitForEvent("download", { timeout: 20000 }).catch(() => null), p.click('[data-act="record"]')]);
      check("control: ● Rec button records the canvas and saves a video when stopped", !!dl && /■/.test(label), dl ? `${await dl.suggestedFilename()} (button showed "${label.trim()}")` : "no download");
      await p.click('[data-act="record"]'); await sleep(1200);
      const cancelled = await Promise.race([p.waitForEvent("download", { timeout: 3000 }).then(() => false).catch(() => true), p.click('#panel button:text-is("Cancel recording")').then(() => new Promise(r => setTimeout(() => r(true), 3500)))]);
      check("control: cancelling a recording saves nothing", cancelled);
    }
    check("canvas: no console errors", errors.length === 0, errors.join(" | "));
    // restart regrows from a new seed (same spores, different network); Home goes back and keeps the world
    const seedA = await p.evaluate(() => window.__slime.S.seed);
    await p.click('#dock [data-act="reset"]'); await sleep(500);
    const seedB = await p.evaluate(() => window.__slime.S.seed);
    check("control: restart regrows from a new random seed", seedA !== seedB, `${seedA} → ${seedB}`);
    const world = await p.evaluate(() => window.__slime.S.map.colonies.length + window.__slime.S.map.food.length);
    await p.click('.top-actions .home'); await sleep(600);
    const home = await p.evaluate(() => ({ mode: window.__slime.S.mode, hash: location.hash }));
    await p.click('#landing [data-go="build"]'); await sleep(600);
    const back = await p.evaluate(() => window.__slime.S.map.colonies.length + window.__slime.S.map.food.length);
    check("header: Home returns to the landing page and the Living Canvas world is kept", home.mode === "landing" && home.hash === "" && back === world, `${JSON.stringify(home)}, world ${world} → ${back}`);
    await p.click('.modes [data-go="control"]'); await sleep(500);

    // ---------- Build → Advanced (the former laboratory) ----------
    await p.click('.modes [data-go="build"]'); await sleep(500);
    check("build: returning to Build pauses the run", !(await p.evaluate(() => window.__slime.S.running)));
    if (!(await p.locator("details.adv[open]").count())) await p.click("details.adv > summary");
    await p.click('button:text-is("Scientific")');
    check("build advanced: scientific mode shows every model parameter with units", (await p.locator('#panel input[type="number"]').count()) >= 25);
    await p.click('#panel .chips button:text-is("Trail")'); await sleep(300);
    check("build advanced: concentration heatmap with legend", await p.isVisible("#legend") && /Trail chemical/.test(await p.textContent("#legend")));
    await p.click('#panel .chips button:text-is("Off")');
    const [csv] = await Promise.all([p.waitForEvent("download"), p.click('button:text-is("CSV")')]);
    const csvPath = SHOTS + "../timeseries-sample.csv"; await csv.saveAs(csvPath);
    check("build advanced: CSV time series export", statSync(csvPath).size > 50);
    const saved = await tick(p);
    await p.click('button:text-is("Save checkpoint")'); await sleep(800);
    await p.evaluate(() => window.__slime.setRunning(true)); await sleep(1500); await p.evaluate(() => window.__slime.setRunning(false)); await sleep(300);
    await p.click('#panel button:text-is("Load")'); await sleep(800);
    const resumed = await tick(p);
    check("build advanced: checkpoint saved on device and resumed at the saved tick", resumed === saved && saved > 0, `saved ${saved}, resumed ${resumed}`);
    await p.selectOption('#panel select.full', "Tokyo-inspired (schematic)"); await sleep(800);
    check("build: Tokyo map labelled as a schematic reconstruction, not surveyed", /schematic/i.test(await p.evaluate(() => window.__slime.S.map.name)) && /not surveyed/i.test(await p.textContent("#panel")));
    await p.screenshot({ path: SHOTS + "09-build-tokyo.png" });
    check("build: no console errors", errors.length === 0, errors.join(" | "));
    await ctx.close();
  }

  // ---------- Competition: turn-based race ----------
  {
    const { p, ctx, errors } = await page({}, "#compete");
    check("compete: opens on Set up with map choice", await p.isVisible('h3:has-text("Set up")') && await p.isVisible('button:text-is("Start the race")'));
    await p.screenshot({ path: SHOTS + "10-compete-setup.png" });
    await p.click('button:text-is("Start the race")'); await sleep(1000);
    await p.click('[data-act="panel"]'); await sleep(300);
    const terms = await p.evaluate(() => window.__slime.compete.terminals);
    // a line that does not grow from the spore network is refused
    await gridClick(p, terms[0].x, terms[0].y); await gridClick(p, terms[1].x, terms[1].y); await p.keyboard.press("Enter");
    check("compete: lines must grow from the spore (food-to-food first line refused)", (await p.evaluate(() => window.__slime.compete.human.edges.length)) === 0);
    const t0 = Date.now(); let shot = false, turns = 0, sawSlime = false, budgetOk = null;
    while (Date.now() - t0 < 300000) {
      const c = await p.evaluate(() => { const c = window.__slime.compete; return { phase: c.phase, turn: c.turn, round: c.round }; });
      if (c.phase !== "race") break;
      if (c.turn === "human") {
        // simple player: from the newest point of its network, head for the nearest unclaimed food
        const st = await p.evaluate(() => { const c = window.__slime.compete, n = c.human.nodes; const from = c.human.edges.length ? c.human.edges.at(-1).b : c.home; return { from: n[from], terms: c.terminals, owner: c.owner, round: c.round }; });
        const open = st.terms.map((t, i) => ({ ...t, i })).filter(t => st.owner[t.i] === null).sort((a, b) => Math.hypot(a.x - st.from.x, a.y - st.from.y) - Math.hypot(b.x - st.from.x, b.y - st.from.y));
        if (!open.length) { await sleep(500); continue; }
        await gridClick(p, st.from.x, st.from.y); await gridClick(p, open[0].x, open[0].y); await p.keyboard.press("Enter");
        if (budgetOk === null) budgetOk = await p.evaluate(() => { const c = window.__slime.compete; return c.human.edges.length === 1 && (c.turn === "slime" ? true : c.spent <= 100.5); });
        if (!shot) { await p.screenshot({ path: SHOTS + "11-compete-turn.png" }); shot = true; }
        await sleep(300);
        if ((await p.evaluate(() => window.__slime.compete.turn)) === "human") await p.click('#panel button:text-is("Pass turn")').catch(() => {});
        turns++;
      } else { sawSlime = true; await sleep(800); }
    }
    metrics.competitionSeconds = Math.round((Date.now() - t0) / 1000);
    check("compete: one line per turn grows from the spore within the line budget", budgetOk === true);
    await p.click('[data-act="panel"]'); await sleep(300);
    const r = await p.evaluate(() => { const c = window.__slime.compete; return { phase: c.phase, v: c.verdict(), h: c.humanScore, s: c.slimeScore, log: c.log, you: c.count("you"), slime: c.count("slime"), open: c.count(null), rounds: c.round }; });
    check("compete: turns alternate and claims are logged", turns >= 1 && sawSlime && r.log.some(l => /claimed/.test(l)), `${turns} turns; ${r.log.join(" | ")}`);
    check("compete: race ends with a claim verdict; both networks scored with the same formula", r.phase === "results" && /claimed food|tie|quality/.test(r.v ?? "") && (await p.isVisible("table.scores")) && r.h.formula === r.s.formula, `${r.v}; you ${r.you}, slime ${r.slime}, open ${r.open}, rounds ${r.rounds}`);
    metrics.competition = { verdict: r.v, rounds: r.rounds, claimed: { you: r.you, slime: r.slime, open: r.open }, log: r.log, human: { S: r.h.S, K: r.h.K, L: r.h.L }, slime: { S: r.s.S, K: r.s.K, L: r.s.L } };
    await p.click('button:text-is("Benchmark routes")'); await sleep(400);
    await p.screenshot({ path: SHOTS + "12-compete-results.png" });
    const [dl] = await Promise.all([p.waitForEvent("download"), p.click('button:text-is("Export results JSON")')]);
    await dl.saveAs(OUT + "competition-sample.json");
    check("compete: results JSON export", statSync(OUT + "competition-sample.json").size > 500);
    await p.click('button:text-is("Damage challenge")');
    await p.waitForFunction(() => window.__slime.compete.recovery, null, { timeout: 180000 });
    check("compete: damage and recovery scored separately", await p.isVisible('text=S after recovery'));
    check("compete: no console errors", errors.length === 0, errors.join(" | "));
    await ctx.close();
  }

  // ---------- mobile, touch, orientation, keyboard, reduced motion ----------
  {
    const { p, ctx, errors } = await page({ ...devices["iPhone 13"] });
    await sleep(6000);
    await p.screenshot({ path: SHOTS + "13-mobile-landing.png" });
    await p.tap('#landing [data-go="build"]'); await sleep(1500); await p.tap('.modes [data-go="control"]'); await sleep(2500);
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
    await p.keyboard.press("2"); check("keyboard: 2 opens Control", (await p.getAttribute("body", "data-mode")) === "control");
    await p.keyboard.press(" "); await sleep(400); const a = await tick(p); await sleep(800); check("keyboard: Space pauses", (await tick(p)) === a);
    await p.keyboard.press(" "); await sleep(1500); check("keyboard: Space resumes", (await tick(p)) > a);
    await p.keyboard.press("?"); check("keyboard: ? opens help with the science explanation", await p.isVisible("#help") && /no brain/i.test(await p.textContent("#help")));
    check("reduced motion: no console errors", errors.length === 0, errors.join(" | "));
    await ctx.close();
  }
  // ---------- without WebGL ----------
  {
    const b2 = await chromium.launch({ args: ["--disable-webgl", "--disable-3d-apis"], proxy: process.env.BASE && process.env.HTTPS_PROXY ? { server: process.env.HTTPS_PROXY } : undefined });
    const ctx = await b2.newContext({ viewport: { width: 1200, height: 800 } }), p = await ctx.newPage(), errors = [];
    p.on("pageerror", e => errors.push(String(e)));
    await p.goto(BASE + "#control"); await p.waitForFunction(() => window.__slime?.currentFrame()); await sleep(5000);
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
