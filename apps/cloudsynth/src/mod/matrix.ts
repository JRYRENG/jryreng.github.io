// Modulation engine: environment, audio-analysis and music sources -> synthesis, effects, weather-voice
// and simulation targets. Sources are normalised; targets have safe ranges and log/linear scales.
// Each route belongs to a domain (env->sound, sound->env, env->env) scaled by its own influence control.
// Pure functions: unit-tested, and reused by offline rendering.
import { sampleModeIndex } from "../audio/dsp/sampler.ts";
import type { Instrument, ModRoute, Influence, MorphAnchor, WaveWeights, SynthParams, Sky } from "../state/project.ts";
import { DEFAULT_ENGINE, type EngineParams } from "../audio/dsp/synth.ts";
import type { EnvVars } from "../world/environment.ts";
export type { EnvVars };

export interface AudioFeatures { rms: number; low: number; mid: number; high: number; centroid: number; flux: number; onset: number; beat: number; width: number }
export const AUDIO_KEYS: (keyof AudioFeatures)[] = ["rms", "low", "mid", "high", "centroid", "flux", "onset", "beat", "width"];
export const emptyAudio = (): AudioFeatures => ({ rms: 0, low: 0, mid: 0, high: 0, centroid: 0, flux: 0, onset: 0, beat: 0, width: 0 });
export interface MusicVars { tension: number; density: number; phrase: number; chordChange: number }

type Scale = "lin" | "log";
interface TargetDef { label: string; min: number; max: number; scale: Scale; base: (i: Instrument) => number }
const sp = (i: Instrument) => i.synth;
export const TARGETS: Record<string, TargetDef> = {
  "synth.cutoff": { label: "Filter cutoff", min: 60, max: 16000, scale: "log", base: i => sp(i).filter.cutoff },
  "synth.resonance": { label: "Resonance", min: 0, max: 0.95, scale: "lin", base: i => sp(i).filter.resonance },
  "synth.brightness": { label: "Brightness (oct)", min: -3, max: 3, scale: "lin", base: () => 0 },
  "synth.gain": { label: "Gain", min: 0, max: 1, scale: "lin", base: i => sp(i).gain },
  "synth.detune": { label: "Detune (cents)", min: 0, max: 60, scale: "lin", base: i => sp(i).supersaw.detune },
  "synth.sub": { label: "Sub level", min: 0, max: 1, scale: "lin", base: i => sp(i).sub.level },
  "synth.layers": { label: "Octave layer", min: 0, max: 1, scale: "lin", base: () => 0 },
  "synth.attack": { label: "Attack (s)", min: 0.001, max: 6, scale: "log", base: i => sp(i).ampEnv.a },
  "synth.release": { label: "Release (s)", min: 0.02, max: 10, scale: "log", base: i => sp(i).ampEnv.r },
  "synth.lfoRate": { label: "LFO rate (Hz)", min: 0.01, max: 12, scale: "log", base: i => sp(i).lfo1.rate },
  "synth.drift": { label: "Pitch drift (cents)", min: 0, max: 40, scale: "lin", base: i => sp(i).drift },
  "synth.pan": { label: "Pan", min: -1, max: 1, scale: "lin", base: () => 0 },
  "synth.noise": { label: "Noise", min: 0, max: 1, scale: "lin", base: i => sp(i).noise.level },
  "synth.drive": { label: "Drive", min: 0, max: 1, scale: "lin", base: i => sp(i).filter.drive },
  "synth.wavetable": { label: "Wavetable position", min: 0, max: 1, scale: "lin", base: i => sp(i).wavetable.position },
  "synth.width": { label: "Stereo width", min: 0, max: 1.5, scale: "lin", base: () => 1 },
  "synth.morph": { label: "Morph (day shift)", min: -0.25, max: 0.25, scale: "lin", base: i => sp(i).morph.shift },
  "synth.fm": { label: "FM index", min: 0, max: 4, scale: "lin", base: i => sp(i).fm.index },
  "synth.ring": { label: "Ring mod", min: 0, max: 1, scale: "lin", base: i => sp(i).ring.mix },
  "fx.reverb": { label: "Reverb send", min: 0, max: 1, scale: "lin", base: i => i.mix.reverb },
  "fx.delay": { label: "Delay send", min: 0, max: 1, scale: "lin", base: i => i.mix.delay },
  "fx.chorus": { label: "Chorus send", min: 0, max: 1, scale: "lin", base: i => i.mix.chorus },
  "voice.rain": { label: "Rain voice", min: 0, max: 1, scale: "lin", base: () => 0 },
  "voice.wind": { label: "Wind voice", min: 0, max: 1, scale: "lin", base: () => 0 },
  "sim.pressure": { label: "Note pressure waves", min: 0, max: 3, scale: "lin", base: () => 1 },
  "sim.energy": { label: "Music light energy", min: 0, max: 3, scale: "lin", base: () => 0.3 },
  "sim.light": { label: "Edge light", min: 0, max: 3, scale: "lin", base: () => 0 },
  "sim.condense": { label: "Sound condenses cloud", min: 0, max: 3, scale: "lin", base: () => 0 },
  "sim.turbulence": { label: "Turbulence boost", min: 0, max: 1, scale: "lin", base: () => 0 },
  "sim.rain": { label: "Rain bias", min: 0, max: 1, scale: "lin", base: () => 0 },
};

export function sourceLabel(s: string) { return s.replace(/^env\./, "sky: ").replace(/^audio\./, "audio: ").replace(/^music\./, "music: "); }

export type Domain = "env2sound" | "sound2env" | "env2env" | "sound2sound";
export function domainOf(r: Pick<ModRoute, "source" | "target">): Domain {
  const fromEnv = r.source.startsWith("env."), toEnv = r.target.startsWith("sim.");
  if (fromEnv) return toEnv ? "env2env" : "env2sound";
  return toEnv ? "sound2env" : "sound2sound";
}

const clamp = (v: number, a: number, b: number) => (v < a ? a : v > b ? b : Number.isFinite(v) ? v : a);
function norm(t: TargetDef, v: number) { return t.scale === "log" ? Math.log(clamp(v, t.min, t.max) / t.min) / Math.log(t.max / t.min) : (clamp(v, t.min, t.max) - t.min) / (t.max - t.min); }
function denorm(t: TargetDef, n: number) { n = clamp(n, 0, 1); return clamp(t.scale === "log" ? t.min * Math.pow(t.max / t.min, n) : t.min + n * (t.max - t.min), t.min, t.max); }
export function curve(c: ModRoute["curve"], x: number) {
  const s = Math.sign(x), a = Math.min(1, Math.abs(x));
  switch (c) { case "exp": return s * a * a; case "smooth": return s * a * a * (3 - 2 * a); case "invert": return 1 - x; default: return x; }
}

export interface Sources { env: EnvVars; audio: AudioFeatures; music: MusicVars }
export function readSource(src: string, S: Sources) {
  const [ns, key] = src.split(".");
  const o = (ns === "env" ? S.env : ns === "audio" ? S.audio : ns === "music" ? S.music : null) as Record<string, number> | null;
  return o ? o[key] ?? 0 : 0;
}

/** Route smoothing state: one-pole per route so modulation never steps. */
export class ModState {
  values = new Map<string, number>();
  smooth(id: string, x: number, tau: number, dt: number) {
    const prev = this.values.get(id); if (prev === undefined || tau <= 0) { this.values.set(id, x); return x; }
    const y = prev + (x - prev) * (1 - Math.exp(-dt / Math.max(1e-3, tau))); this.values.set(id, y); return y;
  }
}

/** Sum of contributions per target, in normalised units, for one instrument (or "*" for the sky). */
export function contributions(routes: ModRoute[], instrumentId: string, S: Sources, inf: Influence, st: ModState | null, dt: number) {
  const out = new Map<string, number>();
  for (const r of routes) {
    if (!r.enabled || !TARGETS[r.target]) continue;
    if (r.instrument !== "*" && r.instrument !== instrumentId) continue;
    const d = domainOf(r), k = d === "env2sound" ? inf.env2sound : d === "sound2env" ? inf.sound2env : d === "env2env" ? inf.env2env : 1;
    let x = curve(r.curve, readSource(r.source, S)) * r.amount * k;
    if (st) x = st.smooth(`${instrumentId}:${r.id}`, x, r.smooth, dt);
    out.set(r.target, (out.get(r.target) ?? 0) + x);
  }
  return out;
}

/** Value of a target after modulation (natural units, inside its safe range). */
export function modulated(target: string, base: number, c: Map<string, number>) {
  const t = TARGETS[target]; const add = c.get(target) ?? 0;
  if (!t) return base;
  return denorm(t, norm(t, base) + add);
}

// ---------- time of day -> waveform weights ----------
/** Piecewise interpolation between sorted anchors on the day circle, smoothstep-eased; sums to 1. */
export function morphWeights(anchors: MorphAnchor[], t: number): WaveWeights {
  const A = [...anchors].sort((a, b) => a.t - b.t);
  if (!A.length) return [1, 0, 0, 0, 0, 0];
  t = ((t % 1) + 1) % 1;
  let i = A.findIndex(a => a.t > t); if (i < 0) i = A.length;
  const a = A[(i - 1 + A.length) % A.length], b = A[i % A.length];
  let span = b.t - a.t; if (span <= 0) span += 1;
  let u = t - a.t; if (u < 0) u += 1;
  const f0 = span > 0 ? u / span : 0, f = f0 * f0 * (3 - 2 * f0);
  const w = a.w.map((x, k) => Math.max(0, x + (b.w[k] - x) * f)) as WaveWeights;
  const s = w.reduce((p, q) => p + q, 0) || 1;
  return w.map(x => x / s) as WaveWeights;
}

const LFO_SHAPES = ["sine", "triangle", "saw", "square", "random", "smooth"];
const FILTERS = ["lp", "bp", "hp", "notch"];

/** Full engine parameters for one instrument under its sky's current conditions. */
export function engineParams(ins: Instrument, sky: Sky, c: Map<string, number>): EngineParams {
  const s: SynthParams = ins.synth;
  const shift = modulated("synth.morph", s.morph.shift, c);
  const weights = s.morph.follow ? morphWeights(s.morph.anchors, sky.timeOfDay + shift) : (s.morph.manual.slice() as WaveWeights);
  const bright = modulated("synth.brightness", 0, c);
  const cutoff = clamp(modulated("synth.cutoff", s.filter.cutoff, c) * Math.pow(2, bright), 40, 18000);
  const lfoRate = modulated("synth.lfoRate", s.lfo1.rate, c), rateK = lfoRate / Math.max(1e-3, s.lfo1.rate);
  const lf = (l: SynthParams["lfo1"], rk: number) => [LFO_SHAPES.indexOf(l.shape), clamp(l.rate * rk, 0.005, 20), l.pitch, l.filter, l.pan, l.amp, l.morph];
  const detune = modulated("synth.detune", s.supersaw.detune, c);
  const out: EngineParams = {
    ...DEFAULT_ENGINE,
    weights, pulseWidth: s.pulseWidth,
    ssVoices: s.supersaw.voices, ssDetune: detune, ssSpread: s.supersaw.spread,
    uniVoices: s.unison.voices, uniDetune: s.unison.detune * (detune / Math.max(1, s.supersaw.detune)), uniSpread: s.unison.spread,
    fmRatio: s.fm.ratio, fmIndex: modulated("synth.fm", s.fm.index, c), pmAmount: s.pm.amount,
    amRatio: s.am.ratio, amDepth: s.am.depth, ringRatio: s.ring.ratio, ringMix: modulated("synth.ring", s.ring.mix, c),
    subLevel: modulated("synth.sub", s.sub.level, c), subOct: s.sub.octave,
    noiseLevel: modulated("synth.noise", s.noise.level, c), noiseColor: s.noise.color,
    wtPos: modulated("synth.wavetable", s.wavetable.position, c),
    filterType: Math.max(0, FILTERS.indexOf(s.filter.type)), cutoff, resonance: modulated("synth.resonance", s.filter.resonance, c),
    envAmount: s.filter.envAmount, keytrack: s.filter.keytrack, drive: modulated("synth.drive", s.filter.drive, c),
    ampA: modulated("synth.attack", s.ampEnv.a, c), ampD: s.ampEnv.d, ampS: s.ampEnv.s, ampR: modulated("synth.release", s.ampEnv.r, c),
    fA: s.filterEnv.a, fD: s.filterEnv.d, fS: s.filterEnv.s, fR: s.filterEnv.r,
    lfo1: lf(s.lfo1, rateK), lfo2: lf(s.lfo2, rateK),
    glide: s.glide, drift: modulated("synth.drift", s.drift, c), gain: modulated("synth.gain", s.gain, c), velocity: s.velocity,
    pan: clamp(ins.mix.pan + (c.get("synth.pan") ?? 0), -1, 1), width: modulated("synth.width", 1, c),
    sampleMix: s.sample.assetId ? s.sample.mix : 0, sampleRoot: s.sample.root, sampleLoop: s.sample.mode === "loop" ? 1 : 0, sampleReverse: s.sample.reverse ? 1 : 0,
    sampleStart: s.sample.start, sampleEnd: s.sample.end, sampleSlices: s.sample.mode === "sliced" ? s.sample.slices : 0,
    sampleMode: sampleModeIndex(s.sample.mode), sampleLoopStart: s.sample.loopStart, sampleLoopEnd: s.sample.loopEnd,
    sampleFadeIn: s.sample.fadeIn, sampleFadeOut: s.sample.fadeOut, sampleGain: Math.pow(10, s.sample.gain / 20),
    sampleRate: s.sample.rate * Math.pow(2, s.sample.transpose / 12), samplePoly: s.sample.poly,
    layers: modulated("synth.layers", 0, c),
    tape: s.fx.tape, wow: s.fx.wow,
    phMix: s.fx.phaser.mix, phRate: s.fx.phaser.rate, phDepth: s.fx.phaser.depth, phFb: s.fx.phaser.feedback,
    flMix: s.fx.flanger.mix, flRate: s.fx.flanger.rate, flDepth: s.fx.flanger.depth, flFb: s.fx.flanger.feedback,
  };
  return out;
}

/** The exponential cloud-to-cutoff law from the brief, f_c = f_min (f_max/f_min)^(1 - rho). */
export const cloudCutoff = (rho: number, fmin = 60, fmax = 16000) => fmin * Math.pow(fmax / fmin, 1 - clamp(rho, 0, 1));
