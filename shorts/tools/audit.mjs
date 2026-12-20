// node tools/audit.mjs [stepFrames] [ep03|ep04]  -> bundles src/audit/ep03.ts with esbuild and runs it in Chromium
import { build } from "esbuild"; import { createRequire } from "module"; import fs from "fs"; import path from "path";
const { chromium } = createRequire(import.meta.url)("playwright");
const step = +(process.argv[2] ?? 1); const EP = process.argv[3] ?? "ep03";
const out = path.resolve("out/audit"); fs.mkdirSync(out, { recursive: true });
await build({ entryPoints: [`src/audit/${EP}.ts`], bundle: true, outfile: `${out}/audit.js`, format: "iife", loader: { ".json": "json" }, logLevel: "error" });
fs.writeFileSync(`${out}/index.html`, `<!doctype html><html><head><style>
@font-face{font-family:InterUI;src:url(../../public/fonts/Inter-latin.woff2);font-weight:100 900}
@font-face{font-family:PixelifySans;src:url(../../public/fonts/PixelifySans-Bold.woff2);font-weight:700}
body{margin:0}</style></head><body><span style="font-family:InterUI;font-weight:800">x</span><span style="font-family:PixelifySans">x</span><script src="audit.js"></script></body></html>`);
const browser = await chromium.launch({ args: ["--allow-file-access-from-files"] });
const page = await browser.newPage({ viewport: { width: 1080, height: 1920 } });
page.on("pageerror", (e) => console.error("PAGE ERROR", e.message));
await page.goto("file://" + out + "/index.html");
const res = await page.evaluate((s) => window.runAudit(s), step);
await browser.close();
fs.writeFileSync(`${out}/${EP}-audit.json`, JSON.stringify(res, null, 1));
const keys = Object.keys(res.issues);
console.log(`frames checked: ${Math.ceil(res.frames / step)} of ${res.frames}; issue groups: ${keys.length}`);
for (const k of keys) { const e = res.issues[k]; console.log(`- ${k}  [${e.first.toFixed(2)}-${e.last.toFixed(2)}s, ${e.n} frames] ${e.worst}`); }
console.log("essential extents:"); for (const [k, b] of Object.entries(res.essBoxes)) console.log(`  ${k}: x ${b.x0.toFixed(0)}..${b.x1.toFixed(0)}  y ${b.y0.toFixed(0)}..${b.y1.toFixed(0)}`);
