// End-to-end acceptance run against the production build: `npm run build && npm run test:e2e`.
// Starts `vite preview`, drives Chromium with Playwright, saves screenshots to docs/screenshots/.
// Uses Playwright from the environment (npm i -D playwright if it is not installed globally).
import { spawn } from "node:child_process";
import { createRequire } from "node:module";
import { mkdirSync, writeFileSync } from "node:fs";
const require = createRequire(import.meta.url);
const { chromium, devices } = require("playwright");

const PORT = 4173, BASE = `http://localhost:${PORT}/`, SHOTS = new URL("../docs/screenshots/", import.meta.url).pathname;
mkdirSync(SHOTS, { recursive: true });
const ARGS = ["--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"];
const results = [];
const check = (name, ok, detail = "") => { results.push({ name, ok: !!ok, detail }); console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? `  (${detail})` : ""}`); };
const sleep = ms => new Promise(r => setTimeout(r, ms));

const server = spawn(process.execPath, ["node_modules/vite/bin/vite.js", "preview", "--port", String(PORT), "--strictPort"], { stdio: "pipe" });
await new Promise((res, rej) => { server.stdout.on("data", d => String(d).includes("Local") && res()); server.on("exit", rej); setTimeout(res, 8000); });

const browser = await chromium.launch({ args: ARGS });
const consoleErrors = [];
async function page(opts = {}, init) {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 760 }, ...opts });
  if (init) await ctx.addInitScript(init);
  const p = await ctx.newPage();
  p.on("pageerror", e => consoleErrors.push(`pageerror: ${e.message}`));
  p.on("console", m => { if (m.type() === "error") consoleErrors.push(m.text()); });
  return p;
}
const W = p => p.evaluate(() => { const w = window.__jry.world; return { phase: w.phase, hash: location.hash, cam: w.camera.position.toArray(), dist: w.camera.position.distanceTo(w.controls.target), count: w.particleCount }; });
const screenOf = (p, i) => p.evaluate(i => { const w = window.__jry.world, n = w.nodes.nodes[i]; const v = n.pos.clone().project(w.camera); return { x: (v.x * 0.5 + 0.5) * innerWidth, y: (-v.y * 0.5 + 0.5) * innerHeight, id: n.placed.project.id }; }, i);
const pixels = async p => (await p.screenshot()).toString("base64");

try {
  // ---------- origin ----------
  let p = await page();
  await p.goto(BASE); await sleep(2500);
  check("origin: loads in origin phase", (await W(p)).phase === "origin");
  const fonts = await p.evaluate(async () => { await document.fonts.ready; return { reg: document.fonts.check('400 14px "BIZ UDMincho"'), bold: document.fonts.check('700 14px "BIZ UDMincho"'), family: getComputedStyle(document.body).fontFamily, loaded: [...document.fonts].filter(f => f.status === "loaded").map(f => f.weight) }; });
  check("type: BIZ UDMincho regular and bold load and are used", fonts.reg && fonts.bold && fonts.family.startsWith('"BIZ UDMincho"') && fonts.loaded.length >= 1, JSON.stringify(fonts.loaded));
  await p.screenshot({ path: SHOTS + "01-origin.png" });
  const a = await pixels(p); await sleep(1200); const b = await pixels(p);
  check("origin: alive without interaction (frames differ)", a !== b);
  const depth = await p.evaluate(() => { const w = window.__jry.world; return w.camera.position.z > 3 && w.particleCount > 500; });
  check("origin: 3D particle sphere rendered", depth);
  await p.mouse.move(520, 300); await p.mouse.move(760, 460, { steps: 15 });
  const mouseOn = await p.evaluate(() => window.__jry.world.particles.mouse.uMouseOn.value);
  check("origin: mouse force field active while the pointer moves", mouseOn > 0.3, `uMouseOn=${mouseOn.toFixed(2)}`);
  await p.mouse.move(640, 380); await sleep(900);
  const contract = await p.evaluate(() => window.__jry.world.particles.shared.uContract.value);
  check("origin: hovering the focal point gathers the sphere", contract > 0.15, `uContract=${contract.toFixed(2)}`);
  await p.screenshot({ path: SHOTS + "02-origin-hover.png" });

  // ---------- expansion ----------
  await p.mouse.click(640, 380); await sleep(1500);
  const mid = await W(p);
  check("expansion: click starts the transition", mid.phase === "expanding" && mid.hash === "#/galaxy", mid.phase);
  const mix = await p.evaluate(() => window.__jry.world.particles.shared.uMix.value);
  check("expansion: same particles morph continuously (0 < uMix < 1 mid-way)", mix > 0 && mix < 1, `uMix=${mix.toFixed(2)}`);
  await p.screenshot({ path: SHOTS + "03-expansion.png" });
  await sleep(3800);
  check("expansion: arrives at the galaxy", (await W(p)).phase === "galaxy");
  await p.screenshot({ path: SHOTS + "04-galaxy.png" });
  const g1 = await pixels(p); await sleep(1000);
  check("galaxy: keeps moving without input", g1 !== (await pixels(p)));

  // ---------- projects ----------
  const reg = await p.evaluate(() => ({ ids: window.__jry.world.nodes.nodes.map(n => n.placed.project.id), filled: window.__jry.world.nodes.nodes.every(n => n.parts.length > 0 && n.parts.every(q => q.mesh.isMesh && q.mesh.geometry.index?.count > 0)), ford: /ford/i.test(document.body.innerText + document.getElementById("index-list").textContent) }));
  check("registry: CloudSynth, Triviature, Slime and FreeRange, as filled icon meshes; no Ford Math", reg.ids.join() === "cloudsynth,triviature,slime,freerange" && reg.filled && !reg.ford, reg.ids.join());
  for (let i = 0; i < 4; i++) {
    const s = await screenOf(p, i);
    await p.mouse.move(s.x - 5, s.y - 5); await p.mouse.click(s.x, s.y); await sleep(2200);
    const st = await p.evaluate(() => ({ hash: location.hash, open: !document.getElementById("panel").hidden, title: document.getElementById("panel-title").textContent, launch: document.getElementById("panel-launch").textContent, href: document.getElementById("panel-launch").getAttribute("href"), status: document.getElementById("panel-status").textContent }));
    const APP = { slime: "./apps/slime/", cloudsynth: "./apps/cloudsynth/" }[s.id];
    if (APP) check(`project ${s.id}: panel opens with a working Launch link to the app`, st.open && /launch/i.test(st.launch) && st.href === APP, `${st.launch} → ${st.href}`);
    else check(`project ${s.id}: selectable, panel opens, marked unfinished`, st.open && st.hash.startsWith("#/project/") && /not yet/i.test(st.launch) && /in development/i.test(st.status), `${st.title} · ${st.status}`);
    if (i === 0) await p.screenshot({ path: SHOTS + "05-project.png" });
    await p.keyboard.press("Escape"); await sleep(1700);
  }
  check("Escape returns to the galaxy", (await W(p)).hash === "#/galaxy" && await p.evaluate(() => document.getElementById("panel").hidden));

  // ---------- camera ----------
  const c0 = await W(p);
  await p.mouse.move(300, 600); await p.mouse.down(); await p.mouse.move(520, 560, { steps: 20 }); await p.mouse.up(); await sleep(700);
  const c1 = await W(p);
  check("camera: drag rotates the view", Math.hypot(c1.cam[0] - c0.cam[0], c1.cam[2] - c0.cam[2]) > 0.5);
  await p.mouse.move(640, 380);
  for (let k = 0; k < 12; k++) { await p.mouse.wheel(0, 600); await sleep(40); }
  await sleep(800);
  const c2 = await W(p);
  check("camera: zoom is limited (max 34)", c2.dist <= 34.5 && c2.dist > c1.dist, `dist ${c1.dist.toFixed(1)} -> ${c2.dist.toFixed(1)}`);
  await p.click('#nav [data-action="reset"]'); await sleep(1900);
  const c3 = await W(p);
  check("camera: reset returns to the default view", Math.hypot(c3.cam[0] - c0.cam[0], c3.cam[1] - c0.cam[1], c3.cam[2] - c0.cam[2]) < 0.6);

  // ---------- black hole / about ----------
  await p.mouse.move(600, 360); await p.mouse.move(640, 380, { steps: 5 }); await sleep(600);
  const label = await p.evaluate(() => document.getElementById("label").classList.contains("on") && document.getElementById("label").textContent);
  check("black hole: hover shows About / Contact", label === "About / Contact");
  await p.mouse.click(640, 380); await sleep(2600);
  check("black hole: opens the about page", await p.evaluate(() => location.hash === "#/about" && !document.getElementById("about").hidden));
  await p.screenshot({ path: SHOTS + "06-about.png" });
  await p.goBack(); await sleep(1800);
  check("browser back returns to the galaxy", await p.evaluate(() => location.hash === "#/galaxy" && document.getElementById("about").hidden));
  await p.goForward(); await sleep(2400);
  check("browser forward re-opens about", await p.evaluate(() => location.hash === "#/about"));

  // contact
  await p.click("#c-send"); await sleep(200);
  check("contact: empty submit shows accessible errors", await p.evaluate(() => document.getElementById("c-email").getAttribute("aria-invalid") === "true" && !!document.getElementById("c-message-err").textContent));
  let mailto = "";
  p.on("request", r => { if (r.url().startsWith("mailto:")) mailto = r.url(); });
  await p.route("mailto:*", r => r.abort());
  await p.fill("#c-email", "tester@example.com"); await p.fill("#c-message", "Testing the contact fallback.");
  await p.click("#c-send"); await sleep(600);
  const status = await p.evaluate(() => document.getElementById("c-status").textContent);
  check("contact: mailto fallback opens, never claims delivery", mailto.startsWith("mailto:JRYRENG@gmail.com") && /nothing has been sent/i.test(status));
  await p.evaluate(() => document.getElementById("c-status").scrollIntoView());
  await p.screenshot({ path: SHOTS + "07-contact.png" });
  const soc = await p.evaluate(() => ({ links: [...document.querySelectorAll("#socials a")].map(a => [a.textContent, a.href, a.rel, a.target].join("|")), hidden: document.getElementById("elsewhere").hidden }));
  const want = ["YouTube|https://www.youtube.com/channel/UCVJKCtPLCGRzAD_T_bMwa5Q", "Instagram|https://www.instagram.com/jnryrengineering/", "TikTok|https://www.tiktok.com/@junioryreng?lang=en", "Discord|https://discord.gg/hwxcDuFvC"];
  check("socials: the four supplied links shown (new tab, noopener); unconfigured GitHub hidden", !soc.hidden && soc.links.length === 4 && want.every((w, i) => soc.links[i].startsWith(w + "|") && /noopener/.test(soc.links[i]) && soc.links[i].endsWith("_blank")), soc.links.join(" , "));

  // replay origin
  await p.click('[data-action="galaxy"].back'); await sleep(1800);
  await p.click('#nav [data-action="origin"]'); await sleep(3600);
  check("replay: Origin collapses the galaxy back into the sphere", (await W(p)).phase === "origin");
  await p.close();

  // ---------- direct URLs ----------
  p = await page();
  await p.goto(BASE + "#/project/triviature"); await sleep(3000);
  check("direct URL to a project", await p.evaluate(() => document.getElementById("panel-title").textContent === "Triviature"));
  await p.goto(BASE + "#/about"); await p.reload(); await sleep(2000);
  check("direct URL to about", await p.evaluate(() => !document.getElementById("about").hidden));
  await p.close();

  // ---------- keyboard + reduced motion ----------
  p = await page({ reducedMotion: "reduce" });
  await p.goto(BASE); await sleep(1500);
  let focused = "";
  for (let k = 0; k < 12 && focused !== "origin-btn"; k++) { await p.keyboard.press("Tab"); focused = await p.evaluate(() => document.activeElement.id); }
  check("keyboard: the focal point is reachable with Tab", focused === "origin-btn");
  const t0 = Date.now(); await p.keyboard.press("Enter");
  while ((await W(p)).phase !== "galaxy" && Date.now() - t0 < 6000) await sleep(100);
  check("reduced motion: expansion is shortened", (await W(p)).phase === "galaxy" && Date.now() - t0 < 2500, `${Date.now() - t0} ms`);
  await p.focus('#nav [data-action="index"]'); await p.keyboard.press("Enter"); await sleep(300);
  await p.keyboard.press("Tab"); await p.keyboard.press("Enter"); await sleep(1500);
  check("keyboard: index -> project works", (await W(p)).hash.startsWith("#/project/"));
  await p.close();

  // ---------- skip ----------
  p = await page();
  await p.goto(BASE); await sleep(1500); await p.mouse.move(640, 380); await p.mouse.click(640, 380); await sleep(600);
  await p.click("#skip"); await sleep(300);
  check("expansion can be skipped", (await W(p)).phase === "galaxy");

  // ---------- quality ----------
  const perf = {};
  for (const q of ["low", "medium", "high"]) {
    await p.selectOption("#quality", q); await sleep(1200);
    perf[q] = { particles: (await W(p)).count, msPerFrame: +(await p.evaluate(() => window.__jry.world.measure(2500))).toFixed(1) };
    if (q === "low") await p.screenshot({ path: SHOTS + "08-galaxy-low.png" });
  }
  check("quality levels rebuild the particle system", perf.low.particles < perf.medium.particles && perf.medium.particles < perf.high.particles, JSON.stringify(perf));
  await p.selectOption("#quality", "auto");
  await p.close();

  // ---------- GPU context loss ----------
  p = await page();
  await p.goto(BASE + "#/galaxy"); await sleep(2000);
  await p.evaluate(() => { const gl = window.__jry.world.renderer.getContext(); window.__lose = gl.getExtension("WEBGL_lose_context"); window.__lose.loseContext(); });
  await sleep(500);
  await p.evaluate(() => window.__lose.restoreContext()); await sleep(2500);
  const lost = await p.evaluate(() => window.__jry.world.renderer.getContext().isContextLost());
  const r1 = await pixels(p); await sleep(800);
  check("GPU context loss: rendering recovers", !lost && r1 !== (await pixels(p)));
  await p.close();

  // ---------- viewport matrix (emulated in Chromium, not real devices) ----------
  const sizes = [["320x568", 320, 568, true], ["375x667", 375, 667, true], ["390x844", 390, 844, true], ["430x932", 430, 932, true],
    ["landscape-844x390", 844, 390, true], ["tablet-820x1180", 820, 1180, true], ["tablet-landscape-1180x820", 1180, 820, true], ["desktop-1440x900", 1440, 900, false]];
  for (const [name, width, height, touch] of sizes) {
    const q = await page({ viewport: { width, height }, isMobile: touch && width < 1000, hasTouch: touch, deviceScaleFactor: touch ? 2 : 1 });
    await q.goto(BASE + "#/galaxy"); await sleep(1800);
    const lay = await q.evaluate(() => {
      const nav = document.getElementById("nav").getBoundingClientRect(), brand = document.getElementById("brand").getBoundingClientRect();
      return { navRows: nav.height, overflow: document.documentElement.scrollWidth > innerWidth, navInside: nav.left >= 0 && nav.right <= innerWidth, brandInside: brand.top >= 0 && brand.bottom <= innerHeight };
    });
    await q.goto(BASE + "#/project/freerange"); await sleep(2200);
    const pan = await q.evaluate(() => { const r = document.getElementById("panel").getBoundingClientRect(); return r.top >= 0 && r.bottom <= innerHeight + 1 && r.left >= 0 && r.right <= innerWidth + 1; });
    await q.screenshot({ path: SHOTS + `m-${name}-project.png` });
    await q.goto(BASE + "#/about"); await sleep(2200);
    const about = await q.evaluate(() => { const a = document.getElementById("about"); a.scrollTop = a.scrollHeight; const f = document.getElementById("c-send").getBoundingClientRect(); return f.bottom <= innerHeight && f.top >= 0; });
    check(`layout ${name}: one-row nav, nothing off-screen, panel fits, form reachable`, lay.navRows < 60 && !lay.overflow && lay.navInside && lay.brandInside && pan && about, JSON.stringify({ ...lay, pan, about }));
    await q.close();
  }

  // ---------- mobile ----------
  p = await page({ ...devices["iPhone 13"] });
  await p.goto(BASE); await sleep(2000);
  await p.screenshot({ path: SHOTS + "09-mobile-origin.png" });
  const vp = p.viewportSize();
  await p.touchscreen.tap(vp.width / 2, vp.height / 2); await sleep(5500);
  check("mobile: tap the origin to expand", (await W(p)).phase === "galaxy");
  await p.click('#nav [data-action="index"]'); await sleep(300); await p.click("#index-list li:nth-child(3) button"); await sleep(2200);
  check("mobile: project sheet via index", await p.evaluate(() => !document.getElementById("panel").hidden));
  await p.screenshot({ path: SHOTS + "10-mobile-project.png" });
  await p.goto(BASE + "#/galaxy"); await p.reload(); await sleep(2000);
  await p.screenshot({ path: SHOTS + "11-mobile-galaxy.png" });
  const bh = await p.evaluate(() => { const r = [...document.querySelectorAll(".tag-about")][0]; return r && r.style.opacity !== "0"; });
  check("mobile: the black hole is labelled without hover", bh);
  await p.touchscreen.tap(vp.width / 2, vp.height / 2); await sleep(2600);
  check("mobile: tapping the black hole opens about", await p.evaluate(() => location.hash === "#/about"));
  await p.screenshot({ path: SHOTS + "12-mobile-about.png" });
  await p.close();

  // ---------- no WebGL ----------
  p = await page({}, () => { const g = HTMLCanvasElement.prototype.getContext; HTMLCanvasElement.prototype.getContext = function (t, ...r) { return /webgl/.test(t) ? null : g.call(this, t, ...r); }; });
  await p.goto(BASE); await sleep(1000);
  const fb = await p.evaluate(() => !document.getElementById("fallback").hidden);
  await p.click('#nav [data-action="index"]'); await p.click("#index-list li:nth-child(1) button"); await sleep(300);
  check("no WebGL: fallback message, index and panels still work", fb && await p.evaluate(() => !document.getElementById("panel").hidden));
  await p.close();

  const real = consoleErrors.filter(e => !/GL Driver Message|webgl|WebGL|THREE.WebGLRenderer: Error creating/i.test(e));
  check("no significant console errors", real.length === 0, real.slice(0, 3).join(" | "));
  writeFileSync(SHOTS + "../e2e-results.json", JSON.stringify({ date: new Date().toISOString(), renderer: "headless Chromium + SwiftShader (software GL)", perf, results }, null, 2));
} finally {
  await browser.close();
  server.kill();
}
const failed = results.filter(r => !r.ok).length;
console.log(`\n${results.length - failed}/${results.length} passed`);
process.exit(failed ? 1 : 0);
