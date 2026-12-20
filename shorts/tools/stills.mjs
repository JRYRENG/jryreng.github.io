// Render many stills from one bundle: node tools/stills.mjs <Composition> <outdir> <t1,t2,...|every=0.5> [scale]
import { bundle } from "@remotion/bundler";
import { renderStill, selectComposition, openBrowser } from "@remotion/renderer";
import path from "path"; import fs from "fs";
const [comp, outdir, spec, scale = "0.5"] = process.argv.slice(2);
const BROWSER = "/opt/pw-browsers/chromium_headless_shell-1243/chrome-headless-shell-linux64/chrome-headless-shell";
fs.mkdirSync(outdir, { recursive: true });
const serveUrl = await bundle({ entryPoint: path.resolve("src/index.ts") });
const browser = await openBrowser("chrome", { browserExecutable: BROWSER, chromiumOptions: { gl: "swangle" } });
const composition = await selectComposition({ serveUrl, id: comp, puppeteerInstance: browser });
const fps = composition.fps, last = composition.durationInFrames - 1;
const times = spec.startsWith("every=") ? Array.from({ length: Math.floor(last / fps / +spec.slice(6)) + 1 }, (_, i) => i * +spec.slice(6)) : spec.split(",").map(Number);
for (const t of times) {
  const frame = Math.min(last, Math.round(t * fps));
  await renderStill({ serveUrl, composition, frame, output: `${outdir}/f${String(frame).padStart(4, "0")}.png`, scale: +scale, puppeteerInstance: browser, chromiumOptions: { gl: "swangle" } });
  process.stdout.write(`${t} `);
}
await browser.close({ silent: true }); console.log("done");
