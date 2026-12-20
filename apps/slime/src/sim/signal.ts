// Distributed nodal signalling (Living Canvas experimental features only). Musical events make the organism's own nodes
// (food sources it holds, fused junctions, the bloom root) fire waves that travel *through its biomass*: distance is a
// breadth-first walk over occupied cells from each node, so a wave follows the veins, slows nowhere, attenuates with
// distance and never jumps across empty space to a separate network. Each node has its own gain and phase delay.
// The engine asks `sample()` per agent and turns the local wave state into real movement, turning and deposition.
// Nothing here depends on the viewport: nodes, distances and waves are in grid cells and music seconds.

export const WaveKind = { Pulse: 0, Perc: 1, Chop: 2 } as const;
export type WaveKind = (typeof WaveKind)[keyof typeof WaveKind];
export interface Wave { node: number; t0: number; s: number; kind: WaveKind }
export interface SigNode { x: number; y: number; gain: number; delay: number; key: string }
const FAR = 65535, MAX_NODES = 12, MAX_WAVES = 48;

/** Per-agent wave state, filled by `sample` (reused object: no allocation in the agent loop). */
export interface Sample { pf: number; pw: number; bf: number; bw: number; cf: number; cw: number; gx: number; gy: number }

export class Signals {
  nodes: SigNode[] = [];
  dist: Uint16Array[] = [];
  private ord: Int32Array[] = []; private at: Int32Array[] = [];   // per node: cells in walk order (non-decreasing distance) and where each distance starts
  waves: Wave[] = [];
  t = 0;                                   // music seconds since the module started
  speed = 140; atten = 150; width = 10;     // cells/s, attenuation length (cells), front width (cells)
  fired = 0;                               // waves started (telemetry)
  thr = 0.15;                              // occupancy that counts as the network (adaptive: well above the faint explorer haze)
  readonly out: Sample = { pf: 0, pw: 0, bf: 0, bw: 0, cf: 0, cw: 0, gx: 0, gy: 0 };
  private q: Int32Array; private cursor = 0; private w: number; private h: number;
  private stamp: Int32Array; private memo: Float32Array; private best: Float32Array; private bestN: Uint8Array; private touched: Int32Array; private nt = 0; private tick = 1;   // the wave field of this tick (cells it touches)
  constructor(w: number, h: number) { this.w = w; this.h = h; this.q = new Int32Array(w * h); this.stamp = new Int32Array(w * h); this.memo = new Float32Array(w * h * 8); this.best = new Float32Array(w * h); this.bestN = new Uint8Array(w * h); this.touched = new Int32Array(w * h); }
  get active() { return this.waves.length > 0; }
  private dirty = true;   // the wave field must be rebuilt (clock, waves or walks changed)

  /** Nodes are the organism's own structures: food it occupies, plus hubs supplied by the growth module (junctions, bloom root). */
  setNodes(occ: Float32Array, food: { x: number; y: number; r: number; amount?: number }[], hubs: { x: number; y: number; nucleus?: boolean }[], blocked: (k: number) => boolean) {
    let m = 0; for (let k = 0; k < occ.length; k++) m += occ[k];
    this.thr = Math.max(0.15, 1.6 * m / occ.length);   // veins and bodies only: a wave must not spread through the haze of wandering explorers
    const out: SigNode[] = [];
    for (const f of food) out.push({ x: f.x, y: f.y, gain: 1, delay: 0, key: `f${Math.round(f.x)},${Math.round(f.y)}` });
    for (const h of hubs) if (out.length < MAX_NODES && out.every(n => Math.hypot(n.x - h.x, n.y - h.y) > 20)) out.push({ x: h.x, y: h.y, gain: h.nucleus ? 0.85 : 0.7, delay: 0, key: `${h.nucleus ? "n" : "h"}${Math.round(h.x)},${Math.round(h.y)}` });
    out.length = Math.min(out.length, MAX_NODES);
    const prev = this.nodes, prevD = this.dist, prevO = this.ord, prevA = this.at; this.dist = []; this.ord = []; this.at = [];
    out.forEach((n, i) => {   // independent intensity and phase: local biomass and a stable per-position hash
      let b = 0; for (let dy = -4; dy <= 4; dy++) for (let dx = -4; dx <= 4; dx++) { const x = Math.round(n.x) + dx, y = Math.round(n.y) + dy; if (x >= 0 && y >= 0 && x < this.w && y < this.h) b += occ[y * this.w + x]; }
      n.gain *= 0.55 + 0.45 * Math.min(1, b / 30);
      n.delay = hash(Math.round(n.x), Math.round(n.y)) * 0.12;
      const old = prev.findIndex(o => o.key === n.key);
      this.dist[i] = old >= 0 ? prevD[old] : new Uint16Array(this.w * this.h).fill(FAR);
      this.ord[i] = old >= 0 ? prevO[old] : new Int32Array(0); this.at[i] = old >= 0 ? prevA[old] : new Int32Array(1);
      if (old < 0) this.relax(i, occ, n, blocked);   // a new node gets its distances at once; others refresh round-robin
    });
    this.nodes = out;
    this.waves = this.waves.filter(wv => wv.node < out.length); this.dirty = true;
  }
  /** Breadth-first distance through living cells (8-neighbour, unit steps) from one node. */
  relax(i: number, occ: Float32Array, n = this.nodes[i], blocked: ((k: number) => boolean) | null = null) {
    const { w, h, q } = this, d = this.dist[i]; d.fill(FAR);
    let head = 0, tail = 0;
    const cx = Math.round(n.x), cy = Math.round(n.y);
    for (let dy = -5; dy <= 5; dy++) for (let dx = -5; dx <= 5; dx++) {   // the node's own disc seeds the walk
      const x = cx + dx, y = cy + dy; if (x < 1 || y < 1 || x >= w - 1 || y >= h - 1 || dx * dx + dy * dy > 25) continue;
      const k = y * w + x; if (blocked?.(k)) continue; d[k] = 0; q[tail++] = k;
    }
    while (head < tail) {
      const k = q[head++], nd = d[k] + 1; if (nd >= FAR) continue;
      const x = k % w, y = (k - x) / w; if (x < 1 || y < 1 || x >= w - 1 || y >= h - 1) continue;
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
        const j = k + dy * w + dx; if (d[j] <= nd || occ[j] < this.thr || blocked?.(j)) continue;
        d[j] = nd; q[tail++] = j;
      }
    }
    const ord = this.ord[i] = q.slice(0, tail), maxD = tail ? d[ord[tail - 1]] : 0, at = this.at[i] = new Int32Array(maxD + 2);   // breadth-first order is non-decreasing in distance
    for (let j = 0, v = 0; v <= maxD + 1; v++) { while (j < tail && d[ord[j]] < v) j++; at[v] = j; }
    this.dirty = true;
  }
  /** One node's distances per call (round-robin), so the walk follows the organism as it grows and moves. */
  refresh(occ: Float32Array, blocked: (k: number) => boolean) {
    if (!this.nodes.length) return;
    this.cursor = (this.cursor + 1) % this.nodes.length; this.relax(this.cursor, occ, this.nodes[this.cursor], blocked);
  }

  /** Starts waves for one musical event. Pulse and percussion fire every node (each with its own delay and gain);
   *  a chopped fragment fires one node, chosen by its motif so repeated fragments come from the same place. */
  fire(kind: WaveKind, s: number, motif = -1): number {
    if (!this.nodes.length || s <= 0.01) return -1;
    const add = (node: number) => { if (this.waves.length >= MAX_WAVES) this.waves.shift(); this.waves.push({ node, t0: this.t + this.nodes[node].delay, s: s * this.nodes[node].gain, kind }); this.fired++; this.dirty = true; };
    if (kind === WaveKind.Chop) { const n = Math.floor(hash(motif >= 0 ? motif : this.fired, 17) * this.nodes.length); add(n); return n; }
    for (let i = 0; i < this.nodes.length; i++) add(i);
    return Math.floor(hash(this.fired, 5) * this.nodes.length);
  }
  /** A living cell on the network about `r` cells from a firing node (where a shoot sprouts with the wave), or null. */
  placeNear(node: number, r: number, rnd: () => number) {
    const d = this.dist[node]; if (!d) return null;
    for (let k = 0; k < 200; k++) { const j = Math.floor(rnd() * d.length); if (d[j] !== FAR && Math.abs(d[j] - r) < 12) return { x: j % this.w + 0.5, y: Math.floor(j / this.w) + 0.5 }; }
    return null;
  }

  /** Advances the clock and drops waves that have travelled out of reach. */
  step(dt: number) {
    this.t += dt; this.tick++; this.dirty = true;
    this.waves = this.waves.filter(wv => (this.t - wv.t0) * this.speed < this.atten * Math.log(Math.max(1, wv.s / 0.05)) + 2.5 * this.width);   // gone once attenuated below 5 %
  }

  /** Wave state at cell k: front (0..1) and wake (0..1) per family, plus the outward direction of the strongest front. */
  sample(k: number): Sample {
    const o = this.out; if (this.dirty) this.build();
    if (this.stamp[k] !== this.tick) { o.pf = o.pw = o.bf = o.bw = o.cf = o.cw = 0; o.gx = o.gy = 0; return o; }
    const m = this.memo, b = k * 8;
    o.pf = m[b]; o.pw = m[b + 1]; o.bf = m[b + 2]; o.bw = m[b + 3]; o.cf = m[b + 4]; o.cw = m[b + 5]; o.gx = m[b + 6]; o.gy = m[b + 7];
    return o;
  }
  /** The tick's wave field: one sequential pass over each firing node's distance map (cheap and independent of the agent count). */
  private build() {
    const m = this.memo, st = this.stamp, best = this.best, bn = this.bestN, T = this.touched, tick = this.tick;
    for (let i = 0; i < this.nt; i++) { const k = T[i]; st[k] = 0; m.fill(0, k * 8, k * 8 + 8); best[k] = 0; }
    let nt = 0; this.dirty = false;
    for (const wv of this.waves) {   // each wave visits only the cells inside its window f − 2.5W … f, straight from its node's walk order
      const dt = this.t - wv.t0, D = this.dist[wv.node], O = this.ord[wv.node], A = this.at[wv.node]; if (dt < 0 || !D) continue;
      const f = dt * this.speed, W = wv.kind === WaveKind.Chop ? this.width * 0.6 : this.width, top = A.length - 2;
      const a0 = Math.max(0, Math.ceil(f - 2.5 * W)), a1 = Math.min(top, Math.floor(f)); if (a0 > a1) continue;
      const c = wv.kind === WaveKind.Pulse ? 0 : wv.kind === WaveKind.Perc ? 2 : 4, ia = 1 / this.atten;
      for (let i = A[a0], end = A[a1 + 1]; i < end; i++) {
        const k = O[i], d = D[k], x = f - d, b = k * 8;
        const a = wv.s * Math.exp(-d * ia), front = x < W ? a * SIN[(256 * x / W) | 0] : 0, wake = x >= W ? a * SIN[(256 * (x - W) / (1.5 * W)) | 0] : 0;
        if (st[k] !== tick) { st[k] = tick; T[nt++] = k; }
        m[b + c] += front; m[b + c + 1] += wake;
        if (front > best[k]) { best[k] = front; bn[k] = wv.node; }
      }
    }
    for (let i = 0; i < nt; i++) {
      const k = T[i], b = k * 8; for (let c = 0; c < 6; c++) m[b + c] = Math.min(1.5, m[b + c]);
      if (best[k] > 0) { this.grad(this.dist[bn[k]], k); m[b + 6] = this.out.gx; m[b + 7] = this.out.gy; }
    }
    this.nt = nt;
  }
  private grad(d: Uint16Array, k: number) {
    const w = this.w, c = d[k], v = (j: number) => (d[j] === FAR ? c : d[j]);
    let gx = v(k + 1) - v(k - 1), gy = v(k + w) - v(k - w);
    const l = Math.hypot(gx, gy); if (l > 0) { gx /= l; gy /= l; }
    this.out.gx = gx; this.out.gy = gy;
  }
  /** Front intensity per cell for the picture (visual influence only; never read by the simulation). Network cells only. */
  display(occ: Float32Array) {
    const out = new Float32Array(occ.length); if (!this.waves.length) return out;
    const t = this.thr * 0.5;
    for (let k = 0; k < out.length; k++) if (occ[k] >= t) { const s = this.sample(k); out[k] = Math.min(1, s.pf + s.bf + s.cf + 0.4 * (s.pw + s.bw + s.cw)); }
    return out;
  }
}
const SIN = Float32Array.from({ length: 258 }, (_, i) => Math.sin(Math.PI * Math.min(i, 256) / 256));   // half sine lookup (the agent loop calls this per wave)
const hash = (a: number, b: number) => { let x = Math.imul(a ^ 0x9e3779b9, 0x85ebca6b) ^ Math.imul(b + 0x632be5ab, 0xc2b2ae35); x ^= x >>> 15; return (Math.imul(x, 0x27d4eb2f) >>> 0) / 4294967296; };
