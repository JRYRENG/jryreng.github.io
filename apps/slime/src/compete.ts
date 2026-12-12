// Competition: a person designs a network; the slime grows one on the same map; both are scored identically.
import { S, call, send, loadMap, setRunning, markDirty, buildPanel, currentFrame } from "./main.ts";
import { PRESETS, type MapData } from "./maps/maps.ts";
import { costRaster, reference, score, compare, damageTrials, edgesHit, polyCost, netStats, DEFAULT_WEIGHTS, WEIGHT_PRESETS,
  type Net, type Pt, type Score, type Weights, type Reference, type DamageTrial } from "./graph/network.ts";
import { DEFAULT_PARAMS } from "./sim/engine.ts";
import { h, slider, section, chips, toast } from "./ui.ts";
import { download } from "./media.ts";
import { ROLE } from "./render/look.ts";

type Phase = "setup" | "draw" | "slime" | "results" | "damage";
type Tool = "draw" | "junction" | "move" | "erase";
const LOCKED_SEEDS = [1, 2, 3, 4, 5];

export class Competition {
  phase: Phase = "setup";
  mapName = "Open dish"; mode: "sequential" | "simultaneous" = "sequential";
  budgetMode: "unlimited" | "fixed" = "unlimited"; budgetFactor = 1.5;
  weights: Weights = { ...DEFAULT_WEIGHTS }; weightPreset = "Balanced";
  seeds = 1; tickCap = 4000; minTicks = 800; damageRadius = 12; damageSeed = 2026; trials = 24;
  tool: Tool = "draw";
  human: Net = { nodes: [], edges: [] };
  private undoS: string[] = []; private redoS: string[] = [];
  private drawing: number | null = null; private drag: number | null = null; private hover: Pt | null = null;
  map: MapData | null = null; terminals: Pt[] = []; cost: Float32Array | null = null; ref: Reference | null = null;
  slimeNet: Net | null = null; slimeScore: Score | null = null; humanScore: Score | null = null; seedScores: { seed: number; S: number; K: number; tick: number }[] = [];
  history: number[] = []; status = ""; startTick = 0; convergedAt: number | null = null; timedOut = false;
  showRef = false; showSlime = true; damage: DamageTrial | null = null; recovery: { human: Score; slime: Score; ticks: number; before: { human: Score; slime: Score } } | null = null;
  private timer = 0; private el: HTMLElement | null = null;

  get budget() { return this.budgetMode === "fixed" && this.ref ? this.ref.Lref * this.budgetFactor : undefined; }

  // ---------- lifecycle ----------
  leave() { clearInterval(this.timer); this.phase = this.phase === "setup" ? "setup" : this.phase; }
  reset() { clearInterval(this.timer); this.phase = "setup"; this.human = { nodes: [], edges: [] }; this.slimeNet = null; this.slimeScore = this.humanScore = null; this.recovery = null; this.damage = null; S.params = {}; send("params", { params: DEFAULT_PARAMS }); buildPanel(); markDirty(); }

  start() {
    const m = PRESETS[this.mapName](), terms = m.food.map(f => ({ x: f.x, y: f.y }));
    if (terms.length < 2) return toast("A competition needs at least two food sources");
    const cost = costRaster(m.env, true), ref = reference(terms, cost, m.w, m.h);
    if (ref.unreachable.length) return toast(`Rejected: ${ref.unreachable.length} terminal pairs cannot be connected on this map. Choose another map.`, 6000);
    Object.assign(this, { map: m, terminals: terms, cost, ref, human: { nodes: terms.map((t, i) => ({ ...t, terminal: i })), edges: [] }, slimeNet: null, slimeScore: null, humanScore: null, recovery: null, damage: null, seedScores: [], history: [], convergedAt: null, timedOut: false });
    this.undoS = []; this.redoS = [];
    S.params = {}; loadMap(m, LOCKED_SEEDS[0]); send("params", { params: DEFAULT_PARAMS });   // locked, identical settings for every competition
    this.phase = "draw"; this.tool = "draw";
    if (this.mode === "simultaneous") this.runSlime(); else setRunning(false);
    buildPanel(); markDirty();
  }

  /** Runs the slime until converged (K = 100 and S stable over the window) or the tick cap. */
  runSlime() {
    if (this.mode === "sequential") this.phase = "slime";
    S.rate = 240; setRunning(true);
    this.startTick = currentFrame()?.tick ?? 0;
    clearInterval(this.timer);
    this.timer = window.setInterval(() => this.checkSlime(), 1200);
    buildPanel();
  }
  private busy = false;
  private async checkSlime() {
    if (this.busy) return; this.busy = true;
    try {
      const r = await call("evaluate", { opts: { weights: this.weights, trials: this.trialList(), budget: this.budget } });
      this.slimeNet = r.net; this.slimeScore = r.score; const tick = currentFrame()?.tick ?? 0;
      this.history.push(r.score.S); if (this.history.length > 5) this.history.shift();
      const stable = this.history.length === 5 && Math.max(...this.history) - Math.min(...this.history) < 0.75;
      const done = (tick >= this.minTicks && r.score.K === 100 && stable) || tick >= this.tickCap;
      this.status = `tick ${tick} · slime K ${r.score.K.toFixed(0)} · S ${r.score.S.toFixed(1)}${stable ? " · stable" : ""}`;
      if (done) {
        clearInterval(this.timer); setRunning(false); S.rate = 60;
        this.timedOut = !(r.score.K === 100 && stable); this.convergedAt = tick;
        if (this.mode === "simultaneous" && this.phase === "draw") toast("Time is up: the slime has finished. Your network is scored as drawn.", 5000);
        await this.extraSeeds(tick);
        this.finish();
      }
      this.updatePanel(); markDirty();
    } catch (e) { this.status = (e as Error).message; } finally { this.busy = false; }
  }
  /** Equal-time replicate runs headless; the visible run (seed 1) is restored afterwards. */
  private async extraSeeds(ticks: number) {
    this.seedScores = [{ seed: LOCKED_SEEDS[0], S: this.slimeScore!.S, K: this.slimeScore!.K, tick: ticks }];
    if (this.seeds < 2) return;
    const keep = (await call("checkpoint")).checkpoint;
    for (const seed of LOCKED_SEEDS.slice(1, this.seeds)) {
      this.status = `replicate seed ${seed}: 0 / ${ticks} ticks`; this.updatePanel();
      loadMap(this.map!, seed); setRunning(false);
      await call("fast", { ticks }, (d, of) => { this.status = `replicate seed ${seed}: ${d} / ${of} ticks`; this.updatePanel(); });
      const r = await call("evaluate", { opts: { weights: this.weights, trials: this.trialList(), budget: this.budget } });
      this.seedScores.push({ seed, S: r.score.S, K: r.score.K, tick: ticks });
    }
    await call("restore", { checkpoint: keep, terminals: this.terminals }); S.seed = LOCKED_SEEDS[0];
  }
  private trialList() { return this.ref ? damageTrials(this.ref, this.map!.w, this.trials, 6, this.damageSeed) : []; }
  scoreHuman() {
    if (!this.cost || !this.ref) return null;
    return (this.humanScore = score(this.human, this.terminals, this.cost, this.map!.w, this.map!.h, this.ref, { weights: this.weights, trials: this.trialList(), budget: this.budget }));
  }
  finish() { this.scoreHuman(); this.phase = "results"; buildPanel(); markDirty(); }
  doneDrawing() {
    const s = this.scoreHuman();
    if (s && s.invalidEdges) return toast(`${s.invalidEdges} segment(s) pass through walls. Remove or reroute them first.`, 5000);
    if (s?.overBudget) return toast("Your network is over budget. Fixed budgets cannot be exceeded.", 5000);
    if (this.mode === "sequential") this.runSlime(); else { this.phase = "slime"; buildPanel(); }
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
    S.rate = 240; setRunning(true); buildPanel();
    clearInterval(this.timer);
    this.timer = window.setInterval(async () => {
      const t = (currentFrame()?.tick ?? 0) - t0;
      this.status = `Recovery: ${Math.min(t, ticks)} / ${ticks} ticks. Repair your network in the same time.`; this.updatePanel();
      if (t < ticks) return;
      clearInterval(this.timer); setRunning(false); S.rate = 60;
      const r = await call("evaluate", { opts: { weights: this.weights, trials: this.trialList(), budget: this.budget } });
      this.slimeNet = r.net;
      const hs = this.scoreHuman()!;
      this.recovery = { human: hs, slime: r.score, ticks, before };
      this.humanScore = before.human; this.slimeScore = before.slime;   // initial results stay separate
      this.phase = "results"; buildPanel(); markDirty();
    }, 500);
  }

  exportResults() {
    const out = {
      format: "jryreng-slime-competition", version: 1, created: new Date().toISOString(), map: this.mapName, mapNote: this.map?.note ?? null,
      rules: { mode: this.mode, budget: this.budgetMode === "fixed" ? { factorOfBenchmark: this.budgetFactor, value: this.budget } : "unlimited", weights: this.weights,
        tickCap: this.tickCap, convergence: "K = 100 and S within 0.75 over 5 checks (1.2 s apart) after 800 ticks", params: DEFAULT_PARAMS, seeds: LOCKED_SEEDS.slice(0, this.seeds),
        resilienceTrials: { count: this.trials, radius: 6, seed: this.damageSeed, centres: "sampled along benchmark route cells" }, tieTolerance: 0.01 },
      benchmark: { Lmst_metricClosure: this.ref?.Lmst, Lref_mstPathUnion_steinerApprox: this.ref?.Lref, note: "Benchmarks are approximations, not optima. They never guide the slime." },
      human: { score: this.humanScore, network: this.human }, slime: { score: this.slimeScore, ticks: this.convergedAt, timedOut: this.timedOut, replicates: this.seedScores, network: this.slimeNet },
      verdict: this.verdict(), damage: this.damage, recovery: this.recovery,
    };
    download(new Blob([JSON.stringify(out, null, 1)], { type: "application/json" }), "slime-competition.json");
  }
  verdict() {
    if (!this.humanScore || !this.slimeScore) return null;
    const slimeMean = this.seedScores.length > 1 ? { ...this.slimeScore, S: this.seedScores.reduce((s, x) => s + x.S, 0) / this.seedScores.length, completed: this.slimeScore.completed && this.seedScores.every(x => x.K === 100) } : this.slimeScore;
    const c = compare(this.humanScore, slimeMean);
    return c === "tie" ? "Tie" : c === "a" ? "You win" : "The slime wins";
  }

  // ---------- human editor ----------
  private pushUndo() { this.undoS.push(JSON.stringify(this.human)); if (this.undoS.length > 100) this.undoS.shift(); this.redoS = []; }
  undo() { const s = this.undoS.pop(); if (!s) return; this.redoS.push(JSON.stringify(this.human)); this.human = JSON.parse(s); this.drawing = null; this.changed(); }
  redo() { const s = this.redoS.pop(); if (!s) return; this.undoS.push(JSON.stringify(this.human)); this.human = JSON.parse(s); this.changed(); }
  private changed() { this.scoreHuman(); this.updatePanel(); markDirty(); }
  private editable() { return this.phase === "draw" || this.phase === "damage"; }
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
    if (this.showRef && this.ref && this.phase !== "draw") {
      ctx.fillStyle = "rgba(240,223,185,0.55)"; const [, , s] = toScreen(0, 0);
      for (const p of this.ref.refPixels) { const [x, y] = toScreen((p % this.map.w) + 0.25, Math.floor(p / this.map.w) + 0.25); ctx.fillRect(x, y, Math.max(1, s * 0.5), Math.max(1, s * 0.5)); }
    }
    if (this.slimeNet && this.showSlime && this.phase !== "draw") drawNet(this.slimeNet, "rgba(213,237,206,0.95)", 1.6);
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
    if (this.editable()) {
      el.append(...section(this.phase === "damage" ? "Repair" : "Your network", "Click from food to food to lay segments. Lines that cross without a junction are not connected. D draw · J junction · M move · E erase · Enter ends a line."),
        chips(["draw", "junction", "move", "erase"] as Tool[], this.tool, v => { this.tool = v; this.drawing = null; }, v => ({ draw: "Draw", junction: "Junction", move: "Move", erase: "Erase" })[v]),
        h("div", { class: "btns" }, h("button", { class: "btn", type: "button", onclick: () => this.undo() }, "Undo"), h("button", { class: "btn", type: "button", onclick: () => this.redo() }, "Redo"),
          h("button", { class: "btn", type: "button", onclick: () => { this.pushUndo(); this.human.edges = []; this.human.nodes = this.human.nodes.filter(n => n.terminal !== undefined); this.changed(); } }, "Clear")));
      if (hs) {
        const b = this.budget, pct = b ? Math.min(100, (hs.L / b) * 100) : 0;
        el.append(h("p", { class: "formula" }, `cost L ${hs.L.toFixed(1)}${b ? ` / budget ${b.toFixed(1)}` : ""} · connected pairs ${hs.reachable}/${hs.P}${hs.invalidEdges ? ` · ${hs.invalidEdges} through walls` : ""}`));
        if (b) el.append(h("div", { class: "meter" }, h("b", { class: hs.overBudget ? "over" : "", style: `width:${pct}%` })));
      }
      if (this.phase === "draw") el.append(h("div", { class: "btns" }, h("button", { class: "btn primary", type: "button", onclick: () => this.doneDrawing() }, this.mode === "sequential" ? "Done: let the slime grow" : "Done drawing")));
    }
    el.append(h("p", { class: "progress", id: "cmp-status", "aria-live": "polite" }, this.status));
    if (this.phase === "results") this.resultsPanel(el);
  }
  private updatePanel() { const s = document.getElementById("cmp-status"); if (s) s.textContent = this.status; if (this.el && this.editable()) { const f = this.el.querySelector(".formula"); const hs = this.humanScore; if (f && hs) f.textContent = `cost L ${hs.L.toFixed(1)}${this.budget ? ` / budget ${this.budget.toFixed(1)}` : ""} · connected pairs ${hs.reachable}/${hs.P}${hs.invalidEdges ? ` · ${hs.invalidEdges} through walls` : ""}`; } }

  private setupPanel(el: HTMLElement) {
    const sel = h("select", { class: "full", "aria-label": "Competition map", onchange: () => (this.mapName = sel.value) }, ...Object.keys(PRESETS).map(n => h("option", { value: n, selected: n === this.mapName }, n)));
    el.append(...section("Competition", "Connect every food source with a network that is cheap, direct and hard to break. The slime gets the same map, the same scoring and no route-finding help."), sel,
      h("div", { class: "row" }, h("label", {}, "Order"), chips(["sequential", "simultaneous"] as const, this.mode, v => (this.mode = v), v => (v === "sequential" ? "You first" : "At the same time"))),
      h("div", { class: "row" }, h("label", {}, "Budget"), chips(["unlimited", "fixed"] as const, this.budgetMode, v => { this.budgetMode = v; buildPanel(); }, v => (v === "fixed" ? "Fixed" : "Unlimited"))));
    if (this.budgetMode === "fixed") el.append(slider("Budget × benchmark length", this.budgetFactor, 1, 3, 0.05, v => (this.budgetFactor = v), v => `${v.toFixed(2)}×`));
    el.append(...section("Scoring weights", "S = weighted mean of Cost, Efficiency, Resilience and Connectivity."),
      chips(Object.keys(WEIGHT_PRESETS), this.weightPreset, v => { this.weightPreset = v; this.weights = { ...WEIGHT_PRESETS[v] }; buildPanel(); }),
      ...(["C", "E", "R", "K"] as const).map(k => slider({ C: "Cost", E: "Efficiency", R: "Resilience", K: "Connectivity" }[k], this.weights[k], 0, 100, 1, v => { this.weights[k] = v; }, v => `${v}`)),
      slider("Slime replicate seeds", this.seeds, 1, 5, 1, v => (this.seeds = v), v => `${v}`),
      slider("Tick cap", this.tickCap, 1000, 10000, 500, v => (this.tickCap = v), v => `${v} ticks`),
      h("p", { class: "note" }, "Simulation settings are locked to the defaults during a competition. Ties: scores within 0.01 points. A network must connect every pair to rank as completed."),
      h("div", { class: "btns" }, h("button", { class: "btn primary", type: "button", onclick: () => { if (this.weights.C + this.weights.E + this.weights.R + this.weights.K <= 0) return toast("At least one weight must be above zero"); this.start(); } }, "Start")));
  }

  private resultsPanel(el: HTMLElement) {
    const a = this.humanScore!, b = this.slimeScore!;
    const row = (k: string, f: (s: Score) => string) => h("tr", {}, h("td", {}, k), h("td", { class: "h" }, f(a)), h("td", { class: "s" }, f(b)));
    const v = this.verdict();
    el.append(h("p", { class: "verdict" }, v ?? ""),
      h("p", { class: "note" }, `${a.completed ? "Your network is complete." : "Your network is incomplete (ranked after complete ones)."} ${b.completed ? "The slime's network is complete." : "The slime's network is incomplete."}${this.timedOut ? ` The slime did not converge before ${this.tickCap} ticks.` : ` The slime converged at tick ${this.convergedAt}.`}`),
      h("table", { class: "scores" }, h("tr", {}, h("th", {}, ""), h("th", { class: "h" }, "You"), h("th", { class: "s" }, "Slime")),
        row("Score S", s => s.S.toFixed(2)), row("Cost C", s => s.C.toFixed(1)), row("Efficiency E", s => s.E.toFixed(1)), row("Resilience R", s => s.R.toFixed(1)), row("Connectivity K", s => s.K.toFixed(1)),
        row("Length L (terrain-weighted)", s => s.L.toFixed(1)), row("Pairs connected", s => `${s.reachable}/${s.P}`)));
    const st = this.slimeNet ? netStats(this.slimeNet) : null;
    if (this.seedScores.length > 1) el.append(h("p", { class: "formula" }, `Slime replicates (equal ${this.convergedAt} ticks): ${this.seedScores.map(x => `seed ${x.seed} S ${x.S.toFixed(2)} K ${x.K.toFixed(0)}`).join(" · ")}. Verdict uses the mean S.`));
    el.append(h("p", { class: "formula" }, `${a.formula}. E = 100·Σ min(1, b/d)/P · K = 100·reachable/P · R = mean reachable fraction over ${a.trials} seeded damage discs (radius 6, seed ${this.damageSeed}). Benchmarks: metric-closure MST ${this.ref!.Lmst.toFixed(1)}, MST path union (Steiner approximation) Lref ${this.ref!.Lref.toFixed(1)}; approximations, not optima.${st ? ` Slime graph: ${st.segments} segments, ${st.junctions} junctions.` : ""}`));
    el.append(h("div", { class: "btns" },
      h("button", { class: `btn${this.showSlime ? " on" : ""}`, type: "button", onclick: () => { this.showSlime = !this.showSlime; buildPanel(); markDirty(); } }, "Slime graph"),
      h("button", { class: `btn${this.showRef ? " on" : ""}`, type: "button", onclick: () => { this.showRef = !this.showRef; buildPanel(); markDirty(); } }, "Benchmark routes"),
      this.recovery ? null : h("button", { class: "btn", type: "button", onclick: () => this.damageChallenge() }, "Damage challenge"),
      h("button", { class: "btn", type: "button", onclick: () => this.exportResults() }, "Export results JSON"),
      h("button", { class: "btn primary", type: "button", onclick: () => this.reset() }, "New competition")));
    if (this.recovery) {
      const r = this.recovery, c = compare(r.human, r.slime);
      el.append(...section("Damage and recovery", `A seeded disc (radius ${this.damage!.r}, centre ${this.damage!.x.toFixed(1)}, ${this.damage!.y.toFixed(1)}) hit both networks, then both had ${r.ticks} ticks. Scored separately from the initial result.`),
        h("table", { class: "scores" }, h("tr", {}, h("th", {}, ""), h("th", { class: "h" }, "You"), h("th", { class: "s" }, "Slime")),
          h("tr", {}, h("td", {}, "S before"), h("td", { class: "h" }, r.before.human.S.toFixed(2)), h("td", { class: "s" }, r.before.slime.S.toFixed(2))),
          h("tr", {}, h("td", {}, "S after recovery"), h("td", { class: "h" }, r.human.S.toFixed(2)), h("td", { class: "s" }, r.slime.S.toFixed(2))),
          h("tr", {}, h("td", {}, "K after recovery"), h("td", { class: "h" }, r.human.K.toFixed(0)), h("td", { class: "s" }, r.slime.K.toFixed(0)))),
        h("p", { class: "verdict" }, c === "tie" ? "Recovery: tie" : c === "a" ? "Recovery: you win" : "Recovery: the slime wins"));
    }
  }
}
