// Network extraction (slime) and fair scoring (both players), following docs/SCORING.md.
// Pure module: typed arrays in, plain objects out. Both the human's drawing and the slime's extracted
// network become the same vector graph, scored with the same terrain-cost raster.
import { COST, CELL } from "../sim/engine.ts";

export interface Pt { x: number; y: number }
export interface GNode { x: number; y: number; terminal?: number }
export interface GEdge { a: number; b: number; pts: Pt[] }
export interface Net { nodes: GNode[]; edges: GEdge[] }

// ---------------- cost raster and geometry ----------------
export function costRaster(env: Uint8Array, waterBlocked: boolean) {
  const c = new Float32Array(env.length);
  for (let i = 0; i < env.length; i++) c[i] = env[i] === CELL.WATER && !waterBlocked ? 2 : COST[env[i]];
  return c;
}

/** Integrates terrain cost along a polyline (samples every 0.25 cell). Infinity if it crosses a blocked cell. */
export function polyCost(pts: Pt[], cost: Float32Array, w: number, h: number) {
  let L = 0;
  for (let k = 1; k < pts.length; k++) {
    const a = pts[k - 1], b = pts[k], len = Math.hypot(b.x - a.x, b.y - a.y), n = Math.max(1, Math.ceil(len * 4));
    for (let j = 0; j < n; j++) {
      const t = (j + 0.5) / n, x = Math.floor(a.x + (b.x - a.x) * t), y = Math.floor(a.y + (b.y - a.y) * t);
      if (x < 0 || y < 0 || x >= w || y >= h) return Infinity;
      L += cost[y * w + x] * (len / n);
    }
  }
  return L;
}

// ---------------- shortest paths ----------------
class Heap { // binary min-heap of [key, value]
  k: number[] = []; v: number[] = [];
  push(key: number, val: number) { const k = this.k, v = this.v; let i = k.length; k.push(key); v.push(val); while (i > 0) { const p = (i - 1) >> 1; if (k[p] <= key) break; k[i] = k[p]; v[i] = v[p]; i = p; } k[i] = key; v[i] = val; }
  pop(): [number, number] { const k = this.k, v = this.v, top: [number, number] = [k[0], v[0]], lk = k.pop()!, lv = v.pop()!; if (k.length) { let i = 0; for (;;) { let c = 2 * i + 1; if (c >= k.length) break; if (c + 1 < k.length && k[c + 1] < k[c]) c++; if (k[c] >= lk) break; k[i] = k[c]; v[i] = v[c]; i = c; } k[i] = lk; v[i] = lv; } return top; }
  get size() { return this.k.length; }
}

function graphDijkstra(net: Net, ec: number[], src: number, removed?: Uint8Array) {
  const adj: [number, number, number][][] = net.nodes.map(() => []);
  net.edges.forEach((e, i) => { if (removed?.[i] || !isFinite(ec[i])) return; adj[e.a].push([e.b, ec[i], i]); adj[e.b].push([e.a, ec[i], i]); });
  const d = new Float64Array(net.nodes.length).fill(Infinity), q = new Heap();
  d[src] = 0; q.push(0, src);
  while (q.size) { const [du, u] = q.pop(); if (du > d[u]) continue; for (const [v, c] of adj[u]) if (du + c < d[v]) { d[v] = du + c; q.push(d[v], v); } }
  return d;
}

/** 8-connected grid Dijkstra over passable cells; diagonal moves may not cut blocked corners. */
export function gridDijkstra(cost: Float32Array, w: number, h: number, sx: number, sy: number) {
  const N = w * h, d = new Float64Array(N).fill(Infinity), parent = new Int32Array(N).fill(-1), q = new Heap();
  const s = Math.floor(sy) * w + Math.floor(sx);
  if (!isFinite(cost[s])) return { d, parent };
  d[s] = 0; q.push(0, s);
  const D = [[1, 0, 1], [-1, 0, 1], [0, 1, 1], [0, -1, 1], [1, 1, Math.SQRT2], [1, -1, Math.SQRT2], [-1, 1, Math.SQRT2], [-1, -1, Math.SQRT2]];
  while (q.size) {
    const [du, u] = q.pop(); if (du > d[u]) continue;
    const x = u % w, y = (u / w) | 0;
    for (const [dx, dy, len] of D) {
      const nx = x + dx, ny = y + dy; if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue;
      const v = ny * w + nx; if (!isFinite(cost[v])) continue;
      if (dx && dy && (!isFinite(cost[y * w + nx]) || !isFinite(cost[ny * w + x]))) continue;
      const nd = du + ((cost[u] + cost[v]) / 2) * len;
      if (nd < d[v]) { d[v] = nd; parent[v] = u; q.push(nd, v); }
    }
  }
  return { d, parent };
}

// ---------------- reference: shortest paths on permitted terrain, MST benchmark ----------------
export interface Reference { b: number[][]; Lmst: number; Lref: number; refPixels: number[]; unreachable: [number, number][] }

export function reference(terminals: Pt[], cost: Float32Array, w: number, h: number): Reference {
  const n = terminals.length, runs = terminals.map(t => gridDijkstra(cost, w, h, t.x, t.y));
  const b = terminals.map((_, i) => terminals.map(t => runs[i].d[Math.floor(t.y) * w + Math.floor(t.x)]));
  const unreachable: [number, number][] = [];
  for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) if (!isFinite(b[i][j])) unreachable.push([i, j]);
  // Prim on the metric closure, then expand each MST edge into its grid path; overlaps counted once
  const inT = new Array(n).fill(false), best = new Array(n).fill(Infinity), from = new Array(n).fill(-1);
  const steps = new Map<string, number>();
  let Lmst = 0;
  if (n) { best[0] = 0; }
  for (let k = 0; k < n; k++) {
    let u = -1; for (let i = 0; i < n; i++) if (!inT[i] && (u < 0 || best[i] < best[u])) u = i;
    if (u < 0 || !isFinite(best[u])) break;
    inT[u] = true;
    if (from[u] >= 0) {
      Lmst += best[u];
      let c = Math.floor(terminals[u].y) * w + Math.floor(terminals[u].x);
      const par = runs[from[u]].parent;
      while (par[c] >= 0) { const p = par[c], key = p < c ? `${p},${c}` : `${c},${p}`; const dx = Math.abs((p % w) - (c % w)), dy = Math.abs(((p / w) | 0) - ((c / w) | 0)); steps.set(key, ((cost[p] + cost[c]) / 2) * (dx && dy ? Math.SQRT2 : 1)); c = p; }
    }
    for (let v = 0; v < n; v++) if (!inT[v] && b[u][v] < best[v]) { best[v] = b[u][v]; from[v] = u; }
  }
  let Lref = 0; const px = new Set<number>();
  for (const [key, c] of steps) { Lref += c; const [a, z] = key.split(",").map(Number); px.add(a); px.add(z); }
  return { b, Lmst, Lref, refPixels: [...px].sort((a, z) => a - z), unreachable };
}

// ---------------- scoring ----------------
export interface Weights { C: number; E: number; R: number; K: number }
export const DEFAULT_WEIGHTS: Weights = { C: 30, E: 30, R: 25, K: 15 };
export const WEIGHT_PRESETS: Record<string, Weights> = { Balanced: DEFAULT_WEIGHTS, "Low cost + connectivity": { C: 100, E: 10, R: 5, K: 85 } };
export interface DamageTrial { x: number; y: number; r: number }

/** Seeded spatial damage discs, centred on cells of the reference (MST) routes so both players face the same trials. */
export function damageTrials(ref: Reference, w: number, count: number, radius: number, seed: number): DamageTrial[] {
  let s = (seed >>> 0) || 1;
  const rnd = () => { s ^= s << 13; s >>>= 0; s ^= s >>> 17; s ^= s << 5; s >>>= 0; return s / 4294967296; };
  if (!ref.refPixels.length) return [];
  return Array.from({ length: count }, () => { const p = ref.refPixels[Math.floor(rnd() * ref.refPixels.length)]; return { x: (p % w) + 0.5, y: Math.floor(p / w) + 0.5, r: radius }; });
}

export function edgesHit(net: Net, d: DamageTrial) {
  const hit = new Uint8Array(net.edges.length);
  net.edges.forEach((e, i) => {
    for (let k = 0; k < e.pts.length && !hit[i]; k++) {
      const a = e.pts[k], b = e.pts[Math.min(k + 1, e.pts.length - 1)], n = Math.max(1, Math.ceil(Math.hypot(b.x - a.x, b.y - a.y) * 2));
      for (let j = 0; j <= n; j++) { const x = a.x + ((b.x - a.x) * j) / n, y = a.y + ((b.y - a.y) * j) / n; if ((x - d.x) ** 2 + (y - d.y) ** 2 <= d.r * d.r) { hit[i] = 1; break; } }
    }
  });
  return hit;
}

export interface Score {
  P: number; reachable: number; E: number; K: number; C: number; R: number; S: number;
  L: number; Lref: number; Lmst: number; invalidEdges: number; overBudget: boolean; completed: boolean;
  pairs: { i: number; j: number; d: number; b: number }[]; trials: number; formula: string;
}

export function score(net: Net, terminals: Pt[], cost: Float32Array, w: number, h: number, ref: Reference,
  opts: { weights?: Weights; trials?: DamageTrial[]; budget?: number; saturating?: boolean } = {}): Score {
  const W = opts.weights ?? DEFAULT_WEIGHTS, n = terminals.length;
  if (n < 2) throw new Error("Scoring needs at least two terminals");
  if (W.C < 0 || W.E < 0 || W.R < 0 || W.K < 0) throw new Error("Weights must be non-negative");
  const wsum = W.C + W.E + W.R + W.K; if (!(wsum > 0)) throw new Error("At least one weight must be above zero");
  // dedupe edges with identical geometry so overlapping duplicates are paid once
  const seen = new Set<string>(), ec = net.edges.map(e => {
    const key = [e.a, e.b].sort().join("-") + ":" + e.pts.map(p => `${p.x.toFixed(2)},${p.y.toFixed(2)}`).join(";");
    const rev = [e.a, e.b].sort().join("-") + ":" + [...e.pts].reverse().map(p => `${p.x.toFixed(2)},${p.y.toFixed(2)}`).join(";");
    const c = polyCost(e.pts, cost, w, h);
    if (seen.has(key) || seen.has(rev)) return { c, dup: true };
    seen.add(key); return { c, dup: false };
  });
  const costs = ec.map(e => e.c), invalidEdges = costs.filter(c => !isFinite(c)).length;
  const L = ec.reduce((s, e) => s + (e.dup || !isFinite(e.c) ? 0 : e.c), 0);
  const tNode = terminals.map((_, t) => net.nodes.findIndex(nd => nd.terminal === t));
  const P = (n * (n - 1)) / 2;
  const pairDist = (removed?: Uint8Array) => {
    const res: number[][] = [];
    for (let i = 0; i < n; i++) {
      if (tNode[i] < 0) { res.push(new Array(n).fill(Infinity)); continue; }
      const d = graphDijkstra(net, costs, tNode[i], removed);
      res.push(tNode.map(k => (k < 0 ? Infinity : d[k])));
    }
    return res;
  };
  const dist = pairDist();
  let reach = 0, eff = 0; const pairs: Score["pairs"] = [];
  for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) {
    const d = dist[i][j], b = ref.b[i][j];
    pairs.push({ i, j, d, b });
    if (isFinite(d)) { reach++; if (b > 0 && isFinite(b)) eff += Math.min(1, b / d); }
  }
  const K = (100 * reach) / P, E = (100 * eff) / P;
  const C = L > 0 ? (opts.saturating ? 100 * Math.min(1, ref.Lref / L) : (100 * ref.Lref) / (ref.Lref + L)) * (K / 100) : 0;
  let R = K;
  const trials = opts.trials ?? [];
  if (trials.length) {
    let acc = 0;
    for (const t of trials) {
      const d2 = pairDist(edgesHit(net, t)); let r = 0;
      for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) if (isFinite(d2[i][j])) r++;
      acc += r / P;
    }
    R = (100 * acc) / trials.length;
  }
  const S = (W.C * C + W.E * E + W.R * R + W.K * K) / wsum;
  return {
    P, reachable: reach, E, K, C, R, S, L, Lref: ref.Lref, Lmst: ref.Lmst, invalidEdges,
    overBudget: opts.budget !== undefined && L > opts.budget, completed: reach === P && invalidEdges === 0 && !(opts.budget !== undefined && L > opts.budget),
    pairs, trials: trials.length,
    formula: `S = (${W.C}·C + ${W.E}·E + ${W.R}·R + ${W.K}·K) / ${wsum}; C = ${opts.saturating ? "100·min(1, Lref/L)" : "100·Lref/(Lref+L)"}·K/100`,
  };
}

/** Ranking: completed runs first; within a group higher S wins; |ΔS| ≤ 0.01 is a tie. */
export function compare(a: Score, b: Score): "a" | "b" | "tie" {
  if (a.completed !== b.completed) return a.completed ? "a" : "b";
  if (Math.abs(a.S - b.S) <= 0.01) return "tie";
  return a.S > b.S ? "a" : "b";
}

// ---------------- extraction: occupancy -> mask -> skeleton -> graph ----------------
export interface ExtractOpts { threshold: number; snap: number; spur: number; minArea: number; low?: number }
export const DEFAULT_EXTRACT: ExtractOpts = { threshold: 0.12, low: 0.04, snap: 8, spur: 6, minArea: 12 };

export function extract(occ: Float32Array, cost: Float32Array, w: number, h: number, terminals: Pt[], o: ExtractOpts = DEFAULT_EXTRACT) {
  const N = w * h, pass = (i: number) => isFinite(cost[i]);
  // 3x3 box blur of occupancy, restricted to passable cells so it never bleeds across walls
  const blur = new Float32Array(N);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = y * w + x; if (!pass(i)) continue;
    let s = 0, c = 0;
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) { const xx = x + dx, yy = y + dy; if (xx < 0 || yy < 0 || xx >= w || yy >= h) continue; const j = yy * w + xx; if (pass(j)) { s += occ[j]; c++; } }
    blur[i] = s / c;
  }
  // hysteresis: faint biomass (> low) counts only where it is attached to strong biomass (> threshold),
  // so thin live veins stay connected while isolated faint haze does not form links
  let mask = new Uint8Array(N); const low = o.low ?? o.threshold / 3, seen = new Uint8Array(N), q: number[] = [];
  for (let s0 = 0; s0 < N; s0++) {
    if (seen[s0] || !pass(s0) || blur[s0] <= o.threshold) continue;
    seen[s0] = 1; q.push(s0);
    while (q.length) { const u = q.pop()!; mask[u] = 1; const x = u % w, y = (u / w) | 0;
      for (const v of [x > 0 ? u - 1 : -1, x < w - 1 ? u + 1 : -1, y > 0 ? u - w : -1, y < h - 1 ? u + w : -1]) if (v >= 0 && !seen[v] && pass(v) && blur[v] > low) { seen[v] = 1; q.push(v); } }
  }
  const morph = (m: Uint8Array, dilate: boolean) => {
    const r = new Uint8Array(N);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const i = y * w + x; if (!pass(i)) continue;
      let any = false, all = true;
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) { if (dx && dy) continue; const xx = x + dx, yy = y + dy; const v = xx >= 0 && yy >= 0 && xx < w && yy < h ? m[yy * w + xx] : 0; any ||= !!v; all &&= !!v; }
      r[i] = dilate ? +any : +all;
    }
    return r;
  };
  mask = morph(morph(mask, true), false);      // close small gaps (never into blocked cells)
  // drop specks smaller than minArea
  const lab = new Int32Array(N).fill(-1), stack: number[] = [];
  for (let s = 0; s < N; s++) {
    if (!mask[s] || lab[s] >= 0) continue;
    const comp: number[] = []; stack.push(s); lab[s] = s;
    while (stack.length) { const u = stack.pop()!; comp.push(u); const x = u % w, y = (u / w) | 0; for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) { const xx = x + dx, yy = y + dy; if (xx < 0 || yy < 0 || xx >= w || yy >= h) continue; const v = yy * w + xx; if (mask[v] && lab[v] < 0) { lab[v] = s; stack.push(v); } } }
    if (comp.length < o.minArea) for (const u of comp) mask[u] = 0;
  }
  const skel = thin(mask, w, h);
  const net = trace(skel, cost, w, h, terminals, o);
  return { net, mask, skeleton: skel, blur };
}

/** Zhang–Suen thinning. */
export function thin(src: Uint8Array, w: number, h: number) {
  const m = src.slice(); let changed = true;
  const P = (x: number, y: number) => (x < 0 || y < 0 || x >= w || y >= h ? 0 : m[y * w + x]);
  while (changed) {
    changed = false;
    for (const pass of [0, 1]) {
      const del: number[] = [];
      for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
        if (!m[y * w + x]) continue;
        const p = [P(x, y - 1), P(x + 1, y - 1), P(x + 1, y), P(x + 1, y + 1), P(x, y + 1), P(x - 1, y + 1), P(x - 1, y), P(x - 1, y - 1)];
        const B = p.reduce((s, v) => s + v, 0); if (B < 2 || B > 6) continue;
        let A = 0; for (let k = 0; k < 8; k++) if (!p[k] && p[(k + 1) % 8]) A++;
        if (A !== 1) continue;
        if (pass === 0 ? p[0] * p[2] * p[4] === 0 && p[2] * p[4] * p[6] === 0 : p[0] * p[2] * p[6] === 0 && p[0] * p[4] * p[6] === 0) del.push(y * w + x);
      }
      for (const i of del) m[i] = 0;
      if (del.length) changed = true;
    }
  }
  return m;
}

function lineClear(a: Pt, b: Pt, cost: Float32Array, w: number) {
  const n = Math.max(1, Math.ceil(Math.hypot(b.x - a.x, b.y - a.y) * 2));
  for (let j = 0; j <= n; j++) if (!isFinite(cost[Math.floor(a.y + ((b.y - a.y) * j) / n) * w + Math.floor(a.x + ((b.x - a.x) * j) / n)])) return false;
  return true;
}

/** Skeleton pixels -> nodes (junctions, endpoints, terminal attachments) and edges (pixel chains). */
export function trace(sk: Uint8Array, cost: Float32Array, w: number, h: number, terminals: Pt[], o: ExtractOpts): Net {
  const N = w * h;
  const nbrs = (u: number) => {
    const x = u % w, y = (u / w) | 0, r: number[] = [];
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
      if (!dx && !dy) continue; const xx = x + dx, yy = y + dy; if (xx < 0 || yy < 0 || xx >= w || yy >= h) continue;
      const v = yy * w + xx; if (!sk[v]) continue;
      if (dx && dy && !isFinite(cost[y * w + xx]) && !isFinite(cost[yy * w + x])) continue;   // no corner cutting through walls
      r.push(v);
    }
    return r;
  };
  // terminal attachments: nearest skeleton pixel within `snap` with a clear straight line
  const attach: number[] = terminals.map(t => {
    let best = -1, bd = Infinity;
    for (let y = Math.max(0, Math.floor(t.y - o.snap)); y <= Math.min(h - 1, Math.ceil(t.y + o.snap)); y++)
      for (let x = Math.max(0, Math.floor(t.x - o.snap)); x <= Math.min(w - 1, Math.ceil(t.x + o.snap)); x++) {
        const i = y * w + x, d = Math.hypot(x + 0.5 - t.x, y + 0.5 - t.y);
        if (sk[i] && d <= o.snap && d < bd && lineClear(t, { x: x + 0.5, y: y + 0.5 }, cost, w)) { bd = d; best = i; }
      }
    return best;
  });
  // nodes: every skeleton pixel whose 8-neighbour degree is not 2, plus attachments. Chains of degree-2 pixels
  // become edges. Every skeleton adjacency ends up inside a node cluster, as a direct link, or on a chain,
  // so the graph is connected exactly where the skeleton is (no heuristics that can drop a branch).
  const isNode = new Uint8Array(N), deg = new Uint8Array(N);
  for (let i = 0; i < N; i++) if (sk[i]) { deg[i] = nbrs(i).length; if (deg[i] !== 2) isNode[i] = 1; }
  for (const a of attach) if (a >= 0) isNode[a] = 1;
  const nodeOf = new Int32Array(N).fill(-1), nodes: GNode[] = [];
  const P = (u: number): Pt => ({ x: (u % w) + 0.5, y: ((u / w) | 0) + 0.5 });
  const cluster = (i: number) => {
    const id = nodes.length, st = [i], px: number[] = []; nodeOf[i] = id;
    while (st.length) { const u = st.pop()!; px.push(u); for (const v of nbrs(u)) if (isNode[v] && nodeOf[v] < 0) { nodeOf[v] = id; st.push(v); } }
    nodes.push({ x: px.reduce((s, u) => s + (u % w), 0) / px.length + 0.5, y: px.reduce((s, u) => s + ((u / w) | 0), 0) / px.length + 0.5 });
  };
  for (let i = 0; i < N; i++) if (isNode[i] && nodeOf[i] < 0) cluster(i);
  const edges: GEdge[] = [], step = new Set<number>(), key = (u: number, v: number) => u * N + v, links = new Set<string>();
  const walk = (s0: number, first: number) => {
    if (step.has(key(s0, first))) return;
    step.add(key(s0, first));
    const chain = [s0, first]; let prev = s0, cur = first;
    while (nodeOf[cur] < 0) {
      const nx = nbrs(cur).find(v => v !== prev && !step.has(key(cur, v)));
      if (nx === undefined) break;
      step.add(key(cur, nx)); prev = cur; cur = nx; chain.push(cur);
    }
    step.add(key(cur, prev));   // the same chain seen from its other end
    if (nodeOf[cur] < 0) { isNode[cur] = 1; cluster(cur); }
    const a = nodeOf[s0], b = nodeOf[cur];
    if (a !== b || chain.length > 3) edges.push({ a, b, pts: simplify(chain.map(P)) });
  };
  for (let s0 = 0; s0 < N; s0++) {
    if (nodeOf[s0] < 0) continue;
    for (const v of nbrs(s0)) {
      if (nodeOf[v] === nodeOf[s0]) continue;
      if (nodeOf[v] >= 0) {                  // two node clusters touching directly
        const a = nodeOf[s0], b = nodeOf[v], k = a < b ? `${a}-${b}` : `${b}-${a}`;
        if (!links.has(k)) { links.add(k); edges.push({ a, b, pts: [P(s0), P(v)] }); }
      } else walk(s0, v);
    }
  }
  // pure loops of degree-2 pixels with no node: open them at one pixel
  for (let s0 = 0; s0 < N; s0++) if (sk[s0] && nodeOf[s0] < 0) {
    let fresh = true; for (const v of nbrs(s0)) if (step.has(key(v, s0)) || step.has(key(s0, v))) fresh = false;
    if (!fresh) continue;
    isNode[s0] = 1; cluster(s0); for (const v of nbrs(s0)) if (nodeOf[v] < 0) walk(s0, v);
  }
  // terminal nodes joined by a straight link to their attachment
  terminals.forEach((t, k) => {
    const id = nodes.length; nodes.push({ x: t.x, y: t.y, terminal: k });
    const a = attach[k]; if (a >= 0) edges.push({ a: id, b: nodeOf[a], pts: [{ x: t.x, y: t.y }, P(a)] });
  });
  return prune(nodes, edges, o.spur);
}

function simplify(pts: Pt[]) {   // keep every 3rd point (and the ends): enough for cost integration and drawing
  if (pts.length <= 3) return pts;
  return pts.filter((_, i) => i === 0 || i === pts.length - 1 || i % 3 === 0);
}

/** Removes short dead-end spurs that do not lead to a terminal, repeatedly. */
function prune(nodes: GNode[], edges: GEdge[], spur: number): Net {
  const len = (e: GEdge) => e.pts.reduce((s, p, i) => (i ? s + Math.hypot(p.x - e.pts[i - 1].x, p.y - e.pts[i - 1].y) : 0), 0);
  // rule: one pass; drop an edge shorter than `spur` whose free end is a degree-1 node not linked to a terminal
  const keepNode = new Set(nodes.map((n, i) => (n.terminal !== undefined ? i : -1)).filter(i => i >= 0));
  for (const e of edges) { if (keepNode.has(e.a)) keepNode.add(e.b); if (keepNode.has(e.b)) keepNode.add(e.a); }
  const deg = new Array(nodes.length).fill(0); for (const e of edges) { deg[e.a]++; deg[e.b]++; }
  const live = edges.filter(e => !(e.a !== e.b && len(e) < spur && ((deg[e.a] === 1 && !keepNode.has(e.a)) || (deg[e.b] === 1 && !keepNode.has(e.b)))));
  return { nodes, edges: live };
}

/** Rough junction / endpoint / segment counts for display. */
export function netStats(net: Net) {
  const deg = new Array(net.nodes.length).fill(0); for (const e of net.edges) { deg[e.a]++; deg[e.b]++; }
  return { segments: net.edges.length, junctions: deg.filter(d => d >= 3).length, endpoints: deg.filter((d, i) => d === 1 && net.nodes[i].terminal === undefined).length };
}

/** Food (terminal) indices joined to the spore: everything in a network component that has a node within `radius` of `from`. */
export function homeTerminals(net: Net, from: Pt, radius: number): number[] {
  const adj = net.nodes.map(() => [] as number[]); for (const e of net.edges) { adj[e.a].push(e.b); adj[e.b].push(e.a); }
  const st = net.nodes.flatMap((n, i) => (Math.hypot(n.x - from.x, n.y - from.y) <= radius ? [i] : [])), seen = new Set(st), out: number[] = [];
  while (st.length) { const u = st.pop()!; const t = net.nodes[u].terminal; if (t !== undefined) out.push(t); for (const v of adj[u]) if (!seen.has(v)) { seen.add(v); st.push(v); } }
  return out;
}
