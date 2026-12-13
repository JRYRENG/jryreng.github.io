// Experimental Features controller (Living Canvas only). Owns the audio input, feature extraction, the modulation matrix,
// the symbol runtime and the bloom scaffolds, and talks to the rest of the app through two narrow adapters:
//   simulation: a bounded SimMod message (null when everything is at baseline, so the ordinary simulation is untouched)
//   rendering:  a modulated copy of the Look (visual only; the base sliders are never changed)
// Disabled by default. No audio is captured before the person asks; nothing is stored except settings.
import { AudioInput } from "./audio.ts";
import { FeatureExtractor, follow, type AudioEvent, type FeatureFrame } from "./features.ts";
import { Modulator, toSimMod, DEFAULT_SETTINGS, FAMILIES, GW, GH, G, type ModSettings, type ModOutput, type Family } from "./modulate.ts";

// How each family drives the speaker under the dish: plate vibration, outward thump on hits, cone bulge, buzz, ripple rings.
const SPEAKER: Record<Family, { vib: number; thump: number; bulge: number; jit: number; ring: number }> = {
  pulse: { vib: 1, thump: 0.8, bulge: 1, jit: 0.15, ring: 0.6 }, fracture: { vib: 0.8, thump: 0.4, bulge: 0.4, jit: 1, ring: 0.3 },
  bloom: { vib: 0.5, thump: 0.2, bulge: 0.8, jit: 0.1, ring: 0.4 }, chop: { vib: 0.6, thump: 1.2, bulge: 0.5, jit: 0.2, ring: 1 },
  atmosphere: { vib: 0.35, thump: 0, bulge: 0.6, jit: 0.05, ring: 0.2 }, percussion: { vib: 0.9, thump: 1, bulge: 0.5, jit: 0.4, ring: 1 },
};
const MODES: [number, number][] = [[1, 2], [2, 3], [1, 4], [3, 4], [2, 5], [3, 5], [4, 5], [1, 6], [5, 6]];
export interface Speaker { bulge: number; jit: number; rings: [number, number][]; t: number }
import { lifeStage, compose, place, proceduralMask, transformMask, recognise, templateOf, CueClock, PROCEDURAL, DEFAULT_LIFE, type Cue, type Glyph, type Life, type Mask, type Match, type Method, type Content, type Proc } from "./symbols.ts";
import { textMask } from "./glyphs.ts";
import { SymEditor, sanitizeObjects, type SymObject } from "./editor.ts";
import { layerColors, type Look } from "../render/look.ts";
import type { FrameData } from "../render/renderer.ts";

export const EXP_VERSION = 1;
export type SymTrigger = "manual" | "interval" | "random" | "onset" | "beat" | "section" | "chop" | "cues";
export interface SymSettings {
  enabled: boolean; method: Method; content: Content;
  allowed: string; text: string; proc: Proc | "any";
  influence: number;      // physical: strength of the attractant source (0 = none)
  visual: number;         // visual: opacity of the guidance field drawn as a translucent chemical layer (0 = invisible)
  life: Life; size: number; regenerate: boolean; maxActive: number;
  trigger: SymTrigger; interval: number; audioReactive: boolean; debug: boolean;
  objects: SymObject[];   // placed with the on-canvas editor (saved on this device)
  mature: number;         // coverage at which an object counts as grown (0..1)
  speed: number;          // growth speed: guidance strength and new-agent rate ×
}
export const DEFAULT_SYM: SymSettings = {
  enabled: false, method: "guidance", content: "random", allowed: "ABCDEFGHIJKLMNOPQRSTUVWXYZ", text: "SLIME HAS NO BRAIN", proc: "any",
  influence: 1, visual: 0.5, life: { ...DEFAULT_LIFE }, size: 110, regenerate: true, maxActive: 3,
  trigger: "manual", interval: 20, audioReactive: false, debug: false, objects: [], mature: 0.7, speed: 1,
};
export interface ExpSettings { version: number; audioOn: boolean; mod: ModSettings; volume: number; recordAudio: boolean; fast: boolean; sym: SymSettings }
export const DEFAULT_EXP = (): ExpSettings => ({ version: EXP_VERSION, audioOn: false, mod: { ...DEFAULT_SETTINGS, routes: DEFAULT_SETTINGS.routes.map(r => ({ ...r })) }, volume: 0.8, recordAudio: false, fast: true, sym: { ...DEFAULT_SYM, life: { ...DEFAULT_LIFE } } });
const KEY = "slime-exp-v1";
/** Validates a stored or imported settings object against the current schema; unknown or wrong-typed values fall back to defaults. */
export function migrate(o: unknown): ExpSettings {
  const d = DEFAULT_EXP(), x = (o ?? {}) as Partial<ExpSettings>;
  if (typeof x !== "object" || (x.version !== undefined && x.version > EXP_VERSION)) return d;
  const pick = <T extends object>(base: T, v: unknown): T => { const out = { ...base } as Record<string, unknown>; if (v && typeof v === "object") for (const [k, b] of Object.entries(base)) { const val = (v as Record<string, unknown>)[k]; if (val !== undefined && typeof val === typeof b && !Array.isArray(b)) out[k] = val; } return out as T; };
  const mod = pick(d.mod, x.mod); mod.amounts = pick(d.mod.amounts, x.mod?.amounts); mod.routes = Array.isArray(x.mod?.routes) ? x.mod!.routes.slice(0, 24).map(r => ({ ...DEFAULT_SETTINGS.routes[0], ...r })) : d.mod.routes;
  const sym = pick(d.sym, x.sym); sym.life = pick(d.sym.life, x.sym?.life); sym.enabled = false; sym.objects = sanitizeObjects(x.sym?.objects);
  return { ...pick(d, x), version: EXP_VERSION, mod, sym, audioOn: false };   // modules always start off after a reload
}
export const loadSettings = () => { try { return migrate(JSON.parse(localStorage.getItem(KEY) ?? "null")); } catch { return DEFAULT_EXP(); } };

export interface Host {
  send: (type: string, payload: Record<string, unknown>) => void;
  frame: () => FrameData | null;
  seed: () => number;
  dirty: () => void;
  reseed: () => void;   // destructive: a new organism from spores (the panel confirms first)
  rate: () => number;   // simulation ticks per second (music seconds per tick = 1 / rate)
}

export class Experimental {
  s: ExpSettings = loadSettings();
  input = new AudioInput();
  mod: Modulator;
  readonly meters = { rms: 0, low: 0, mid: 0, high: 0, flux: 0, rough: 0, onset: 0, silence: 1 };
  lastFeature: FeatureFrame | null = null;
  match: Match | null = null; matchAt = 0;
  glyphs: Glyph[] = [];
  cues: Cue[] = []; cueName = "";
  customMask: Mask | null = null;
  onChange: () => void = () => {};
  readonly host: Host;
  private fx: FeatureExtractor | null = null;
  private pendingEvents: AudioEvent[] = [];
  private out: ModOutput | null = null;
  private field: Float32Array | null = null; private fieldOn = false; private fieldDirty = false; private composedAt = 0;
  private sentNull = true; private sentAt = 0;
  private lastNow = 0;
  private rng: number;
  private glyphId = 0; private queue: (string | Proc | null)[] = []; private lastSpawn = -1e9; private nextAuto = 0; private wordIdx = 0;
  private symClock = 0; private cueClock: CueClock | null = null;
  private lastPhase = 0; private lastSection = 0.5;
  private tpl: { key: string; v: { label: string; v: Float32Array }[] } | null = null;
  private bioAt = 0;
  private audioLevel = 0;
  // speaker state, updated per feature frame (~86 Hz), independent of the simulation tick rate
  private spk = { lvl: 0, bass: 0, rough: 0, thump: 0, mode: 1, modeAt: -1e9, rings: [] as { t: number; s: number }[] };

  constructor(host: Host) {
    this.host = host; this.rng = (host.seed() * 747796405 + 1) >>> 0 || 1;
    this.mod = new Modulator(host.seed(), this.s.mod);
    this.input.onChunk = c => this.onChunk(c.d, c.t);
    this.input.onReset = () => { this.fx?.reset(); this.pendingEvents = []; };
    this.input.onStatus = () => this.onChange();
    this.editor = new SymEditor({ textMask, spawn: pts => this.host.send("spawnAt", { pts }), changed: () => { this.s.sym.objects = this.editor.objects; this.save(); this.fieldDirty = true; this.onEdit(); this.host.dirty(); } });
    this.editor.load(this.s.sym.objects);
  }
  editor: SymEditor;
  onEdit: () => void = () => {};
  private objGlyphs: Glyph[] = [];
  get active() { return this.s.audioOn || this.s.sym.enabled; }
  save() { try { localStorage.setItem(KEY, JSON.stringify(this.s)); } catch { /* private mode: settings live for this visit only */ } }
  /** Applies settings changed in the panel (the matrix is shared by reference with the modulator). */
  apply() { this.mod.settings = this.s.mod; this.mod.settings.reduced = matchMedia("(prefers-reduced-motion: reduce)").matches; this.save(); this.host.dirty(); }
  private random() { let x = this.rng; x ^= x << 13; x >>>= 0; x ^= x >>> 17; x ^= x << 5; this.rng = x >>> 0 || 1; return this.rng / 4294967296; }

  // ---------------- audio ----------------
  private onChunk(d: Float32Array, t: number) {
    if (!this.s.audioOn || this.offline) return;
    const sr = (this.input as unknown as { ctx: AudioContext | null }).ctx?.sampleRate ?? 48000;
    if (!this.fx || this.fx.sampleRate !== sr) this.fx = new FeatureExtractor(sr);
    for (const f of this.fx.push(d, t)) this.feed(f, this.fx.events.splice(0));
  }
  /** One feature frame (live or offline): meters, the matrix, and audio triggers for symbols. */
  feed(f: FeatureFrame, events: AudioEvent[]) {
    this.lastFeature = f;
    const m = this.meters; m.rms = f.rms; m.low = f.low; m.mid = f.mid; m.high = f.high; m.flux = f.flux; m.rough = f.rough; m.silence = f.silence; m.onset = Math.max(m.onset * 0.85, ...events.map(e => e.strength), 0);
    this.audioLevel = follow(this.audioLevel, f.rms, 0.0116, 0.05, 0.4);
    this.mod.update(f, events);
    this.pendingEvents.push(...events); if (this.growQ.length < 64) this.growQ.push(...events);
    const k = this.spk, dt = 0.0116, now = this.lastNow / 1000, silent = f.silence > 0;
    k.lvl = follow(k.lvl, silent ? 0 : f.rms, dt, 0.01, 0.15); k.bass = follow(k.bass, silent ? 0 : f.low, dt, 0.008, 0.12); k.rough = follow(k.rough, silent ? 0 : f.rough * f.high, dt, 0.01, 0.1);
    for (const e of events) { k.thump = Math.max(k.thump, e.strength); if (k.rings.length < 6) k.rings.push({ t: now, s: e.strength }); }
    const want = Math.min(MODES.length - 1, Math.floor(f.centroid * MODES.length));   // brighter sound → finer plate pattern, at most every 1.5 s
    if (want !== k.mode && now - k.modeAt > 1.5) { k.mode = want; k.modeAt = now; }
    const st = this.s.sym;
    if (st.enabled) {
      const beat = f.beatConf > 0.4 && f.beatPhase < this.lastPhase - 0.5, section = f.section > 0.82 && this.lastSection <= 0.82 && f.build > 0.15;
      const hit = st.trigger === "onset" ? events.length > 0 : st.trigger === "chop" ? events.some(e => e.cls.chop > 0.5) : st.trigger === "beat" ? beat : st.trigger === "section" ? section : false;
      if (hit) this.request(null);
    }
    this.lastPhase = f.beatPhase; this.lastSection = f.section;
  }

  // ---------------- symbols ----------------
  /** Queues a symbol (null = next from the chosen content). Capped queue and a cooldown: bursts of triggers never pile up. */
  request(content: string | Proc | null) { if (this.queue.length < 3) this.queue.push(content); }
  clearSymbols() { this.glyphs = []; this.queue = []; this.fieldDirty = true; }
  setCues(c: Cue[], name: string) { this.cues = c; this.cueName = name; this.cueClock = new CueClock(c); }
  private nextMask(content: string | Proc | null): Mask {
    const st = this.s.sym, size = st.size;
    if (content && (PROCEDURAL as readonly string[]).includes(content)) return proceduralMask(content as Proc, size, Math.max(2, size / 22));
    if (content) return textMask(content, size);
    const proc = () => proceduralMask(st.proc === "any" ? PROCEDURAL[Math.floor(this.random() * PROCEDURAL.length)] : st.proc, size, Math.max(2, size / 22));
    const letter = () => { const set = [...(st.allowed.replace(/\s/g, "") || "A")]; return textMask(set[Math.floor(this.random() * set.length)], size); };
    switch (st.content) {
      case "random": return letter();
      case "text": { const words = st.text.trim().split(/\s+/).filter(Boolean); if (!words.length) throw new Error("Enter some text first"); return textMask(words[this.wordIdx++ % words.length], size * 0.8); }
      case "procedural": return proc();
      case "custom": if (!this.customMask) throw new Error("Load an SVG or image first"); return this.customMask;
      case "collage": { const m = this.random() < 0.5 ? letter() : proc(); return transformMask(m, 0.55 + this.random() * 0.7, (this.random() - 0.5) * 1.2); }
    }
  }
  private spawn(content: string | Proc | null, life?: Partial<Life>) {
    const f = this.host.frame(); if (!f) return false;
    const st = this.s.sym, env = f.env ?? this.lastEnv;
    if (!env) return false;
    let mask: Mask;
    try { mask = this.nextMask(content); } catch (e) { this.status = (e as Error).message; return false; }
    const occ = f.fields.occ, W = f.w, H = f.h;
    const bio = (x: number, y: number) => { let s = 0; for (let dy = -12; dy <= 12; dy += 4) for (let dx = -12; dx <= 12; dx += 4) s += occ[Math.min(H - 1, Math.max(0, Math.floor(y + dy))) * W + Math.min(W - 1, Math.max(0, Math.floor(x + dx)))] ?? 0; return Math.min(1, s / 20); };
    const p = place(mask, W, H, i => env[i] === 1 || env[i] === 5, bio, this.glyphs, () => this.random(), st.content === "collage");
    if (!p) { this.status = `No free space for “${mask.label}” (walls or other symbols in the way): skipped`; return false; }
    this.glyphs.push({ ...p, age: 0, life: { ...st.life, ...life }, method: st.method, strength: 1, id: ++this.glyphId });
    this.status = `Growing “${mask.label}” (${st.method})`; this.fieldDirty = true; this.onChange();
    return true;
  }
  status = "";
  private lastEnv: Uint8Array | null = null;

  private symTick(dt: number) {
    const st = this.s.sym;
    if (!st.enabled) { if (this.glyphs.length || this.objGlyphs.length) { this.glyphs = []; this.objGlyphs = []; this.fieldDirty = true; } this.editor.cancel(); return; }
    this.symClock += dt;
    const fr = this.host.frame();
    this.objGlyphs = this.editor.measure(dt, fr?.fields.occ ?? null, fr?.env ?? this.lastEnv, fr?.w ?? 0, fr?.h ?? 0, st.mature);
    if (this.objGlyphs.length) this.fieldDirty = true;
    const pts = this.editor.spawnRequests(dt, 220 * st.speed); if (pts.length) this.host.send("spawnAt", { pts });
    for (const g of this.glyphs) g.age += dt;
    const before = this.glyphs.length;
    this.glyphs = this.glyphs.filter(g => lifeStage(g.age, g.life).stage !== "done");
    if (this.glyphs.length !== before && st.regenerate && st.trigger !== "cues") for (let i = this.glyphs.length; i < before; i++) this.request(null);
    // triggers
    if (st.trigger === "interval" && this.symClock >= this.nextAuto) { this.request(null); this.nextAuto = this.symClock + Math.max(2, st.interval); }
    if (st.trigger === "random" && this.random() < dt / Math.max(2, st.interval)) this.request(null);
    if (st.trigger === "cues" && this.cueClock) {
      const now = this.input.kind === "file" && this.input.el ? this.input.el.currentTime : this.symClock;
      for (const c of this.cueClock.advance(now)) this.queueCue(c);
    }
    if (this.queue.length && this.symClock - this.lastSpawn > 1.5 && this.glyphs.length < (st.content === "collage" ? Math.max(st.maxActive, 6) : st.maxActive)) {
      const item = this.queue.shift()!, d = this.cueLifeFor(); this.lastSpawn = this.symClock;
      this.spawn(item, d ? { hold: Math.max(1, d - st.life.seed - st.life.grow) } : undefined);   // a cue's duration is how long it stays visible
    }
    if (this.glyphs.length || before) this.fieldDirty = true;
  }
  private queueCue(c: Cue) { if (this.queue.length < 3) this.queue.push(c.shape ?? c.text ?? null); if (c.dur) this.cueLife = c.dur; }
  private cueLife = 0;
  /** Offline rendering drives cues from the render clock instead of the audio element. */
  offlineCues(t: number) { if (this.s.sym.enabled && this.s.sym.trigger === "cues" && this.cueClock) for (const c of this.cueClock.advance(t)) this.queueCue(c); }
  resetCueClock() { this.cueClock = this.cues.length ? new CueClock(this.cues) : null; this.symClock = 0; this.nextAuto = 0; this.lastSpawn = -1e9; }   // the spawn cooldown shares this clock

  // ---------------- per animation frame ----------------
  /** Advances everything to `now` (ms) and sends the simulation its modulation. Call every animation frame in Living Canvas. */
  offline = false;   // while an offline render runs, only the render loop advances the module (with its own clock)
  /** Switching between the live clock and an offline render clock: every throttle and timestamp restarts. */
  restartClock() { this.lastNow = 0; this.composedAt = -1e9; this.sentAt = -1e9; this.matchAt = -1e9; this.bioAt = -1e9; this.fieldDirty = true; }
  tick(now: number, fromOffline = false) {
    if (fromOffline !== this.offline) return;
    const dt = this.lastNow ? Math.min(0.25, Math.max(0, (now - this.lastNow) / 1000)) : 0; this.lastNow = now;
    const f = this.host.frame(); if (f?.env) this.lastEnv = f.env;
    if (!this.offline && (!this.s.audioOn || !this.input.kind || this.input.el?.paused)) this.mod.idle(dt);   // no input: drift back to baseline
    this.symTick(dt);
    this.out = this.mod.output();
    const st = this.s.sym, gp = this.s.mod.master * this.s.mod.physical;
    // compose the scaffold source (≤ 7 Hz; it diffuses in the simulation, so this is smooth)
    if (f && this.fieldDirty && now - this.composedAt > 140) {
      this.composedAt = now; this.fieldDirty = false;
      const env = f.env ?? this.lastEnv, N = f.w * f.h;
      if (env) {
        if (!this.field || this.field.length !== N) this.field = new Float32Array(N); else this.field.fill(0);
        const react = st.audioReactive && this.s.audioOn ? 1 + this.audioLevel : 1;
        if (st.enabled) compose(this.field, f.w, f.h, [...this.glyphs, ...this.objGlyphs], i => env[i] === 1 || env[i] === 5, 0.6 * st.influence * st.speed * react);
        this.fieldOn = this.field.some(v => v > 0); this.fieldChanged = true;
      }
    }
    // emergence: compare the biomass with glyph templates every 2 s (a similarity score, may report no match)
    if (f && st.enabled && st.method === "emergence" && now - this.matchAt > 2000) {
      this.matchAt = now;
      const key = `${st.allowed}|${st.size}`;
      if (this.tpl?.key !== key) this.tpl = { key, v: [...[...new Set(st.allowed.replace(/\s/g, ""))].slice(0, 40).map(c => ({ label: c, v: templateOf(textMask(c, 60)) })), ...PROCEDURAL.map(k => ({ label: k, v: templateOf(proceduralMask(k, 60, 3)) }))] };
      this.match = recognise(f.fields.occ, f.w, f.h, this.tpl.v, Math.max(30, st.size));
      this.onChange();
    }
    // simulation adapter (≤ 30 Hz): null when everything is at baseline
    if (now - this.sentAt > 33) {
      this.sentAt = now;
      const k = this.spk, mix = this.spkMix(), live = this.s.audioOn && !!this.input.kind, gp2 = gp * (this.s.mod.reduced ? 0.5 : 1);
      const spk = live ? { vib: Math.min(1, k.lvl * 1.3) * mix.vib * gp2, mode: MODES[k.mode], thump: k.thump * mix.thump * 2.5 * gp2 } : null; k.thump = 0;
      this.sendGrowth();
      const sm = this.active ? toSimMod(this.out, this.fieldOn ? this.field : null, 18, spk) : null;
      if (sm) { const { field, ...rest } = sm; this.host.send("mod", { mod: rest, field: this.fieldChanged ? (this.fieldOn ? field!.slice() : null) : undefined }); this.fieldChanged = false; this.sentNull = false; }
      else if (!this.sentNull) { this.host.send("mod", { mod: null, field: null }); this.sentNull = true; }
    }
    if (this.active) this.host.dirty();
  }
  private fieldChanged = false;
  private growQ: AudioEvent[] = []; private growOn = false;
  /** Structural growth (simulation-level): timestamped events and the control, sent with the modulation; off = everything at 0
   *  so shoots and blooms finish and fade on their own and drifting food returns to its place (the baseline comes back gradually). */
  private sendGrowth() {
    const live = this.s.audioOn && !!this.input.kind;
    if (!live) { this.growQ = []; if (this.growOn) { this.host.send("grow", { off: true }); this.growOn = false; } return; }
    const g = this.mod.growth(this.growQ.splice(0), 1 / Math.max(1, this.host.rate()));
    g.ctl.driftPause = !!this.editor.placing;
    this.host.send("grow", g); this.growOn = true;
  }
  reseed() { this.host.reseed(); }
  /** Live growth telemetry from the simulation (diagnostics view). */
  diagnostics() {
    const g = (this.host.frame() as unknown as { growth?: Record<string, number> } | null)?.growth;
    if (!g) return "No structural growth running (enable audio and play something).";
    const r = (k: string) => (typeof g[k] === "number" ? (Number.isInteger(g[k]) ? g[k] : g[k].toFixed(1)) : "–");
    return `tips ${r("tips")} · births ${r("births")} · events ${r("events")}\nfusion ${r("fusions")}/${r("attempts")} · junctions ${r("junctions")} · blocked ${r("blocked")}\nprimary ${r("primary")} (${r("primaryLen")} cells) · secondary ${r("secondaryLen")} cells · retracted ${r("retracted")}\nrecruited ${r("recruited")} · spawned ${r("spawned")}\nbloom ${r("bloomCells")} cells · order ${r("bloomOrder")} · radius ${r("bloomRadius")} · loops ${r("petalFusions")}\nfood drift max ${r("driftMax")} cells`;
  }

  /** Family weights for the speaker: the chosen family, or Auto's live blend. */
  private famW() {
    const p = this.s.mod.preset; if (p !== "auto" && p !== "custom") return { [p]: 1 } as Partial<Record<Family, number>>;
    if (p === "custom") return Object.fromEntries(FAMILIES.map(f => [f, 1 / 6])) as Record<Family, number>;
    const a = this.mod.autoWeights(), t = FAMILIES.reduce((s, f) => s + a[f], 0) || 1; return Object.fromEntries(FAMILIES.map(f => [f, a[f] / t])) as Record<Family, number>;
  }
  private spkMix() { const w = this.famW(), m = { vib: 0, thump: 0, bulge: 0, jit: 0, ring: 0 }; for (const [f, v] of Object.entries(w)) for (const k in m) (m as Record<string, number>)[k] += (v ?? 0) * SPEAKER[f as Family][k as keyof typeof m]; return m; }
  /** Render-side speaker for this display frame (visual influence only). Null when quiet: the picture is then untouched. */
  speaker(now = performance.now()): Speaker | null {
    if (!this.s.audioOn || !this.input.kind) return null;
    const t = now / 1000, k = this.spk, g = this.s.mod.master * this.s.mod.visual * (this.s.mod.reduced ? 0.5 : 1), m = this.spkMix();
    k.rings = k.rings.filter(r => t - r.t < 0.9);
    const out: Speaker = { bulge: Math.min(1, Math.max(k.bass * 1.4, k.lvl * 0.9)) * m.bulge * g, jit: Math.min(1, k.rough * 3) * m.jit * g, rings: k.rings.map(r => [(t - r.t) * 0.9, r.s * (1 - (t - r.t) / 0.9) * m.ring * g]), t };
    return out.bulge > 0.003 || out.jit > 0.003 || out.rings.length ? out : null;
  }

  /** Biomass per region for the matrix (twice a second). */
  onFrame(f: FrameData, now = performance.now()) {
    if (!this.active) return;
    if (now - this.bioAt > 500) {
      this.bioAt = now; const g = new Float32Array(G), occ = f.fields.occ;
      for (let y = 0; y < f.h; y += 3) for (let x = 0; x < f.w; x += 3) g[Math.min(GH - 1, Math.floor((y * GH) / f.h)) * GW + Math.min(GW - 1, Math.floor((x * GW) / f.w))] += occ[y * f.w + x];
      this.mod.setWorld(f.w, f.h); this.mod.setBiomass(g);
    }
    // visual-only food drift: the drawn food markers wander around their places; the simulation's food stays put
    const md = this.s.mod;
    if (md.driftVisual && !md.driftPhysical && this.s.audioOn && !this.editor.placing) {
      const t = now / 1000, R = md.drift * Math.min(f.w, f.h);
      f.food = f.food.map((q, i) => { const a = t * 0.13 + i * 2.1 + 0.8 * Math.sin(t * 0.07 + i), r = R * (0.6 + 0.4 * Math.sin(t * 0.19 + i * 1.7)); return { ...q, x: q.x + r * Math.cos(a), y: q.y + r * Math.sin(a) }; });
    }
    // visual influence of symbols: show the actual diffused guidance field (simulation data) as a translucent chemical layer
    // (scaled into the food layer's range: it is drawn log-compressed for food levels up to 50)
    const E = f.fields.E;
    if (this.s.sym.enabled && this.s.sym.visual > 0 && E) {
      if (this.ghost?.length !== E.length) this.ghost = new Float32Array(E.length);
      const d = this.ghost; for (let i = 0; i < E.length; i++) d[i] = Math.min(50, E[i] * 45); f.fields.A = d;
    }
  }
  private ghost: Float32Array | null = null;

  /** Render adapter: a modulated copy of the look. The base look (and every slider) is left as it is. */
  look(L: Look): Look {
    const v = this.out?.vis, sv = this.s.sym.enabled ? this.s.sym.visual : 0;
    if (!this.active || (!v && !sv)) return L;
    const o: Look = { ...L };
    if (v) {
      o.trailThickness = L.trailThickness * (1 + 0.45 * Math.max(-1, Math.min(1, v.width)));   // keep silhouettes clean: the speaker supplies the motion
      o.biomassOpacity = Math.min(1, Math.max(0.1, L.biomassOpacity * (1 + 0.35 * v.opacity)));
      o.veinContrast = L.veinContrast * (1 + 0.5 * v.contrast);
      o.bloom = Math.min(L.bloom + 0.3, Math.max(0, L.bloom + 0.3 * v.glow));
      if (v.field > 0.02) { o.chemOn = true; o.chemOpacity = L.chemOn ? Math.min(1, L.chemOpacity * (1 + 0.5 * v.field)) : 0.45 * v.field; }
      if (Math.abs(v.hue) > 0.01) { const c = layerColors(L); o.biomassColor = hue(c.biomass, 14 * v.hue); o.veinColor = hue(c.vein, 10 * v.hue); o.chemColor = hue(c.chem, 18 * v.hue); }
    }
    if (sv > 0) { const c = layerColors(L); o.foodChemOn = true; o.foodChemOpacity = Math.min(1, 1.1 * sv); o.foodChemColor = c.stops[Math.max(0, c.stops.length - 2)]; }   // a pale pastel ghost of the guide
    return o;
  }

  /** Marked debug overlay (never part of exports or recordings: it is drawn on the separate overlay canvas). */
  drawDebug(g: CanvasRenderingContext2D, toScreen: (x: number, y: number) => readonly [number, number, number], dpr: number) {
    if (!this.s.sym.enabled || !this.s.sym.debug) return;
    g.save(); g.setLineDash([4 * dpr, 4 * dpr]); g.lineWidth = dpr; g.font = `${10 * dpr}px ui-monospace, monospace`;
    for (const gl of this.glyphs) {
      const [x, y, s] = toScreen(gl.x, gl.y), L = lifeStage(gl.age, gl.life);
      g.strokeStyle = "rgba(233,213,166,0.6)"; g.strokeRect(x, y, gl.mask.w * s, gl.mask.h * s);
      g.fillStyle = "rgba(233,213,166,0.9)"; g.fillText(`debug · ${gl.mask.label} · ${gl.method} · ${L.stage}`, x, y - 4 * dpr);
    }
    if (this.match) { const [x, y, s] = toScreen(this.match.x, this.match.y); g.strokeStyle = "rgba(181,199,232,0.8)"; g.strokeRect(x, y, this.match.w * s, this.match.h * s); g.fillStyle = "rgba(181,199,232,0.95)"; g.fillText(`debug · similarity ${this.match.score.toFixed(2)} to “${this.match.label}”`, x, y - 4 * dpr); }
    g.restore();
  }

  /** Physical vs base values for the advanced view: mean and max multiplier per destination. */
  actual() {
    const sm = this.out ? toSimMod(this.out, null, 0) : null;
    const st = (a: Float32Array | null | undefined) => { if (!a) return "1.00"; let s = 0, m = -Infinity; for (const v of a) { s += v; m = Math.max(m, v); } return `${(s / a.length).toFixed(2)} (max ${m.toFixed(2)})`; };
    return { sm, rows: sm ? [["Speed ×", st(sm.speed)], ["Deposit ×", st(sm.deposit)], ["Growth ×", st(sm.growth)], ["Extra turning rad", st(sm.noise)], ["Angular corners p", st(sm.jag)], ["Contraction", st(sm.pull)], ["Kick p", st(sm.kick)], ["Diffusion ×", sm.diffusion.toFixed(2)]] : [], vis: this.out?.vis };
  }

  /** Leaving the Living Canvas, or "Reset module": stop capture, clear symbols and blooms, return the simulation to baseline. */
  async shutdown(close = true) {
    if (close) await this.input.close(); else await this.input.stop();
    this.s.audioOn = false; this.s.sym.enabled = false; this.glyphs = []; this.queue = []; this.fx = null; this.pendingEvents = [];
    this.fieldOn = false; this.field = null; this.match = null; this.out = null; this.mod = new Modulator(this.host.seed(), this.s.mod);   // no stale envelopes on return
    this.host.send("mod", { mod: null, field: null }); this.sentNull = true; this.sendGrowth();
    this.onChange();
  }
  /** Offline renders start from a fresh matrix and symbol RNG, so the same file and the same starting state give the same video. */
  resetForOffline() {
    this.mod = new Modulator(this.host.seed(), this.s.mod); this.apply();
    this.rng = (this.host.seed() * 747796405 + 1) >>> 0 || 1; this.glyphs = []; this.queue = []; this.wordIdx = 0; this.glyphId = 0; this.lastSpawn = -1e9;
  }
  takeEvents() { return this.pendingEvents.splice(0); }
  cueLifeFor() { const v = this.cueLife; this.cueLife = 0; return v; }
}

function hue(hex: string, deg: number) {
  const n = parseInt(hex.slice(1), 16), r = ((n >> 16) & 255) / 255, g = ((n >> 8) & 255) / 255, b = (n & 255) / 255;
  const mx = Math.max(r, g, b), mn = Math.min(r, g, b), l = (mx + mn) / 2, d = mx - mn;
  let h = 0, s = 0;
  if (d) { s = d / (1 - Math.abs(2 * l - 1)); h = mx === r ? ((g - b) / d) % 6 : mx === g ? (b - r) / d + 2 : (r - g) / d + 4; h *= 60; }
  h = (h + deg + 360) % 360;
  const c = (1 - Math.abs(2 * l - 1)) * s, x = c * (1 - Math.abs(((h / 60) % 2) - 1)), m = l - c / 2;
  const [R, Gc, B] = h < 60 ? [c, x, 0] : h < 120 ? [x, c, 0] : h < 180 ? [0, c, x] : h < 240 ? [0, x, c] : h < 300 ? [x, 0, c] : [c, 0, x];
  return "#" + [R, Gc, B].map(v => Math.round((v + m) * 255).toString(16).padStart(2, "0")).join("");
}
