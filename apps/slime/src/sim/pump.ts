// Rhythmic transport (Living Canvas experimental features only). On a beat each food hub the organism holds contracts: it
// tags some of its own agents as a packet at each tube leaving it, and the packet travels down the tube away from that hub
// (the hub's breadth-first distance through living cells increases along it; at a junction it follows local conductance,
// occupancy + vein, and may split). Packets are made of real agents, so material is conserved by construction: nothing is
// created, deleted or teleported. A packet ends by being absorbed at another hub (refill), by dispersing its agents as
// explorers at an unfinished tube end (new growth), or, if its tube vanishes, it stalls or ages out, by releasing them where
// it is. Each beat also starts one ripple from the dish centre (a speaker in the middle): an expanding ring that pushes the
// agents it passes. The hubs contract; they do not ring.
import type { Signals } from "./signal.ts";

const FAR = 65535;
/** Transport hubs: food the organism holds ("f") and nuclei, the centres of its own lumped mass ("n"). */
export const isHub = (key: string) => key[0] === "f" || key[0] === "n";
export interface Packet { id: number; node: number; k: number; x: number; y: number; dx: number; dy: number; m: number; age: number; still: number; wait: number; budget: number; splits: number }
export interface Ripple { x: number; y: number; t0: number; a: number }
export interface PumpCtl { phys: number; contract: number; flow: number; segments: number; ripple: number; rippleR: number; cohesion: number; tipDisperse: number; conversion: number; spt: number }
/** What a finished packet did with its agents (for the growth module: dispersal at a tip seeds a shoot). */
export type Release = "absorb" | "tip" | "stall" | "age" | "off";
interface Host { w: number; h: number; n: number; ax: Float32Array; ay: Float32Array; ah: Float32Array; pk: Int32Array; occ: Float32Array; vein: Float32Array; C: Float32Array; food: { x: number; y: number; r: number }[]; params: { trailMax: number }; isBlocked(k: number): boolean }

const MAX_PACKETS = 64, MAX_MEMBERS = 4000, MAX_PER_PACKET = 140, MIN_PACKET = 6, MAX_RIPPLES = 24, MAX_AGE = 6;
const N8 = [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]];

export class Pump {
  packets = new Map<number, Packet>();
  ripples: Ripple[] = [];
  private pending: { t: number; node: number; s: number }[] = [];
  private nextId = 1;
  t = 0;
  members = 0;
  n = { contractions: 0, ejected: 0, absorbed: 0, dispersed: 0, recovered: 0, splits: 0, merges: 0, packets: 0, ended: 0, residence: 0 };   // residence: summed packet lifetimes (s), for the mean
  /** Per-tick ripple table for the agent loop (x, y, inner², outer², radius, amplitude·decay). */
  private rip = new Float32Array(MAX_RIPPLES * 6); private nr = 0;
  private bits: Uint32Array = new Uint32Array(0); private bw = 0;   // per 8×8-cell block: which rings pass through it (most agents test none)
  rippleSpeed = 90; rippleSigma = 6; rippleK = (2 * Math.PI) / 14;
  get busy() { return this.packets.size > 0 || this.pending.length > 0 || this.ripples.length > 0; }

  /** A beat: each food hub (or one, for a chopped fragment) contracts after its own phase delay. */
  beat(sig: Signals, s: number, only = -1) {
    sig.nodes.forEach((nd, i) => { if (isHub(nd.key) && (only < 0 || only === i)) this.pending.push({ t: this.t + nd.delay, node: i, s: s * nd.gain }); });
    if (this.pending.length > 64) this.pending.splice(0, this.pending.length - 64);
  }

  step(e: Host, sig: Signals, c: PumpCtl, rnd: () => number, onRelease: (p: Packet, how: Release) => void) {
    this.t += c.spt;
    const life = c.rippleR / this.rippleSpeed;
    this.ripples = this.ripples.filter(r => this.t - r.t0 < life);
    const due = this.pending.filter(p => p.t <= this.t); this.pending = this.pending.filter(p => p.t > this.t);
    if (c.phys <= 0) { for (const p of [...this.packets.values()]) this.release(e, p, "off", rnd, c, onRelease); }   // physical influence off: no transport (ripples stay, for the picture)
    for (const d of due) {
      const nd = sig.nodes[d.node]; if (!nd) continue;
      const last = this.ripples[this.ripples.length - 1], a = Math.min(1.5, d.s);   // one ring per beat, however many hubs contract on it
      if (last && this.t - last.t0 < 0.15) last.a = Math.max(last.a, a);
      else { if (this.ripples.length >= MAX_RIPPLES) this.ripples.shift(); this.ripples.push({ x: e.w / 2, y: e.h / 2, t0: this.t, a }); }
      if (c.phys > 0 && c.contract > 0) this.contract(e, sig, d.node, d.s, c, rnd);
    }
    // members: recount (division, starvation or hazards elsewhere can remove an agent) and drop empty packets
    const cnt = new Map<number, number>(); let mem = 0;
    for (let i = 0; i < e.n; i++) { const id = e.pk[i]; if (id) { if (this.packets.has(id)) { cnt.set(id, (cnt.get(id) ?? 0) + 1); mem++; } else e.pk[i] = 0; } }
    this.members = mem;
    for (const p of this.packets.values()) { p.m = cnt.get(p.id) ?? 0; if (!p.m) this.packets.delete(p.id); }
    // travel
    for (const p of [...this.packets.values()]) {
      if (!this.packets.has(p.id)) continue;
      p.age += c.spt;
      if (p.wait > 0) { p.wait -= c.spt; continue; }
      if (p.age > MAX_AGE) { this.release(e, p, "age", rnd, c, onRelease); continue; }
      p.budget += c.flow * c.spt;
      let moved = false;
      while (p.budget >= 1 && this.packets.has(p.id)) { p.budget -= 1; if (this.advance(e, sig, p, rnd, c, onRelease) === 1) moved = true; }
      p.budget = Math.min(p.budget, 2);
      p.still = moved ? 0 : p.still + c.spt;
      if (this.packets.has(p.id) && p.still > 0.75) this.release(e, p, "stall", rnd, c, onRelease);   // a frozen glob never stays: its agents go back to the network where it stands
    }
    this.merge(e);
    // ripple table for the agent loop
    this.nr = 0;
    const bw = (this.bw = Math.ceil(e.w / 8)), bh = Math.ceil(e.h / 8);
    if (this.bits.length !== bw * bh) this.bits = new Uint32Array(bw * bh); else this.bits.fill(0);
    for (let q = this.ripples.length - 1; q >= 0 && this.nr < 12; q--) {   // newest first; faded rings (< 0.08) no longer move anyone
      const r = this.ripples[q], tau = this.t - r.t0, R = tau * this.rippleSpeed, s3 = this.rippleSigma * 3, a = r.a * Math.exp(-tau / (life * 0.5)) * Math.min(1, tau / 0.05);
      if (a < 0.08) continue;
      const b = this.nr * 6, lo = Math.max(0, R - s3), hi = R + s3, bit = 1 << this.nr;
      this.rip[b] = r.x; this.rip[b + 1] = r.y; this.rip[b + 2] = lo * lo; this.rip[b + 3] = hi * hi; this.rip[b + 4] = R; this.rip[b + 5] = a; this.nr++;
      for (let by = Math.max(0, Math.floor((r.y - hi) / 8)); by <= Math.min(bh - 1, Math.floor((r.y + hi) / 8)); by++) for (let bx = Math.max(0, Math.floor((r.x - hi) / 8)); bx <= Math.min(bw - 1, Math.floor((r.x + hi) / 8)); bx++) {
        const nx = Math.max(bx * 8, Math.min(r.x, bx * 8 + 8)) - r.x, ny = Math.max(by * 8, Math.min(r.y, by * 8 + 8)) - r.y;   // nearest and farthest point of the block
        const fx = Math.max(Math.abs(bx * 8 - r.x), Math.abs(bx * 8 + 8 - r.x)), fy = Math.max(Math.abs(by * 8 - r.y), Math.abs(by * 8 + 8 - r.y));
        if (nx * nx + ny * ny <= hi * hi && fx * fx + fy * fy >= lo * lo) this.bits[by * bw + bx] |= bit;
      }
    }
  }

  /** Ripple displacement at (x, y), cells, summed over all ripples and clamped; written to out. */
  readonly force = { x: 0, y: 0 };
  push(x: number, y: number, amax: number) {
    const f = this.force; f.x = 0; f.y = 0; const rp = this.rip, s2 = 2 * this.rippleSigma * this.rippleSigma, k = this.rippleK;
    const mask = this.bits[(y >> 3) * this.bw + (x >> 3)] ?? 0; if (!mask) return f;
    for (let i = 0; i < this.nr; i++) { if (!(mask & (1 << i))) continue;
      const b = i * 6, dx = x - rp[b], dy = y - rp[b + 1], d2 = dx * dx + dy * dy; if (d2 < rp[b + 2] || d2 > rp[b + 3] || d2 < 1e-6) continue;
      const d = Math.sqrt(d2), u = d - rp[b + 4], W = rp[b + 5] * Math.exp(-(u * u) / s2) * Math.sin(k * u);
      f.x += (W * dx) / d; f.y += (W * dy) / d;
    }
    const m = Math.hypot(f.x, f.y); if (m > amax) { f.x *= amax / m; f.y *= amax / m; }
    return f;
  }
  get rippleCount() { return this.nr; }
  /** Current rings as flat [x, y, radius, amplitude] in cells, for the canvas warp. */
  rings() { const o: number[] = []; for (let i = 0; i < this.nr; i++) { const b = i * 6; o.push(this.rip[b], this.rip[b + 1], this.rip[b + 4], this.rip[b + 5]); } return o; }

  /** Where member i should sit: an ellipse around the packet centre, long along its travel. */
  readonly tgt = { x: 0, y: 0 };
  target(i: number, p: Packet) {
    const u = hash(i, 3) * 2 - 1, v = hash(i, 11) * 2 - 1, L = 1.2 + 0.32 * Math.sqrt(p.m), W = 0.7 + 0.1 * Math.sqrt(p.m);
    this.tgt.x = p.x + p.dx * u * L - p.dy * v * W; this.tgt.y = p.y + p.dy * u * L + p.dx * v * W;
    return this.tgt;
  }

  // ---------------- internals ----------------
  private contract(e: Host, sig: Signals, node: number, s: number, c: PumpCtl, rnd: () => number) {
    const D = sig.dist[node], nd = sig.nodes[node]; if (!D || this.packets.size >= MAX_PACKETS || this.members >= MAX_MEMBERS) return;
    const { w } = e, R0 = 8;
    // exits: cells on the shell at network distance R0 from the hub, grouped by angle (one group per tube leaving it)
    const ring: { k: number; a: number; v: number }[] = [];
    const cx = Math.round(nd.x), cy = Math.round(nd.y);
    for (let dy = -R0 - 6; dy <= R0 + 6; dy++) for (let dx = -R0 - 6; dx <= R0 + 6; dx++) {
      const x = cx + dx, y = cy + dy; if (x < 1 || y < 1 || x >= w - 1 || y >= e.h - 1) continue;
      const k = y * w + x; if (D[k] !== R0) continue;
      ring.push({ k, a: Math.atan2(dy, dx), v: e.occ[k] + 2 * e.vein[k] });
    }
    if (!ring.length) return;
    ring.sort((p, q) => p.a - q.a);
    const groups: { k: number; v: number; sum: number }[] = []; let cur: typeof ring = [ring[0]];
    const close = (g: typeof ring) => { let best = g[0], sum = 0; for (const r of g) { sum += r.v; if (r.v > best.v) best = r; } groups.push({ k: best.k, v: best.v, sum }); };
    for (let i = 1; i < ring.length; i++) { if (ring[i].a - ring[i - 1].a > 0.6) { close(cur); cur = []; } cur.push(ring[i]); }
    if (cur.length) { if (groups.length && ring[0].a + 2 * Math.PI - cur[cur.length - 1].a <= 0.6) { const g0 = groups.shift()!; close(cur); groups[groups.length - 1].sum += g0.sum; } else close(cur); }   // the group crossing ±π is one tube
    groups.sort((a, b) => b.sum - a.sum); groups.length = Math.min(groups.length, 5);
    // the hub's own free agents (inside the shell) are its material
    const pool: number[] = [];
    for (let i = 0; i < e.n; i++) if (!e.pk[i]) { const dx = e.ax[i] - nd.x, dy = e.ay[i] - nd.y; if (dx * dx + dy * dy <= (R0 + 2) * (R0 + 2)) pool.push(i); }
    const total = Math.min(pool.length * 0.85, Math.round(pool.length * Math.min(0.9, c.contract * s)), MAX_MEMBERS - this.members); if (total < MIN_PACKET) return;
    this.n.contractions++;
    const gsum = groups.reduce((a, g) => a + g.sum, 0) || 1, taken = new Uint8Array(pool.length), seg = Math.max(1, Math.round(c.segments));
    for (const g of groups) {
      let quota = Math.floor((total * g.sum) / gsum); if (quota < MIN_PACKET) continue;
      const gx = g.k % w + 0.5, gy = ((g.k / w) | 0) + 0.5;
      const order = pool.map((a, j) => ({ j, d: (e.ax[a] - gx) ** 2 + (e.ay[a] - gy) ** 2 })).sort((a, b) => a.d - b.d);
      const per = Math.min(MAX_PER_PACKET, Math.max(MIN_PACKET, Math.ceil(quota / seg)));
      for (let sIdx = 0; quota >= MIN_PACKET && sIdx < seg && this.packets.size < MAX_PACKETS; sIdx++) {
        const m = Math.min(per, quota), id = this.nextId++; let got = 0;
        for (const o of order) { if (got >= m) break; if (taken[o.j]) continue; taken[o.j] = 1; e.pk[pool[o.j]] = id; got++; }
        if (got < MIN_PACKET) { for (const o of order) if (e.pk[pool[o.j]] === id) e.pk[pool[o.j]] = 0; break; }
        const len = Math.hypot(gx - nd.x, gy - nd.y) || 1;
        this.packets.set(id, { id, node, k: g.k, x: gx, y: gy, dx: (gx - nd.x) / len, dy: (gy - nd.y) / len, m: got, age: 0, still: 0, wait: sIdx * Math.max(0.08, 6 / Math.max(1, c.flow)), budget: rnd(), splits: 0 });
        quota -= got; this.members += got; this.n.ejected += got; this.n.packets++;
      }
    }
  }

  /** One cell downstream (away from the packet's hub). 1 = moved, 2 = finished (released). */
  private advance(e: Host, sig: Signals, p: Packet, rnd: () => number, c: PumpCtl, onRelease: (p: Packet, how: Release) => void) {
    const D = sig.dist[p.node]; if (!D || D[p.k] === FAR) { this.release(e, p, "stall", rnd, c, onRelease); return 2; }
    for (let f = 0; f < e.food.length; f++) {   // reached another hub: absorbed (its agents refill that hub)
      const fd = e.food[f], ndn = sig.nodes[p.node]; if (Math.hypot(fd.x - ndn.x, fd.y - ndn.y) < 2) continue;
      if (Math.hypot(p.x - fd.x, p.y - fd.y) <= fd.r + 3) { this.release(e, p, "absorb", rnd, c, onRelease); return 2; }
    }
    const { w } = e, d0 = D[p.k], x0 = p.k % w, y0 = (p.k / w) | 0;
    let b1 = -1, w1 = 0, b2 = -1, w2 = 0;
    for (const [dx, dy] of N8) {
      const x = x0 + dx, y = y0 + dy; if (x < 1 || y < 1 || x >= w - 1 || y >= e.h - 1) continue;
      const j = y * w + x; if (D[j] === FAR || D[j] <= d0 || e.isBlocked(j)) continue;
      const l = Math.hypot(dx, dy), cont = 1 + 0.6 * ((dx * p.dx + dy * p.dy) / l);   // momentum: no zigzag along a straight tube
      const wt = (e.occ[j] + 2 * e.vein[j] + 0.05) * cont;
      if (wt > w1) { b2 = b1; w2 = w1; b1 = j; w1 = wt; } else if (wt > w2) { b2 = j; w2 = wt; }
    }
    if (b1 < 0) { this.release(e, p, "tip", rnd, c, onRelease); return 2; }   // unfinished tube end
    // a junction: two clearly separate downstream branches of similar conductance split the packet
    if (b2 >= 0 && w2 > 0.45 * w1 && p.m >= 2 * MIN_PACKET && p.splits < 2 && this.packets.size < MAX_PACKETS && Math.max(Math.abs((b1 % w) - (b2 % w)), Math.abs(((b1 / w) | 0) - ((b2 / w) | 0))) > 1) {   // non-adjacent: two tubes, not one wide one
      const m2 = Math.round((p.m * w2) / (w1 + w2));
      if (m2 >= MIN_PACKET && p.m - m2 >= MIN_PACKET) {
        const id = this.nextId++; let got = 0;
        for (let i = 0; i < e.n && got < m2; i++) if (e.pk[i] === p.id) { e.pk[i] = id; got++; }
        const q: Packet = { ...p, id, k: b2, m: got, splits: p.splits + 1, budget: 0 }; this.place(q, b2, w);
        this.packets.set(id, q); p.m -= got; p.splits++; this.n.splits++; this.n.packets++;
      }
    }
    this.place(p, b1, w);
    return 1;
  }
  private place(p: Packet, k: number, w: number) {
    const x = k % w + 0.5, y = ((k / w) | 0) + 0.5, dx = x - p.x, dy = y - p.y, l = Math.hypot(dx, dy) || 1;
    p.dx = p.dx * 0.6 + (dx / l) * 0.4; p.dy = p.dy * 0.6 + (dy / l) * 0.4; const n = Math.hypot(p.dx, p.dy) || 1; p.dx /= n; p.dy /= n;
    p.k = k; p.x = x; p.y = y;
  }
  /** Packets from one hub that catch each other up in the same tube merge. */
  private merge(e: Host) {
    const at = new Map<number, Packet>();
    for (const p of this.packets.values()) {
      if (p.wait > 0) continue;
      const key = p.node * 1e7 + p.k, q = at.get(key);
      if (!q) { at.set(key, p); continue; }
      for (let i = 0; i < e.n; i++) if (e.pk[i] === p.id) e.pk[i] = q.id;
      q.m += p.m; this.packets.delete(p.id); this.n.merges++;
    }
  }
  private release(e: Host, p: Packet, how: Release, rnd: () => number, c: PumpCtl, onRelease: (p: Packet, how: Release) => void) {
    const dir = Math.atan2(p.dy, p.dx), spread = Math.PI * (0.25 + 0.75 * c.tipDisperse);
    for (let i = 0; i < e.n; i++) if (e.pk[i] === p.id) {
      e.pk[i] = 0;
      e.ah[i] = how === "tip" ? dir + (rnd() - 0.5) * spread : rnd() * Math.PI * 2;
    }
    if (how === "tip" && c.conversion > 0) {   // delivered material lays chemical ahead of the tube end: the explorers it releases follow and extend it
      const amt = Math.min(e.params.trailMax, 0.06 * p.m * c.conversion);
      for (let s = 1; s <= 7; s++) for (let o = -1; o <= 1; o++) {
        const x = Math.round(p.x + p.dx * s - p.dy * o), y = Math.round(p.y + p.dy * s + p.dx * o); if (x < 1 || y < 1 || x >= e.w - 1 || y >= e.h - 1) continue;
        const k = y * e.w + x; if (e.isBlocked(k)) break; e.C[k] = Math.min(e.params.trailMax, e.C[k] + amt * (1 - s / 9));
      }
    }
    this.n[how === "absorb" ? "absorbed" : how === "tip" ? "dispersed" : "recovered"] += p.m; this.n.ended++; this.n.residence += p.age;
    this.members -= p.m; this.packets.delete(p.id);
    onRelease(p, how);
  }
}
const hash = (a: number, b: number) => { let x = Math.imul(a ^ 0x9e3779b9, 0x85ebca6b) ^ Math.imul(b + 0x632be5ab, 0xc2b2ae35); x ^= x >>> 15; return (Math.imul(x, 0x27d4eb2f) >>> 0) / 4294967296; };
