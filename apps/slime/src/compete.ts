// Competition: a person designs a network; the slime grows one on the same map; both are scored identically.
import { S, call, send, loadMap, setRunning, markDirty, buildPanel, currentFrame, builtMap } from "./main.ts";
import { PRESETS, raceSpore, type MapData } from "./maps/maps.ts";
import { costRaster, reference, score, compare, damageTrials, edgesHit, polyCost, netStats, homeTerminals, DEFAULT_WEIGHTS, WEIGHT_PRESETS,
  type Net, type Pt, type Score, type Weights, type Reference, type DamageTrial } from "./graph/network.ts";
import { DEFAULT_PARAMS } from "./sim/engine.ts";
import { h, slider, section, chips, toast } from "./ui.ts";
import { download } from "./media.ts";
import { ROLE } from "./render/look.ts";

type Phase = "setup" | "race" | "results" | "damage";
type Tool = "draw" | "junction" | "erase";
type Owner = "you" | "slime" | "spore" | null;
/** Claim race (rules v3). Both grow from the slime's spore. Per round: the person lays up to TURN_LENGTH of line (terrain-weighted, like
 *  scoring) within HUMAN_TURN_S; the slime grows SLIME_TURN_TICKS ticks. A food belongs to whoever first joins it to the spore.
 *  Turn sizes were calibrated against a greedy nearest-food player (Tokyo, Sample city, Terrain, Open dish; seeds 1–2):
 *  slime 4 wins, player 2, ties 2 of 8 (tests/bench/slime-race-calibrate.ts). A person who plans junctions should do better. */
export const HUMAN_TURN_S = 45, SLIME_TURN_TICKS = 200, TURN_LENGTH = 100, SLIME_RATE = 120, MAX_ROUNDS = 30;
const SEED = 1;
const BUILT = "Your Build map";

export class Competition {
  phase: Phase = "setup";
  mapName = "Open dish";
  budgetMode: "unlimited" | "fixed" = "unlimited"; budgetFactor = 1.5;
  weights: Weights = { ...DEFAULT_WEIGHTS }; weightPreset = "Balanced";
  damageRadius = 12; damageSeed = 2026; trials = 24;
  tool: Tool = "draw";
  human: Net = { nodes: [], edges: [] };
  private undoS: string[] = []; private redoS: string[] = [];
  private drawing: number | null = null; private hover: Pt | null = null;
  map: MapData | null = null; terminals: Pt[] = []; cost: Float32Array | null = null; ref: Reference | null = null;
  slimeNet: Net | null = null; slimeScore: Score | null = null; humanScore: Score | null = null;
  round = 1; turn: "human" | "slime" = "human"; turnEnds = 0; turnTick = 0;
  /** Who joined each food to the spore first ("spore": under the spore at the start, nobody's). */
  owner: Owner[] = []; home = 0; spent = 0;
  humanDone: number | null = null; slimeDone: number | null = null; log: string[] = []; status = "";
  showRef = false; showSlime = true; damage: DamageTrial | null = null; recovery: { human: Score; slime: Score; ticks: number; before: { human: Score; slime: Score } } | null = null;
  private timer = 0; private el: HTMLElement | null = null; private busy = false;

  get budget() { return this.budgetMode === "fixed" && this.ref ? this.ref.Lref * this.budgetFactor : undefined; }
  private maps() { const b = builtMap(); return { ...(b && b.food.length >= 2 && b.colonies.length ? { [BUILT]: () => structuredClone(b) } : {}), ...Object.fromEntries(Object.entries(PRESETS).filter(([n, f]) => n !== "Maze" && f().food.length >= 2)) } as Record<string, () => MapData>; }

  // ---------- lifecycle ----------
  /** Leaving mid-race abandons it: turn timers do not run in the background. */
  leave() { clearInterval(this.timer); setRunning(false); if (this.phase === "race" || this.phase === "damage") this.phase = "setup"; }
  reset() { clearInterval(this.timer); setRunning(false); this.phase = "setup"; this.human = { nodes: [], edges: [] }; this.slimeNet = null; this.slimeScore = this.humanScore = null; this.recovery = null; this.damage = null; S.params = {}; send("params", { params: DEFAULT_PARAMS }); buildPanel(); markDirty(); }

  start() {
    const make = this.maps()[this.mapName] ?? PRESETS["Open dish"], m = make(), terms = m.food.map(f => ({ x: f.x, y: f.y }));
    if (terms.length < 2) return toast("A competition needs at least two food sources");
    if (!m.colonies.length) return toast("This map has no spore for the slime. Place one in Build.");
    m.colonies = [raceSpore(m)];
    const cost = costRaster(m.env, true), ref = reference(terms, cost, m.w, m.h);
    if (ref.unreachable.length) return toast(`Rejected: ${ref.unreachable.length} terminal pairs cannot be connected on this map. Choose another map.`, 6000);
    const sp = m.colonies[0];
    Object.assign(this, { map: m, terminals: terms, cost, ref, human: { nodes: [...terms.map((t, i) => ({ ...t, terminal: i })), { x: sp.x, y: sp.y }], edges: [] }, home: terms.length, slimeNet: null, slimeScore: null, humanScore: null, recovery: null, damage: null,
      round: 1, humanDone: null, slimeDone: null, log: [], owner: m.food.map(f => (Math.hypot(f.x - sp.x, f.y - sp.y) <= sp.r + f.r ? "spore" : null)) });
    this.undoS = []; this.redoS = [];
    S.params = {}; setRunning(false); loadMap(m, SEED); send("params", { params: DEFAULT_PARAMS });   // locked, identical settings for every competition
    this.phase = "race"; this.tool = "draw";
    this.humanTurn();
  }

  // ---------- turns ----------
  private humanTurn() {
    if (this.humanDone !== null) return this.slimeTurn();
    clearInterval(this.timer); setRunning(false);
    this.turn = "human"; this.turnEnds = performance.now() + HUMAN_TURN_S * 1000; this.spent = 0; this.undoS = []; this.redoS = []; this.drawing = null;
    this.timer = window.setInterval(() => {
      const left = (this.turnEnds - performance.now()) / 1000;
      this.status = `Round ${this.round} · your turn · ${Math.max(0, Math.ceil(left))} s left · ${Math.max(0, TURN_LENGTH - this.spent).toFixed(0)} of ${TURN_LENGTH} line left`; this.updatePanel();
      if (left <= 0) { this.log.push(`Round ${this.round}: you ran out of time.`); this.slimeTurn(); }
    }, 250);
    buildPanel(); markDirty();
  }
  /** Ends the person's turn early (pass), or when their drawing made a new connection. */
  endTurn() { if (this.phase === "race" && this.turn === "human") { this.drawing = null; this.slimeTurn(); } }
  private slimeTurn() {
    clearInterval(this.timer);
    if (this.slimeDone !== null) return this.endRound();
    this.turn = "slime"; this.turnTick = currentFrame()?.tick ?? 0;
    S.rate = SLIME_RATE; setRunning(true);
    this.status = `Round ${this.round} · the slime is growing…`;
    this.timer = window.setInterval(() => this.checkSlime(), 300);   // claims are checked during the turn, so a food is the slime's from the moment it joins
    buildPanel(); markDirty();
  }
  private async checkSlime() {
    if (this.busy) return; this.busy = true;
    try {
      const r = await call("evaluate", { opts: this.scoreOpts() });
      if (this.phase !== "race" || this.turn !== "slime") return;
      this.slimeNet = r.net; this.slimeScore = r.score;
      const ticks = (currentFrame()?.tick ?? 0) - this.turnTick, sp = this.map!.colonies[0];
      const got = this.claim(homeTerminals(r.net, sp, sp.r + 4), "slime");
      if (got.length) this.log.push(`Round ${this.round}: the slime claimed food ${got.map(k => k + 1).join(", ")}.`);
      this.status = `Round ${this.round} · slime's turn · ${Math.min(ticks, SLIME_TURN_TICKS)} / ${SLIME_TURN_TICKS} ticks · ${this.count("slime")} foods`; this.updatePanel();
      if (ticks < SLIME_TURN_TICKS && this.open()) return;
      clearInterval(this.timer); setRunning(false);
      this.endRound();
    } catch (e) { this.status = (e as Error).message; } finally { this.busy = false; }
  }
  /** Gives unclaimed foods in `ks` to `who`; returns the newly claimed ones. */
  private claim(ks: number[], who: "you" | "slime") { const got = ks.filter(k => this.owner[k] === null); for (const k of got) this.owner[k] = who; return got; }
  count(who: Owner) { return this.owner.filter(o => o === who).length; }
  private open() { return this.owner.some(o => o === null); }
  /** The race ends when every food is claimed (or after MAX_ROUNDS); both always get the same number of turns. */
  private endRound() {
    if (!this.open() || this.round >= MAX_ROUNDS) { this.humanDone = this.count("you"); this.slimeDone = this.count("slime"); return void this.finish(); }
    this.round++; this.humanTurn();
  }
  private scoreOpts() { return { weights: this.weights, trials: this.trialList(), budget: this.budget }; }
  private trialList() { return this.ref ? damageTrials(this.ref, this.map!.w, this.trials, 6, this.damageSeed) : []; }
  scoreHuman() {
    if (!this.cost || !this.ref) return null;
    return (this.humanScore = score(this.human, this.terminals, this.cost, this.map!.w, this.map!.h, this.ref, this.scoreOpts()));
  }
  async finish() {
    clearInterval(this.timer); setRunning(false);
    if (!this.slimeScore) { const r = await call("evaluate", { opts: this.scoreOpts() }); this.slimeNet = r.net; this.slimeScore = r.score; }   // otherwise keep the snapshot that ended the slime's last turn, so the table matches the race log
    this.scoreHuman();
    this.phase = "results"; this.status = ""; buildPanel(); markDirty();
  }

  /** Same seeded spatial damage for both: physically removes slime biomass, cuts human segments; then equal recovery time. */
  async damageChallenge() {
    if (!this.ref || !this.slimeScore || !this.humanScore) return;
    const [d] = damageTrials(this.ref, this.map!.w, 1, this.damageRadius, this.damageSeed + 1);
    this.damage = d;
    const hit = edgesHit(this.human, d);
    const before = { human: this.humanScore, slime: this.slimeScore };
    this.pushUndo(); this.human = { nodes: this.human.nodes, edges: this.human.edges.filter((_, i) => !hit[i]) };
    send("damage", { x: d.x, y: d.y, r: d.r });
    this.phase = "damage"; this.tool = "draw";
    const ticks = 1500, t0 = currentFrame()?.tick ?? 0;
    S.rate = SLIME_RATE; setRunning(true); buildPanel();
    clearInterval(this.timer);
    this.timer = window.setInterval(async () => {
      const t = (currentFrame()?.tick ?? 0) - t0;
      this.status = `Recovery: ${Math.min(t, ticks)} / ${ticks} ticks. Repair your network in the same time.`; this.updatePanel();
      if (t < ticks) return;
      clearInterval(this.timer); setRunning(false);
      const r = await call("evaluate", { opts: this.scoreOpts() });
      this.slimeNet = r.net;
      const hs = this.scoreHuman()!;
      this.recovery = { human: hs, slime: r.score, ticks, before };
      this.humanScore = before.human; this.slimeScore = before.slime;   // initial results stay separate
      this.phase = "results"; buildPanel(); markDirty();
    }, 500);
  }

  exportResults() {
    const out = {
      format: "jryreng-slime-competition", version: 3, created: new Date().toISOString(), map: this.mapName, mapNote: this.map?.note ?? null,
      rules: { race: "claim race: both grow from the slime's spore; a food belongs to whoever first joins it to the spore (claims are a game rule and stay; the slime's current network is scored separately below); most foods wins, network quality breaks a tie",
        turns: { humanSeconds: HUMAN_TURN_S, humanLineLength: TURN_LENGTH, lengthUnit: "terrain-weighted cells, as cost L", slimeTicks: SLIME_TURN_TICKS, slimeTicksPerSecond: SLIME_RATE, maxRounds: MAX_ROUNDS, order: "person first, then slime, every round" },
        slimeClaim: "foods in any extracted-network component with a node within spore radius + 4 cells of the spore centre, checked every 300 ms of its turn",
        budget: this.budgetMode === "fixed" ? { factorOfBenchmark: this.budgetFactor, value: this.budget } : "unlimited", weights: this.weights, params: DEFAULT_PARAMS, seed: SEED,
        resilienceTrials: { count: this.trials, radius: 6, seed: this.damageSeed, centres: "sampled along benchmark route cells" }, tieTolerance: 0.01 },
      benchmark: { Lmst_metricClosure: this.ref?.Lmst, Lref_mstPathUnion_steinerApprox: this.ref?.Lref, note: "Benchmarks are approximations, not optima. They never guide the slime." },
      race: { rounds: this.round, owner: this.owner, foods: { you: this.count("you"), slime: this.count("slime") }, log: this.log },
      human: { score: this.humanScore, network: this.human }, slime: { score: this.slimeScore, network: this.slimeNet },
      verdict: this.verdict(), damage: this.damage, recovery: this.recovery,
    };
    download(new Blob([JSON.stringify(out, null, 1)], { type: "application/json" }), "slime-competition.json");
  }
  /** Most claimed foods wins; an equal count is decided by network quality. */
  verdict() {
    if (!this.humanScore || !this.slimeScore) return null;
    const h = this.count("you"), s = this.count("slime");
    if (h !== s) return `${h > s ? "You win" : "The slime wins"} ${Math.max(h, s)}–${Math.min(h, s)} on claimed food`;
    const c = compare(this.humanScore, this.slimeScore);
    return c === "tie" ? `${h}–${s}: tie` : c === "a" ? `${h}–${s}: you win on network quality` : `${h}–${s}: the slime wins on network quality`;
  }

  // ---------- human editor ----------
  // undo covers the line spent this turn too (undo is cleared at the start of each turn)
  private snap() { return JSON.stringify({ human: this.human, spent: this.spent }); }
  private load(s: string) { const o = JSON.parse(s); this.human = o.human; this.spent = o.spent; }
  private pushUndo() { this.undoS.push(this.snap()); if (this.undoS.length > 100) this.undoS.shift(); this.redoS = []; }
  undo() { const s = this.undoS.pop(); if (!s) return; this.redoS.push(this.snap()); this.load(s); this.drawing = null; this.changed(); }
  redo() { const s = this.redoS.pop(); if (!s) return; this.undoS.push(this.snap()); this.load(s); this.changed(); }
  /** Your valid lines only (not through walls). */
  private validNet(): Net { return { nodes: this.human.nodes, edges: this.human.edges.filter(e => isFinite(polyCost(e.pts, this.cost!, this.map!.w, this.map!.h))) }; }
  /** Nodes joined to the spore by your valid lines. */
  private connected() { const net = this.validNet(), adj = net.nodes.map(() => [] as number[]); for (const e of net.edges) { adj[e.a].push(e.b); adj[e.b].push(e.a); }
    const seen = new Set([this.home]), st = [this.home]; while (st.length) { const u = st.pop()!; for (const v of adj[u]) if (!seen.has(v)) { seen.add(v); st.push(v); } } return seen; }
  private changed() {
    this.scoreHuman(); this.updatePanel(); markDirty();
    if (this.phase !== "race" || this.turn !== "human") return;
    const sp = this.map!.colonies[0], got = this.claim(homeTerminals(this.validNet(), sp, 0.5), "you");
    if (got.length) this.log.push(`Round ${this.round}: you claimed food ${got.map(k => k + 1).join(", ")}.`);
    if (!this.open() || this.spent >= TURN_LENGTH - 0.5) this.endTurn();
  }
  private editable() { return (this.phase === "race" && this.turn === "human") || this.phase === "damage"; }
  private snapRadius() { const f = currentFrame(); return f ? Math.max(3, 9 / Math.max(0.5, S.view.zoom)) : 6; }
  private nearestNode(p: Pt) { let best = -1, bd = this.snapRadius(); this.human.nodes.forEach((n, i) => { const d = Math.hypot(n.x - p.x, n.y - p.y); if (d < bd) { bd = d; best = i; } }); return best; }
  private nearestEdge(p: Pt) {
    let best = -1, bd = this.snapRadius() * 0.7, at: Pt = p;
    this.human.edges.forEach((e, i) => { const a = e.pts[0], b = e.pts[e.pts.length - 1], dx = b.x - a.x, dy = b.y - a.y, L = dx * dx + dy * dy || 1;
      const t = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / L)), q = { x: a.x + dx * t, y: a.y + dy * t }, d = Math.hypot(q.x - p.x, q.y - p.y);
      if (d < bd) { bd = d; best = i; at = q; } });
    return { i: best, at };
  }
  private addNode(p: Pt) { this.human.nodes.push({ x: p.x, y: p.y }); return this.human.nodes.length - 1; }
  /** Lays a line from a to b. In the race a line must grow out of your spore network and costs line length;
   *  a line longer than what is left this turn stops where the length runs out. Returns the node the line ended at. */
  private link(a: number, b: number) {
    if (a === b) return b;
    const A = this.human.nodes[a]; let B = this.human.nodes[b];
    if (this.human.edges.some(e => (e.a === a && e.b === b) || (e.a === b && e.b === a))) return b;
    if (this.phase === "race") {
      const c = this.connected(); if (!c.has(a) && !c.has(b)) { toast("Grow from your network: start at the spore or at a line you have laid"); return a; }
      if (!c.has(a)) { [a, b] = [b, a]; B = this.human.nodes[b]; }
      const Af = this.human.nodes[a], len = polyCost([Af, B], this.cost!, this.map!.w, this.map!.h), left = TURN_LENGTH - this.spent;
      if (!isFinite(len)) { toast("That line goes through a wall"); return a; }
      if (len > left + 1e-6) {   // stop the line where this turn's length runs out
        const t = left / len; b = this.addNode({ x: Af.x + (B.x - Af.x) * t, y: Af.y + (B.y - Af.y) * t }); B = this.human.nodes[b];
        this.spent = TURN_LENGTH;
      } else this.spent += len;
      this.human.edges.push({ a, b, pts: [{ x: Af.x, y: Af.y }, { x: B.x, y: B.y }] });
      return b;
    }
    this.human.edges.push({ a, b, pts: [{ x: A.x, y: A.y }, { x: B.x, y: B.y }] });
    return b;
  }
  pointer(kind: "down" | "move" | "up" | "hover", gx: number, gy: number, e: PointerEvent): boolean {
    const p = { x: gx, y: gy };
    if (kind === "hover" || kind === "move") { this.hover = p; markDirty(); }
    if (!this.editable()) return false;
    if (kind === "down") {
      if (this.tool === "draw") {
        let n = this.nearestNode(p);
        this.pushUndo();
        if (n < 0) n = this.addNode(p);
        if (this.drawing !== null && this.drawing !== n) n = this.link(this.drawing, n);
        if (this.drawing === n || e.detail >= 2) this.drawing = null; else this.drawing = n;
        this.changed();
      } else if (this.tool === "junction") {
        const { i, at } = this.nearestEdge(p); if (i < 0) return true;
        this.pushUndo(); const ed = this.human.edges[i], n = this.addNode(at);   // splitting a line is free: it only adds a branch point
        this.human.edges.splice(i, 1, { a: ed.a, b: n, pts: [ed.pts[0], at] }, { a: n, b: ed.b, pts: [at, ed.pts[ed.pts.length - 1]] }); this.changed();
      } else if (this.tool === "erase") {
        const n = this.nearestNode(p);
        this.pushUndo();
        if (n >= 0 && this.human.nodes[n].terminal === undefined && n !== this.home) this.removeNode(n);
        else { const { i } = this.nearestEdge(p); if (i >= 0) this.human.edges.splice(i, 1); else this.undoS.pop(); }
        this.changed();
      }
      return true;
    }
    return kind === "move" && this.drawing !== null;   // while laying a line, dragging does not pan
  }
  private removeNode(n: number) {
    if (this.home > n) this.home--;
    this.human.edges = this.human.edges.filter(e => e.a !== n && e.b !== n).map(e => ({ ...e, a: e.a > n ? e.a - 1 : e.a, b: e.b > n ? e.b - 1 : e.b }));
    this.human.nodes.splice(n, 1); if (this.drawing === n) this.drawing = null;
  }
  key(e: KeyboardEvent) {
    if (!this.editable()) return false;
    if (e.key === "Enter" || e.key === "Escape") { this.drawing = null; markDirty(); return true; }
    const t = ({ d: "draw", j: "junction", e: "erase" } as Record<string, Tool>)[e.key];
    if (t) { this.tool = t; this.updatePanel(); return true; }
    return false;
  }

  // ---------- drawing ----------
  draw(ctx: CanvasRenderingContext2D, toScreen: (x: number, y: number) => readonly [number, number, number], dpr: number, drawNet: (n: Net, c: string, w: number, d?: number[]) => void) {
    if (this.phase === "setup" || !this.map) return;
    if (this.showRef && this.ref && this.phase === "results") {
      ctx.fillStyle = "rgba(240,223,185,0.55)"; const [, , s] = toScreen(0, 0);
      for (const p of this.ref.refPixels) { const [x, y] = toScreen((p % this.map.w) + 0.25, Math.floor(p / this.map.w) + 0.25); ctx.fillRect(x, y, Math.max(1, s * 0.5), Math.max(1, s * 0.5)); }
    }
    if (this.slimeNet && this.showSlime && this.phase === "results") drawNet(this.slimeNet, "rgba(213,237,206,0.95)", 1.6);
    // human network: valid segments powder blue, segments through walls dashed rose
    const valid = { ...this.human, edges: this.human.edges.filter(e => isFinite(polyCost(e.pts, this.cost!, this.map!.w, this.map!.h))) };
    const bad = { ...this.human, edges: this.human.edges.filter(e => !isFinite(polyCost(e.pts, this.cost!, this.map!.w, this.map!.h))) };
    drawNet(valid, ROLE.human, 2.2); drawNet(bad, ROLE.hazard, 2.2, [5, 4]);
    if (this.phase === "race" || this.phase === "results") { const sp = this.map.colonies[0], [x, y, s] = toScreen(sp.x, sp.y);
      ctx.strokeStyle = ROLE.human; ctx.lineWidth = 2 * dpr; ctx.beginPath(); ctx.arc(x, y, Math.max(8 * dpr, sp.r * s * 0.6), 0, 7); ctx.stroke(); }
    for (const [i, n] of this.human.nodes.entries()) {
      if (i === this.home) continue;
      const [x, y] = toScreen(n.x, n.y);
      ctx.beginPath(); ctx.arc(x, y, (n.terminal !== undefined ? 6 : 3) * dpr, 0, 7);
      const o = n.terminal !== undefined ? this.owner[n.terminal] : null, ring = o === "you" ? ROLE.human : o === "slime" ? "#BCE3CD" : ROLE.food;
      ctx.fillStyle = n.terminal !== undefined ? (o === "you" ? "rgba(181,199,232,0.45)" : o === "slime" ? "rgba(188,227,205,0.45)" : "rgba(233,213,166,0.25)") : ROLE.human; ctx.fill();
      if (n.terminal !== undefined) { ctx.strokeStyle = ring; ctx.lineWidth = 1.5 * dpr; ctx.stroke(); ctx.fillStyle = ROLE.food; ctx.font = `${10 * dpr}px ui-monospace, monospace`; ctx.fillText(String(n.terminal + 1), x + 8 * dpr, y - 7 * dpr); }
    }
    if (this.drawing !== null && this.hover && this.editable()) {
      const a = this.human.nodes[this.drawing]; if (a) { const [x1, y1] = toScreen(a.x, a.y), [x2, y2] = toScreen(this.hover.x, this.hover.y);
        ctx.strokeStyle = "rgba(181,199,232,0.5)"; ctx.setLineDash([4 * dpr, 4 * dpr]); ctx.lineWidth = 1.5 * dpr; ctx.beginPath(); ctx.moveTo(x1, y1); ctx.lineTo(x2, y2); ctx.stroke(); ctx.setLineDash([]); }
    }
    if (this.damage) { const [x, y, s] = toScreen(this.damage.x, this.damage.y); ctx.strokeStyle = "rgba(232,186,203,0.9)"; ctx.setLineDash([3 * dpr, 3 * dpr]); ctx.beginPath(); ctx.arc(x, y, this.damage.r * s, 0, 7); ctx.stroke(); ctx.setLineDash([]); }
  }

  // ---------- panel ----------
  panel(el: HTMLElement) {
    this.el = el; el.replaceChildren();
    if (this.phase === "setup") return this.setupPanel(el);
    const hs = this.humanScore ?? this.scoreHuman();
    el.append(...section(this.map!.name, this.map!.note));
    if (this.phase === "race") el.append(h("p", { class: "verdict" }, this.turn === "human" ? `Round ${this.round}: your turn` : `Round ${this.round}: the slime's turn`));
    if (this.editable()) {
      el.append(...section(this.phase === "damage" ? "Repair" : "Your network", this.phase === "damage" ? "Reconnect your network in the same time the slime gets. D draw · J junction · E erase · Enter ends a line." : `Grow from the spore (the big blue ring): click your network, then where the line should go. You have ${TURN_LENGTH} of line per turn (difficult terrain costs more); a longer line stops where it runs out. A food is yours when your lines join it to the spore first. Lines that cross without a junction are not connected. D draw · J junction (branch from the middle of a line) · E erase · Enter ends a line.`),
        chips(["draw", "junction", "erase"] as Tool[], this.tool, v => { this.tool = v; this.drawing = null; }, v => ({ draw: "Draw", junction: "Junction", erase: "Erase" })[v]),
        h("div", { class: "btns" }, h("button", { class: "btn", type: "button", onclick: () => this.undo() }, "Undo"), h("button", { class: "btn", type: "button", onclick: () => this.redo() }, "Redo"),
          this.phase === "race" ? h("button", { class: "btn", type: "button", onclick: () => this.endTurn() }, "Pass turn") : null));
    }
    if (hs && this.phase !== "results") {
      const b = this.budget, pct = b ? Math.min(100, (hs.L / b) * 100) : 0;
      el.append(h("p", { class: "formula" }, this.formulaLine(hs)));
      if (b) el.append(h("div", { class: "meter" }, h("b", { class: hs.overBudget ? "over" : "", style: `width:${pct}%` })));
    }
    el.append(h("p", { class: "progress", id: "cmp-status", "aria-live": "polite" }, this.status));
    if (this.log.length) el.append(h("ol", { class: "log" }, ...this.log.slice(-6).map(l => h("li", {}, l))));
    if (this.phase === "results") this.resultsPanel(el);
  }
  private formulaLine(hs: Score) { return `food claimed: you ${this.count("you")} · slime ${this.count("slime")} · open ${this.count(null)} · your line this turn ${Math.max(0, TURN_LENGTH - this.spent).toFixed(0)} / ${TURN_LENGTH}${hs.invalidEdges ? ` · ${hs.invalidEdges} through walls` : ""}`; }
  private updatePanel() { const s = document.getElementById("cmp-status"); if (s) s.textContent = this.status; const f = this.el?.querySelector(".formula"); if (f && this.humanScore && this.phase !== "results") f.textContent = this.formulaLine(this.humanScore); }

  private setupPanel(el: HTMLElement) {
    const maps = this.maps(); if (!(this.mapName in maps)) this.mapName = Object.keys(maps)[0];
    const sel = h("select", { class: "full", "aria-label": "Competition map", onchange: () => (this.mapName = sel.value) }, ...Object.keys(maps).map(n => h("option", { value: n, selected: n === this.mapName }, n)));
    el.append(...section("Set up", `Choose a map. You and the slime both start from the slime's spore and take turns: you lay up to ${TURN_LENGTH} of line (${HUMAN_TURN_S} s), then the slime grows for ${SLIME_TURN_TICKS} ticks (sped up). A food belongs to whoever first joins it to the spore, and stays theirs. When every food is claimed (or after ${MAX_ROUNDS} rounds) the most food wins; equal counts go to the better network.`), sel,
      h("div", { class: "btns" }, h("button", { class: "btn primary", type: "button", onclick: () => { if (this.weights.C + this.weights.E + this.weights.R + this.weights.K <= 0) return toast("At least one weight must be above zero"); this.start(); } }, "Start the race")));
    const n = el.children.length;
    el.append(h("div", { class: "row" }, h("label", {}, "Budget"), chips(["unlimited", "fixed"] as const, this.budgetMode, v => { this.budgetMode = v; buildPanel(); }, v => (v === "fixed" ? "Fixed" : "Unlimited"))));
    if (this.budgetMode === "fixed") el.append(slider("Budget × benchmark length", this.budgetFactor, 1, 3, 0.05, v => (this.budgetFactor = v), v => `${v.toFixed(2)}×`));
    el.append(...section("Scoring weights", "Network quality S = weighted mean of Cost, Efficiency, Resilience and Connectivity. It decides the winner when the race is a tie."),
      chips(Object.keys(WEIGHT_PRESETS), this.weightPreset, v => { this.weightPreset = v; this.weights = { ...WEIGHT_PRESETS[v] }; buildPanel(); }),
      ...(["C", "E", "R", "K"] as const).map(k => slider({ C: "Cost", E: "Efficiency", R: "Resilience", K: "Connectivity" }[k], this.weights[k], 0, 100, 1, v => { this.weights[k] = v; }, v => `${v}`)),
      h("p", { class: "note" }, "Simulation settings are locked to the defaults during a competition. Ties: scores within 0.01 points."));
    const d = h("details", { class: "adv" }, h("summary", {}, "Advanced")); d.append(...[...el.children].slice(n)); el.append(d);
  }

  private resultsPanel(el: HTMLElement) {
    const a = this.humanScore!, b = this.slimeScore!;
    const row = (k: string, f: (s: Score) => string) => h("tr", {}, h("td", {}, k), h("td", { class: "h" }, f(a)), h("td", { class: "s" }, f(b)));
    el.append(h("p", { class: "verdict" }, this.verdict() ?? ""),
      h("p", { class: "note" }, `After ${this.round} round${this.round === 1 ? "" : "s"}: you claimed ${this.count("you")} food, the slime ${this.count("slime")}${this.count(null) ? `, ${this.count(null)} unclaimed` : ""}. The table scores each network as it is now.`),
      h("table", { class: "scores" }, h("tr", {}, h("th", {}, ""), h("th", { class: "h" }, "You"), h("th", { class: "s" }, "Slime")),
        row("Network quality S", s => s.S.toFixed(2)), row("Cost C", s => s.C.toFixed(1)), row("Efficiency E", s => s.E.toFixed(1)), row("Resilience R", s => s.R.toFixed(1)), row("Connectivity K", s => s.K.toFixed(1)),
        row("Length L (terrain-weighted)", s => s.L.toFixed(1)), row("Pairs connected", s => `${s.reachable}/${s.P}`)));
    const st = this.slimeNet ? netStats(this.slimeNet) : null;
    el.append(h("p", { class: "formula" }, `${a.formula}. E = 100·Σ min(1, b/d)/P · K = 100·reachable/P · R = mean reachable fraction over ${a.trials} seeded damage discs (radius 6, seed ${this.damageSeed}). Benchmarks: metric-closure MST ${this.ref!.Lmst.toFixed(1)}, MST path union (Steiner approximation) Lref ${this.ref!.Lref.toFixed(1)}; approximations, not optima.${st ? ` Slime graph: ${st.segments} segments, ${st.junctions} junctions.` : ""}`));
    el.append(h("div", { class: "btns" },
      h("button", { class: `btn${this.showSlime ? " on" : ""}`, type: "button", onclick: () => { this.showSlime = !this.showSlime; buildPanel(); markDirty(); } }, "Slime graph"),
      h("button", { class: `btn${this.showRef ? " on" : ""}`, type: "button", onclick: () => { this.showRef = !this.showRef; buildPanel(); markDirty(); } }, "Benchmark routes"),
      this.recovery ? null : h("button", { class: "btn", type: "button", onclick: () => this.damageChallenge() }, "Damage challenge"),
      h("button", { class: "btn", type: "button", onclick: () => this.exportResults() }, "Export results JSON"),
      h("button", { class: "btn primary", type: "button", onclick: () => this.reset() }, "New race")));
    if (this.recovery) {
      const r = this.recovery, c = compare(r.human, r.slime);
      el.append(...section("Damage and recovery", `A seeded disc (radius ${this.damage!.r}, centre ${this.damage!.x.toFixed(1)}, ${this.damage!.y.toFixed(1)}) hit both networks, then both had ${r.ticks} ticks. Scored separately from the race.`),
        h("table", { class: "scores" }, h("tr", {}, h("th", {}, ""), h("th", { class: "h" }, "You"), h("th", { class: "s" }, "Slime")),
          h("tr", {}, h("td", {}, "S before"), h("td", { class: "h" }, r.before.human.S.toFixed(2)), h("td", { class: "s" }, r.before.slime.S.toFixed(2))),
          h("tr", {}, h("td", {}, "S after recovery"), h("td", { class: "h" }, r.human.S.toFixed(2)), h("td", { class: "s" }, r.slime.S.toFixed(2))),
          h("tr", {}, h("td", {}, "K after recovery"), h("td", { class: "h" }, r.human.K.toFixed(0)), h("td", { class: "s" }, r.slime.K.toFixed(0)))),
        h("p", { class: "verdict" }, c === "tie" ? "Recovery: tie" : c === "a" ? "Recovery: you win" : "Recovery: the slime wins"));
    }
  }
}
