// Modulation matrix for Audio Morphogenesis. Pure module: feature frames and events in, bounded modulation out.
// Effective value = bounded(base + Σ depth · curve(envelope) · regionWeight), physical and visual gains separate, both × master.
// Physical output is a coarse grid of per-region multipliers for the simulation (local, never a whole-map pulse unless a
// route asks for "all"); visual output is a set of render-only offsets. Nothing here moves agents or draws shapes directly.
import { follow, type AudioEvent, type FeatureFrame } from "./features.ts";
import type { GrowCtl, GrowEvent } from "../sim/growth.ts";

export const GW = 16, GH = 12, G = GW * GH;   // region grid over the world (25×23 cells per region on the default map)
export const SOURCES = ["rms", "peak", "low", "mid", "high", "centroid", "flux", "onset", "rough", "deriv", "beatPhase", "beatConf", "ioiVar", "sim", "section", "build", "manual"] as const;
export type Source = (typeof SOURCES)[number];
/** Physical destinations change the simulation, visual ones only the picture. */
export const PHYS = ["speed", "deposit", "noise", "jag", "growth", "pull", "kick", "petal", "diffusion"] as const;
export const VIS = ["width", "opacity", "contrast", "hue", "field", "glow"] as const;
export type Dest = (typeof PHYS)[number] | (typeof VIS)[number];
export const DESTS: Dest[] = [...PHYS, ...VIS];
export type Curve = "lin" | "exp" | "thresh";
export type Trigger = "continuous" | "onset" | "beat" | "section" | "manual";
export type Region = "all" | "maskA" | "maskB" | "maskC" | "biomass" | "event";
export type Family = "pulse" | "fracture" | "bloom" | "chop" | "atmosphere" | "percussion";
export const FAMILIES: Family[] = ["pulse", "fracture", "bloom", "chop", "atmosphere", "percussion"];
export const FAMILY_LABEL: Record<Family, string> = { pulse: "Pulse", fracture: "Fracture", bloom: "Bloom", chop: "Sample Chop", atmosphere: "Atmosphere", percussion: "Percussion" };

export interface Route {
  src: Source; dst: Dest; depth: number;          // depth −1..1 (bipolar)
  curve: Curve; threshold: number;                // threshold: input below it counts as 0 (all curves), the "thresh" curve is a gate
  attack: number; release: number;               // seconds
  region: Region; trigger: Trigger; cooldown: number;
  cls?: keyof AudioEvent["cls"];                  // onset routes: weight the event by this class confidence
  mute?: boolean; family?: Family;
}

/** Range of each destination at |value| = 1. Every destination is clamped: no runaway, no negative rates. */
const RANGE: Record<Dest, number> = { speed: 0.5, deposit: 0.9, noise: 1.2, jag: 1, growth: 1.5, pull: 1, kick: 1, petal: 1, diffusion: 0.5, width: 0.9, opacity: 0.35, contrast: 0.5, hue: 1, field: 1, glow: 0.3 };

const r = (src: Source, dst: Dest, depth: number, o: Partial<Route> = {}): Route => ({ src, dst, depth, curve: "lin", threshold: 0.05, attack: 0.05, release: 0.3, region: "all", trigger: "continuous", cooldown: 0, ...o });
/** Initial tuning suggestions (AUDIO.md), not settings measured on any track. Tune with the supplied stems. */
/** Owner's choice: every family but fracture acts harder on the organism (events, shoots, envelopes). */
const BOOST = 1.5;
export const PRESETS: Record<Family, Route[]> = {
  // low band and low onsets swell the transport locally: thicker deposits and a little growth where the biomass is
  pulse: [r("low", "deposit", 1, { attack: 0.05, release: 0.25, region: "biomass" }), r("onset", "growth", 0.6, { trigger: "onset", cls: "pulse", attack: 0.04, release: 0.35, region: "event" }),
    r("low", "width", 0.8, { attack: 0.05, release: 0.3 }), r("low", "opacity", 0.4, { attack: 0.06, release: 0.35 })],
  // crunchy, noisy mid/high flux: short jagged agent paths in seeded regions; sharper vein contrast, not flicker
  fracture: [r("rough", "jag", 0.9, { attack: 0.02, release: 0.18, region: "maskA", threshold: 0.15 }), r("flux", "noise", 0.6, { attack: 0.02, release: 0.15, region: "maskA" }),
    r("high", "speed", 0.3, { attack: 0.03, release: 0.2, region: "maskA" }), r("rough", "contrast", 0.5, { attack: 0.03, release: 0.25 })],
  // sustained build plus a strong section change opens petal scaffolds around live junctions; slow translucent field
  bloom: [r("section", "petal", 1, { trigger: "section", attack: 0.4, release: 3, cooldown: 1.5, region: "biomass" }), r("build", "growth", 0.5, { attack: 1, release: 3, region: "biomass" }),
    r("build", "field", 0.6, { attack: 1.2, release: 3 }), r("build", "glow", 0.5, { attack: 1, release: 2.5 })],
  // irregular onsets: short hub contractions and packet trains (growth/pump); routes only mark the fragment's region. No kick / pull:
  // heading kicks and region-centre contraction tore the network into jagged orphan blobs (gate A audit); both stay available in the matrix. A short local lurch (bounded speed) marks each chop.
  chop: [r("onset", "deposit", 0.5, { trigger: "onset", attack: 0.02, release: 0.18, region: "event" }), r("onset", "speed", 1, { trigger: "onset", attack: 0.01, release: 0.1, region: "event" }),
    r("onset", "opacity", 0.15, { trigger: "onset", attack: 0.02, release: 0.12 })],
  // sustained energy with little flux: broad slow expansion and a restrained colour drift
  atmosphere: [r("rms", "field", 0.7, { attack: 1.5, release: 3 }), r("centroid", "hue", 0.5, { attack: 2, release: 4 }), r("rms", "diffusion", 0.4, { attack: 2, release: 4 }),
    r("rms", "growth", 0.3, { attack: 2, release: 4, region: "biomass" })],
  // high-band transients: small local microbranch bursts, rate-capped, no flashing
  percussion: [r("high", "deposit", 0.3, { attack: 0.01, release: 0.1, region: "event", trigger: "onset", cls: "perc" }),
    r("high", "speed", 0.45, { attack: 0.02, release: 0.12, region: "maskB" })],   // bright hits quicken their regions (bounded speed, no heading kicks)
};
export const presetRoutes = (f: Family) => PRESETS[f].map(x => ({ ...x, family: f }));

export interface ModSettings {
  master: number; physical: number; visual: number;   // 0..1 gains
  attackScale: number; releaseScale: number;          // multiply every route's attack / release
  silenceReturn: number;                              // seconds to drift back to baseline after silence or source loss
  preset: Family | "auto" | "custom";
  routes: Route[];                                    // the custom matrix (or a copy of a preset, editable)
  manual: number;                                     // value of the "manual" source
  reduced: boolean;                                   // reduced motion: caps physical and visual depth
  amounts: Record<Family, number>;                    // per-family amount 0..1: families blend, none is exclusive
  strength: 0 | 1 | 2;                                // subtle / network-preserving / aggressive
  spatial: "local" | "global" | "both";               // where events grow: near their region, anywhere on the organism, or alternating
  fusion: boolean; fusionR: number; persistence: number; reinforce: number; budget: number; shootSpeed: number; branch: number; angular: number;
  bloomRate: number; curl: number; extent: number;
  drift: number; driftPhysical: boolean; driftVisual: boolean;
  sigSpeed: number; sigAtten: number;                 // signal propagation speed (cells/s) and attenuation length (cells)
  chopContract: number;                               // sample chop contraction behind each chopped wave, 0..1
  contract: number; flow: number; segments: number; ripple: number; rippleR: number; cohesion: number; tipDisperse: number; conversion: number;   // rhythmic transport (sim/pump.ts)
  warp: number;                                       // canvas displacement drawn from the same hub ripples (picture only)
}
export const DEFAULT_SETTINGS: ModSettings = { master: 0.8, physical: 0.7, visual: 0.7, attackScale: 1, releaseScale: 1, silenceReturn: 2, preset: "auto", routes: presetRoutes("pulse"), manual: 0, reduced: false,
  amounts: { pulse: 0.8, fracture: 0.8, bloom: 0.8, chop: 0.8, atmosphere: 0.8, percussion: 0.8 }, strength: 1, spatial: "local",
  fusion: true, fusionR: 4, persistence: 20, reinforce: 0.6, budget: 120, shootSpeed: 0.9, branch: 0.35, angular: 0.5, bloomRate: 1, curl: 1, extent: 90, drift: 0.02, driftPhysical: false, driftVisual: false, sigSpeed: 140, sigAtten: 150, chopContract: 0.5,
  contract: 0.35, flow: 45, segments: 2, ripple: 0.5, rippleR: 110, cohesion: 0.45, tipDisperse: 0.6, conversion: 0.5, warp: 1 };

/** Seeded, stable spatial mask: smooth noise over the region grid. */
export function regionMask(seed: number, which: number) {
  let s = (seed * 2654435761 + which * 40503) >>> 0 || 1;
  const rnd = () => { s ^= s << 13; s >>>= 0; s ^= s >>> 17; s ^= s << 5; s >>>= 0; return s / 4294967296; };
  const waves = Array.from({ length: 4 }, () => ({ a: rnd() * 6.28, f: 0.25 + rnd() * 0.5, ph: rnd() * 6.28 }));
  const m = new Float32Array(G);
  for (let y = 0; y < GH; y++) for (let x = 0; x < GW; x++) {
    let v = 0; for (const w of waves) v += Math.cos((x * Math.cos(w.a) + y * Math.sin(w.a)) * w.f + w.ph);
    m[y * GW + x] = Math.min(1, Math.max(0, (v / 4 + 0.15) * 2.2));
  }
  return m;
}
const hash = (a: number, b: number) => { let x = Math.imul(a ^ 0x9e3779b9, 0x85ebca6b) ^ Math.imul(b + 0x632be5ab, 0xc2b2ae35); x ^= x >>> 15; return (Math.imul(x, 0x27d4eb2f) >>> 0) / 4294967296; };
const curveOf = (c: Curve, x: number, th: number) => { const v = Math.max(0, (x - th) / (1 - th + 1e-6)); return c === "exp" ? v * v : c === "thresh" ? (x >= th ? 1 : 0) : v; };

export interface ModOutput {
  phys: Record<(typeof PHYS)[number], Float32Array>;  // per-region values −1..1 (already × gains); 0 = baseline
  vis: Record<(typeof VIS)[number], number>;          // −1..1 (× gains)
}

export class Modulator {
  settings: ModSettings;
  readonly seed: number;
  private masks: Float32Array[];
  private env: Float32Array[] = [];          // per route, per region
  private trig: number[] = [];               // last trigger time per route (cooldown)
  private target: Float32Array[] = [];       // onset-triggered targets decay toward 0 through the release
  private last: FeatureFrame | null = null; private lastT = -1; private lastPhase = 0;
  private bio = new Float32Array(G).fill(1);  // biomass per region, 0..1
  private rate = 0;
  // beat-drop detector: sustained energy (~0.6 s) against the slow background (~6 s); a drop is a sudden sustained jump
  private eMid = 0; private eSlow = 0; private eT = 0; private dropAt = -1e9; private drops: { t: number; s: number }[] = [];
  dropCount = 0;
  /** A drop on demand, as strong as a big detected one. */
  triggerDrop(s = 1.3) { const t = (this.last?.t ?? 0) + 1e-3 * (this.dropCount + 1); this.dropAt = t; this.dropCount++; if (this.drops.length < 4) this.drops.push({ t, s }); }
  private auto: Record<Family, number> = { pulse: 0.3, fracture: 0, bloom: 0, chop: 0, atmosphere: 0.3, percussion: 0 };
  private bloomGrow: { x: number; y: number; t: number }[] = [];
  private manualFire = false;
  private worldW = 400; private worldH = 280;
  constructor(seed: number, settings: ModSettings = DEFAULT_SETTINGS) {
    this.seed = seed; this.settings = { ...settings, routes: settings.routes.map(x => ({ ...x })) };
    this.masks = [regionMask(seed, 1), regionMask(seed, 2), regionMask(seed, 3)];
  }
  setWorld(w: number, h: number) { this.worldW = w; this.worldH = h; }
  /** Biomass per region from the simulation's occupancy (downsampled by the caller), used by "biomass" and "event" regions. */
  setBiomass(b: Float32Array) { let mx = 1e-6; for (const v of b) mx = Math.max(mx, v); for (let i = 0; i < G; i++) this.bio[i] = Math.min(1, b[i] / mx); }
  fireManual() { this.manualFire = true; }
  /** Routes actually in effect: the custom matrix, one preset, or every family weighted by Auto's confidence. */
  routes(): Route[] {
    const s = this.settings;
    if (s.preset === "custom") return s.routes;
    const a = (f: Family) => Math.max(0, Math.min(1, s.amounts?.[f] ?? 1)) / 0.8;   // 0.8 (default) = the preset as tuned
    if (s.preset !== "auto") return presetRoutes(s.preset).map(x => ({ ...x, depth: x.depth * Math.min(1.25, a(s.preset as Family)) }));
    return FAMILIES.flatMap(f => presetRoutes(f).map(x => ({ ...x, depth: x.depth * this.auto[f] * a(f) })));
  }
  autoWeights() { return { ...this.auto }; }

  private weight(region: Region, i: number) {
    switch (region) {
      case "all": return 1;
      case "maskA": return this.masks[0][i]; case "maskB": return this.masks[1][i]; case "maskC": return this.masks[2][i];
      case "biomass": return this.bio[i];
      case "event": return 0;   // filled per event
    }
  }
  /** Stable region for an event: repeated fragments (same motif id) land on the same place among the regions with biomass. */
  private eventCentre(ev: AudioEvent, salt: number) {
    const live: number[] = []; for (let i = 0; i < G; i++) if (this.bio[i] > 0.15) live.push(i);
    const pool = live.length ? live : Array.from({ length: G }, (_, i) => i);
    return pool[Math.floor(hash(this.seed + salt, ev.motif >= 0 ? ev.motif : Math.floor(ev.t * 7)) * pool.length)];
  }

  /** Advances every envelope to the frame's timestamp. `events` are the transients detected up to this frame. */
  update(f: FeatureFrame, events: AudioEvent[]) {
    const dt = this.lastT < 0 ? 0.0116 : Math.min(0.25, Math.max(0, f.t - this.lastT));
    this.lastT = f.t; this.step(f, events, dt);
  }
  /** No input (source stopped, paused, disabled): drift back to baseline over the silence-return time. */
  idle(dt: number) { this.step(null, [], dt); }

  private step(f: FeatureFrame | null, events: AudioEvent[], dt: number) {
    const s = this.settings, silent = !f || f.silence > 0;
    // Auto: blend families by what the music is doing right now (confidences, smoothed over ~2 s)
    if (f) {
      this.rate = follow(this.rate, dt > 0 ? events.length / dt : 0, dt, 0.8, 1.5); // onsets per second
      const evRate = events.length, chopConf = events.reduce((m, e) => Math.max(m, e.cls.chop), 0);
      const goal: Record<Family, number> = {
        pulse: Math.min(1, f.low * 1.2) * (0.5 + 0.5 * f.beatConf), fracture: Math.min(1, f.rough * 1.5) * Math.min(1, (f.mid + f.high) * 1.2),
        bloom: Math.min(1, f.build * 1.5 + Math.max(0, f.section - 0.6)), chop: Math.min(1, f.ioiVar * 1.4 + chopConf * 0.3) * (evRate || f.onset ? 1 : 0.85),
        atmosphere: Math.min(1, f.rms * (1 - f.flux) * 1.4), percussion: Math.min(1, this.rate / 5) * Math.min(1, f.centroid * 1.5 + f.high),
      };
      for (const k of FAMILIES) this.auto[k] = follow(this.auto[k], silent ? 0 : goal[k], dt, 1.5, 2.5);
      // raw (un-normalised) energy: the normalised bands adapt to a quiet intro and would hide the jump; ratios are gain-independent
      // (silence freezes them: a drop after a pause is measured against the music before it, and pressing play is not a drop)
      const en = 0.5 * f.level + 0.5 * f.lowRaw, slow = this.eSlow;
      if (!silent) { this.eMid += (en - this.eMid) * Math.min(1, dt / 0.6); this.eSlow += (en - this.eSlow) * Math.min(1, dt / 6); this.eT += dt; }
      if (!silent && this.eT > 6 && this.eMid > 2.2 * slow && this.eMid > 1e-3 && f.t - this.dropAt > 10) {   // 6 s to learn the background first
        this.dropAt = f.t; this.dropCount++; if (this.drops.length < 4) this.drops.push({ t: f.t, s: Math.min(1.5, 0.6 + (this.eMid / Math.max(1e-4, slow) - 2.2) * 0.15) });
      }
    }
    const routes = this.routes();
    while (this.env.length < routes.length) { this.env.push(new Float32Array(G)); this.target.push(new Float32Array(G)); this.trig.push(-1e9); }
    const t = f?.t ?? this.lastT;
    const beatWrap = !!f && f.beatConf > 0.4 && f.beatPhase < this.lastPhase - 0.5; if (f) this.lastPhase = f.beatPhase;
    const sectionHit = !!f && f.section > 0.82 && (this.last?.section ?? 0.5) <= 0.82 && f.build > 0.15;
    routes.forEach((ro, k) => {
      const env = this.env[k], tg = this.target[k];
      // in silence every route returns to baseline within the silence-return time (5 time constants, then snapped to 0)
      const att = ro.attack * s.attackScale, rel = silent ? s.silenceReturn / 5 : ro.release * s.releaseScale;
      if (ro.mute || !f) { for (let i = 0; i < G; i++) { tg[i] = 0; env[i] = follow(env[i], 0, dt, att, rel); if (Math.abs(env[i]) < 0.01) env[i] = 0; } return; }
      if (ro.trigger === "continuous") {
        const x = ro.src === "manual" ? s.manual : f[ro.src as keyof FeatureFrame] as number;
        const v = curveOf(ro.curve, silent && ro.src !== "manual" ? 0 : x, ro.threshold);
        for (let i = 0; i < G; i++) tg[i] = v * this.weight(ro.region, i);
      } else {
        // one-shot triggers: set a target spike, which decays through the release
        const fire = (strength: number, centre: number | null) => {
          if (t - this.trig[k] < ro.cooldown) return; this.trig[k] = t;
          for (let i = 0; i < G; i++) {
            let w = this.weight(ro.region, i);
            if (centre !== null) { const dx = (i % GW) - (centre % GW), dy = Math.floor(i / GW) - Math.floor(centre / GW); w = Math.exp(-(dx * dx + dy * dy) / 2.2); }
            tg[i] = Math.max(tg[i], strength * w);
          }
          if (ro.dst === "petal") { const c = centre ?? this.strongest(); this.bloomGrow.push({ x: ((c % GW) + 0.5) * this.worldW / GW, y: (Math.floor(c / GW) + 0.5) * this.worldH / GH, t }); }
        };
        if (ro.trigger === "onset") for (const e of events) { const st = e.strength * (ro.cls ? e.cls[ro.cls] : 1); if (st > ro.threshold) fire(curveOf(ro.curve, st, 0), ro.region === "event" ? this.eventCentre(e, k) : null); }
        if (ro.trigger === "beat" && beatWrap) fire(1, null);
        if (ro.trigger === "section" && sectionHit) fire(1, ro.region === "event" || ro.dst === "petal" ? this.strongest() : null);
        if (ro.trigger === "manual" && this.manualFire) fire(1, null);
        for (let i = 0; i < G; i++) tg[i] = follow(tg[i], 0, dt, 1e-3, Math.max(0.02, rel * 0.5));
      }
      for (let i = 0; i < G; i++) { env[i] = follow(env[i], tg[i], dt, att, rel); if (silent && Math.abs(env[i]) < 0.01) env[i] = 0; }
    });
    this.manualFire = false;
    if (f) this.last = f;
  }
  /** How much each family's structural growth is wanted right now (preset or Auto weight × amount), 0..1. */
  familyWeight(f: Family) {
    const s = this.settings, a = Math.max(0, Math.min(1, s.amounts?.[f] ?? 0.8));
    return s.preset === "auto" ? Math.min(1, this.auto[f] * 2) * a : s.preset === f ? Math.max(a, 0.5) : s.preset === "custom" ? a * 0.5 : a * 0.25;
  }
  /** Structural growth for the simulation: timestamped events (kept off-grid, each used once) and the continuous control.
   *  Percussive and chopped onsets become shoots near their event region; section changes and onsets during a build feed the bloom tree. */
  growth(events: AudioEvent[], spt: number): { ctl: GrowCtl; events: GrowEvent[] } {
    const s = this.settings, red = s.reduced ? 0.5 : 1, gp = s.master * s.physical * red, W = (f: Family) => this.familyWeight(f) * gp;
    const lvl = (f: Family) => { let m = 0; this.routes().forEach((ro, k) => { if ((ro.family ?? null) === f && !ro.mute && this.env[k]) for (const v of this.env[k]) m = Math.max(m, Math.abs(v * ro.depth)); }); return Math.min(1, m); };
    const out: GrowEvent[] = [], FW = (f: Family) => this.familyWeight(f) * s.master * BOOST;   // waves start without the physical gain: visual-only still shows them
    events.forEach((e, n) => {
      const unc = e.cls.perc + e.cls.chop < 0.05 ? 0.4 : 0;   // too early to classify (no rhythm history yet): either family may take it
      const pc = (e.cls.perc + unc) * FW("percussion"), ch = (e.cls.chop + unc) * FW("chop"), pu = (e.cls.pulse + unc) * FW("pulse"), local = s.spatial === "local" || (s.spatial === "both" && n % 2 === 0);
      const c = local ? this.eventCentre(e, 99) : -1, x = c < 0 ? -1 : ((c % GW) + 0.5) * this.worldW / GW, y = c < 0 ? -1 : (Math.floor(c / GW) + 0.5) * this.worldH / GH;
      if (pu > 0.05) out.push({ t: e.t, kind: "pulse", s: Math.min(1.6, e.strength * pu * 1.5), x, y });   // bass hit: every node beats
      if (Math.max(pc, ch) > 0.05) out.push({ t: e.t, kind: ch > pc ? "chop" : "perc", s: Math.min(1.6, e.strength * Math.max(pc, ch) * 1.5), x, y, m: e.motif });
      const b = W("bloom") * BOOST * (this.last?.build ?? 0); if (b > 0.1) out.push({ t: e.t, kind: "bloom", s: 0.5 * e.strength * b, x, y });   // onsets during a build accelerate the bloom
    });
    for (const r of this.bloomGrow.splice(0)) out.push({ t: r.t, kind: "bloom", s: 1, x: r.x, y: r.y });
    for (const d of this.drops.splice(0)) if (gp > 0) out.push({ t: d.t, kind: "drop", s: d.s * Math.min(1, gp * 1.25), x: -1, y: -1 });   // whatever the family: a drop vitalises the organism
    const f = this.last, silent = !f || f.silence > 0;
    return {
      ctl: {
        perc: W("percussion") * BOOST, chop: W("chop") * BOOST, bloom: W("bloom") * BOOST, bloomDrive: silent ? 0 : Math.min(1, (f!.build * 1.4 + Math.max(0, f!.section - 0.55) + 0.4 * f!.rms) * BOOST) * Math.min(1, this.familyWeight("bloom") * 1.5),
        pulse: Math.min(1, lvl("pulse") * gp * 1.2 * BOOST), atmos: Math.min(1, lvl("atmosphere") * gp * 1.4 * BOOST), fracture: Math.min(1, lvl("fracture") * gp * 1.6),
        bloomRate: s.bloomRate, curl: s.curl, extent: s.extent, activity: Math.min(1, this.rate / 4),
        fusion: s.fusion, fusionR: s.fusionR, persistence: s.persistence, reinforce: s.reinforce, mode: s.strength, speed: s.shootSpeed, branch: s.branch, angular: s.angular,
        budget: s.budget, drift: s.driftPhysical ? s.drift : 0, driftPause: false, spt, phys: gp, vis: s.master * s.visual * red, sigSpeed: s.sigSpeed, sigAtten: s.sigAtten, chopContract: s.chopContract,
        contract: s.contract, flow: s.flow, segments: s.segments, ripple: s.ripple, rippleR: s.rippleR, cohesion: s.cohesion, tipDisperse: s.tipDisperse, conversion: s.conversion,
      }, events: out,
    };
  }
  private strongest() { let b = 0; for (let i = 1; i < G; i++) if (this.bio[i] > this.bio[b]) b = i; return b; }

  /** Combines every route into bounded per-destination values. Gains: master × physical / visual (reduced motion halves both). */
  output(): ModOutput {
    const s = this.settings, routes = this.routes(), red = s.reduced ? 0.5 : 1;
    const gp = s.master * s.physical * red, gv = s.master * s.visual * red;
    const phys = Object.fromEntries(PHYS.map(d => [d, new Float32Array(G)])) as ModOutput["phys"];
    const vis = Object.fromEntries(VIS.map(d => [d, 0])) as ModOutput["vis"];
    routes.forEach((ro, k) => {
      const env = this.env[k]; if (!env || ro.mute) return;
      if ((PHYS as readonly string[]).includes(ro.dst)) { const a = phys[ro.dst as (typeof PHYS)[number]]; for (let i = 0; i < G; i++) a[i] += ro.depth * env[i]; }
      else { let m = 0; for (let i = 0; i < G; i++) m = Math.max(m, Math.abs(env[i])); vis[ro.dst as (typeof VIS)[number]] += ro.depth * m; }
    });
    for (const d of PHYS) { const a = phys[d]; for (let i = 0; i < G; i++) a[i] = Math.max(-1, Math.min(1, a[i])) * gp; }
    for (const d of VIS) vis[d] = Math.max(-1, Math.min(1, vis[d])) * gv;
    return { phys, vis };
  }
}

/** Engine-facing modulation: per-region multipliers and additive terms, each bounded. `null` when everything is at baseline,
 *  so a silent or disabled module leaves the simulation byte-for-byte unchanged. */
export interface SimMod {
  gw: number; gh: number;
  speed: Float32Array; deposit: Float32Array; growth: Float32Array;   // multipliers
  noise: Float32Array; jag: Float32Array; pull: Float32Array;         // additive rad/tick, probability, steering share
  kick: Float32Array | null;                                          // probability of a sharp heading change; the engine keeps the peak until a tick uses it
  diffusion: number;                                                  // global trail diffusion multiplier
  field: Float32Array | null; fieldWeight: number;                    // scaffold attractant source (symbols) and its sensing weight
}
export function toSimMod(o: ModOutput, field: Float32Array | null, fieldWeight: number): SimMod | null {
  const P = o.phys, R = RANGE;
  const mk = (a: Float32Array, f: (v: number) => number) => { const b = new Float32Array(G); for (let i = 0; i < G; i++) b[i] = f(a[i]); return b; };
  let any = !!field && fieldWeight > 0;
  for (const d of PHYS) if (d !== "petal") for (const v of P[d]) if (Math.abs(v) > 1e-4) { any = true; break; }
  if (!any) return null;
  const kickAny = P.kick.some(v => Math.abs(v) > 1e-3);
  return {
    gw: GW, gh: GH,
    speed: mk(P.speed, v => 1 + R.speed * v), deposit: mk(P.deposit, v => Math.max(0.1, 1 + R.deposit * v)), growth: mk(P.growth, v => Math.max(0, 1 + R.growth * v)),
    noise: mk(P.noise, v => Math.max(0, R.noise * v)), jag: mk(P.jag, v => Math.max(0, Math.min(0.35, 0.35 * v))), pull: mk(P.pull, v => Math.max(0, Math.min(0.5, 0.5 * v))),
    kick: kickAny ? mk(P.kick, v => Math.max(0, Math.min(0.9, 0.9 * Math.abs(v)))) : null,
    diffusion: Math.max(0.5, Math.min(1.5, 1 + R.diffusion * (P.diffusion.reduce((s, v) => s + v, 0) / G))),
    field: field && fieldWeight > 0 ? field : null, fieldWeight,
  };
}
