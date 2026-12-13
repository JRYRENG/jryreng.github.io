// Continuous musical evolution (patch 03, section 11): a 3-minute "song" assembled from the supplied synthetic fixtures runs on
// one seeded organism; the organism is captured at 0, 30, 60, 120 and 180 s. A second run switches the audio off at 90 s, a
// third stays silent throughout. Everything measured is simulation state (occupancy, network graph, music-built paths).
//   node tests/bench/exp-song.ts <outDir>      (writes song.json, PGM snapshots and song.wav for the offline video)
import { writeFileSync, mkdirSync } from "node:fs";
import { run, wav } from "./exp-acceptance.ts";
import type { Engine } from "../../apps/slime/src/sim/engine.ts";
import { extract, netStats, costRaster } from "../../apps/slime/src/graph/network.ts";

const out = process.argv[2] ?? "/tmp/song"; mkdirSync(out, { recursive: true });
// intro (atmosphere) → rhythmic development (pulse, percussion, chop) → build-up (bloom) → established network (everything)
const PARTS = ["atmosphere", "atmosphere", "pulse", "pulse", "percussion", "chop", "pulse", "bloom", "bloom", "percussion", "fracture", "chop", "bloom", "pulse", "atmosphere"];
const parts = PARTS.map(p => wav(`tests/fixtures/exp/p02/${p}.wav`)), sr = parts[0].sr, data = new Float32Array(parts.reduce((s, p) => s + p.data.length, 0));
let o = 0; for (const p of parts) { data.set(p.data, o); o += p.data.length; }
{ const b = Buffer.alloc(44 + data.length * 2); b.write("RIFF", 0); b.writeUInt32LE(36 + data.length * 2, 4); b.write("WAVEfmt ", 8); b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22); b.writeUInt32LE(sr, 24); b.writeUInt32LE(sr * 2, 28); b.writeUInt16LE(2, 32); b.writeUInt16LE(16, 34); b.write("data", 36); b.writeUInt32LE(data.length * 2, 40);
  for (let i = 0; i < data.length; i++) b.writeInt16LE(Math.max(-32768, Math.min(32767, Math.round(data[i] * 32767))), 44 + 2 * i); writeFileSync(`${out}/song.wav`, b); }

const AT = [0, 30, 60, 90, 120, 180], pgm = (f: string, a: Float32Array, w: number, h: number) => { const b = Buffer.alloc(w * h); for (let i = 0; i < w * h; i++) b[i] = Math.min(255, Math.round(255 * Math.sqrt(Math.min(1, a[i] * 0.5)))); writeFileSync(f, Buffer.concat([Buffer.from(`P5 ${w} ${h} 255\n`), b])); };
function snapshotter(tag: string, snaps: Record<string, unknown>[]) {
  let prev: Uint8Array | null = null, musicCells = new Set<number>();
  let n0 = -1, b0 = 0, d0 = 0;
  return (t: number, e: Engine) => {
    if (n0 < 0) { n0 = e.n; b0 = e.born; d0 = e.died; }
    const g = e.growth; if (g) for (const p of g.paths.values()) for (const k of p.cells) musicCells.add(k);   // every cell music-driven growth ever colonised
    const s = AT.find(a => Math.abs(a - t) < 1e-6 || (a === 0 && Math.abs(t - 1 / 32) < 1e-6)); if (s === undefined) return;
    pgm(`${out}/${tag}-${String(s).padStart(3, "0")}.pgm`, e.occ, e.w, e.h);
    const mask = new Uint8Array(e.occ.length); let changed = 0; for (let i = 0; i < mask.length; i++) { mask[i] = e.occ[i] > 0.5 ? 1 : 0; if (prev && mask[i] !== prev[i]) changed++; }
    const ex = extract(e.occ, costRaster(e.env, true), e.w, e.h, []), ns = netStats(ex.net);
    let onMusic = 0, mean = 0; for (const k of musicCells) onMusic += e.occ[k]; for (const v of e.occ) mean += v;   // do music-built cells still carry agents?
    const st = g ? g.stats(e) : null;
    snaps.push({ t: s, junctions: ns.junctions, segments: ns.segments, networkCells: mask.reduce((a, b) => a + b, 0), changedSincePrev: prev ? changed : null,
      musicCellsEver: musicCells.size, occOnMusicCells: musicCells.size ? +(onMusic / musicCells.size).toFixed(3) : null, occMean: +(mean / e.occ.length).toFixed(3),
      growth: st && { births: st.births, fusions: st.fusions, junctions: st.junctions, primary: st.primary, primaryLen: st.primaryLen, secondaryLen: st.secondaryLen, retracted: st.retracted, bloomCells: st.bloomCells, bloomOrder: st.bloomOrder, waves: st.fired, spawned: st.spawned },
      moduleAlive: !!g,
      // transport log (TRANSPORT_MODEL): agents, mass residual (must be 0: every change is a counted birth or death), packets, nuclei
      agents: e.n, massResidual: e.n - n0 - (e.born - b0) + (e.died - d0), pump: st && { ...st.pump, meanResidence: st.pump.ended ? +(st.pump.residence / st.pump.ended).toFixed(2) : null }, nuclei: g ? g.nuclei.length : 0 });
    prev = mask;
  };
}
const R: Record<string, unknown> = { parts: PARTS, seconds: 180, seed: 7, map: "Open dish", tps: 32 };
for (const [tag, opts] of [["music", {}], ["off90", { offAt: 90 }], ["silence", { audio: { sr, data: new Float32Array(data.length) } }]] as const) {
  const snaps: Record<string, unknown>[] = [], t0 = performance.now();
  const r = run("song", { audio: { sr, data }, seconds: 180, snap: snapshotter(tag, snaps), ...opts });
  R[tag] = { snaps, stepP50: r.sum.stepP50, stepP95: r.sum.stepP95, ms: Math.round(performance.now() - t0) };
  console.error(tag, JSON.stringify(R[tag]));
}
writeFileSync(`${out}/song.json`, JSON.stringify(R, null, 1));
