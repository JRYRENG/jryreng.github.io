// Simulation thread: owns the Engine, runs it on a wall-clock tick schedule, posts snapshots to the page.
import { Engine, type Params, type Checkpoint, type Food } from "./engine.ts";
import { ticksDue } from "./clock.ts";
import { costRaster, extract, reference, score, type Pt, type Weights, type DamageTrial } from "../graph/network.ts";
import type { MapData } from "../maps/maps.ts";

let e: Engine | null = null, running = false, rate = 60, carry = 0, last = 0, acked = true, wantVel = false, envVersion = 0, sentEnv = -1;
let terminals: Pt[] = [], sentTick = -1, poked = true, keptField: Float32Array | null = null;
const post = (m: unknown, t: Transferable[] = []) => (self as unknown as Worker).postMessage(m, t);

function load(map: MapData, seed: number, params: Partial<Params>) {
  e = new Engine(map.w, map.h, seed, params);
  e.env.set(map.env);
  for (const f of map.food) e.addFood({ ...f });
  for (const c of map.colonies) e.addColony(c.x, c.y, c.r, c.n);
  terminals = map.food.filter(f => f.terminal !== false).map(f => ({ x: f.x, y: f.y }));
  envVersion++; carry = 0;
}

function frame() {
  if (!e || !acked || (e.tick === sentTick && !poked)) return;   // nothing new: slow runs send one frame per tick, not per loop
  acked = false; sentTick = e.tick; poked = false;
  const n = e.n, agents = new Float32Array(n * 2);
  for (let i = 0; i < n; i++) { agents[2 * i] = e.ax[i]; agents[2 * i + 1] = e.ay[i]; }
  const f = { C: e.C.slice(), A: e.A.slice(), R: e.R.slice(), occ: e.occ.slice(), vein: e.vein.slice() } as Record<string, Float32Array>;
  if (wantVel) { f.vx = e.vx.slice(); f.vy = e.vy.slice(); }
  if (e.E) f.E = e.E.slice();
  if (e.growth && e.growth.ctl.vis > 0 && e.growth.sig.active) f.sig = e.growth.sig.display(e.occ);   // travelling fronts, for the picture only
  const growth = e.growth ? e.growth.stats(e) : null;   // experimental scaffold field (only while a module uses it)
  const env = sentEnv !== envVersion ? e.env.slice() : null; sentEnv = envVersion;
  const t: Transferable[] = [agents.buffer, ...Object.values(f).map(a => a.buffer)];
  if (env) t.push(env.buffer);
  post({ type: "frame", w: e.w, h: e.h, tick: e.tick, n, agents, fields: f, env, food: e.food, colonies: e.colonies, stats: e.stats(), growth, running, rate }, t);
}

function loop() {
  const now = performance.now();
  if (e && running) {
    const r = ticksDue(rate, now - last, carry, Math.max(4, Math.ceil(rate / 10)));
    carry = r.carry;
    const t0 = performance.now();
    for (let i = 0; i < r.n && performance.now() - t0 < 40; i++) e.step();
  }
  last = now;
  frame();
  setTimeout(loop, 8);
}

function evaluate(opts: { weights?: Weights; trials?: DamageTrial[]; budget?: number; threshold?: number }) {
  if (!e) throw new Error("No simulation");
  const cost = costRaster(e.env, e.params.waterBlocked), ref = reference(terminals, cost, e.w, e.h);
  const ex = extract(e.occ, cost, e.w, e.h, terminals, { threshold: opts.threshold ?? 0.12, snap: 8, spur: 6, minArea: 12 });
  return { net: ex.net, score: terminals.length >= 2 ? score(ex.net, terminals, cost, e.w, e.h, ref, opts) : null, ref, mask: ex.mask, skeleton: ex.skeleton };
}

self.onmessage = (ev: MessageEvent) => {
  const m = ev.data, id = m.id;
  if (m.type !== "ack") poked = true;
  try {
    switch (m.type) {
      case "load": load(m.map, m.seed, m.params); keptField = null; break;
      case "restore": e = Engine.restore(m.checkpoint as Checkpoint); terminals = m.terminals ?? terminals; envVersion++; break;
      case "params": if (e) Object.assign(e.params, m.params); break;
      case "reshape": e?.reshape(m.seed); break;
      case "mod": if (m.field !== undefined) keptField = m.field; e?.setMod(m.mod ? { ...m.mod, field: keptField } : null); if (!m.mod) keptField = null; break;   // experimental modulation (null = off); the scaffold field is only resent when it changes
      case "grow": if (e) { if (m.off) { if (e.growth) e.growth.off = true; } else { const g = e.ensureGrowth(); g.off = false; Object.assign(g.ctl, m.ctl); g.push(m.events ?? []); } } break;   // experimental structural growth
      case "barrier": if (e) e.bar = m.bar && m.bar.length === e.w * e.h ? m.bar : null; break;   // symbol channels (walls with ports), never painted into the terrain
      case "spawnAt": if (e) { const p = m.pts as number[]; for (let i = 0; i + 1 < p.length && i < 2000; i += 2) e.spawn(p[i], p[i + 1], 0.8, 1); } break;   // symbol editor: new agents inside a shape (bounded by the population cap)
      case "run": running = m.running; if (m.rate) rate = m.rate; break;
      case "step": if (e) for (let i = 0; i < (m.n ?? 1); i++) e.step(); if (id !== undefined) { post({ type: "reply", id, ok: true, tick: e?.tick ?? 0 }); return; } break;
      case "ack": acked = true; wantVel = !!m.wantVel; break;
      case "paint": if (e) { for (const s of m.strokes) e.paint(s.x, s.y, s.r, s.cell); envVersion++; } break;
      case "setworld": if (e) { e.env.set(m.env); e.food = m.food.map((f: Food) => ({ ...f })); e.markFood(); e.cull(); terminals = e.food.map(f => ({ x: f.x, y: f.y })); envVersion++; } break;
      case "damage": e?.damage(m.x, m.y, m.r); break;
      case "food": if (e) { e.growth?.forget(); if (m.remove) e.removeFoodNear(m.x, m.y, m.r); else e.addFood(m.food as Food); terminals = e.food.map(f => ({ x: f.x, y: f.y })); } break;
      case "colony": e?.addColony(m.x, m.y, m.r, m.n); break;
      case "checkpoint": post({ type: "reply", id, checkpoint: e?.checkpoint() }); return;
      case "fast": {   // headless fast-forward, reporting progress; used by competition seeds and timelapse
        if (!e) break;
        const t0 = performance.now();
        for (let i = 0; i < m.ticks; i++) { e.step(); if (i % 200 === 199) post({ type: "progress", id, done: i + 1, of: m.ticks }); }
        post({ type: "reply", id, tick: e.tick, ms: performance.now() - t0 }); return;
      }
      case "evaluate": {
        const r = evaluate(m.opts ?? {});
        post({ type: "reply", id, net: r.net, score: r.score, ref: { Lref: r.ref.Lref, Lmst: r.ref.Lmst, unreachable: r.ref.unreachable, refPixels: r.ref.refPixels }, mask: r.mask, skeleton: r.skeleton }); return;
      }
    }
    if (id !== undefined) post({ type: "reply", id, ok: true });
  } catch (err) {
    post({ type: "reply", id, error: (err as Error).message });
  }
};
last = performance.now();
loop();
