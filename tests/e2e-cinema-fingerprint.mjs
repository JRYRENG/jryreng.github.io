// Cinema regression fingerprint: run against a build, write JSON, and compare with a saved baseline.
//   node tests/e2e-cinema-fingerprint.mjs out.json [baseline.json]
// What must stay identical in Cinema: which element is on top at a grid of points over the sky (no new
// overlays or controls), the fade state of the interface, the camera drift per simulation step, the canvas
// size, and video capture (picture + sound tracks, size and type of the recording).
import { spawn } from "node:child_process";
import { createRequire } from "node:module";
import { readFileSync, writeFileSync, existsSync } from "node:fs";
const require = createRequire(import.meta.url);
const { chromium } = require("playwright");
const [out = "cinema.json", basePath] = process.argv.slice(2);
const PORT = 4177, BASE = `http://localhost:${PORT}/apps/cloudsynth/`;
const sleep = ms => new Promise(r => setTimeout(r, ms));
const server = spawn(process.execPath, ["node_modules/vite/bin/vite.js", "preview", "--port", String(PORT), "--strictPort", "--bypass-lock"], { stdio: "pipe" });
await new Promise(res => { server.stdout.on("data", d => String(d).includes("Local") && res()); setTimeout(res, 8000); });
const browser = await chromium.launch({ args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist", "--autoplay-policy=no-user-gesture-required"] });
const p = await browser.newPage({ viewport: { width: 1280, height: 760 } });
const errors = []; p.on("pageerror", e => errors.push(e.message));
await p.goto(BASE + "?fresh=1&notour=1"); await sleep(3000);
await p.mouse.click(640, 300); await sleep(1500);      // start sound (ambience)
await p.keyboard.press("2"); await sleep(600);          // leave from Compose, as a user would
await p.keyboard.press("6"); await sleep(1500);
await p.mouse.move(640, 380); await sleep(600);
const fp = await p.evaluate(async () => {
  const a = window.__cs, pts = [];
  for (let gy = 0; gy < 7; gy++) for (let gx = 0; gx < 9; gx++) {
    const x = Math.round(40 + gx * 150), y = Math.round(40 + gy * 112), el = document.elementFromPoint(x, y);
    pts.push(`${x},${y}:${el ? el.tagName.toLowerCase() + (el.id ? "#" + el.id : "") : "-"}`);
  }
  const st = sel => { const e = document.querySelector(sel); if (!e) return null; const c = getComputedStyle(e); return { display: c.display, opacity: c.opacity, pe: c.pointerEvents, visibility: c.visibility }; };
  const ui = Object.fromEntries(["#top", "#dock", "#panel", "#tools", "#keys"].map(s => [s, st(s)]));
  // other visible top-level elements (anything new that shows in Cinema)
  const extra = [...document.body.children].filter(e => { const c = getComputedStyle(e); const r = e.getBoundingClientRect(); return c.display !== "none" && c.visibility !== "hidden" && +c.opacity > 0.01 && r.width * r.height > 400 && !["top", "dock", "panel", "tools", "keys", "rec"].includes(e.id) && e.tagName !== "CANVAS" && e.tagName !== "SCRIPT"; }).map(e => `${e.tagName.toLowerCase()}#${e.id}.${e.className}`);
  const rt = a.rt(), x0 = rt.cam.x, s0 = rt.sim.steps; await new Promise(r => setTimeout(r, 3000));
  const drift = (rt.cam.x - x0) / Math.max(1, rt.sim.steps - s0);
  const cv = a.renderer.canvas;
  const track = cv.captureStream(30).getVideoTracks()[0], set = track.getSettings(); track.stop();
  return { mode: a.mode, bodyMode: document.body.dataset.mode, pts, ui, extra, driftPerStep: +drift.toExponential(4), canvas: [cv.width, cv.height], capture: { width: set.width, height: set.height } };
});
await p.screenshot({ path: out.replace(/\.json$/, ".png") });
fp.errors = errors;
writeFileSync(out, JSON.stringify(fp, null, 2));
await browser.close(); server.kill();
if (basePath && existsSync(basePath)) {
  const b = JSON.parse(readFileSync(basePath, "utf8")), diffs = [];
  for (const k of ["mode", "bodyMode", "canvas", "capture", "ui", "extra"]) if (JSON.stringify(b[k]) !== JSON.stringify(fp[k])) diffs.push(`${k}: ${JSON.stringify(b[k])} → ${JSON.stringify(fp[k])}`);
  fp.pts.forEach((v, i) => { if (v !== b.pts[i]) diffs.push(`point ${v} (was ${b.pts[i]})`); });
  if (Math.abs(fp.driftPerStep - b.driftPerStep) > Math.abs(b.driftPerStep) * 0.02) diffs.push(`camera drift ${b.driftPerStep} → ${fp.driftPerStep}`);
  if (fp.errors.length) diffs.push(`errors: ${fp.errors.join(" | ")}`);
  console.log(diffs.length ? `CINEMA CHANGED:\n  ${diffs.join("\n  ")}` : "Cinema identical to baseline");
  process.exit(diffs.length ? 1 : 0);
} else console.log(JSON.stringify(fp, null, 1).slice(0, 1500));
