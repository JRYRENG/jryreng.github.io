// Competition: a person designs a network; the slime grows one on the same map; both are scored identically.
import { S, call, send, loadMap, setRunning, markDirty, buildPanel, currentFrame, builtMap } from "./main.ts";
import { PRESETS, type MapData } from "./maps/maps.ts";
import { costRaster, reference, score, compare, damageTrials, edgesHit, polyCost, netStats, DEFAULT_WEIGHTS, WEIGHT_PRESETS,
  type Net, type Pt, type Score, type Weights, type Reference, type DamageTrial } from "./graph/network.ts";
import { DEFAULT_PARAMS } from "./sim/engine.ts";
import { h, slider, section, chips, toast } from "./ui.ts";
import { download } from "./media.ts";
import { ROLE } from "./render/look.ts";

type Phase = "setup" | "race" | "results" | "damage";
type Tool = "draw" | "junction" | "move" | "erase";
/** Turn limits: a person gets this long to lay one connection; the slime gets this many ticks (sped up) to make one. */
export const HUMAN_TURN_S = 45, SLIME_TURN_TICKS = 800, SLIME_RATE = 120, MAX_ROUNDS = 15;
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
  private drawing: number | null = null; private drag: number | null = null; private hover: Pt | null = null;
  map: MapData | null = null; terminals: Pt[] = []; cost: Float32Array | null = null; ref: Reference | null = null;
  slimeNet: Net | null = null; slimeScore: Score | null = null; humanScore: Score | null = null;
  round = 1; turn: "human" | "slime" = "human"; turnEnds = 0; turnTick = 0; humanReach = 0; slimeReach = 0;
  /** The slime grows in parallel and can join several food sources at once, so a person may connect as many new pairs as the slime just did (at least one). */
  allowance = 1;
  humanDone: number | null = null; slimeDone: number | null = null; log: string[] = []; status = "";
  showRef = false; showSlime = true; damage: DamageTrial | null = null; recovery: { human: Score; slime: Score; ticks: number; before: { human: Score; slime: Score } } | null = null;
  private timer = 0; private el: HTMLElement | null = null; private busy = false;

  get budget() { return this.budgetMode === "fixed" && this.ref ? this.ref.Lref * this.budgetFactor : undefined; }
  private maps() { const b = builtMap(); return { ...(b && b.food.length >= 2 && b.colonies.length ? { [BUILT]: () => structuredClone(b) } : {}), ...Object.fromEntries(Object.entries(PRESETS).filter(([, f]) => f().food.length >= 2)) } as Record<string, () => MapData>; }

  // ---------- lifecycle ----------
  /** Leaving mid-race abandons it: turn timers do not run in the background. */
  leave() { clearInterval(this.timer); setRunning(false); if (this.phase === "race" || this.phase === "damage") this.phase = "setup"; }
  reset() { clearInterval(this.timer); setRunning(false); this.phase = "setup"; this.human = { nodes: [], edges: [] }; this.slimeNet = null; this.slimeScore = this.humanScore = null; this.recovery = null; this.damage = null; S.params = {}; send("params", { params: DEFAULT_PARAMS }); buildPanel(); markDirty(); }

  start() {
    const make = this.maps()[this.mapName] ?? PRESETS["Open dish"], m = make(), terms = m.food.map(f => ({ x: f.x, y: f.y }));
    if (terms.length < 2) return toast("A competition needs at least two food sources");
    if (!m.colonies.length) return toast("This map has no spore for the slime. Place one in Build.");
    const cost = costRaster(m.env, true), ref = reference(terms, cost, m.w, m.h);
    if (ref.unreachable.length) return toast(`Rejected: ${ref.unreachable.length} terminal pairs cannot be connected on this map. Choose another map.`, 6000);
    Object.assign(this, { map: m, terminals: terms, cost, ref, human: { nodes: terms.map((t, i) => ({ ...t, terminal: i })), edges: [] }, slimeNet: null, slimeScore: null, humanScore: null, recovery: null, damage: null,
      round: 1, humanDone: null, slimeDone: null, slimeReach: 0, allowance: 1, log: [] });
    this.undoS = []; this.redoS = [];
    S.params = {}; setRunning(false); loadMap(m, SEED); send("params", { params: DEFAULT_PARAMS });   // locked, identical settings for every competition
    this.phase = "race"; this.tool = "draw";
    this.humanTurn();
  }

  // ---------- turns ----------
  private humanTurn() {
    if (this.humanDone !== null) return this.slimeTurn();
    clearInterval(this.timer); setRunning(false);
    this.turn = "human"; this.turnEnds = performance.now() + HUMAN_TURN_S * 1000; this.humanReach = this.scoreHuman()?.reachable ?? 0;
    this.timer = window.setInterval(() => {
      const left = (this.turnEnds - performance.now()) / 1000;
      const need = this.humanReach + this.allowance - (this.humanScore?.reachable ?? 0);
      this.status = `Round ${this.round} · your turn · ${Math.max(0, Math.ceil(left))} s left · connect ${need} more pair${need === 1 ? "" : "s"}`; this.updatePanel();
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
    this.timer = window.setInterval(() => this.checkSlime(), 300);   // frequent checks so a turn stops soon after its first new connection
    buildPanel(); markDirty();
  }
  private async checkSlime() {
    if (this.busy) return; this.busy = true;
    try {
      const r = await call("evaluate", { opts: this.scoreOpts() });
      if (this.phase !== "race" || this.turn !== "slime") return;
      this.slimeNet = r.net; this.slimeScore = r.score;
      const ticks = (currentFrame()?.tick ?? 0) - this.turnTick, reach = r.score.reachable as number;
      this.status = `Round ${this.round} · slime's turn · ${Math.min(ticks, SLIME_TURN_TICKS)} / ${SLIME_TURN_TICKS} ticks · pairs ${reach}/${r.score.P}`; this.updatePanel();
      if (reach <= this.slimeReach && ticks < SLIME_TURN_TICKS) return;
      clearInterval(this.timer); setRunning(false);
      this.log.push(reach > this.slimeReach ? `Round ${this.round}: the slime connected ${reach}/${r.score.P} pairs.` : `Round ${this.round}: the slime made no new connection in ${SLIME_TURN_TICKS} ticks.`);
      this.allowance = Math.max(1, reach - this.slimeReach); this.slimeReach = reach;
      if (r.score.K === 100) this.slimeDone = this.round;
      this.endRound();
    } catch (e) { this.status = (e as Error).message; } finally { this.busy = false; }
  }
  /** First to connect everything wins the race; both get the same number of rounds. */
  private endRound() {
    if (this.humanDone !== null || this.slimeDone !== null || this.round >= MAX_ROUNDS) return void this.finish();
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
      format: "jryreng-slime-competition", version: 2, created: new Date().toISOString(), map: this.mapName, mapNote: this.map?.note ?? null,
      rules: { turns: { humanSeconds: HUMAN_TURN_S, slimeTicks: SLIME_TURN_TICKS, slimeTicksPerSecond: SLIME_RATE, maxRounds: MAX_ROUNDS, turnEnds: "slime: at its first new connected pair(s) or the tick limit; person: after as many new pairs as the slime's last gain (min 1), or the time limit" },
        budget: this.budgetMode === "fixed" ? { factorOfBenchmark: this.budgetFactor, value: this.budget } : "unlimited", weights: this.weights, params: DEFAULT_PARAMS, seed: SEED,
        resilienceTrials: { count: this.trials, radius: 6, seed: this.damageSeed, centres: "sampled along benchmark route cells" }, tieTolerance: 0.01 },
      benchmark: { Lmst_metricClosure: this.ref?.Lmst, Lref_mstPathUnion_steinerApprox: this.ref?.Lref, note: "Benchmarks are approximations, not optima. They never guide the slime." },
      race: { rounds: this.round, humanCompletedInRound: this.humanDone, slimeCompletedInRound: this.slimeDone, log: this.log },
      human: { score: this.humanScore, network: this.human }, slime: { score: this.slimeScore, network: this.slimeNet },
      verdict: this.verdict(), damage: this.damage, recovery: this.recovery,
    };
    download(new Blob([JSON.stringify(out, null, 1)], { type: "application/json" }), "slime-competition.json");
  }
  /** The race decides; when both finish in the same round (or neither does), the better network wins. */
  verdict() {
    if (!this.humanScore || !this.slimeScore) return null;
    const h = this.humanDone, s = this.slimeDone;
    if (h !== null && (s === null || h < s)) return `You win the race (round ${h})`;
    if (s !== null && (h === null || s < h)) return `The slime wins the race (round ${s})`;
    const c = compare(this.humanScore, this.slimeScore), why = h === null ? "Nobody connected everything" : `Both finished in round ${h}`;
    return c === "tie" ? `${why}: tie` : c === "a" ? `${why}: you win on network quality` : `${why}: the slime wins on network quality`;
  }

  // ---------- human editor ----------
  private pushUndo() { this.undoS.push(JSON.stringify(this.human)); if (this.undoS.length > 100) this.undoS.shift(); this.redoS = []; }
  undo() { const s = this.undoS.pop(); if (!s) return; this.redoS.push(JSON.stringify(this.human)); this.human = JSON.parse(s); this.drawing = null; this.changed(); }
  redo() { const s = this.redoS.pop(); if (!s) return; this.undoS.push(JSON.stringify(this.human)); this.human = JSON.parse(s); this.changed(); }
  private changed() {
    const hs = this.scoreHuman(); this.updatePanel(); markDirty();
    if (!hs || this.phase !== "race" || this.turn !== "human" || hs.invalidEdges || hs.overBudget || (hs.reachable < this.humanReach + this.allowance && hs.K < 100)) return;
    this.log.push(`Round ${this.round}: you connected ${hs.reachable}/${hs.P} pairs.`);
    if (hs.K === 100) this.humanDone = this.round;
    this.endTurn();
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
  private link(a: number, b: number) {
    if (a === b) return;
    const A = this.human.nodes[a], B = this.human.nodes[b];
    if (this.human.edges.some(e => (e.a === a && e.b === b) || (e.a === b && e.b === a))) return;
    this.human.edges.push({ a, b, pts: [{ x: A.x, y: A.y }, { x: B.x, y: B.y }] });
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
        if (this.drawing !== null && this.drawing !== n) this.link(this.drawing, n);
        if (this.drawing === n || e.detail >= 2) this.drawing = null; else this.drawing = n;
        this.changed();
      } else if (this.tool === "junction") {
        const { i, at } = this.nearestEdge(p); if (i < 0) return true;
        this.pushUndo(); const ed = this.human.edges[i], n = this.addNode(at);
        this.human.edges.splice(i, 1); this.link(ed.a, n); this.link(n, ed.b); this.changed();
      } else if (this.tool === "move") {
        const n = this.nearestNode(p); if (n >= 0 && this.human.nodes[n].terminal === undefined) { this.pushUndo(); this.drag = n; }
      } else if (this.tool === "erase") {
        const n = this.nearestNode(p);
        this.pushUndo();
        if (n >= 0 && this.human.nodes[n].terminal === undefined) this.removeNode(n);
        else { const { i } = this.nearestEdge(p); if (i >= 0) this.human.edges.splice(i, 1); else this.undoS.pop(); }
        this.changed();
      }
      return true;
    }
    if (kind === "move" && this.drag !== null) {
      const n = this.human.nodes[this.drag]; n.x = gx; n.y = gy;
      for (const ed of this.human.edges) { if (ed.a === this.drag) ed.pts[0] = { x: gx, y: gy }; if (ed.b === this.drag) ed.pts[ed.pts.length - 1] = { x: gx, y: gy }; }
      markDirty(); return true;
    }
    if (kind === "up" && this.drag !== null) { this.drag = null; this.changed(); return true; }
    return kind === "move" && this.drawing !== null;   // while laying a line, dragging does not pan
  }
  private removeNode(n: number) {
    this.human.edges = this.human.edges.filter(e => e.a !== n && e.b !== n).map(e => ({ ...e, a: e.a > n ? e.a - 1 : e.a, b: e.b > n ? e.b - 1 : e.b }));
    this.human.nodes.splice(n, 1); if (this.drawing === n) this.drawing = null;
  }
  key(e: KeyboardEvent) {
    if (!this.editable()) return false;
    if (e.key === "Enter" || e.key === "Escape") { this.drawing = null; markDirty(); return true; }
    const t = ({ d: "draw", j: "junction", m: "move", e: "erase" } as Record<string, Tool>)[e.key];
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
    for (const n of this.human.nodes) {
      const [x, y] = toScreen(n.x, n.y);
      ctx.beginPath(); ctx.arc(x, y, (n.terminal !== undefined ? 6 : 3) * dpr, 0, 7);
      ctx.fillStyle = n.terminal !== undefined ? "rgba(233,213,166,0.25)" : ROLE.human; ctx.fill();
      if (n.terminal !== undefined) { ctx.strokeStyle = ROLE.food; ctx.lineWidth = 1.5 * dpr; ctx.stroke(); ctx.fillStyle = ROLE.food; ctx.font = `${10 * dpr}px ui-monospace, monospace`; ctx.fillText(String(n.terminal + 1), x + 8 * dpr, y - 7 * dpr); }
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
      el.append(...section(this.phase === "damage" ? "Repair" : "Your network", "Click from food to food to lay segments; your turn ends once you have connected your allowance of new pairs. Lines that cross without a junction are not connected. D draw · J junction · M move · E erase · Enter ends a line."),
        chips(["draw", "junction", "move", "erase"] as Tool[], this.tool, v => { this.tool = v; this.drawing = null; }, v => ({ draw: "Draw", junction: "Junction", move: "Move", erase: "Erase" })[v]),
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
  private formulaLine(hs: Score) { return `you: cost L ${hs.L.toFixed(1)}${this.budget ? ` / budget ${this.budget.toFixed(1)}` : ""} · pairs ${hs.reachable}/${hs.P}${hs.invalidEdges ? ` · ${hs.invalidEdges} through walls` : ""} · slime: pairs ${this.slimeReach}/${hs.P}`; }
  private updatePanel() { const s = document.getElementById("cmp-status"); if (s) s.textContent = this.status; const f = this.el?.querySelector(".formula"); if (f && this.humanScore && this.phase !== "results") f.textContent = this.formulaLine(this.humanScore); }

  private setupPanel(el: HTMLElement) {
    const maps = this.maps(); if (!(this.mapName in maps)) this.mapName = Object.keys(maps)[0];
    const sel = h("select", { class: "full", "aria-label": "Competition map", onchange: () => (this.mapName = sel.value) }, ...Object.keys(maps).map(n => h("option", { value: n, selected: n === this.mapName }, n)));
    el.append(...section("Set up", `Choose a map. Then you and the slime take turns. The slime grows (sped up) until it makes a new connection, for at most ${SLIME_TURN_TICKS} ticks; it grows in parallel, so one turn can link several food sources. On your turn you get ${HUMAN_TURN_S} s to connect as many new pairs as the slime just did (one in the first round). First to connect every food source wins.`), sel,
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
      h("p", { class: "note" }, `${this.humanDone !== null ? `You connected everything in round ${this.humanDone}.` : "You did not connect everything."} ${this.slimeDone !== null ? `The slime connected everything in round ${this.slimeDone}.` : "The slime did not connect everything."}`),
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
