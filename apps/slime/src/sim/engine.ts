// Reference CPU engine: Jones-style Physarum agents on a grid with diffusing fields.
// Deterministic: fixed step, seeded xorshift RNG, typed arrays. Pure module (no DOM) so it runs in a
// worker and in Node tests. Units are grid cells and ticks; `dt` scales every per-tick rate.

import { Growth } from "./growth.ts";
import { isHub } from "./pump.ts";
import type { SimMod } from "../exp/modulate.ts";

export const CELL = { OPEN: 0, WALL: 1, HAZARD: 2, ROUGH: 3, FAST: 4, WATER: 5, ATTRACT: 6, REPEL: 7 } as const;
export type CellType = (typeof CELL)[keyof typeof CELL];
export const CELL_NAMES = ["open", "wall", "hazard / light", "difficult terrain", "favorable terrain", "water", "attractant", "repellent"];

export interface Params {
  sensorAngle: number;    // degrees between centre and side sensors
  sensorDistance: number; // cells
  rotation: number;       // radians turned per tick toward the stronger sensor
  speed: number;          // cells per tick on open ground
  persistence: number;    // trail kept per tick (decay = -ln(persistence) per tick)
  diffusion: number;      // 0..1 mixing per tick; coefficient D = diffusion / 4 (cells²/tick)
  deposit: number;        // trail added per agent per tick
  noise: number;          // radians of random turn per tick (uniform ±noise/2)
  trailMax: number;       // saturation of the trail field (model choice)
  foodWeight: number;     // how strongly agents follow the food chemical; response = weight·A/(1 + A/foodSat)
  foodSat: number;        // saturation level of the food / repellent response (linear below it)
  foodEmit: number;       // chemical emitted per food cell per tick
  foodDiffusion: number;  // 0..1, as `diffusion`
  foodPersistence: number;
  foodLog: number;        // Weber-law (logarithmic) food response weight: ln(1 + A/1e-20). Distant food stays sensed, the gradient follows the diffused chemical around walls
  explorers: number;      // fraction of agents (every 1/explorers-th agent slot) that weight the trail by explorerTrail: a persistent exploring subpopulation
  explorerTrail: number;  // trail weight of explorers (1 = same as everyone)
  explorerNoise: number;
  explorerFood: number;
  explorerPeriod: number; // 0: explorer role is fixed; otherwise agents take turns exploring for this many ticks (staggered), so blooms keep pulsing out and retracting   // food sensitivity of explorers relative to everyone (lower: they keep wandering between routes instead of converging on food)  // random turning of explorers (rad/tick); higher spreads the exploring front into a fan
  uptake: number;         // fraction of the food chemical absorbed per agent per tick (covered food stops dominating the far field)
  repelWeight: number;    // how strongly agents avoid the repellent field
  repelEmit: number;
  consumeRate: number;    // food units eaten per agent per tick (consumable food only)
  growth: number;         // base probability per agent per tick of dividing when its neighbourhood has room (0 = off)
  foodGrowth: number;     // division speed-up where food attractant is high: ×(1 + foodGrowth·min(1, A/foodSat))
  window: number;         // neighbourhood radius (cells) for crowding and isolation counts
  crowdMax: number;       // no division when the neighbourhood holds this many agents
  isolated: number;       // agents with fewer neighbours than this may starve
  death: number;          // probability per agent per tick of dying on hazard cells
  starve: number;         // probability per agent per tick of dying when isolated off food (retracts dead-end branches)
  emitRate: number;       // agents released per colony per tick until the colony's count is reached
  maxAgents: number;      // hard population cap
  waterBlocked: boolean;  // water as a barrier (true) or as costly terrain (false)
  capacity: number;       // max agents per cell (0 = unlimited). A blocked agent stays and turns randomly (Jones 2010 uses 1). Prevents collapse into a single beam
  dt: number;             // timestep in ticks
}

export const DEFAULT_PARAMS: Params = {
  sensorAngle: 45, sensorDistance: 9, rotation: 0.785, speed: 1.4, persistence: 0.97, diffusion: 0.5, deposit: 0.9, noise: 0.18,
  trailMax: 12, foodWeight: 1, foodSat: 30, foodEmit: 1.2, foodDiffusion: 1.2, foodPersistence: 0.98, foodLog: 1, explorers: 0.1, explorerTrail: 0.15, explorerNoise: 0.18, explorerFood: 1, explorerPeriod: 0, uptake: 0.8, repelWeight: 1.5, repelEmit: 1,
  consumeRate: 0.002, growth: 0.01, foodGrowth: 6, window: 4, crowdMax: 14, isolated: 1, death: 0, starve: 0.002, emitRate: 100, maxAgents: 30000, waterBlocked: true, capacity: 2, dt: 1,
};

/** Units and limits, used by the scientific controls and the docs. */
export const PARAM_INFO: Record<keyof Params, { label: string; unit: string; min: number; max: number; step: number }> = {
  sensorAngle: { label: "Sensor angle", unit: "°", min: 5, max: 120, step: 1 },
  sensorDistance: { label: "Sensor distance", unit: "cells", min: 1, max: 40, step: 0.5 },
  rotation: { label: "Rotation angle", unit: "rad/tick", min: 0, max: 1.6, step: 0.01 },
  speed: { label: "Speed", unit: "cells/tick", min: 0.1, max: 4, step: 0.05 },
  persistence: { label: "Trail persistence", unit: "×/tick", min: 0.8, max: 0.999, step: 0.001 },
  diffusion: { label: "Trail diffusion", unit: "mix/tick (D=mix/4 cells²/tick)", min: 0, max: 1, step: 0.01 },
  deposit: { label: "Deposition", unit: "units/agent/tick", min: 0, max: 5, step: 0.05 },
  noise: { label: "Random turning", unit: "rad/tick", min: 0, max: 2, step: 0.01 },
  trailMax: { label: "Trail saturation", unit: "units", min: 1, max: 100, step: 1 },
  foodWeight: { label: "Food attraction", unit: "weight", min: 0, max: 5, step: 0.05 },
  foodSat: { label: "Food response saturation", unit: "units", min: 0.5, max: 100, step: 0.5 },
  foodEmit: { label: "Food emission", unit: "units/cell/tick", min: 0, max: 5, step: 0.05 },
  foodDiffusion: { label: "Food diffusion", unit: "mix/tick (sub-stepped above 1)", min: 0, max: 8, step: 0.05 },
  foodPersistence: { label: "Food persistence", unit: "×/tick", min: 0.8, max: 0.999, step: 0.001 },
  foodLog: { label: "Food sensing (log)", unit: "weight", min: 0, max: 5, step: 0.05 },
  explorers: { label: "Explorer fraction", unit: "of agents", min: 0, max: 0.5, step: 0.01 },
  explorerTrail: { label: "Explorer trail weight", unit: "×", min: 0, max: 1, step: 0.01 },
  explorerNoise: { label: "Explorer random turning", unit: "rad/tick", min: 0, max: 3, step: 0.01 },
  explorerFood: { label: "Explorer food sensitivity", unit: "×", min: 0, max: 1, step: 0.01 },
  explorerPeriod: { label: "Explorer turn length", unit: "ticks (0 = fixed explorers)", min: 0, max: 2000, step: 10 },
  uptake: { label: "Chemical uptake", unit: "fraction/agent/tick", min: 0, max: 1, step: 0.01 },
  repelWeight: { label: "Repellent sensitivity", unit: "weight", min: 0, max: 5, step: 0.05 },
  repelEmit: { label: "Repellent emission", unit: "units/cell/tick", min: 0, max: 5, step: 0.05 },
  consumeRate: { label: "Food consumption", unit: "units/agent/tick", min: 0, max: 0.05, step: 0.0005 },
  growth: { label: "Division rate", unit: "p/agent/tick", min: 0, max: 0.05, step: 0.0005 },
  foodGrowth: { label: "Food growth boost", unit: "×", min: 0, max: 30, step: 0.5 },
  window: { label: "Neighbourhood radius", unit: "cells", min: 1, max: 8, step: 1 },
  crowdMax: { label: "Crowding limit", unit: "agents/window", min: 1, max: 80, step: 1 },
  isolated: { label: "Isolation threshold", unit: "agents/window", min: 0, max: 20, step: 1 },
  death: { label: "Death on hazard", unit: "p/agent/tick", min: 0, max: 0.2, step: 0.005 },
  starve: { label: "Starvation when isolated", unit: "p/agent/tick", min: 0, max: 0.1, step: 0.001 },
  emitRate: { label: "Colony release rate", unit: "agents/colony/tick", min: 1, max: 500, step: 1 },
  maxAgents: { label: "Population cap", unit: "agents", min: 0, max: 120000, step: 500 },
  waterBlocked: { label: "Water blocks movement", unit: "", min: 0, max: 1, step: 1 },
  capacity: { label: "Agents per cell", unit: "agents (0 = no limit)", min: 0, max: 20, step: 1 },
  dt: { label: "Timestep", unit: "ticks", min: 0.1, max: 2, step: 0.05 },
};

export interface Food { x: number; y: number; r: number; amount: number; max: number; consumable: boolean }
/** A starting colony: releases `n` agents from its disc over time (emitRate), so the organism grows outward. */
export interface Spawn { x: number; y: number; r: number; n: number; released: number }

/** Terrain speed multipliers and construction-cost weights (scoring uses the same raster). */
export const SPEED_MOD = [1, 0, 0.8, 0.35, 1.6, 0.25, 1, 1];
export const COST = [1, Infinity, 4, 3, 0.6, 5, 1, 1];

export function blocked(type: number, waterBlocked: boolean) { return type === CELL.WALL || (type === CELL.WATER && waterBlocked); }

export interface Checkpoint {
  format: "jryreng-slime-checkpoint"; version: 1;
  w: number; h: number; tick: number; rng: number; params: Params;
  env: Uint8Array; food: Food[]; n: number; ax: Float32Array; ay: Float32Array; ah: Float32Array;
  C: Float32Array; A: Float32Array; R: Float32Array; occ: Float32Array; vein: Float32Array; vx: Float32Array; vy: Float32Array;
  colonies: Spawn[];
}

export class Engine {
  readonly w: number; readonly h: number;
  params: Params;
  env: Uint8Array;
  food: Food[] = [];
  tick = 0;
  rng: number;
  n = 0;
  ax: Float32Array; ay: Float32Array; ah: Float32Array;
  pk: Int32Array;                                              // packet an agent travels in (experimental transport), 0 = free
  born = 0; died = 0;                                          // agents created / removed since start: the mass ledger
  C: Float32Array; A: Float32Array; R: Float32Array;          // trail, food chemical, repellent
  occ: Float32Array; vx: Float32Array; vy: Float32Array;       // biomass: occupancy history and measured velocity (EMA)
  vein: Float32Array;                                          // slow occupancy history: established transport veins
  colonies: Spawn[] = [];
  occAlpha = 0.02; veinAlpha = 0.003;
  private tmp: Float32Array;
  private cnt: Float32Array;
  private sat: Float32Array;
  private own: Uint16Array;
  private foodAt: Int16Array;
  private foodDirty = true;
  private nb: Uint8Array;        // passable 4-neighbour bits (1 L, 2 R, 4 U, 8 D); 16 = cell itself blocked
  private nbWater = -1;
  /** Experimental modulation (Living Canvas only). null = ordinary simulation: no extra RNG draws, no extra fields. */
  mod: SimMod | null = null;
  E: Float32Array | null = null;  // scaffold attractant (symbols, bloom petals): allocated only while a module uses it, freed once it decays
  private eW = 0;                // its sensing weight
  /** Event-driven structural growth (shoots, fusion, bloom tree, food drift); null = off. */
  growth: Growth | null = null;
  ensureGrowth() { return (this.growth ??= new Growth(this.w, this.h, this.rng)); }
  private kick: Float32Array | null = null;   // pending sharp-turn probabilities: the peak since the last tick, used once
  private rAlive = true;         // repellent field still non-zero (skip its diffusion once it has decayed away)          // waterBlocked value the mask was built for

  constructor(w: number, h: number, seed = 42, params: Partial<Params> = {}) {
    this.w = w; this.h = h;
    this.params = { ...DEFAULT_PARAMS, ...params };
    this.rng = (seed >>> 0) || 1;
    const N = w * h, cap = this.params.maxAgents;
    this.env = new Uint8Array(N);
    this.C = new Float32Array(N); this.A = new Float32Array(N); this.R = new Float32Array(N);
    this.occ = new Float32Array(N); this.vein = new Float32Array(N); this.vx = new Float32Array(N); this.vy = new Float32Array(N);
    this.tmp = new Float32Array(N); this.cnt = new Float32Array(N); this.sat = new Float32Array((w + 1) * (h + 1)); this.own = new Uint16Array(N); this.foodAt = new Int16Array(N); this.nb = new Uint8Array(N);
    this.ax = new Float32Array(cap); this.ay = new Float32Array(cap); this.ah = new Float32Array(cap); this.pk = new Int32Array(cap);
  }

  random() { let x = this.rng; x ^= x << 13; x >>>= 0; x ^= x >>> 17; x ^= x << 5; this.rng = (x >>> 0) || 1; return this.rng / 4294967296; }
  idx(x: number, y: number) { return Math.floor(y) * this.w + Math.floor(x); }
  isBlocked(i: number) { return blocked(this.env[i], this.params.waterBlocked) || (this.bar !== null && this.bar[i] === 1); }
  bar: Uint8Array | null = null;   // experimental symbol channels (null = none): 1 a wall the terrain does not show, 2 a margin where agents float but lay no trail
  /** Closed to growth: a wall, or a symbol's margin (shoots, splats and fusions never cross it). */
  closed(i: number) { return this.isBlocked(i) || (this.bar !== null && this.bar[i] === 2); }

  private grow(cap: number) {
    if (cap <= this.ax.length) return;
    const g = (a: Float32Array) => { const b = new Float32Array(cap); b.set(a); return b; };
    this.ax = g(this.ax); this.ay = g(this.ay); this.ah = g(this.ah); const p = new Int32Array(cap); p.set(this.pk); this.pk = p;
  }

  /** Adds a colony that releases `n` agents over time from a disc of radius r. */
  addColony(x: number, y: number, r: number, n: number) { this.colonies.push({ x, y, r, n, released: 0 }); }

  /** Seeded placement of `count` agents in a disc, skipping blocked cells. */
  spawn(x: number, y: number, r: number, count: number) {
    this.grow(this.params.maxAgents);
    for (let k = 0, tries = 0; k < count && this.n < this.params.maxAgents && tries < count * 20; tries++) {
      const a = this.random() * Math.PI * 2, d = Math.sqrt(this.random()) * r;
      const px = Math.min(this.w - 1.001, Math.max(1, x + d * Math.cos(a))), py = Math.min(this.h - 1.001, Math.max(1, y + d * Math.sin(a)));
      const h = this.random() * Math.PI * 2;
      const t = this.idx(px, py);
      if (this.isBlocked(t) || (this.params.capacity > 0 && this.own[t] >= this.params.capacity)) continue;
      this.own[t]++;
      this.ax[this.n] = px; this.ay[this.n] = py; this.ah[this.n] = h; this.pk[this.n] = 0; this.n++; k++; this.born++;
    }
  }

  /** Changes the seed of a running colony: the biomass stays, every agent turns to a seeded random heading and the trail and
   *  vein memory fade, so the network loosens and reorganises under the new random stream (deterministic for a given seed). */
  reshape(seed: number) {
    this.rng = (seed >>> 0) || 1;
    for (let i = 0; i < this.n; i++) this.ah[i] = this.random() * Math.PI * 2;
    for (let i = 0; i < this.C.length; i++) { this.C[i] *= 0.35; this.vein[i] *= 0.5; }
  }
  /** Sets (or clears, with null) the experimental modulation. Kicks are latched until the next tick so no event is lost between ticks. */
  setMod(m: SimMod | null) {
    if (!m) { this.mod = null; this.kick = null; return; }
    if (m.kick) { if (this.kick) for (let i = 0; i < m.kick.length; i++) this.kick[i] = Math.max(this.kick[i], m.kick[i]); else this.kick = m.kick.slice(); }
    if (m.field) this.eW = m.fieldWeight;
    this.mod = m;
  }
  addFood(f: Food) { this.food.push(f); this.foodDirty = true; }
  removeFoodNear(x: number, y: number, r: number) { this.food = this.food.filter(f => Math.hypot(f.x - x, f.y - y) > r + f.r); this.foodDirty = true; }
  markFood() { this.foodDirty = true; }

  /** Paints a disc of a cell type. Walls clear trail and remove agents inside. */
  paint(x: number, y: number, r: number, type: number) {
    const { w, h } = this;
    for (let yy = Math.max(0, Math.floor(y - r)); yy <= Math.min(h - 1, Math.ceil(y + r)); yy++)
      for (let xx = Math.max(0, Math.floor(x - r)); xx <= Math.min(w - 1, Math.ceil(x + r)); xx++) {
        if ((xx - x) ** 2 + (yy - y) ** 2 > r * r) continue;
        const i = yy * w + xx;
        this.env[i] = type;
        if (this.isBlocked(i)) { this.C[i] = 0; this.A[i] = 0; this.R[i] = 0; }
      }
    this.cull();
    this.foodDirty = true;
  }

  /** Damage: kills agents and wipes trail in a disc (not persistent). */
  damage(x: number, y: number, r: number) {
    for (let yy = Math.max(0, Math.floor(y - r)); yy <= Math.min(this.h - 1, Math.ceil(y + r)); yy++)
      for (let xx = Math.max(0, Math.floor(x - r)); xx <= Math.min(this.w - 1, Math.ceil(x + r)); xx++)
        if ((xx - x) ** 2 + (yy - y) ** 2 <= r * r) { const i = yy * this.w + xx; this.C[i] = 0; this.occ[i] = 0; this.vein[i] = 0; }
    this.removeWhere(i => (this.ax[i] - x) ** 2 + (this.ay[i] - y) ** 2 <= r * r);
  }

  private removeWhere(test: (i: number) => boolean) {
    let j = 0;
    for (let i = 0; i < this.n; i++) if (!test(i)) { this.ax[j] = this.ax[i]; this.ay[j] = this.ay[i]; this.ah[j] = this.ah[i]; this.pk[j] = this.pk[i]; j++; }
    this.died += this.n - j; this.n = j;
  }
  /** removes agents standing on blocked cells (after map edits) */
  cull() { this.removeWhere(i => this.isBlocked(this.idx(this.ax[i], this.ay[i]))); }

  private sense(x: number, y: number, a: number, tw: number, fw: number) {
    const d = this.params.sensorDistance;
    const sx = Math.floor(x + Math.cos(a) * d), sy = Math.floor(y + Math.sin(a) * d);
    if (sx < 0 || sx >= this.w || sy < 0 || sy >= this.h) return -1e3;
    const i = sy * this.w + sx;
    if (this.isBlocked(i)) return -1e3;
    const fa = this.A[i], fr = this.R[i];   // saturating response: far gradients still count, food never swamps the trail
    const v = tw * this.C[i] + fw * (this.params.foodWeight * (fa / (1 + fa / this.params.foodSat)) + this.params.foodLog * Math.log(1 + fa * 1e20)) - this.params.repelWeight * (fr / (1 + fr / this.params.foodSat));
    return this.E ? v + this.eW * this.E[i] : v;
  }

  private rebuildFood() {
    this.foodAt.fill(-1);
    this.food.forEach((f, k) => {
      for (let y = Math.max(0, Math.floor(f.y - f.r)); y <= Math.min(this.h - 1, Math.ceil(f.y + f.r)); y++)
        for (let x = Math.max(0, Math.floor(f.x - f.r)); x <= Math.min(this.w - 1, Math.ceil(f.x + f.r)); x++)
          if ((x - f.x) ** 2 + (y - f.y) ** 2 <= f.r * f.r && !this.isBlocked(y * this.w + x)) this.foodAt[y * this.w + x] = k;
    });
    const { w, h, nb } = this;
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const i = y * w + x;
      nb[i] = this.isBlocked(i) ? 16 : (x > 0 && !this.isBlocked(i - 1) ? 1 : 0) | (x < w - 1 && !this.isBlocked(i + 1) ? 2 : 0) | (y > 0 && !this.isBlocked(i - w) ? 4 : 0) | (y < h - 1 && !this.isBlocked(i + w) ? 8 : 0);
    }
    this.nbWater = +this.params.waterBlocked;
    this.foodDirty = false;
  }

  step() {
    const p = this.params, { w, h, env, C } = this, dt = p.dt;
    if (this.foodDirty || this.nbWater !== +p.waterBlocked) this.rebuildFood();
    this.grow(p.maxAgents);
    for (const c of this.colonies) if (c.released < c.n) {
      const k = Math.min(c.n - c.released, Math.max(1, Math.round(p.emitRate * dt))), before = this.n;
      this.spawn(c.x, c.y, c.r, k); c.released += this.n - before;   // a full colony disc waits until agents move out
    }
    const ang = (p.sensorAngle * Math.PI) / 180, rot = p.rotation * dt, cnt = this.cnt, vx = this.vx, vy = this.vy, al = this.occAlpha;
    cnt.fill(0);
    const own = this.own, cap = p.capacity, ex = cap > 0;
    if (ex) { own.fill(0); for (let i = 0; i < this.n; i++) own[this.idx(this.ax[i], this.ay[i])]++; }
    // ---- agents ----
    const every = p.explorers > 0 ? Math.max(1, Math.round(1 / p.explorers)) : Infinity;   // shortcut: role comes from the slot index, so compaction can swap an agent's role; the fraction stays fixed
    const M = this.mod, kick = this.kick; this.kick = null;
    // music (experimental): waves from the organism's own nodes, plus the continuous rough and sustained textures. Each is scaled by
    // the physical gain and the strength mode; at 0 the agents are untouched (no extra random draws).
    const G = this.growth, gk = G ? G.ctl.phys * (G.ctl.mode === 0 ? 0.5 : G.ctl.mode === 2 ? 1.8 : 1) : 0;
    const SG = G && gk > 0 && G.sig.active ? G.sig : null, atm = G ? G.ctl.atmos : 0, frac = G ? G.ctl.fracture : 0, ft = G ? this.tick * G.ctl.spt : 0;
    if (M?.field) { if (!this.E) this.E = new Float32Array(w * h); const E = this.E, F = M.field; for (let i = 0; i < E.length; i++) if (F[i] > 0 && !this.closed(i)) E[i] += (2 * F[i] - E[i]) * Math.min(1, 0.25 * dt); }   // relaxes toward the shape: never piles up
    const PU = G && gk > 0 ? G.pump : null, pk = this.pk, rip = PU && PU.rippleCount ? gk * G!.ctl.ripple * Math.min(4, G!.ctl.spt * 32) : 0;
    // fracture shiver (restored from patch 02, now per hub): every food node is its own speaker, shaking the particles around it in
    // radial bands that fade with distance. Position jitter only, so the network shimmers without being torn apart.
    const QK = G && gk > 0 ? G.quake : null;
    const NU = G && gk > 0 ? G.nuclei : [], bz = G && gk > 0 ? G.breeze * gk * 0.45 * Math.min(4, G.ctl.spt * 32) : 0;
    const shv = G && gk > 0 && frac > 0 ? frac * gk * 1.6 : 0, shR = G ? G.ctl.rippleR * 0.5 : 0, hubs: number[] = [];
    if (shv) for (const nd of G!.sig.nodes) if (isHub(nd.key)) hubs.push(nd.x, nd.y);
    for (let i = 0; i < this.n; i++) {
      let x = this.ax[i], y = this.ay[i], hd = this.ah[i], rg = -1;
      if (pk[i]) {   // travelling in a packet: the agent keeps its place in the glob and lays trail along the tube it uses
        const pp = PU ? PU.packets.get(pk[i]) : undefined;
        if (!pp) pk[i] = 0;   // transport switched off: a free agent again, where it stands
        else {
          const t = PU!.target(i, pp); let tx = t.x, ty = t.y;
          if (tx < 1 || ty < 1 || tx >= w - 1 || ty >= h - 1 || this.isBlocked(this.idx(tx, ty)) || this.isBlocked(this.idx((x + tx) / 2, (y + ty) / 2))) { tx = pp.x; ty = pp.y; }   // never across a wall: fall back to the packet centre, which is a tube cell
          const co = G!.ctl.cohesion, mx = (tx - x) * co, my = (ty - y) * co;
          if (!this.isBlocked(this.idx(x + mx, y + my))) { x += mx; y += my; }
          this.ax[i] = x; this.ay[i] = y; this.ah[i] = Math.atan2(pp.dy, pp.dx);
          const k = this.idx(x, y);
          C[k] = Math.min(p.trailMax, C[k] + p.deposit * 1.5 * dt); cnt[k] += 1;
          vx[k] += al * mx / dt; vy[k] += al * my / dt;
          continue;
        }
      }
      const role = p.explorerPeriod > 0 ? i + Math.floor((this.tick + ((i * 2654435761) >>> 20)) / p.explorerPeriod) : i;   // staggered per agent
      let tw = role % every === 0 ? p.explorerTrail : 1, fw = tw === 1 ? 1 : p.explorerFood;
      // a passing wave: front f (0..1.5) and wake; outward direction g along the network and its normal n (pointing off the vein)
      let sg = SG ? SG.sample(this.idx(x, y)) : null; let nx = 0, ny = 0;
      if (sg && sg.pf + sg.pw + sg.bf + sg.bw + sg.cf + sg.cw === 0) sg = null;   // no wave here: skip the wave math (same result)
      if (sg) {
        nx = -sg.gy; ny = sg.gx; const k1 = this.idx(Math.min(w - 2, Math.max(1, x + nx * 2)), Math.min(h - 2, Math.max(1, y + ny * 2))), k2 = this.idx(Math.min(w - 2, Math.max(1, x - nx * 2)), Math.min(h - 2, Math.max(1, y - ny * 2)));
        if (C[k1] > C[k2]) { nx = -nx; ny = -ny; }
        if (sg.cw * 0.6 * gk > 0.2) { tw = 0; fw = 0; }   // in a chop wake agents stop sensing the trail and keep flying (percussion no longer does: blinded agents stranded as orphan globs, gate A)
      }
      const c = this.sense(x, y, hd, tw, fw), l = this.sense(x, y, hd - ang, tw, fw), r = this.sense(x, y, hd + ang, tw, fw);
      if (c < l || c < r) hd += l === r ? (this.random() < 0.5 ? -rot : rot) : l > r ? -rot : rot;
      hd += (this.random() - 0.5) * (tw === 1 ? p.noise : p.explorerNoise) * dt;
      let s = p.speed * dt * SPEED_MOD[env[this.idx(x, y)]];
      if (M) {   // regional modulation: bounded multipliers and extra turning, never a position change
        rg = Math.min(M.gh - 1, Math.floor((y * M.gh) / h)) * M.gw + Math.min(M.gw - 1, Math.floor((x * M.gw) / w));
        s *= M.speed[rg];
        if (M.noise[rg] > 0) hd += (this.random() - 0.5) * M.noise[rg] * dt;
        if (M.jag[rg] > 0 && this.random() < M.jag[rg] * dt) hd += (this.random() < 0.5 ? -1 : 1) * Math.PI / 3;   // angular corner
        if (kick && kick[rg] > 0 && this.random() < kick[rg]) hd += (this.random() < 0.5 ? -1 : 1) * (0.5 + 0.7 * this.random());
        if (M.pull[rg] > 0) {   // contraction toward the region centre
          const cx = ((rg % M.gw) + 0.5) * (w / M.gw), cy = (Math.floor(rg / M.gw) + 0.5) * (h / M.gh);
          let d = Math.atan2(cy - y, cx - x) - hd; d = Math.atan2(Math.sin(d), Math.cos(d)); hd += d * M.pull[rg] * dt;
        }
      }
      // rough texture: a zigzag, not noise. Each agent alternates sharp left / right corners on its own short period
      if (frac > 0) { const per = 3 + (i % 4); if ((this.tick + i) % per === 0) hd += ((((this.tick + i) / per) | 0) & 1 ? 1 : -1) * Math.min(1.3, frac * 2.5); }
      let dep = 1, lat = 0;
      if (sg) {
        const pf = sg.pf * gk, bf = sg.bf * gk, cf = sg.cf * gk, cw = sg.cw * gk;
        if (bf > 0.05 && this.random() < bf * 0.3) hd = Math.atan2(ny + sg.gy * 0.4, nx + sg.gx * 0.4) + (this.random() - 0.5) * 0.9;   // percussion: break off the vein
        if (cf > 0.05 && ((i + this.tick) & 3) === 0) hd += (i & 1 ? 1 : -1) * Math.PI / 3 * Math.min(1, cf * 3 * G!.ctl.angular);   // chop: abrupt corner (angularity)
        s *= 1 + 0.6 * pf + 0.8 * bf + 0.9 * cf; dep = 1 + 1.6 * pf + 0.6 * bf + 0.8 * cf;
        lat = -2.4 * cw * G!.ctl.chopContract * Math.min(4, G!.ctl.spt * 32);   // chop: a short draw-in behind each fragment (the beat's swell is the pump's real transport now)
      }
      const th = atm > 0 ? Math.sin(x * 0.012 + ft * 0.21) * 2.2 + Math.cos(y * 0.017 - ft * 0.13) * 2.2 : 0;   // sustained pad: one slow, coherent flow field
      if (atm > 0) { let d = th - hd; d = Math.atan2(Math.sin(d), Math.cos(d)); hd += d * atm * 0.15; }
      let dx = Math.cos(hd) * s, dy = Math.sin(hd) * s;
      if (lat) { dx += nx * lat; dy += ny * lat; }
      if (atm > 0) { const v = atm * 0.9 * Math.min(4, G!.ctl.spt * 32); dx += Math.cos(th) * v; dy += Math.sin(th) * v; }
      if (atm > 0 && NU.length) for (let q = 0; q < NU.length; q++) { const n = NU[q], r = Math.hypot(x - n.x, y - n.y); if (r < n.r + 4) {   // the pad carries each nucleus whole: its lump drifts with the flow at its centre
        const tn = Math.sin(n.x * 0.012 + ft * 0.21) * 2.2 + Math.cos(n.y * 0.017 - ft * 0.13) * 2.2, v = atm * 1.2 * Math.min(4, G!.ctl.spt * 32); dx += Math.cos(tn) * v; dy += Math.sin(tn) * v; break; } }
      if (bz > 0) { const gu = 0.5 + 0.5 * Math.sin((x * 0.94 + y * 0.34) * 0.03 - ft * 1.4); dx += 0.94 * bz * gu; dy += 0.34 * bz * gu; }   // bloom: a spring breeze, gusts rolling across the dish
      if (rip && ((i + this.tick) & 1) === 0) { const f = PU!.push(x, y, 1.5); dx += f.x * rip * 2; dy += f.y * rip * 2; }   // every other tick, twice as hard: the same mean push at half the cost   // hub ripples: an expanding ring pushes and pulls the agents it passes
      if (QK) { const rx = x - QK.x, ry = y - QK.y, al = rx * QK.tx + ry * QK.ty, d = ry * QK.tx - rx * QK.ty;   // the quake: each side of the fault moves away from it
        if (Math.abs(al) < QK.len && Math.abs(d) < 14) { const m = QK.a * (1 - Math.abs(d) / 14) * (d < 0 ? -1 : 1); dx += -QK.ty * m; dy += QK.tx * m; } }
      if (shv && hubs.length) {
        let a = 0; for (let q = 0; q < hubs.length; q += 2) { const d = Math.hypot(x - hubs[q], y - hubs[q + 1]); if (d < shR) a += (1 - d / shR) * (0.4 + 0.6 * Math.abs(Math.cos(d * 0.45))); }
        if (a > 0) { const m = shv * Math.min(1, a), t = this.random() * Math.PI * 2; dx += Math.cos(t) * m; dy += Math.sin(t) * m; }
      }
      const len = Math.hypot(dx, dy);
      // sub-stepped collision so fast agents never tunnel through thin walls
      let ok = true;
      for (let j = 1, m = Math.max(1, Math.ceil(len * 2)); j <= m; j++) {
        const tx = x + (dx * j) / m, ty = y + (dy * j) / m;
        if (tx < 1 || tx >= w - 1 || ty < 1 || ty >= h - 1 || this.isBlocked(this.idx(tx, ty))) { ok = false; break; }
      }
      if (ok && ex) {
        const from = this.idx(x, y), to = this.idx(x + dx, y + dy);
        if (to !== from) { if (own[to] >= cap) ok = false; else { own[from]--; own[to]++; } }
        if (!ok) { hd = this.random() * Math.PI * 2; }   // occupied: stay, pick a new direction
      } else if (!ok) hd += Math.PI * (0.5 + this.random());
      if (ok) { x += dx; y += dy; }
      this.ax[i] = x; this.ay[i] = y; this.ah[i] = hd;
      const k = this.idx(x, y);
      if (ok || !ex) C[k] = Math.min(p.trailMax, C[k] + (rg >= 0 ? p.deposit * M!.deposit[rg] : p.deposit) * dep * dt);   // with exclusion, only agents that moved deposit
      cnt[k] += 1;
      this.A[k] *= 1 - p.uptake * dt;
      if (ok) { vx[k] += al * dx / dt; vy[k] += al * dy / dt; }
      // food consumption and optional growth / death
      const fk = this.foodAt[k];
      if (fk >= 0) {
        const f = this.food[fk];
        if (f.consumable && f.amount > 0) f.amount = Math.max(0, f.amount - p.consumeRate * dt);
      }
      if (p.death > 0 && env[k] === CELL.HAZARD && this.random() < p.death * dt) {
        this.n--; this.ax[i] = this.ax[this.n]; this.ay[i] = this.ay[this.n]; this.ah[i] = this.ah[this.n]; this.pk[i] = this.pk[this.n]; i--; this.died++;
      }
    }
    if (G) { G.step(this); if (G.off && !G.busy) this.growth = null; }
    // ---- population adaptation (Jones-style): divide where there is room, die where isolated ----
    if (p.growth > 0 || p.starve > 0) this.adapt();
    // ---- sources ----
    const A = this.A, R = this.R;
    let repel = false;
    for (let i = 0; i < w * h; i++) {
      const t = env[i];
      if (t === CELL.HAZARD || t === CELL.REPEL) { R[i] += p.repelEmit * dt; repel = true; }
      else if (t === CELL.ATTRACT) A[i] += p.foodEmit * dt;
      const fk = this.foodAt[i];
      if (fk >= 0) { const f = this.food[fk]; if (!f.consumable || f.amount > 0) A[i] += p.foodEmit * dt; }
    }
    // ---- fields: no-flux diffusion, then exponential decay ----
    this.C = this.diffuse(this.C, M ? Math.min(1, p.diffusion * M.diffusion) : p.diffusion, p.persistence, p.trailMax);
    if (this.E) {   // scaffold attractant: a little diffusion and fast decay, so it keeps the shape (a soft halo, not a dish-wide wash); freed once faded
      this.E = this.diffuse(this.E, 0.1, 0.93, 8);
      if (!M?.field && this.tick % 30 === 0 && !this.E.some(v => v > 1e-4)) this.E = null;
    }
    this.A = this.diffuse(this.A, p.foodDiffusion, p.foodPersistence, 50);
    if (repel || this.rAlive) { this.R = this.diffuse(this.R, p.foodDiffusion, p.foodPersistence, 50); this.rAlive = repel || this.R.some(v => v > 1e-6); }
    // ---- occupancy history (independent of the chemical fields; used for graph extraction) ----
    // with music the drawn biomass follows the agents within ~0.2 s (it is a running average: at the ordinary 50-tick memory a
    // beat's displacement would show as a few per cent). Veins keep their slow memory: they are the long-term structure.
    const ao = G && (SG || atm > 0 || frac > 0 || PU?.busy) ? Math.max(al, (1 - Math.exp(-G.ctl.spt / 0.2)) * Math.min(1, gk)) : al;   // only while music moves the agents
    const occ = this.occ, vein = this.vein, keep = 1 - ao, va = this.veinAlpha;
    for (let i = 0; i < w * h; i++) { occ[i] = occ[i] * keep + cnt[i] * ao; vein[i] += (occ[i] - vein[i]) * va * (al / ao); vx[i] *= keep; vy[i] *= keep; }
    const bar = this.bar, Cn = this.C; if (bar) for (let i = 0; i < w * h; i++) if (bar[i] === 2) { Cn[i] = 0; vein[i] = 0; if (this.E) this.E[i] = 0; }   // a symbol's margin: agents drift through, no trail or tube forms
    this.tick++;
  }

  /** Window counts come from a summed-area table of agents per cell. Division is faster where food attractant is high. */
  private adapt() {
    const p = this.params, { w, h, cnt, dt } = { ...this, dt: this.params.dt }, W = w + 1, sat = this.sat;
    for (let y = 0; y < h; y++) { let row = 0; for (let x = 0; x < w; x++) { row += cnt[y * w + x]; sat[(y + 1) * W + x + 1] = sat[y * W + x + 1] + row; } }
    const r = p.window, win = (x: number, y: number) => {
      const x0 = Math.max(0, x - r), y0 = Math.max(0, y - r), x1 = Math.min(w, x + r + 1), y1 = Math.min(h, y + r + 1);
      return sat[y1 * W + x1] - sat[y0 * W + x1] - sat[y1 * W + x0] + sat[y0 * W + x0];
    };
    const n0 = this.n;
    for (let i = 0; i < n0 && i < this.n; i++) {
      const x = this.ax[i], y = this.ay[i], cx = x | 0, cy = y | 0, k = cy * w + cx;
      const M = this.mod, a = this.A[k], pd0 = p.growth * (1 + p.foodGrowth * Math.min(1, a / p.foodSat)) * dt;
      const pd = M ? pd0 * M.growth[Math.min(M.gh - 1, Math.floor((y * M.gh) / h)) * M.gw + Math.min(M.gw - 1, Math.floor((x * M.gw) / w))] : pd0;
      if (this.n < p.maxAgents && this.random() < pd && win(cx, cy) < p.crowdMax) {
        const ang = this.random() * Math.PI * 2, nx = x + Math.cos(ang), ny = y + Math.sin(ang);
        const t = this.idx(nx, ny);
        if (nx >= 1 && ny >= 1 && nx < w - 1 && ny < h - 1 && !this.isBlocked(t) && !(p.capacity > 0 && this.own[t] >= p.capacity)) { this.own[t]++; this.ax[this.n] = nx; this.ay[this.n] = ny; this.ah[this.n] = ang; this.pk[this.n] = 0; this.n++; this.born++; }
      } else if (p.starve > 0 && this.foodAt[k] < 0 && this.random() < p.starve * dt && win(cx, cy) < p.isolated) {
        this.own[k]--;
        const last = --this.n; this.ax[i] = this.ax[last]; this.ay[i] = this.ay[last]; this.ah[i] = this.ah[last]; this.pk[i] = this.pk[last]; this.died++;
      }
    }
  }

  /** Explicit scheme with D = mix/4 per tick. D·dt ≤ 1/4 is kept by sub-stepping; decay is exp(-λ·dt). */
  private diffuse(src: Float32Array, mix: number, persistence: number, cap: number) {
    const { w, h, nb } = this;
    const kTot = (mix / 4) * this.params.dt, subs = Math.max(1, Math.ceil(kTot / 0.25)), k = kTot / subs;
    const decay = Math.pow(persistence, this.params.dt);
    let a = src, b = this.tmp;
    for (let s = 0; s < subs; s++) {
      for (let i = 0, n = w * h; i < n; i++) {
        const m = nb[i];
        if (m === 15) { const v = a[i]; b[i] = v + k * (a[i - 1] + a[i + 1] + a[i - w] + a[i + w] - 4 * v); continue; }
        if (m & 16) { b[i] = 0; continue; }
        const v = a[i];
        let d = 0;
        if (m & 1) d += a[i - 1] - v;
        if (m & 2) d += a[i + 1] - v;
        if (m & 4) d += a[i - w] - v;
        if (m & 8) d += a[i + w] - v;
        b[i] = v + k * d;
      }
      const t = a; a = b; b = t;
    }
    for (let i = 0; i < a.length; i++) { const v = a[i] * decay; a[i] = v > cap ? cap : v < 0 ? 0 : v; }
    this.tmp = b;
    return a;
  }

  stats() {
    let total = 0, covered = 0, passable = 0, flux = 0, occSum = 0;
    for (let i = 0; i < this.C.length; i++) {
      total += this.C[i];
      if (!this.isBlocked(i)) { passable++; if (this.occ[i] > 0.05) covered++; }
      flux += Math.hypot(this.vx[i], this.vy[i]); occSum += this.occ[i];
    }
    return {
      tick: this.tick, agents: this.n, trailTotal: total, coverage: passable ? covered / passable : 0,
      // net (direction-averaged) speed: opposing flows in one cell cancel, so this is a lower bound
      netSpeed: occSum ? flux / occSum : 0,
      foodLeft: this.food.reduce((s, f) => s + (f.consumable ? f.amount : 0), 0), activeFood: this.food.filter(f => !f.consumable || f.amount > 0).length,
    };
  }

  checkpoint(): Checkpoint {
    const n = this.n;
    return {
      format: "jryreng-slime-checkpoint", version: 1, w: this.w, h: this.h, tick: this.tick, rng: this.rng, params: { ...this.params },
      env: this.env.slice(), food: this.food.map(f => ({ ...f })), n,
      ax: this.ax.slice(0, n), ay: this.ay.slice(0, n), ah: this.ah.slice(0, n),
      C: this.C.slice(), A: this.A.slice(), R: this.R.slice(), occ: this.occ.slice(), vein: this.vein.slice(), colonies: this.colonies.map(c => ({ ...c })), vx: this.vx.slice(), vy: this.vy.slice(),
    };
  }

  static restore(c: Checkpoint) {
    if (c.format !== "jryreng-slime-checkpoint" || c.version !== 1) throw new Error("Not a version 1 slime checkpoint");
    const N = c.w * c.h;
    for (const k of ["env", "C", "A", "R", "occ", "vein", "vx", "vy"] as const) if (c[k].length !== N) throw new Error(`Checkpoint field ${k} has the wrong size`);
    if (c.ax.length !== c.n || c.ay.length !== c.n || c.ah.length !== c.n) throw new Error("Checkpoint agent arrays do not match n");
    const e = new Engine(c.w, c.h, 1, c.params);
    e.rng = c.rng >>> 0 || 1; e.tick = c.tick; e.env.set(c.env); e.food = c.food.map(f => ({ ...f }));
    e.grow(Math.max(c.params.maxAgents, c.n)); e.n = c.n; e.born = c.n; e.ax.set(c.ax); e.ay.set(c.ay); e.ah.set(c.ah);
    e.C.set(c.C); e.A.set(c.A); e.R.set(c.R); e.occ.set(c.occ); e.vein.set(c.vein); e.colonies = c.colonies.map(k => ({ ...k })); e.vx.set(c.vx); e.vy.set(c.vy);
    e.foodDirty = true;
    return e;
  }
}
