// Structural growth driven by musical events (Living Canvas experimental features only). Runs inside the simulation:
// tips are growth fronts that steer real agents, spawn agents from a bounded budget and deposit trail along their path.
// A tip that comes near a distinct living path fuses with it (the gap is colonised cell by cell: no teleport, no drawn edge).
// Paths are then reinforced by their support and the music into primary veins, or thin and fade. Bloom tips build one
// persistent, branching petal tree that only grows while the music feeds it and holds through short gaps.
// Nothing here uses shortest paths or precomputed routes: tips only sense cells within a few cells of themselves.
// The engine owns one Growth only while the module is on; without it the simulation is byte-for-byte the ordinary one.
import type { Engine } from "./engine.ts";
import { Signals, WaveKind } from "./signal.ts";
import { Pump, isHub, type Packet, type Release } from "./pump.ts";

export type TipKind = 0 | 1 | 2;   // 0 percussion shoot, 1 sample-chop shoot, 2 bloom petal
export interface GrowCtl {
  perc: number; chop: number; bloom: number;          // amounts for event-driven growth (already × physical gain), 0..1
  bloomDrive: number;                                 // continuous bloom energy (section / build envelope × amount), 0..1
  pulse: number; atmos: number; fracture: number; activity: number;   // live envelopes 0..1: low swell, sustained pad, rough flux, onset density
  bloomRate: number; curl: number; extent: number;    // bloom: growth-rate multiplier, petal curvature multiplier, max radius (cells)
  fusion: boolean; fusionR: number;                   // fusion on/off and look-ahead radius (cells, 2..6)
  persistence: number;                                // seconds a path or bloom holds without support or music
  reinforce: number;                                  // 0..1 reinforcement of supported paths
  mode: 0 | 1 | 2;                                    // 0 subtle, 1 network-preserving (never erases), 2 aggressive (thins weak paths)
  speed: number; branch: number; angular: number;     // shoot speed (cells/tick), branching probability, chop angularity
  budget: number;                                     // new agents per second (bounded pool), 0 = recruit existing agents only
  drift: number; driftPause: boolean;                 // physical food drift radius (fraction of the short side, 0 = off)
  spt: number;                                        // seconds of music per simulation tick (1 / tick rate)
  vis: number;                                        // visual gain (master × visual): the worker sends the travelling fronts for display only when > 0
  phys: number;                                       // physical gain of the agents' response to passing signals (master × physical), 0..1
  sigSpeed: number; sigAtten: number;                 // signal propagation speed (cells/s) and attenuation length (cells)
  chopContract: number;                               // sample chop: how hard agents draw in behind a chopped wave, 0..1
  // rhythmic transport (pump.ts): share of a hub's agents ejected per beat, packet speed (cells/s), packets per tube per beat,
  // ripple push and reach (cells), glob cohesion, spread of agents released at a tube end, chemical laid there
  contract: number; flow: number; segments: number; ripple: number; rippleR: number; cohesion: number; tipDisperse: number; conversion: number;
}
export const DEFAULT_CTL: GrowCtl = {
  perc: 0, chop: 0, bloom: 0, bloomDrive: 0, pulse: 0, atmos: 0, fracture: 0, activity: 0, bloomRate: 1, curl: 1, extent: 90, fusion: true, fusionR: 4, persistence: 20, reinforce: 0.6,
  mode: 1, speed: 0.9, branch: 0.35, angular: 0.5, budget: 120, drift: 0, driftPause: false, spt: 1 / 32, vis: 0, phys: 0, sigSpeed: 140, sigAtten: 150, chopContract: 0.5,
  contract: 0.35, flow: 45, segments: 2, ripple: 0.5, rippleR: 110, cohesion: 0.45, tipDisperse: 0.6, conversion: 0.5,
};
export interface GrowEvent { t: number; kind: "pulse" | "perc" | "chop" | "bloom" | "drop"; s: number; x: number; y: number; m?: number }   // x < 0: anywhere on the organism; m: motif id of a chopped fragment

interface Tip { x: number; y: number; dir: number; e: number; age: number; kind: TipKind; path: number; ox: number; oy: number; len: number; gen: number; curv: number; rt?: { x: number; y: number }; thin?: boolean; wisp?: boolean; bend?: number; maxLen?: number }   // bend: an arc's curvature (rad per cell); maxLen: where it stops   // thin: a fine strand (fracture chain); wisp: atmosphere's long strand along the flow   // rt: the root of a petal's own bloom (else the main tree)
interface Path { id: number; kind: TipKind; parent: number; cells: number[]; fused: boolean; growing: boolean; primary: boolean; hi: number; lo: number; quiet: number; sup: number; ghost?: boolean }   // ghost: a drop-surge shoot that leaves no trace unless it connects
export interface Junction { x: number; y: number; a: number; b: number; t: number }

/** Adds `amt` around (x, y) with a small Gaussian (σ ≈ 0.8 cell) over the 3×3 cells nearest it; blocked cells get nothing. */
function splat(e: Engine, F: Float32Array, x: number, y: number, amt: number, cap: number) {
  const cx = Math.floor(x), cy = Math.floor(y); let ws = 0; const wv = SPLAT_W;
  for (let j = 0, dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++, j++) { const px = cx + dx + 0.5 - x, py = cy + dy + 0.5 - y; wv[j] = Math.exp(-(px * px + py * py) / 1.28); ws += wv[j]; }
  for (let j = 0, dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++, j++) {
    const qx = cx + dx, qy = cy + dy; if (qx < 0 || qy < 0 || qx >= e.w || qy >= e.h) continue;
    const k = qy * e.w + qx; if (e.closed(k)) continue; F[k] = Math.min(cap, F[k] + (amt * wv[j]) / ws);
  }
}
const SPLAT_W = new Float32Array(9);
const MAX_TIPS = 160, MAX_PATHS = 240, MAX_CELLS = 600, MAX_PETALS = 200, MAX_GEN = 6;
export class Growth {
  ctl: GrowCtl = { ...DEFAULT_CTL };
  /** New controls from the music. While a beat drop's energy lasts, whatever the music is doing is amplified (up to ×2.5). */
  setCtl(c: Partial<GrowCtl>) {
    const k = this.ctl; Object.assign(k, c); const v = 1 + Math.min(1.5, this.vital); if (v <= 1) return;
    k.perc *= v; k.chop *= v; k.bloom *= v; k.pulse = Math.min(1, k.pulse * v); k.atmos = Math.min(1, k.atmos * v); k.fracture = Math.min(1, k.fracture * v); k.bloomDrive = Math.min(1, k.bloomDrive * v);
  }
  off = false;   // the controller stopped: every amount goes to 0 and the engine drops this module once nothing is alive
  tips: Tip[] = [];
  paths = new Map<number, Path>();
  junctions: Junction[] = [];
  nuclei: { x: number; y: number; r: number }[] = [];   // centres of lumped mass (they become transport hubs)
  pathOf: Int32Array;                 // cell → id of the shoot path that colonised it (0 = none): the spatial hash for fusion
  queue: GrowEvent[] = [];
  consumed: number[] = [];            // timestamps of consumed events, in order (each event is used exactly once)
  n = { births: 0, attempts: 0, fusions: 0, blocked: 0, spawned: 0, recruited: 0, retracted: 0, events: 0, petals: 0, petalFusions: 0, drops: 0, surge: 0, chains: 0, wisps: 0, arcs: 0, rings: 0 };
  vital = 0;
  /** The current fracture quake (for the agent loop): a fault through (x, y) along (tx, ty), half-length len; sides pushed apart with strength a for its remaining time. */
  quake: { x: number; y: number; tx: number; ty: number; len: number; a: number; left: number } | null = null;
  quakes = 0;
  breeze = 0;   // bloom's spring breeze 0..1, for the agent loop
  fieldRoots: { x: number; y: number }[] = [];   // the flower field: small blooms at junctions while bloom lasts   // energy from a beat drop: decays over ~6 s; while it lasts the organism shoots, spawns and pumps harder
  bloomRoot: { x: number; y: number } | null = null;
  bloomQuiet = 0; bloomBoost = 0; bloomRadius = 0;
  driftMax = 0;
  /** Nodal signalling: waves from the organism's own nodes, sampled by the engine per agent. */
  readonly sig: Signals;
  readonly pump = new Pump();
  private nextId = 1; private rng: number; private pool = 0; private t = 0;
  private anchors = new Map<object, { x: number; y: number; p: number; q: number }>();
  private head: Int32Array; private next = new Int32Array(0); private bw: number; private bh: number;
  constructor(w: number, h: number, seed: number) {
    this.pathOf = new Int32Array(w * h); this.rng = (seed * 2246822519 + 7) >>> 0 || 1;
    this.sig = new Signals(w, h);
    this.bw = Math.ceil(w / 8); this.bh = Math.ceil(h / 8); this.head = new Int32Array(this.bw * this.bh);
  }
  random() { let x = this.rng; x ^= x << 13; x >>>= 0; x ^= x >>> 17; x ^= x << 5; this.rng = x >>> 0 || 1; return this.rng / 4294967296; }
  /** Food was edited by hand: drifting sources keep their current spot as the new anchor (nothing jumps back). */
  forget() { this.anchors.clear(); }
  push(evs: GrowEvent[]) { for (const e of evs) if (this.queue.length < 64) this.queue.push(e); }

  /** True while anything structural is still alive (the engine drops the module once this is false and the controller is off). */
  get busy() { return this.tips.length > 0 || this.paths.size > 0 || this.queue.length > 0 || this.anchors.size > 0 || this.sig.active || this.pump.busy || this.vital > 0; }

  // ---------------- events ----------------
  /** Picks a living start point near (x, y): an existing tip of the same kind, else the strongest biomass sampled nearby. */
  private origin(e: Engine, x: number, y: number, kind: TipKind) {
    const { w, h } = e, near = x >= 0 ? 26 : Infinity;
    const live = this.tips.filter(t => t.kind === kind && Math.hypot(t.x - x, t.y - y) < near);
    if (live.length && this.random() < 0.5) { const t = live[Math.floor(this.random() * live.length)]; return { x: t.x, y: t.y, parent: t.path }; }
    let bx = -1, by = -1, bv = 0.05;
    for (let k = 0; k < 48; k++) {
      const px = x >= 0 ? x + (this.random() - 0.5) * 52 : 2 + this.random() * (w - 4), py = x >= 0 ? y + (this.random() - 0.5) * 52 : 2 + this.random() * (h - 4);
      if (px < 2 || py < 2 || px >= w - 2 || py >= h - 2) continue;
      for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) {   // snap to the best cell nearby: thin veins are found too
        const qx = px + dx, qy = py + dy; if (qx < 2 || qy < 2 || qx >= w - 2 || qy >= h - 2) continue;
        const i = e.idx(qx, qy); if (e.isBlocked(i)) continue;
        const v = e.occ[i] + 0.5 * e.vein[i] + 0.02 * e.C[i];
        if (v > bv) { bv = v; bx = qx; by = qy; }
      }
    }
    return bx < 0 ? null : { x: bx, y: by, parent: this.pathOf[e.idx(bx, by)] };
  }
  private newPath(kind: TipKind, parent: number) {
    if (this.paths.size >= MAX_PATHS) {   // recycle the weakest finished path (its trail stays and fades on its own)
      let worst: Path | null = null; for (const p of this.paths.values()) if (!p.growing && !p.primary && (!worst || p.sup < worst.sup)) worst = p;
      if (!worst) return 0; this.drop(worst);
    }
    const id = this.nextId++; this.paths.set(id, { id, kind, parent, cells: [], fused: false, growing: true, primary: false, hi: 0, lo: 0, quiet: 0, sup: 0 }); return id;
  }
  private addTip(x: number, y: number, dir: number, kind: TipKind, parent: number, e = 1, gen = 0) {
    if (this.tips.length >= MAX_TIPS + (this.vital > 0 ? 240 : 0)) return null;   // a drop's surge may exceed the usual number of live shoots
    if (kind === 2 && [...this.paths.values()].filter(q => q.kind === 2).length >= MAX_PETALS) return null;
    const path = this.newPath(kind, parent); if (!path) return null;
    if (kind === 1) dir = Math.round(dir / (Math.PI / 3)) * (Math.PI / 3);   // sample chop grows on a hexagonal lattice: crystalline
    const t: Tip = { x, y, dir, e, age: 0, kind, path, ox: x, oy: y, len: 0, gen, curv: (this.random() - 0.5) * 0.12 };
    this.tips.push(t); this.n.births++; if (kind === 2) this.n.petals++; return t;
  }
  private consume(e: Engine) {
    const c = this.ctl;
    for (const ev of this.queue.splice(0)) {
      this.consumed.push(ev.t); if (this.consumed.length > 256) this.consumed.shift(); this.n.events++;
      if (ev.kind === "pulse") { this.sig.fire(WaveKind.Pulse, ev.s); this.pump.beat(this.sig, ev.s * (1 - this.lines(e, ev.s))); if (c.pulse > 0.15) this.ring(e, ev.s); continue; }   // every hub contracts on the beat
      if (ev.kind === "drop") {   // a beat drop: a surge of energy. Every hub contracts hard and shoots burst out all over the organism;
        // they are ordinary shoots, so some fuse into the network and some end nowhere and fade
        this.n.drops++; this.vital = Math.min(3, this.vital + 2 * ev.s); this.pool += 600 * ev.s;
        this.sig.fire(WaveKind.Perc, ev.s); this.pump.beat(this.sig, Math.min(1.5, 1.4 * ev.s));
        for (let j = 0, k = Math.round((36 + 54 * ev.s) * (c.mode === 0 ? 0.6 : c.mode === 2 ? 1.4 : 1)); j < k; j++) {
          const node = this.sig.nodes.length ? Math.floor(this.random() * this.sig.nodes.length) : -1, p = node >= 0 ? this.sig.placeNear(node, 6 + this.random() * 90, () => this.random()) : null;
          const o = this.origin(e, p ? p.x : -1, p ? p.y : -1, 0); if (!o) break;
          const t = this.addTip(o.x, o.y, this.random() * Math.PI * 2, 0, o.parent, 1 + 0.5 * ev.s); if (t) { this.n.surge++; this.paths.get(t.path)!.ghost = true; }
        }
        continue;
      }
      if (ev.kind === "bloom") {
        if (!this.bloomRoot && this.sig.nodes.length) { const p = this.sig.placeNear(0, 14, () => this.random()); if (p) { ev.x = p.x; ev.y = p.y; } }   // the bush roots beside a node the organism holds
        this.bloomBoost = Math.min(1.5, this.bloomBoost + ev.s * Math.max(0.2, c.bloom)); this.seedBloom(e, ev.x, ev.y); continue;
      }
      const kind: TipKind = ev.kind === "chop" ? 1 : 0, amt = kind ? c.chop : c.perc;
      const node = this.sig.fire(kind ? WaveKind.Chop : WaveKind.Perc, ev.s, ev.m);
      this.pump.beat(this.sig, ev.s * (kind ? 0.6 : 0.7) * (1 - this.lines(e, ev.s)), kind ? node : -1);   // a hit: every hub ejects a smaller packet; a chopped fragment: one hub, a short contraction
      if (node >= 0) { const p = this.sig.placeNear(node, 8 + this.random() * 70, () => this.random()); if (p) { ev.x = p.x; ev.y = p.y; } }   // shoots break out of the network the wave runs through
      if (amt <= 0.01) continue;
      const k = Math.max(1, Math.round((1 + 3 * c.branch) * amt * ev.s * (c.mode === 0 ? 0.6 : c.mode === 2 ? 1.4 : 1)));
      for (let j = 0; j < k; j++) {
        const o = this.origin(e, ev.x, ev.y, kind); if (!o) break;
        this.addTip(o.x, o.y, this.random() * Math.PI * 2, kind, o.parent, 0.6 + 0.6 * ev.s * amt);
      }
    }
  }
  /** Under Bloom the beat's material does not pulse between veins: that share of it grows new lines (shoots that may fuse) instead.
   *  Returns the share taken from the pump (0 without bloom). */
  private lines(e: Engine, s: number) {
    const b = Math.min(1, this.ctl.bloom * 1.5); if (b < 0.2) return 0;
    this.seedBloom(e, -1, -1, Math.round((1 + 3 * b) * s));   // the beat's material draws more cell walls
    return b;
  }
  /** Material delivered to an unfinished tube end becomes new growth: a shoot carrying on in the packet's direction. */
  private delivered(p: Packet, how: Release) {
    const c = this.ctl; if (how !== "tip" || c.conversion <= 0 || this.off) return;
    this.addTip(p.x, p.y, Math.atan2(p.dy, p.dx) + (this.random() - 0.5) * 0.7, 0, 0, Math.min(1.2, 0.3 + p.m / 80) * c.conversion);
  }
  /** Bloom divides the open spaces of the network into cells: thin curved veins start on a vein near (x, y) (anywhere if
   *  x < 0), arc across the largest gap beside it and join whatever vein they meet. An arc that meets nothing vanishes. */
  private seedBloom(e: Engine, x: number, y: number, n = 3) {
    if (x < 0 && this.sig.nodes.length) { const p = this.sig.placeNear(Math.floor(this.random() * this.sig.nodes.length), 10 + this.random() * 40, () => this.random()); if (p) { x = p.x; y = p.y; } }
    if (!this.bloomRoot && x >= 0) this.bloomRoot = { x, y };
    for (let j = 0; j < n; j++) {
      const o = this.origin(e, x, y, 0); if (!o) return;
      let best = 0, dir = 0;   // into the widest gap: the direction with the longest run of empty dish
      for (let q = 0; q < 16; q++) {
        const a = (q / 16) * Math.PI * 2 + this.random() * 0.3; let run = 0;
        for (let d = 3; d < 60; d += 2) { const X = o.x + Math.cos(a) * d, Y = o.y + Math.sin(a) * d; if (X < 2 || Y < 2 || X >= e.w - 2 || Y >= e.h - 2 || e.closed(e.idx(X, Y)) || e.occ[e.idx(X, Y)] > 0.4) break; run = d; }
        if (run > best) { best = run; dir = a; }
      }
      if (best < 8) continue;   // no gap worth dividing here
      this.arc(o.x, o.y, dir, (this.random() < 0.5 ? -1 : 1) / (14 + this.random() * 26), best * 2.2, o.parent);
    }
  }
  /** Pulse: each beat draws a ring of connected arcs around a hub, a little wider than its last one, so circles swell
   *  outward beat by beat (and start again small once they reach the far veins). */
  private ringR = new Map<string, number>(); private ringHub = 0;
  private ring(e: Engine, s: number) {
    const hubs = this.sig.nodes.filter(n => isHub(n.key)); if (!hubs.length) return;
    const h = hubs[this.ringHub++ % hubs.length], r = (this.ringR.get(h.key) ?? 6) + 5 + 4 * Math.min(1, s);
    this.ringR.set(h.key, r > 64 ? 8 : r);
    const k = Math.max(5, Math.round(r / 5)), a0 = this.random() * Math.PI * 2, seg = (2 * Math.PI * r) / k;
    for (let j = 0; j < k; j++) {
      const a = a0 + (j / k) * Math.PI * 2, x = h.x + Math.cos(a) * r, y = h.y + Math.sin(a) * r;
      if (x < 3 || y < 3 || x >= e.w - 3 || y >= e.h - 3 || e.closed(e.idx(x, y))) continue;
      if (this.arc(x, y, a + Math.PI / 2, 1 / r, seg * 1.2)) this.n.rings++;
    }
  }
  /** A thin arc of vein: constant curvature, fuses with the network, vanishes if it joins nothing. */
  private arc(x: number, y: number, dir: number, bend: number, maxLen: number, parent = 0) {
    const t = this.addTip(x, y, dir, 0, parent, 1.2); if (!t) return null;
    t.thin = true; t.bend = bend; t.maxLen = maxLen; this.paths.get(t.path)!.ghost = true; this.n.arcs++; return t;
  }
  private genOf(p: Path) { let g = 0, q: Path | undefined = p; while (q && q.parent && g < 8) { q = this.paths.get(q.parent); g++; } return g; }

  // ---------------- per tick ----------------
  step(e: Engine) {
    if (this.off) this.vital = 0;
    if (this.off) Object.assign(this.ctl, { perc: 0, chop: 0, bloom: 0, bloomDrive: 0, pulse: 0, atmos: 0, fracture: 0, activity: 0, drift: 0, budget: 0, phys: 0 });
    const c = this.ctl; this.t++;
    // signalling: nodes follow the food the organism holds and its hubs (about once a second); one node's walk per tick
    const sg = this.sig; sg.speed = c.sigSpeed; sg.atten = c.sigAtten; sg.width = Math.max(c.sigSpeed * 0.18, c.sigSpeed * c.spt * 1.5);   // a front takes ~0.18 s to pass an agent (a swell, not a flick), and never less than a tick
    if (this.t % 32 === 1) { this.findNuclei(e); sg.setNodes(e.occ, e.food, [...this.nuclei.map(n => ({ x: n.x, y: n.y, nucleus: true })), ...(this.bloomRoot ? [this.bloomRoot] : []), ...this.junctions.slice(-6)], k => e.isBlocked(k)); }
    else if (this.t % 4 === 0) sg.refresh(e.occ, k => e.isBlocked(k));   // each node's walk is redone every ~(4 × nodes) ticks
    sg.step(c.spt);
    this.consume(e);
    this.pump.step(e, sg, c, () => this.random(), (p, how) => this.delivered(p, how));
    const bud = c.budget + 250 * this.vital;   // a drop's energy is new biomass too
    this.pool = Math.min(bud + 200 * this.vital, this.pool + bud * c.spt);   // agents that may be spawned (≤ 1 s worth banked)
    if (this.vital > 0.02) {   // the surge carries on for a few seconds: more shoots, decaying
      if (this.random() < this.vital * 6 * c.spt) { const o = this.origin(e, -1, -1, 0), t = o ? this.addTip(o.x, o.y, this.random() * Math.PI * 2, 0, o.parent, 0.8 + 0.4 * this.vital) : null; if (t) this.paths.get(t.path)!.ghost = true; }
      this.vital *= Math.exp(-c.spt / 6);
    } else this.vital = 0;
    if (this.tips.length) this.bucket(e);
    // bloom energy: the musical drive plus decaying event boosts; quiet time counts toward retraction
    const be = Math.min(1.5, c.bloom * c.bloomDrive * 1.4 + this.bloomBoost); this.bloomBoost *= Math.exp(-c.spt / 2.5);
    this.bloomQuiet = be > 0.05 ? 0 : this.bloomQuiet + c.spt; this.breeze = Math.min(1, be);
    if (be > 0.3 && this.fieldRoots.length < 12 && this.random() < 0.5 * c.spt) {   // the flower field: a small bloom opens where three veins meet
      const R = this.bloomRoot, free = (x: number, y: number) => !this.fieldRoots.some(r => Math.hypot(r.x - x, r.y - y) < 18) && !(R && Math.hypot(R.x - x, R.y - y) < 18);
      for (let tries = 0; tries < 16; tries++) {   // living places only, so a few tries usually find one
        const x = 12 + Math.floor(this.random() * (e.w - 24)), y = 12 + Math.floor(this.random() * (e.h - 24));
        if (e.occ[e.idx(x, y)] > 0.4 && free(x, y) && this.junction(e, x, y)) { this.sprout(e, x, y); this.fieldRoots.push({ x, y }); break; }
      }
    }
    if (c.atmos > 0.25 && this.random() < c.atmos * 1.2 * c.spt) {   // atmosphere: long wispy strands drawn out along the pad's flow
      const o = this.origin(e, -1, -1, 0), t = o ? this.addTip(o.x, o.y, this.random() * Math.PI * 2, 0, o.parent, 1.2) : null; if (t) { t.thin = true; t.wisp = true; this.n.wisps++; }
    }
    if (be > 0.3 && this.t % Math.max(1, Math.round(0.5 / c.spt)) === 0 && this.tips.filter(t => t.bend).length < 24) {   // a sustained swell keeps dividing the gaps near the hubs
      this.seedBloom(e, -1, -1, 2);
    }
    const keep: Tip[] = [];
    for (const t of this.tips) if (this.advance(e, t, t.kind === 2 ? be : 1)) keep.push(t); else {
      const p = this.paths.get(t.path); if (!p) continue; p.growing = false;
      if (p.ghost && !p.fused) { this.erase(e, p); this.drop(p); this.n.retracted++; }   // a surge line that found nothing vanishes without a trace
    }
    this.tips = keep;
    if (this.t % 8 === 0) this.adapt(e);
    if (this.bloomQuiet > c.persistence) this.retractBloom();
    if (this.quake && (this.quake.left -= c.spt) <= 0) this.quake = null;
    if (c.fracture > 0.25 && !this.quake && this.random() < c.fracture * 0.45 * c.spt) this.shake(e, c.fracture);
    this.drift(e);
  }

  /** One tip moves up to `speed` cells, recruiting agents and depositing trail; may branch, fuse or stop. False = finished. */
  private advance(e: Engine, t: Tip, be: number) {
    const c = this.ctl, bloom = t.kind === 2, p = this.paths.get(t.path);
    if (!p) return false;
    t.age++;
    if (bloom) { if (be < 0.05) return true; }   // a petal holds while the music rests; it resumes on the next swell
    else { t.e -= c.spt * (t.wisp || t.bend ? 0.2 : t.kind === 1 ? 0.9 : 0.6); if (t.e <= 0 || p.cells.length >= MAX_CELLS) return false; }
    // steering: petals flow along curling arcs and sway, percussion shoots wander, chop shoots run straight with 60° corners, wisps follow the flow
    if (bloom) { t.dir += (t.curv + Math.sin(t.age * 0.07 + t.path) * 0.025) * c.curl + Math.sin(this.t * c.spt * 1.4 + t.x * 0.03) * 0.02 * this.breeze;   // petals sway in the breeze
      const R = t.rt ?? this.bloomRoot; if (R && Math.hypot(t.x - R.x, t.y - R.y) > (t.rt ? 0.45 : 1) * c.extent) return false; }
    else {
      if (t.kind === 1) { if (this.random() < c.angular * 0.08) t.dir += (this.random() < 0.5 ? -1 : 1) * Math.PI / 3; }   // straight facets, 60° corners
      else if (!t.bend) t.dir += (this.random() - 0.5) * (t.thin ? 0.04 : 0.25);
      if (t.wisp) { const ft = this.t * c.spt, th = Math.sin(t.x * 0.012 + ft * 0.21) * 2.2 + Math.cos(t.y * 0.017 - ft * 0.13) * 2.2; let d = th - t.dir; d = Math.atan2(Math.sin(d), Math.cos(d)); t.dir += d * 0.08; }   // the pad's flow field (engine.ts)
    }
    const spd = bloom ? c.speed * c.bloomRate * Math.min(1.2, be) : c.speed * (0.5 + 0.5 * Math.min(1.5, t.e));
    if (t.bend) { t.dir += t.bend * spd; if (t.len > t.maxLen!) return false; }   // an arc keeps its curve and ends at its length
    const steps = Math.max(1, Math.ceil(spd * 2));
    for (let s = 0; s < steps; s++) {
      const nx = t.x + Math.cos(t.dir) * (spd / steps), ny = t.y + Math.sin(t.dir) * (spd / steps);
      if (nx < 2 || ny < 2 || nx >= e.w - 2 || ny >= e.h - 2 || e.closed(e.idx(nx, ny))) {   // walls and symbol margins are never crossed: turn away
        t.dir += (this.random() < 0.5 ? -1 : 1) * (Math.PI / 2 + this.random()); this.n.blocked++; return !bloom ? t.e > 0.15 : true;
      }
      const k = e.idx(nx, ny), owner = this.pathOf[k];
      if (owner > 0 && owner !== t.path && owner !== p.parent && t.len > 3) {   // walked into a distinct shoot without fusing: stop here
        if (!c.fusion) return false;
      }
      t.x = nx; t.y = ny; t.len += spd / steps;
      if (owner === 0 || owner === t.path) { if (owner === 0) this.pathOf[k] = t.path; if (p.cells[p.cells.length - 1] !== k && p.cells.length < MAX_CELLS) p.cells.push(k); }
      splat(e, e.C, nx, ny, bloom ? 1.2 : t.bend ? 1.6 : t.thin ? 0.9 : 2.2, e.params.trailMax);   // soft sub-cell deposit: a smooth stroke, never a one-cell pixel line
      if (bloom) { if (!e.E) e.E = new Float32Array(e.w * e.h); splat(e, e.E, nx, ny, 2.5 * Math.min(1, be), 8); }
    }
    if (!t.thin || t.age % 3 === 0) this.recruit(e, t);   // a chain stays fine: it gathers few agents
    if (this.pool >= 1 && e.n < e.params.maxAgents && t.age % 2 === 0) { const b = e.n; e.spawn(t.x - Math.cos(t.dir), t.y - Math.sin(t.dir), 1.2, 1); if (e.n > b) { e.ah[b] = t.dir; this.pool--; this.n.spawned++; } }
    // fusion: look ahead within the radius for a distinct living path; colonise the gap if it is clear
    if (t.len > c.fusionR + 2) { const f = this.lookAhead(e, t, p); if (f && c.fusion) { this.fuse(e, t, p, f.k, f.owner); return false; } if (f && !c.fusion) return false; }
    // branching
    const surge = p.ghost ? 1 + 5 * Math.min(1, this.vital) : 1;   // a drop's shoots fork hard while its energy lasts; their branches vanish with them if they find nothing
    if (!bloom && !t.thin && this.random() < c.branch * 0.03 * t.e * surge * (t.kind === 1 ? 2 : 1) && t.len > 6) { const ch = this.addTip(t.x, t.y, t.dir + (this.random() < 0.5 ? -1 : 1) * (t.kind === 1 ? Math.PI / 3 : 0.5 + 0.5 * this.random()), t.kind, t.path, t.e * (p.ghost ? 0.85 : 0.7)); if (ch) { ch.len = 0; if (p.ghost) this.paths.get(ch.path)!.ghost = true; } }
    if (bloom && t.len > 5 + 2 * t.gen && t.gen < MAX_GEN) {   // short segments: the flower opens quickly, order after order   // a petal forks at the end of its segment; the order of the tree grows
      const spread = 0.45 + 0.2 * this.random();
      for (const sgn of [-1, 1]) { const ch = this.addTip(t.x, t.y, t.dir + sgn * spread, 2, t.path, 1, t.gen + 1); if (ch) ch.rt = t.rt; }
      return false;
    }
    if (bloom && t.len > 8 + 2 * t.gen) return false;   // last order: the petal ends here and keeps its trail
    return true;
  }
  /** Cells within the fusion radius in a cone ahead. A candidate is a living cell (trail and biomass) of a different path that
   *  is not this tip's own or parent path, and not the network it started from (counted only once it is well away from it). */
  private lookAhead(e: Engine, t: Tip, p: Path) {
    const R = this.ctl.fusionR, thr = 1.5, away = Math.hypot(t.x - t.ox, t.y - t.oy) > R * 2 + 4;
    for (let d = 1; d <= R; d++) for (const a of [0, -0.35, 0.35, -0.7, 0.7]) {
      const x = t.x + Math.cos(t.dir + a) * d, y = t.y + Math.sin(t.dir + a) * d;
      if (x < 1 || y < 1 || x >= e.w - 1 || y >= e.h - 1) continue;
      const k = e.idx(x, y); if (e.isBlocked(k)) continue;
      const owner = this.pathOf[k];
      if (owner === t.path || (owner && owner === p.parent)) continue;
      if (owner === 0 && t.kind === 2) continue;                                        // petals fuse with petals and shoots, they grow over the old network
      if (owner === 0 && (!away || e.C[k] < thr * 2 || e.occ[k] < 0.08)) continue;   // the old network: only strong, occupied veins
      if (owner > 0 && e.C[k] < thr) continue;
      if (owner > 0) { const q = this.paths.get(owner); if (q && q.parent === t.path) continue; }
      this.n.attempts++;
      if (!this.clear(e, t.x, t.y, x, y)) continue;
      if (this.junctions.some(j => Math.hypot(j.x - x, j.y - y) < 3 && (j.a === t.path || j.b === t.path) && (j.a === owner || j.b === owner))) continue;
      return { k, owner };
    }
    return null;
  }
  private clear(e: Engine, x0: number, y0: number, x1: number, y1: number) {
    const n = Math.ceil(Math.hypot(x1 - x0, y1 - y0) * 2);
    for (let i = 1; i <= n; i++) if (e.closed(e.idx(x0 + ((x1 - x0) * i) / n, y0 + ((y1 - y0) * i) / n))) return false;
    return true;
  }
  /** The tip grows through the gap cell by cell (trail, ownership and a few real agents along it) and joins the other path. */
  private fuse(e: Engine, t: Tip, p: Path, k: number, owner: number) {
    const x1 = (k % e.w) + 0.5, y1 = ((k / e.w) | 0) + 0.5, n = Math.max(1, Math.ceil(Math.hypot(x1 - t.x, y1 - t.y) * 2));
    for (let i = 1; i <= n; i++) {
      const x = t.x + ((x1 - t.x) * i) / n, y = t.y + ((y1 - t.y) * i) / n, j = e.idx(x, y);
      splat(e, e.C, x, y, 3, e.params.trailMax);   // biomass comes from the agents spawned along the gap, not written into the occupancy
      if (!this.pathOf[j]) this.pathOf[j] = t.path; if (p.cells.length < MAX_CELLS) p.cells.push(j);
      if (i % 2 === 0 && e.n < e.params.maxAgents) { const b = e.n; e.spawn(x, y, 0.8, 1); if (e.n > b) { e.ah[b] = Math.atan2(y1 - t.y, x1 - t.x) + (i % 4 ? 0 : Math.PI); this.n.spawned++; } }
    }
    p.fused = true; const q = this.paths.get(owner); if (q) q.fused = true;
    this.junctions.push({ x: x1, y: y1, a: t.path, b: owner, t: this.t }); if (this.junctions.length > 400) this.junctions.shift();
    this.n.fusions++; if (t.kind === 2) this.n.petalFusions++;
  }
  /** Agents within 5 cells of a growing tip are turned to follow it (at most 8 per tip per tick). */
  private recruit(e: Engine, t: Tip) {
    const bx0 = Math.max(0, ((t.x - 5) / 8) | 0), bx1 = Math.min(this.bw - 1, ((t.x + 5) / 8) | 0), by0 = Math.max(0, ((t.y - 5) / 8) | 0), by1 = Math.min(this.bh - 1, ((t.y + 5) / 8) | 0);
    let m = 0;
    for (let by = by0; by <= by1; by++) for (let bx = bx0; bx <= bx1; bx++) for (let a = this.head[by * this.bw + bx] - 1; a >= 0 && m < 8; a = this.next[a] - 1) {
      const dx = t.x - e.ax[a], dy = t.y - e.ay[a]; if (dx * dx + dy * dy > 25) continue;
      e.ah[a] = t.dir + (this.random() - 0.5) * 0.6; m++;
    }
    this.n.recruited += m;
  }
  private bucket(e: Engine) {
    if (this.next.length < e.n) this.next = new Int32Array(e.ax.length);
    this.head.fill(0);
    for (let i = 0; i < e.n; i++) { const b = Math.min(this.bh - 1, (e.ay[i] / 8) | 0) * this.bw + Math.min(this.bw - 1, (e.ax[i] / 8) | 0); this.next[i] = this.head[b]; this.head[b] = i + 1; }
  }

  // ---------------- reinforcement and pruning ----------------
  private adapt(e: Engine) {
    const c = this.ctl, dt = c.spt * 8;
    let ref = 0, rn = 0; for (let i = 0; i < e.occ.length; i += 7) if (e.occ[i] > 0.01) { ref += e.occ[i]; rn++; }
    ref = Math.max(0.02, ref / Math.max(1, rn));
    for (const p of [...this.paths.values()]) {
      if (p.growing || !p.cells.length) continue;
      let s = 0; const step = Math.max(1, Math.floor(p.cells.length / 24)); let n = 0;
      for (let i = 0; i < p.cells.length; i += step) { s += e.occ[p.cells[i]]; n++; }
      p.sup = s / n / ref;   // support relative to the average living cell: 1 = as busy as the network around it
      const score = p.sup + (p.fused ? 0.2 : -0.2) + 0.4 * c.activity * (p.kind === 2 ? c.bloomDrive : 1);
      if (score > 1) { p.hi++; p.lo = 0; } else if (score < 0.6) { p.lo++; p.hi = 0; } else { p.hi = 0; p.lo = 0; }
      if (!p.primary && p.fused && p.hi >= 4) p.primary = true;          // hysteresis: promotion and demotion need several checks in a row
      if (p.primary && p.lo >= 6) p.primary = false;
      const supported = p.primary || (p.fused && score > 0.6);
      if (supported && !this.off) {
        p.quiet = 0; const g = c.reinforce * (p.primary ? 2.5 : 0.6);
        for (const k of p.cells) { const x = k % e.w + 0.5, y = ((k / e.w) | 0) + 0.5; splat(e, e.C, x, y, g, e.params.trailMax); if (p.primary) splat(e, e.vein, x, y, 0.004 * c.reinforce, 1); }
      } else {
        p.quiet += dt;
        if (c.mode === 2 && p.kind !== 2) for (const k of p.cells) if (e.C[k] > 0.4) e.C[k] *= 0.88;   // aggressive: weak paths thin to a faint trace
        if (p.kind !== 2 && p.quiet > c.persistence && (this.off || !(c.mode !== 2 && p.fused && p.primary))) { this.drop(p); this.n.retracted++; }
      }
    }
  }
  /** Takes a path's trail and vein (and the soft halo the splats laid around it) back down to the level of the slime
   *  around it, sampled on a ring 3-4 cells out, so a vanished line leaves no darker groove and never cuts a tube it crossed. */
  private erase(e: Engine, p: Path) {
    const on = new Set<number>();
    for (const k of p.cells) { const x = k % e.w, y = (k / e.w) | 0; for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) { const X = x + dx, Y = y + dy; if (X >= 0 && Y >= 0 && X < e.w && Y < e.h) on.add(Y * e.w + X); } }
    const amb = (x: number, y: number) => {   // median-free ambient: mean of the ring cells that are not on the path
      let c = 0, v = 0, en = 0, n = 0;
      for (let j = 0; j < 16; j++) { const a = (j / 16) * Math.PI * 2, R = j % 2 ? 4 : 3, X = Math.round(x + R * Math.cos(a)), Y = Math.round(y + R * Math.sin(a));
        if (X < 0 || Y < 0 || X >= e.w || Y >= e.h) continue; const i = Y * e.w + X; if (on.has(i)) continue; c += e.C[i]; v += e.vein[i]; if (e.E) en += e.E[i]; n++; }
      return n ? [c / n, v / n, en / n] : [0, 0, 0];
    };
    for (const i of on) { const [c, v, en] = amb(i % e.w, (i / e.w) | 0);
      if (e.C[i] > c) e.C[i] = c; if (e.vein[i] > v) e.vein[i] = v; if (e.E && e.E[i] > en) e.E[i] = en; }
  }
  /** A junction: a living cell where at least three separate tubes meet (a ring around it, radius 4, 7 or 10 for thicker
   *  tubes, crosses ≥ 3 living arcs). */
  junction(e: Engine, x: number, y: number) {
    if (e.occ[e.idx(x, y)] < 0.4) return false;
    return this.arcs(e, x, y, 4) >= 3 || this.arcs(e, x, y, 7) >= 3 || this.arcs(e, x, y, 10) >= 3;
  }
  private arcs(e: Engine, x: number, y: number, R: number) {
    let n = 0, prev = false, first = false;
    for (let j = 0, N = Math.round(6 * R); j < N; j++) {
      const a = (j / N) * Math.PI * 2, X = Math.round(x + R * Math.cos(a)), Y = Math.round(y + R * Math.sin(a));
      const on = X >= 0 && Y >= 0 && X < e.w && Y < e.h && e.occ[Y * e.w + X] > 0.4;
      if (j === 0) first = on; else if (on && !prev) n++;
      prev = on;
    }
    if (first && !prev) n++;
    return n;
  }
  /** A small bloom of its own, rooted at (x, y). */
  private sprout(e: Engine, x: number, y: number) { this.seedBloom(e, x, y, 4); }
  /** Fracture as an earthquake: a fault opens somewhere in the organism and cuts every tube it crosses, then pushes the two
   *  sides apart for a moment, so pieces drift off as separate colonies. Where three veins meet near the fault, a new bloom
   *  starts. Thin chains, close together, grow out from the crack, more of them when the organism has few. */
  private shake(e: Engine, f: number) {
    const live = (x: number, y: number) => e.occ[e.idx(x, y)] > 0.3;
    const thin = (x: number, y: number) => { let n = 0; for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) if (live(x + dx, y + dy)) n++; return n > 0 && n <= 10; };
    let x0 = -1, y0 = -1, alive = 0, thinN = 0;
    for (let tries = 0; tries < 300; tries++) {   // a random living place for the fault; on the way, how much of the organism is thin chain
      const x = 6 + Math.floor(this.random() * (e.w - 12)), y = 6 + Math.floor(this.random() * (e.h - 12));
      if (!live(x, y)) continue; alive++; if (thin(x, y)) thinN++; if (x0 < 0) { x0 = x; y0 = y; }
    }
    if (x0 < 0) return;
    const a0 = this.random() * Math.PI, len = 30 + 40 * f, tx = Math.cos(a0), ty = Math.sin(a0);
    this.quake = { x: x0, y: y0, tx, ty, len, a: 0.6 + 0.9 * f, left: 1.5 }; this.quakes++;
    let sprouts = 0;
    for (const sgn of [-1, 1]) {   // a jagged crack from the centre outwards, both ways
      let x = x0, y = y0, a = a0 + (sgn < 0 ? Math.PI : 0);
      for (let s = 0; s < len; s++) {
        a += (this.random() - 0.5) * 0.3; x += Math.cos(a); y += Math.sin(a);
        if (x < 3 || y < 3 || x >= e.w - 3 || y >= e.h - 3) break;
        for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
          const i = (Math.round(y) + dy) * e.w + Math.round(x) + dx; if (e.occ[i] < 0.3) continue;   // only living tube breaks: no scar drawn across empty dish
          e.C[i] *= 0.15; e.vein[i] *= 0.15; e.occ[i] *= 0.3; if (e.E) e.E[i] *= 0.15;
          const o = this.pathOf[i]; if (o) { const p = this.paths.get(o); if (p) p.fused = false; this.pathOf[i] = 0; }
        }
        if (s % 3 === 0 && sprouts < 3) for (const d of [-8, 8]) {   // a junction just off the fault blooms
          const X = Math.round(x - Math.sin(a) * d), Y = Math.round(y + Math.cos(a) * d);
          if (X > 5 && Y > 5 && X < e.w - 5 && Y < e.h - 5 && this.junction(e, X, Y)) { this.sprout(e, X, Y); sprouts++; this.bloomBoost = Math.min(1.5, this.bloomBoost + 0.4); }
        }
      }
    }
    // thin chains: a comb of parallel strands, 3 cells apart, from one lip of the crack; encouraged when the organism has few
    const share = alive ? thinN / alive : 0, k = Math.round((2 + 4 * f) * (share < 0.3 ? 2 - share / 0.3 : 1));
    const side = this.random() < 0.5 ? -1 : 1, nx = -ty * side, ny = tx * side;
    for (let j = 0; j < k; j++) {
      const off = (j - (k - 1) / 2) * 3, X = x0 + tx * off + nx * 3, Y = y0 + ty * off + ny * 3;
      if (X < 3 || Y < 3 || X >= e.w - 3 || Y >= e.h - 3 || e.closed(e.idx(X, Y))) continue;
      const t = this.addTip(X, Y, Math.atan2(ny, nx), 0, 0, 0.7 + 0.3 * f); if (t) { t.thin = true; this.n.chains++; }
    }
  }
  private drop(p: Path) { for (const k of p.cells) if (this.pathOf[k] === p.id) this.pathOf[k] = 0; this.paths.delete(p.id); }
  /** Long silence: the bloom tree lets go from its outermost order inward; its trail fades naturally. */
  private retractBloom() {
    const ps = [...this.paths.values()].filter(p => p.kind === 2);
    if (!ps.length) { this.bloomRoot = null; this.bloomQuiet = 0; this.fieldRoots = []; return; }
    let g = -1; for (const p of ps) g = Math.max(g, this.genOf(p));
    for (const p of ps) if (this.genOf(p) === g) { this.drop(p); this.n.retracted++; }
    this.tips = this.tips.filter(t => this.paths.has(t.path));
    this.bloomQuiet = this.ctl.persistence * 2 / 3;   // next order lets go a third of the persistence later: the bush fades gradually
  }

  // ---------------- food drift (atmosphere, optional, off by default) ----------------
  /** Each food source wanders smoothly around its anchor within the radius; blocked targets are skipped; switching off returns it. */
  private drift(e: Engine) {
    const c = this.ctl; if (this.t % 4) return;
    const on = c.drift > 0 && !c.driftPause, R = c.drift * Math.min(e.w, e.h), now = this.t * c.spt;
    let moved = false;
    for (const f of e.food) {
      let a = this.anchors.get(f);
      if (!a) { if (!on) continue; a = { x: f.x, y: f.y, p: this.random() * 6.28, q: this.random() * 6.28 }; this.anchors.set(f, a); }
      const ang = now * 0.13 + a.p + 0.8 * Math.sin(now * 0.07 + a.q), rad = R * (0.6 + 0.4 * Math.sin(now * 0.19 + a.q));   // a slow wandering orbit inside the radius
      const tx = on ? a.x + rad * Math.cos(ang) : a.x, ty = on ? a.y + rad * Math.sin(ang) : a.y;
      const nx = f.x + (tx - f.x) * 0.1, ny = f.y + (ty - f.y) * 0.1;   // eased: no jumps
      if (e.isBlocked(e.idx(Math.min(e.w - 1, Math.max(0, nx)), Math.min(e.h - 1, Math.max(0, ny))))) continue;
      if (Math.abs(nx - f.x) + Math.abs(ny - f.y) > 1e-3) { f.x = nx; f.y = ny; moved = true; }
      this.driftMax = Math.max(this.driftMax, Math.hypot(f.x - a.x, f.y - a.y));
      if (!on && Math.hypot(f.x - a.x, f.y - a.y) < 0.05) { f.x = a.x; f.y = a.y; this.anchors.delete(f); moved = true; }
    }
    if (moved) e.markFood();
  }
  /** Anchor of a drifting food source (its placed position), for tests and diagnostics. */
  anchorOf(f: object) { return this.anchors.get(f) ?? null; }

  /** Nuclei: centres of the organism's lumped mass. Dense, filled 8×8 blocks that are the local maximum of their neighbourhood, refined to the
   *  occupancy-weighted centroid; away from food (already a hub) and from each other. A nucleus within 6 cells of last second's keeps its
   *  place, so nodes (and their walks) stay stable while the mass breathes. */
  findNuclei(e: Engine) {
    const B = 8, bw = Math.ceil(e.w / B), bh = Math.ceil(e.h / B), m = new Float32Array(bw * bh), fill = new Uint8Array(bw * bh), occ = e.occ;
    for (let y = 0; y < e.h; y++) for (let x = 0; x < e.w; x++) { const b = ((y / B) | 0) * bw + ((x / B) | 0), o = occ[y * e.w + x]; m[b] += o; if (o > 0.3) fill[b]++; }
    let tot = 0; for (const v of m) tot += v; const thr = Math.max(B * B * 0.35, 4 * tot / m.length);   // clearly denser than the network around it
    const cand: { x: number; y: number; r: number; m: number }[] = [];
    for (let by = 0; by < bh; by++) for (let bx = 0; bx < bw; bx++) {
      const v = m[by * bw + bx]; if (v < thr || fill[by * bw + bx] < B * B * 0.8) continue;   // a lump fills its block in 2-D; a vein only crosses it
      let top = true; for (let dy = -1; dy <= 1 && top; dy++) for (let dx = -1; dx <= 1; dx++) { const X = bx + dx, Y = by + dy; if ((dx || dy) && X >= 0 && Y >= 0 && X < bw && Y < bh && m[Y * bw + X] > v) { top = false; break; } }
      if (!top) continue;
      let sx = 0, sy = 0, s = 0;
      for (let y = Math.max(0, (by - 1) * B); y < Math.min(e.h, (by + 2) * B); y++) for (let x = Math.max(0, (bx - 1) * B); x < Math.min(e.w, (bx + 2) * B); x++) { const o = occ[y * e.w + x]; if (o > 0.3) { sx += x * o; sy += y * o; s += o; } }
      if (s > 0) cand.push({ x: sx / s + 0.5, y: sy / s + 0.5, r: Math.min(7, 2 + Math.sqrt(s) * 0.25), m: s });
    }
    cand.sort((a, b) => b.m - a.m);
    const out: { x: number; y: number; r: number }[] = [];
    for (const c of cand) {
      if (out.length >= 6) break;
      if (e.food.some(f => Math.hypot(f.x - c.x, f.y - c.y) < f.r + 20) || out.some(o => Math.hypot(o.x - c.x, o.y - c.y) < 24)) continue;
      const old = this.nuclei.find(o => Math.hypot(o.x - c.x, o.y - c.y) < 6);
      out.push(old ? { x: old.x + (c.x - old.x) * 0.5, y: old.y + (c.y - old.y) * 0.5, r: c.r } : { x: Math.round(c.x), y: Math.round(c.y), r: c.r });
    }
    this.nuclei = out;
  }

  stats(e: Engine) {
    let prim = 0, sec = 0, primN = 0, bloomCells = 0, order = 0, r = 0;
    for (const p of this.paths.values()) {
      if (p.kind === 2) { bloomCells += p.cells.length; order = Math.max(order, this.genOf(p)); if (this.bloomRoot) for (let i = 0; i < p.cells.length; i += 4) { const k = p.cells[i]; r = Math.max(r, Math.hypot((k % e.w) - this.bloomRoot.x, ((k / e.w) | 0) - this.bloomRoot.y)); } }
      else if (p.primary) { prim += p.cells.length; primN++; } else if (!p.growing) sec += p.cells.length;
    }
    this.bloomRadius = r;
    return { tips: this.tips.length, paths: this.paths.size, primary: primN, primaryLen: prim, secondaryLen: sec, junctions: this.junctions.length,
      ...this.n, bloomCells, bloomOrder: order, bloomRadius: r, bloomQuiet: this.bloomQuiet, driftMax: this.driftMax, quakes: this.quakes, fieldBlooms: this.fieldRoots.length, vital: this.vital,
      sigNodes: this.sig.nodes.map(n => [+n.x.toFixed(1), +n.y.toFixed(1)]), waves: this.sig.waves.length, fired: this.sig.fired,
      pump: { ...this.pump.n, members: this.pump.members, inFlight: this.pump.packets.size, ripples: this.pump.ripples.length },
      // for the picture: each hub as a speaker (its rings, its buzz from the rough texture) and the packets in flight
      speaker: { rings: this.pump.rings(), hubs: this.sig.nodes.filter(n => isHub(n.key)).flatMap(n => [n.x, n.y]), buzz: this.ctl.fracture,
        nuclei: [...this.sig.nodes.filter(n => n.key[0] === "f").map(n => ({ x: n.x, y: n.y, r: 5 })), ...this.nuclei].flatMap(n => [n.x, n.y, n.r]),   // every hub's lump has a nucleus
        packets: [...this.pump.packets.values()].flatMap(p => [+p.x.toFixed(1), +p.y.toFixed(1), p.m]) } };
  }
}
