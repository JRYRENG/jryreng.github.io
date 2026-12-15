// Acceptance telemetry for Corrective Patch 02: every supplied synthetic fixture is run through the real chain
// (feature extraction → modulation matrix → SimMod + structural growth → engine) on the same warmed-up organism (Open dish,
// Living Canvas physics, seed 7, 32 ticks per second of music) and the actual simulation state is measured.
// The same script copied into an older checkout measures that build ("before"). node tests/bench/exp-acceptance.ts [out.json]
import { readFileSync, writeFileSync } from "node:fs";
import { Engine, DEFAULT_PARAMS } from "../../apps/slime/src/sim/engine.ts";
import { PRESETS } from "../../apps/slime/src/maps/maps.ts";
import { analyseBuffer } from "../../apps/slime/src/exp/features.ts";
import { Modulator, toSimMod, DEFAULT_SETTINGS, type ModSettings, type Family } from "../../apps/slime/src/exp/modulate.ts";
import { extract, netStats, costRaster } from "../../apps/slime/src/graph/network.ts";

const DIR = "tests/fixtures/exp/p02/", TPS = 32, WARM = 1500;
const CANVAS = { emitRate: 25, explorers: 0.4, explorerPeriod: 300, explorerTrail: 0, explorerFood: 0, explorerNoise: 1, starve: 0, growth: 0.01, crowdMax: 20, foodWeight: 0.15, foodLog: 0.5, foodGrowth: 1 };
export function wav(p: string) {
  const b = readFileSync(p); let o = 12, sr = 0, data = new Float32Array(0);
  while (o < b.length) {
    const id = b.toString("ascii", o, o + 4), sz = b.readUInt32LE(o + 4);
    if (id === "fmt ") sr = b.readUInt32LE(o + 12);
    if (id === "data") { data = new Float32Array(sz / 2); for (let i = 0; i < data.length; i++) data[i] = b.readInt16LE(o + 8 + 2 * i) / 32768; }
    o += 8 + sz + (sz & 1);
  }
  return { sr, data };
}
const m = PRESETS["Open dish"]();
const warm = (() => { const e = new Engine(m.w, m.h, 7, { ...DEFAULT_PARAMS, ...CANVAS }); e.env.set(m.env); for (const f of m.food) e.addFood({ ...f }); for (const c of m.colonies) e.addColony(c.x, c.y, c.r, c.n); for (let i = 0; i < WARM; i++) e.step(); return e.checkpoint(); })();

export interface RunOpts { audio?: { sr: number; data: Float32Array }; offAt?: number; snap?: (t: number, e: Engine) => void; growth?: boolean; set?: Partial<ModSettings>; physical?: number; visual?: number; preset?: ModSettings["preset"]; seconds?: number }
export function run(fixture: string, o: RunOpts = {}) {
  const e = Engine.restore(warm), w = o.audio ?? wav(DIR + fixture + ".wav"), A = analyseBuffer(w.data, w.sr);
  const s: ModSettings = { ...DEFAULT_SETTINGS, routes: DEFAULT_SETTINGS.routes.map(r => ({ ...r })), master: 1, physical: o.physical ?? 1, visual: o.visual ?? 0.7, preset: o.preset ?? "auto", ...o.set };
  const mod = new Modulator(7, s); mod.setWorld(e.w, e.h);
  const bio = new Float32Array(16 * 12); for (let y = 0; y < e.h; y += 3) for (let x = 0; x < e.w; x += 3) bio[Math.min(11, Math.floor((y * 12) / e.h)) * 16 + Math.min(15, Math.floor((x * 16) / e.w))] += e.occ[y * e.w + x]; mod.setBiomass(bio);
  const T = Math.round((o.seconds ?? 12) * TPS), rows: Record<string, number>[] = [];
  let fi = 0, ei = 0, maxDrift = 0;
  const anchors = e.food.map(f => ({ x: f.x, y: f.y }));
  const hx = new Float32Array(2000), hy = new Float32Array(2000), hh = new Float32Array(2000);
  for (let k = 0; k < T; k++) {
    const now = (k + 1) / TPS, evs = [];
    const on = o.offAt === undefined || now < o.offAt;   // audio disabled: the matrix drifts back, growth is switched off (as the app does)
    if (on) while (fi < A.frames.length && A.frames[fi].t <= now) { const f = A.frames[fi++], ev = []; while (ei < A.events.length && A.events[ei].t <= f.t) ev.push(A.events[ei++]); mod.update(f, ev); evs.push(...ev); }
    else mod.idle(1 / TPS);
    const out = mod.output(); e.setMod(toSimMod(out, null, 0));
    if (o.growth !== false && on) { const g = mod.growth(evs, 1 / TPS), G = e.ensureGrowth(); Object.assign(G.ctl, g.ctl); G.push(g.events); }
    else if (!on && e.growth) e.growth.off = true;
    const n = Math.min(2000, e.n); for (let i = 0; i < n; i++) { hx[i] = e.ax[i]; hy[i] = e.ay[i]; hh[i] = e.ah[i]; }
    const s0 = performance.now(); e.step(); const stepMs = performance.now() - s0;
    let turn = 0, sharp = 0, disp = 0, tc = 0, oc = 0, net = 0, off = 0;
    const cx = new Float32Array(48), cy = new Float32Array(48), cm = new Float32Array(48);   // flow coherence over a 8×6 grid of windows
    for (let i = 0; i < n; i++) {
      const d = Math.abs(Math.atan2(Math.sin(e.ah[i] - hh[i]), Math.cos(e.ah[i] - hh[i]))); turn += d; if (d > 1.0) sharp++;
      const mx = e.ax[i] - hx[i], my = e.ay[i] - hy[i], m = Math.hypot(mx, my); disp += m;
      const b = Math.min(5, Math.floor(e.ay[i] * 6 / e.h)) * 8 + Math.min(7, Math.floor(e.ax[i] * 8 / e.w)); cx[b] += mx; cy[b] += my; cm[b] += m;
      if (e.occ[e.idx(e.ax[i], e.ay[i])] < 0.5) off++;
    }
    let coh = 0, cn = 0; for (let b = 0; b < 48; b++) if (cm[b] > 0) { coh += Math.hypot(cx[b], cy[b]) / cm[b]; cn++; }
    for (let i = 0; i < e.C.length; i++) { if (e.C[i] > 8) tc++; if (e.occ[i] > 0.05) oc++; if (e.occ[i] > 0.5) net++; }
    e.food.forEach((f, j) => { maxDrift = Math.max(maxDrift, Math.hypot(f.x - anchors[j].x, f.y - anchors[j].y)); });
    o.snap?.(now, e);
    rows.push({ stepMs, t: now, bd: e.growth?.ctl.bloomDrive ?? 0, bw: e.growth?.ctl.bloom ?? 0, fr: e.growth?.ctl.fracture ?? 0, turn: turn / n, sharp: sharp / n, disp: disp / n, trail: tc, area: oc, net, off: off / n, coh: coh / Math.max(1, cn), agents: e.n });
  }
  const orph = orphans(e), ex = extract(e.occ, costRaster(e.env, true), e.w, e.h, []), ns = netStats(ex.net), gs = e.growth ? e.growth.stats(e) : null;
  const mean = (k: string, a = 0, b = rows.length) => rows.slice(a, b).reduce((s, r) => s + r[k], 0) / Math.max(1, b - a);
  return { fixture, events: A.events.map(x => +x.t.toFixed(3)), consumed: e.growth ? e.growth.consumed.map(x => +x.toFixed(3)) : [], rows, growth: gs, net: ns,
    junctionsList: e.growth?.junctions.length ?? 0, maxDrift, food: e.food.map(f => ({ x: f.x, y: f.y })), anchors,
    sum: { orphans: orph, net0: rows[0].net, netEnd: rows.at(-1)!.net, netSwing: +(Math.max(...rows.map(r => r.net)) - Math.min(...rows.map(r => r.net))).toFixed(0), off: +mean("off").toFixed(3), coh: +mean("coh").toFixed(3), waves: (e.growth as { sig?: { fired: number } } | null)?.sig?.fired ?? 0, turn: mean("turn"), sharp: mean("sharp"), disp: mean("disp"), trail0: rows[0].trail, trailEnd: rows.at(-1)!.trail, trailMax: Math.max(...rows.map(r => r.trail)), area0: rows[0].area, areaEnd: rows.at(-1)!.area, agentsEnd: rows.at(-1)!.agents, stepP50: pct(rows.map(r => r.stepMs), 0.5), stepP95: pct(rows.map(r => r.stepMs), 0.95) } };
}
/** Stranded globs: blobs of biomass (occ > 0.5, ≥ 6 cells) cut off from the main network and holding no food. */
export function orphans(e: Engine) {
  const { w, h, occ } = e, lab = new Int32Array(w * h), q = new Int32Array(w * h), sizes: number[] = [], fed: boolean[] = [];
  const isFood = (k: number) => e.food.some(f => Math.hypot((k % w) - f.x, ((k / w) | 0) - f.y) <= f.r + 2);
  for (let s = 0; s < w * h; s++) {
    if (occ[s] <= 0.5 || lab[s]) continue;
    const id = sizes.length + 1; let t = 0, n = 0, f = false; lab[s] = id; q[t++] = s;
    while (n < t) { const k = q[n++]; if (!f && isFood(k)) f = true; const x = k % w; for (const j of [k - 1, k + 1, k - w, k + w]) if (j >= 0 && j < w * h && Math.abs((j % w) - x) <= 1 && !lab[j] && occ[j] > 0.5) { lab[j] = id; q[t++] = j; } }
    sizes.push(t); fed.push(f);
  }
  const big = sizes.indexOf(Math.max(0, ...sizes));
  return sizes.filter((z, i) => i !== big && z >= 6 && !fed[i]).length;
}
const pct = (a: number[], q: number) => +a.slice().sort((x, y) => x - y)[Math.floor(a.length * q)].toFixed(2);
/** Mean change of trail area in the 0.2 s after each event vs the 0.2 s before it (time alignment of the response). */
export function aligned(r: ReturnType<typeof run>, times: number[]) {
  const at = (t: number) => r.rows[Math.max(0, Math.min(r.rows.length - 1, Math.round(t * TPS) - 1))].trail;
  let up = 0, n = 0; for (const t of times) if (t > 0.3 && t < 11.6) { up += at(t + 0.2) - at(t) - (at(t) - at(t - 0.2)); n++; }
  return up / Math.max(1, n);
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const EV = JSON.parse(readFileSync(DIR + "events.json", "utf8"));
  const t0 = performance.now(), R: Record<string, unknown> = {};
  const brief = (r: ReturnType<typeof run>) => ({ ...r.sum, growth: r.growth && { births: r.growth.births, fusions: r.growth.fusions, attempts: r.growth.attempts, junctions: r.growth.junctions, primary: r.growth.primary, primaryLen: r.growth.primaryLen, secondaryLen: r.growth.secondaryLen, retracted: r.growth.retracted, spawned: r.growth.spawned, recruited: r.growth.recruited, bloomCells: r.growth.bloomCells, bloomOrder: r.growth.bloomOrder, bloomRadius: +r.growth.bloomRadius.toFixed(1), petalFusions: r.growth.petalFusions }, netJunctions: r.net.junctions, netSegments: r.net.segments, events: r.events.length, maxDrift: +r.maxDrift.toFixed(2) });
  for (const f of (process.env.ONLY ?? "silence,pulse,percussion,chop,bloom,fracture,smooth-control,atmosphere").split(",")) {
    const fam = ({ pulse: "pulse", percussion: "percussion", chop: "chop", bloom: "bloom", fracture: "fracture", atmosphere: "atmosphere" } as Record<string, ModSettings["preset"]>)[f] ?? "auto";
    const r = run(f, { preset: fam });   // each fixture with its family chosen (the response chip); "before" = this script run on the previous build
    R[f] = { ...brief(r), ...(f === "pulse" ? { aligned: aligned(r, EV.pulse) } : {}) };
    console.error(f, JSON.stringify(R[f]));
  }
  // same event streams with one control changed (A01, A04, A05)
  const ab = (name: string, f: string, a: RunOpts, b: RunOpts) => { const x = brief(run(f, a)), y = brief(run(f, b)); R[name] = { a: x, b: y }; console.error(name, JSON.stringify(R[name])); };
  if (!process.env.MAIN_ONLY) {
    ab("A05 percussion fusion on (a) vs off (b)", "percussion", {}, { set: { fusion: false } });
    ab("A01 physical 0 (a) vs visual 0 (b)", "percussion", { physical: 0 }, { visual: 0 });
    ab("A04 atmosphere drift on (a) vs off (b)", "atmosphere", { set: { driftPhysical: true, drift: 0.03 } }, {});
  }
  writeFileSync(process.argv[2] ?? "/dev/stdout", JSON.stringify({ commit: process.env.COMMIT ?? "", seed: 7, map: "Open dish", tps: TPS, warm: WARM, ms: Math.round(performance.now() - t0), results: R }, null, 1));
}
