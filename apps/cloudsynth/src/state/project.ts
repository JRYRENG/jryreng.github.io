// CloudSynth project model: one serialisable state shared by Simple and Advanced modes, the
// simulation, the audio engine, the conductor and the exporters. Pure data, no DOM, so it is unit-tested.
// Bump PROJECT_VERSION when the shape changes and add a step to MIGRATIONS.

export const PROJECT_VERSION = 3;
export const FORMAT = "cloudsynth-project";

export type Layer = 0 | 1 | 2; // 0 high deck, 1 middle, 2 foreground
export type Wave = "sine" | "triangle" | "square" | "saw" | "supersaw" | "wavetable";
export const WAVES: readonly Wave[] = ["sine", "triangle", "square", "saw", "supersaw", "wavetable"];
/** Weights in WAVES order. Always non-negative; normalised before use. */
export type WaveWeights = [number, number, number, number, number, number];

export interface MorphAnchor { t: number; w: WaveWeights }
export interface CloudObject { id: string; x: number; y: number; rx: number; ry: number; density: number; layer: Layer; kind: "cumulus" | "stratus" | "cirrus"; anchored: boolean }
export interface Vortex { id: string; x: number; y: number; radius: number; strength: number }
export interface StarObject { id: string; x: number; y: number; brightness: number }

export interface Physics {
  diffusion: number;      // D_rho, cells²/s
  condensation: number;   // k_c
  evaporation: number;    // k_e
  rainRate: number;       // k_r
  rhoCrit: number;        // rho_crit
  buoyancy: number;       // beta
  drag: number;           // 1/s on the dynamic wind
  waveSpeed: number;      // c_v, cells/s
  waveDamping: number;    // gamma, 1/s
  pressureCoupling: number; // k_p
  chargeRate: number;
  lightningThreshold: number;
  extinction: number;     // sigma (Beer–Lambert)
  solarHeating: number;
  /** 0..1: how strongly moist cloud resists evaporating and raining itself out (edges still erode). */
  persistence: number;
  /** seconds a painted cloud's moisture takes to relax back to the ambient supply (about its lifetime) */
  cloudLifetime: number;
}

export type LightningMode = "manual" | "auto" | "timed" | "beat";
/** A persistent, electrically active region of the sky. Coordinates are sky-screen (x wraps 0..1). */
export interface LightningRegion {
  id: string; x: number; y: number; rx: number; ry: number;
  mode: LightningMode;
  intensity: number;     // 0..1 strike strength (flash, crack, thunder level)
  rate: number;          // strikes per minute (auto: average, timed: fixed period)
  accumulation: number;  // 0..1 how fast charge builds between strikes (auto mode needs a full charge)
  thunderDelay: number;  // seconds between flash and thunder; < 0 means "from distance"
  discharge: "single" | "branched" | "sheet";
  every: number;         // beat mode: strike every N beats
  offset: number;        // beat mode: phase in beats
  chance: number;        // beat mode: probability each due beat strikes (1 = always)
  cues: number[];        // timed mode: song beats of extra strikes on the timeline
  enabled: boolean;
}

export interface Weather {
  humidity: number;   // 0..1 target column moisture
  wind: number;       // 0..1 base wind speed
  windDir: number;    // radians, 0 = blowing to the right
  turbulence: number; // 0..1 curl-noise amplitude
  rain: number;       // 0..1 extra precipitation bias
  fog: number;        // 0..1
  birds: number;      // flock size 0..48
  aurora: number;     // 0..1
  stars: number;      // 0..1 star visibility
  meteors: number;    // 0..1 rate
  storm: number;      // 0..1 how readily charge builds
  temperature: number;// -1..1 ambient anomaly
}

export interface Sky {
  id: string; name: string; seed: number;
  timeOfDay: number;     // 0..1, 0 = midnight, .25 dawn, .5 noon, .75 dusk
  daySpeed: number;      // day cycles per minute; 0 freezes time
  sun: { brightness: number; size: number };
  moon: { phase: number; offset: number; size: number };
  weather: Weather;
  physics: Physics;
  clouds: CloudObject[];
  vortices: Vortex[];
  stars: StarObject[];   // constellation, played in array order
  horizon: "sea" | "hills" | "none";
  constellationTarget: string | null; // instrument the stars play
  /** hold every cloud: no evaporation or rain-out while it still moves and deforms with the wind */
  lockClouds: boolean;
  lightning: LightningRegion[];
}

export interface Env { a: number; d: number; s: number; r: number }
export type LfoShape = "sine" | "triangle" | "saw" | "square" | "random" | "smooth";
export interface Lfo { shape: LfoShape; rate: number; pitch: number; filter: number; pan: number; amp: number; morph: number }

export interface SynthParams {
  morph: { follow: boolean; anchors: MorphAnchor[]; manual: WaveWeights; shift: number; /** set by a waveform lock that stopped the morph */ followBeforeLock?: boolean };
  pulseWidth: number;
  supersaw: { voices: number; detune: number; spread: number };
  unison: { voices: number; detune: number; spread: number };
  fm: { ratio: number; index: number };
  pm: { amount: number };
  am: { ratio: number; depth: number };
  ring: { ratio: number; mix: number };
  sub: { level: number; octave: 1 | 2 };
  noise: { level: number; color: number };
  wavetable: { table: "harmonic" | "vocal" | "glass" | "custom"; position: number; custom: number[] };
  filter: { type: "lp" | "bp" | "hp" | "notch"; cutoff: number; resonance: number; envAmount: number; keytrack: number; drive: number };
  ampEnv: Env;
  filterEnv: Env;
  lfo1: Lfo; lfo2: Lfo;
  glide: number; drift: number; gain: number; velocity: number;
  sample: SampleSettings;
  /** per-track insert effects after the voices: tape (saturation, wow/flutter), phaser, flanger */
  fx: TrackFx;
}
/** How an instrument plays its sample. Every edit is a parameter over the original asset (non-destructive). */
export interface SampleSettings {
  assetId: string | null; root: number;
  /** pitched: follows the keys; oneshot: plays the whole region once at its own pitch; loop: pitched and
   *  looping between loopStart and loopEnd; sliced: the region cut into slices mapped to keys from root */
  mode: "pitched" | "oneshot" | "loop" | "sliced";
  /** legacy mirrors of mode (kept in step for older readers) */
  loop: boolean; slices: number;
  reverse: boolean; start: number; end: number; loopStart: number; loopEnd: number;
  /** fades in seconds; transpose in semitones; gain in dB; rate multiplies pitch and length together
   *  (there is no time-stretch: length and pitch cannot be changed independently) */
  fadeIn: number; fadeOut: number; transpose: number; gain: number; rate: number;
  /** most notes held at once (older ones are released) */
  poly: number;
  mix: number;
}
export function setSampleMode(s: SampleSettings, mode: SampleSettings["mode"]) {
  s.mode = mode; s.loop = mode === "loop";
  if (mode === "sliced" && s.slices < 2) s.slices = 8;
}

export interface TrackFx { tape: number; wow: number; phaser: { mix: number; rate: number; depth: number; feedback: number }; flanger: { mix: number; rate: number; depth: number; feedback: number } }
export const defaultTrackFx = (): TrackFx => ({ tape: 0, wow: 0, phaser: { mix: 0, rate: 0.25, depth: 0.6, feedback: 0.3 }, flanger: { mix: 0, rate: 0.15, depth: 0.5, feedback: 0.4 } });

export interface GranularParams {
  assetId: string | null;
  position: number; spray: number; size: number; density: number; pitch: number; pitchRand: number;
  envelope: number; overlap: number; spread: number; reverse: number; gain: number; freeze: boolean; drone: boolean;
}

export interface Mix { gain: number; pan: number; reverb: number; delay: number; chorus: number; mute: boolean; solo: boolean }

export type InstrumentKind = "synth" | "granular";
export type Role = "pad" | "lead" | "bass" | "arp" | "pluck" | "texture" | "keys";
export type NoteSource = "generative" | "arrangement" | "both";
export interface Instrument {
  id: string; name: string; skyId: string; kind: InstrumentKind; role: Role; source: NoteSource; octave: number;
  synth: SynthParams; granular: GranularParams; mix: Mix; color: string;
  /** 0..1 how much the weather modulates this instrument (custom and imported sounds often want less) */
  envInfluence: number;
  /** locks freeze one domain each: notes (the generated part repeats), waveform (oscillator shape and
   *  weather routes to it), effects (weather routes to the sends), environment (no weather at all) */
  locks: TrackLocks;
  /** the pattern a notes lock replays (beats from its start) */
  lockedNotes: { len: number; notes: { off: number; pitch: number; dur: number; vel: number }[] } | null;
  /** a recording that plays in sync with the transport (a separated stem, an imported part or the
   *  original mix kept as a reference) instead of synth voices; its audio is synth.sample.assetId */
  stem?: StemInfo;
}
export interface StemInfo {
  /** vocals, drums, bass, other, original, or a part named by its file */
  part: string;
  /** the file or recording it came from */
  source: string;
  /** how it was made: the separator's name, or "imported" for stems brought in by hand */
  by: string;
  /** the original mix, kept muted for A/B against the stems */
  reference?: boolean;
}
const STEM_COLORS: Record<string, string> = { vocals: "#f2b880", drums: "#e07a7a", bass: "#9a8cf0", other: "#7ec8b0", original: "#a8b3c7" };
/** An instrument that plays a recording in sync with the transport (routed to the imported bus). */
export function stemInstrument(skyId: string, name: string, info: StemInfo, assetId: string, index = 0): Instrument {
  const ins = defaultInstrument(skyId, "texture", name, index);
  ins.source = "arrangement"; ins.envInfluence = 0; ins.stem = info;
  ins.mix = { gain: 1, pan: 0, reverb: 0, delay: 0, chorus: 0, mute: !!info.reference, solo: false };
  ins.color = STEM_COLORS[info.part] ?? ins.color;
  const sm = ins.synth.sample; sm.assetId = assetId; sm.start = 0; sm.end = 1; sm.gain = 0; sm.fadeIn = 0; sm.fadeOut = 0; sm.reverse = false; sm.mix = 1;
  return ins;
}
export interface TrackLocks { notes: boolean; waveform: boolean; effects: boolean; environment: boolean }
export const defaultLocks = (): TrackLocks => ({ notes: false, waveform: false, effects: false, environment: false });

export interface BendPoint { t: number; cents: number }
export interface Note { id: string; pitch: number; start: number; dur: number; vel: number; bend?: BendPoint[] }
export interface AutomationLane { target: string; points: { t: number; v: number }[] }
export interface Clip { id: string; instrumentId: string; start: number; length: number; loop: boolean; notes: Note[]; automation: AutomationLane[]; name: string }
export interface DrumHit { beat: number; kind: "kick" | "snare" | "hat" | "tom" | "crash"; vel: number }

export type Autonomy = "auto" | "hybrid" | "manual";
export interface Music {
  key: number; scale: string; tempo: number; meter: [number, number]; autonomy: Autonomy; seed: number;
  /** false: only pads (and stars) play, a calm bed; true: the conductor plays every role and the percussion. */
  full: boolean;
  complexity: number; density: number; loop: { on: boolean; start: number; end: number }; swing: number; percussion: number;
  /** Piano-roll pitch grid. Highlighting, enforcement (snap) and timing quantization are independent. */
  snap: PitchSnap;
  /** sky: the weather leads the harmony; loop: one progression repeats; song: intro, verses, choruses,
   *  bridge and outro, with the arrangement changing only at section boundaries */
  form: "sky" | "loop" | "song";
  /** an explicit chord progression (absolute chords; empty: the conductor writes its own) */
  progression: ChordSpec[];
  /** freezes the chords: the weather can no longer change them */
  harmonyLock: boolean;
  /** how far the weather reaches, separately: the sound (timbre), the chords, the arrangement */
  weather: { timbre: number; harmony: number; arrangement: number };
}

export type SnapScale = "major" | "minor" | "harmonicMinor" | "melodicMinor" | "pentatonic" | "minorPentatonic" | "dorian" | "phrygian" | "lydian" | "mixolydian" | "locrian" | "chromatic" | "custom";
export interface PitchSnap {
  follow: boolean;       // true: use the song key and scale; false: root + scale below
  root: number;          // 0..11
  scale: SnapScale;
  custom: boolean[];     // 12 pitch classes from the root, for "custom"
  highlight: boolean;    // shade in-scale rows
  enforce: boolean;      // new and moved notes land on scale tones
  quantize: number;      // timing grid in beats (0 = free)
}

/** Weather and time-of-day keyframes on the arrangement timeline. */
export interface SkyKey { id: string; beat: number; timeOfDay: number | null; weather: Partial<Weather>; label: string }

export interface Bus { gain: number; mute: boolean }
export interface Buses { ambience: Bus; music: Bus; imported: Bus; master: Bus }
export type Audition = "sky" | "solo" | "all";

export type ModCurve = "linear" | "exp" | "smooth" | "invert";
export interface ModRoute { id: string; source: string; target: string; amount: number; curve: ModCurve; smooth: number; enabled: boolean; instrument: string }
export interface Influence { env2sound: number; sound2env: number; env2env: number }

export interface VisualMapping {
  sensitivity: number; bass: number; mids: number; highs: number; transients: number; light: number; rain: number; celestial: number;
  /** imported/captured audio runs through the sky's effects (dry signal always kept) */
  skyAffectsSong: boolean;
  /** imported/captured audio drives the simulation (off = full bypass) */
  songAffectsSky: boolean;
  wet: number;
  /** per-condition effect amounts, 0..1 */
  fx: SkyFxAmounts;
  /** analyse the original signal (true) or the processed one */
  analyzeDry: boolean;
  tempo: { mode: "auto" | "manual" | "tap"; bpm: number; lock: boolean };
}
export interface SkyFxAmounts { day: number; evening: number; night: number; fog: number; rain: number; wind: number; storm: number; aurora: number }

export interface SampleAsset { id: string; name: string; duration: number; sampleRate: number; channels: number }

export interface Project {
  format: typeof FORMAT; version: number; id: string; name: string; created: number; updated: number;
  skies: Sky[]; instruments: Instrument[]; clips: Clip[]; drums: DrumHit[];
  music: Music;
  mod: { routes: ModRoute[]; influence: Influence };
  visual: VisualMapping;
  samples: SampleAsset[];
  view: View;
  skyTrack: SkyKey[];
  buses: Buses;
  /** generated music kept before it was replaced (a new seed, a new progression): restorable as clips */
  saved: SavedTake[];
}
export interface SavedTake { id: string; name: string; length: number; seed: number; parts: { instrumentId: string; notes: Note[] }[] }
export interface View {
  sky: string; panorama: boolean;
  /** the one selected instrument shared by Notes, the piano roll, the waveform editor and the Lab */
  instrument: string | null;
  audition: Audition;
  /** solo auditions are level-matched to a common loudness (bounded, never on silence, never saved into the mix) */
  levelMatch: boolean;
  /** show: the workspace is expanded (false: collapsed to its header) */
  overlay: { show: boolean; opacity: number; size: number; view: "osc" | "sample" | "out" };
  /** what the workspace is focused on: the master output, the ambience, or an instrument (its id).
   *  The same selection drives the large panel, the tiles, the Lab and the audition. */
  focus: Focus;
  workspace: WorkspaceLayout;
}
export type Focus = "master" | "ambience" | string;
export interface WorkspaceLayout {
  /** the frame, as fractions of the viewport */
  x: number; y: number; w: number; h: number;
  page: number;
  /** per tile: live signal or shape */
  tiles: Record<string, "live" | "shape">;
  /** component scopes: pre-audition (the track's own signal) or only what is heard */
  heardOnly: boolean;
  /** the large panel: the signal/editor, or the piano roll */
  pane: "signal" | "roll";
}
export const defaultWorkspace = (): WorkspaceLayout => ({ x: 0.25, y: 0.13, w: 0.5, h: 0.66, page: 0, tiles: {}, heardOnly: false, pane: "signal" });

import type { ChordSpec } from "../music/chords.ts";
// ---------- ids and seeded random ----------
let idCounter = 0;
export const uid = (p = "x") => `${p}${Date.now().toString(36)}${(idCounter++).toString(36)}${Math.floor(Math.random() * 1e4).toString(36)}`;

// ---------- defaults ----------
export const DEFAULT_ANCHORS: MorphAnchor[] = [
  { t: 0.0, w: [0, 0, 0, 0.45, 0.55, 0] },   // night: saw + supersaw
  { t: 0.15, w: [0, 0, 0, 0.45, 0.55, 0] },
  { t: 0.27, w: [0.1, 0.9, 0, 0, 0, 0] },    // dawn: triangle
  { t: 0.38, w: [0, 0.15, 0.85, 0, 0, 0] },  // morning: square
  { t: 0.6, w: [0, 0.1, 0.9, 0, 0, 0] },     // daylight: square
  { t: 0.75, w: [1, 0, 0, 0, 0, 0] },        // evening: sine
  { t: 0.86, w: [0.4, 0, 0, 0.3, 0.3, 0] },
];

export const defaultPhysics = (): Physics => ({
  diffusion: 0.35, condensation: 1.6, evaporation: 0.5, rainRate: 0.6, rhoCrit: 0.85, buoyancy: 1.4, drag: 0.35,
  waveSpeed: 42, waveDamping: 0.9, pressureCoupling: 9, chargeRate: 0.6, lightningThreshold: 0.72, extinction: 3.2, solarHeating: 0.8,
  persistence: 0.75, cloudLifetime: 180,
});

export function defaultLightning(x: number, y: number, mode: LightningMode = "manual"): LightningRegion {
  return { id: uid("bolt"), x, y, rx: 0.1, ry: 0.08, mode, intensity: 0.8, rate: 6, accumulation: 0.5, thunderDelay: -1, discharge: "branched", every: 4, offset: 0, chance: 1, cues: [], enabled: true };
}

export const defaultWeather = (): Weather => ({
  humidity: 0.55, wind: 0.32, windDir: 0, turbulence: 0.45, rain: 0, fog: 0.12, birds: 14, aurora: 0, stars: 0.8, meteors: 0.25, storm: 0.15, temperature: 0,
});

export function defaultSky(name = "Evening", seed = 7, timeOfDay = 0.71): Sky {
  return {
    id: uid("sky"), name, seed, timeOfDay, daySpeed: 0.06,
    sun: { brightness: 0.85, size: 0.5 }, moon: { phase: 0.35, offset: 0, size: 0.5 },
    weather: defaultWeather(), physics: defaultPhysics(),
    clouds: [
      { id: uid("c"), x: 0.36, y: 0.42, rx: 0.16, ry: 0.2, density: 0.95, layer: 1, kind: "cumulus", anchored: false },
      { id: uid("c"), x: 0.7, y: 0.3, rx: 0.2, ry: 0.11, density: 0.75, layer: 2, kind: "cumulus", anchored: false },
      { id: uid("c"), x: 0.15, y: 0.78, rx: 0.3, ry: 0.06, density: 0.5, layer: 0, kind: "cirrus", anchored: false },
    ],
    vortices: [],
    stars: [],
    horizon: "sea",
    constellationTarget: null,
    lockClouds: false,
    lightning: [],
  };
}

const env = (a: number, d: number, s: number, r: number): Env => ({ a, d, s, r });
const lfo = (rate: number, o: Partial<Lfo> = {}): Lfo => ({ shape: "sine", rate, pitch: 0, filter: 0, pan: 0, amp: 0, morph: 0, ...o });

export function defaultSynth(role: Role = "pad"): SynthParams {
  const s: SynthParams = {
    morph: { follow: true, anchors: DEFAULT_ANCHORS.map(a => ({ t: a.t, w: [...a.w] as WaveWeights })), manual: [1, 0, 0, 0, 0, 0], shift: 0 },
    pulseWidth: 0.5,
    supersaw: { voices: 7, detune: 18, spread: 0.7 },
    unison: { voices: 2, detune: 7, spread: 0.5 },
    fm: { ratio: 2, index: 0 }, pm: { amount: 0 }, am: { ratio: 0.5, depth: 0 }, ring: { ratio: 1.5, mix: 0 },
    sub: { level: 0.15, octave: 1 }, noise: { level: 0, color: 0.6 },
    wavetable: { table: "harmonic", position: 0.3, custom: [] },
    filter: { type: "lp", cutoff: 2400, resonance: 0.18, envAmount: 1.2, keytrack: 0.4, drive: 0.05 },
    ampEnv: env(0.6, 0.8, 0.75, 2.2), filterEnv: env(0.9, 1.4, 0.4, 2.0),
    lfo1: lfo(0.18, { pitch: 4, pan: 0.3 }), lfo2: lfo(0.07, { shape: "smooth", filter: 0.35, morph: 0.05 }),
    glide: 0, drift: 3, gain: 0.7, velocity: 0.5,
    sample: { assetId: null, root: 60, mode: "loop", loop: true, reverse: false, start: 0, end: 1, loopStart: 0, loopEnd: 1, slices: 0, fadeIn: 0.002, fadeOut: 0.01, transpose: 0, gain: 0, rate: 1, poly: 16, mix: 1 },
    fx: defaultTrackFx(),
  };
  if (role === "bass") { s.ampEnv = env(0.01, 0.4, 0.7, 0.35); s.filter.cutoff = 600; s.filter.envAmount = 2; s.unison.voices = 1; s.sub.level = 0.5; s.filterEnv = env(0.005, 0.35, 0.2, 0.3); s.lfo1.pitch = 0; s.lfo1.pan = 0; }
  if (role === "lead") { s.ampEnv = env(0.02, 0.3, 0.6, 0.6); s.filter.cutoff = 3200; s.filterEnv = env(0.01, 0.4, 0.4, 0.5); s.glide = 0.04; s.unison.voices = 2; }
  if (role === "pluck" || role === "arp") { s.ampEnv = env(0.003, 0.35, 0.0, 0.45); s.filterEnv = env(0.002, 0.25, 0.1, 0.3); s.filter.envAmount = 2.6; s.filter.cutoff = 900; s.unison.voices = 1; s.lfo1.pitch = 0; }
  if (role === "texture") { s.ampEnv = env(1.5, 1, 0.8, 3); s.noise.level = 0.2; }
  if (role === "keys") { s.ampEnv = env(0.008, 1.1, 0.45, 0.8); s.filterEnv = env(0.004, 0.6, 0.35, 0.6); s.filter.cutoff = 2200; s.filter.envAmount = 1; s.unison.voices = 2; s.lfo1.pitch = 2; }
  return s;
}

export const defaultGranular = (): GranularParams => ({
  assetId: null, position: 0.3, spray: 0.08, size: 0.12, density: 18, pitch: 0, pitchRand: 0.05,
  envelope: 0.5, overlap: 0.5, spread: 0.6, reverse: 0, gain: 0.7, freeze: false, drone: false,
});

const PALETTE = ["#EDC5AD", "#C4B5E5", "#B7D9EA", "#E8BACB", "#E8DDAE", "#BCE3CD"];
export function defaultInstrument(skyId: string, role: Role = "pad", name?: string, index = 0): Instrument {
  return {
    id: uid("ins"), name: name ?? role[0].toUpperCase() + role.slice(1), skyId, kind: "synth", role, source: "generative",
    octave: role === "bass" ? -1 : role === "lead" || role === "arp" ? 1 : 0,
    synth: defaultSynth(role), granular: defaultGranular(),
    mix: { gain: role === "pad" ? 0.7 : 0.6, pan: 0, reverb: role === "bass" ? 0.1 : 0.4, delay: role === "arp" || role === "lead" ? 0.25 : 0.08, chorus: 0.2, mute: false, solo: false },
    color: PALETTE[index % PALETTE.length],
    envInfluence: 1, locks: defaultLocks(), lockedNotes: null,
  };
}

export const defaultMusic = (): Music => ({
  key: 2, scale: "lydian", tempo: 76, meter: [4, 4], autonomy: "auto", seed: 1234, full: false, complexity: 0.45, density: 0.5,
  loop: { on: false, start: 0, end: 16 }, swing: 0, percussion: 0.5,
  snap: defaultSnap(),
  form: "sky", progression: [], harmonyLock: false, weather: { timbre: 1, harmony: 1, arrangement: 1 },
});
export const defaultSnap = (): PitchSnap => ({ follow: true, root: 2, scale: "lydian", custom: [true, false, true, false, true, true, false, true, false, true, false, true], highlight: true, enforce: true, quantize: 0.25 });
export const defaultBuses = (): Buses => ({ ambience: { gain: 0.9, mute: false }, music: { gain: 1, mute: false }, imported: { gain: 1, mute: false }, master: { gain: 1, mute: false } });
export const defaultFx = (): SkyFxAmounts => ({ day: 0.6, evening: 0.6, night: 0.7, fog: 0.6, rain: 0.6, wind: 0.5, storm: 0.6, aurora: 0.7 });

export const defaultVisual = (): VisualMapping => ({
  sensitivity: 0.7, bass: 0.8, mids: 0.6, highs: 0.5, transients: 0.7, light: 0.6, rain: 0.4, celestial: 0.4,
  skyAffectsSong: false, songAffectsSky: true, wet: 0.5, fx: defaultFx(), analyzeDry: true, tempo: { mode: "auto", bpm: 120, lock: false },
});
export const defaultView = (sky: string): View => ({ sky, panorama: false, instrument: null, audition: "solo", levelMatch: true, overlay: { show: true, opacity: 0.55, size: 0.62, view: "osc" }, focus: "master", workspace: defaultWorkspace() });

export function newProject(name = "Untitled sky"): Project {
  const sky = defaultSky();
  const pad = defaultInstrument(sky.id, "pad", "Dusk pad", 0);
  const arp = defaultInstrument(sky.id, "arp", "Bird arp", 1);
  const bass = defaultInstrument(sky.id, "bass", "Thunder bass", 2);
  bass.mix.gain = 0.5;
  const now = Date.now();
  return {
    format: FORMAT, version: PROJECT_VERSION, id: uid("prj"), name, created: now, updated: now,
    skies: [sky], instruments: [pad, arp, bass], clips: [], drums: [],
    music: defaultMusic(),
    mod: { routes: defaultRoutes(), influence: { env2sound: 0.8, sound2env: 0.7, env2env: 0.8 } },
    visual: defaultVisual(), samples: [], saved: [],
    view: { ...defaultView(sky.id), instrument: pad.id },
    skyTrack: [], buses: defaultBuses(),
  };
}

/** The default environment ↔ sound mappings from the brief. Every route is editable in Laboratory. */
export function defaultRoutes(): ModRoute[] {
  const r = (source: string, target: string, amount: number, curve: ModCurve = "linear", smooth = 0.3): ModRoute =>
    ({ id: uid("m"), source, target, amount, curve, smooth, enabled: true, instrument: "*" });
  return [
    // sun
    r("env.sunBrightness", "synth.gain", 0.25),
    r("env.sunLight", "synth.brightness", 0.5),
    // moon
    r("env.moonPhase", "synth.detune", 0.6),
    r("env.moonHeight", "synth.sub", 0.5),
    r("env.moonLight", "synth.layers", 0.5),
    // clouds: f_c = f_min (f_max/f_min)^(1-rho)
    r("env.cloudDensity", "synth.cutoff", -1, "linear", 0.4), // log-space: f = f0 (fmax/fmin)^(-rho)
    r("env.cloudVariance", "synth.attack", 0.5),
    r("env.cloudCover", "synth.release", 0.4),
    // wind
    r("env.windSpeed", "synth.lfoRate", 0.6),
    r("env.turbulence", "synth.drift", 0.7),
    r("env.windDir", "synth.pan", 0.5),
    // rain
    r("env.rain", "synth.noise", 0.5),
    r("env.rain", "voice.rain", 1),
    r("env.windSpeed", "voice.wind", 0.8),
    // fog
    r("env.fog", "fx.reverb", 0.7),
    r("env.fog", "synth.cutoff", -0.35),
    // lightning and thunder
    // (a short smoothed push, not a hard per-strike jump: stacked strikes used to distort every synth at once)
    r("env.lightning", "synth.drive", LIGHTNING_DRIVE, "linear", 0.12),
    // aurora
    r("env.aurora", "fx.chorus", 0.8),
    r("env.aurora", "synth.wavetable", 0.6),
    r("env.aurora", "synth.width", 0.6),
    // sound -> environment (bounded by influence.sound2env)
    r("audio.low", "sim.pressure", 0.8, "linear", 0.05),
    r("audio.rms", "sim.energy", 0.6, "linear", 0.1),
    r("audio.high", "sim.light", 0.4, "linear", 0.1),
    r("music.tension", "sim.turbulence", 0.3, "linear", 1),
    r("audio.onset", "sim.condense", 0.3, "linear", 0.05),
    // environment -> environment
    r("env.sunLight", "sim.condense", 0.25),
    r("env.charge", "sim.turbulence", 0.4),
  ];
}

export const LIGHTNING_DRIVE = 0.3;

// ---------- serialisation ----------
type Raw = Record<string, unknown> & { version?: number };
const MIGRATIONS: Record<number, (p: Raw) => Raw> = {
  // v1 had no visual mapping and no drums
  1: p => ({ ...p, visual: (p.visual as VisualMapping) ?? defaultVisual(), drums: p.drums ?? [], version: 2 }),
  // v3: audition, buses, lightning regions, cloud persistence, pitch snap, sky track, visualize FX and tempo.
  // New fields come from repair(); here only values that changed meaning are rewritten:
  // - the untouched default lightning -> drive route (0.8, 20 ms) becomes the gentler default
  // - "full tune off" projects keep sounding the same when played: audition all
  2: p => {
    const mod = p.mod as { routes?: ModRoute[] } | undefined;
    for (const r of mod?.routes ?? []) if (r.source === "env.lightning" && r.target === "synth.drive" && r.amount === 0.8 && r.smooth === 0.02) { r.amount = LIGHTNING_DRIVE; r.smooth = 0.12; }
    const view = (p.view ?? {}) as Partial<View>;
    return { ...p, view: { ...view, audition: view.audition ?? "all" }, version: 3 };
  },
};

export function serialize(p: Project): string {
  return JSON.stringify({ ...p, format: FORMAT, version: PROJECT_VERSION, updated: Date.now() });
}

export function deserialize(json: string | Raw): Project {
  let p = (typeof json === "string" ? JSON.parse(json) : json) as Raw;
  if (p.format !== FORMAT) throw new Error("Not a CloudSynth project file");
  let v = Number(p.version ?? 1);
  if (v > PROJECT_VERSION) throw new Error(`Project version ${v} is newer than this CloudSynth (${PROJECT_VERSION})`);
  while (v < PROJECT_VERSION) { const m = MIGRATIONS[v]; if (!m) throw new Error(`No migration from version ${v}`); p = m(p); v = Number(p.version); }
  return repair(p as unknown as Project);
}

/** Fill missing fields from defaults so presets and older files never crash the engine. */
export function repair(p: Project): Project {
  const base = newProject();
  const out = { ...base, ...p } as Project;
  out.skies = (p.skies?.length ? p.skies : base.skies).map(s => ({ ...defaultSky(), ...s, weather: { ...defaultWeather(), ...s.weather }, physics: { ...defaultPhysics(), ...s.physics }, sun: { ...base.skies[0].sun, ...s.sun }, moon: { ...base.skies[0].moon, ...s.moon }, clouds: s.clouds ?? [], vortices: s.vortices ?? [], stars: s.stars ?? [], lockClouds: !!s.lockClouds, lightning: (s.lightning ?? []).map(l => ({ ...defaultLightning(l.x ?? 0.5, l.y ?? 0.5), ...l })) }));
  const skyIds = new Set(out.skies.map(s => s.id));
  out.instruments = (p.instruments ?? base.instruments).map((ins, i) => {
    const d = defaultInstrument(out.skies[0].id, ins.role ?? "pad", ins.name, i);
    return { ...d, ...ins, envInfluence: ins.envInfluence ?? 1, locks: { ...defaultLocks(), ...ins.locks }, lockedNotes: ins.lockedNotes ?? null, skyId: skyIds.has(ins.skyId) ? ins.skyId : out.skies[0].id, synth: withSampleMode(deepMerge(d.synth, ins.synth), ins.synth), granular: { ...d.granular, ...ins.granular }, mix: { ...d.mix, ...ins.mix } };
  });
  out.music = { ...defaultMusic(), ...p.music };
  out.music.snap = { ...defaultSnap(), ...p.music?.snap };
  out.music.weather = { ...defaultMusic().weather, ...p.music?.weather };
  if (!Array.isArray(out.music.progression)) out.music.progression = [];
  if (!Array.isArray(out.music.snap.custom) || out.music.snap.custom.length !== 12) out.music.snap.custom = defaultSnap().custom;
  out.mod = { routes: p.mod?.routes ?? defaultRoutes(), influence: { ...base.mod.influence, ...p.mod?.influence } };
  const dv = defaultVisual();
  out.visual = { ...dv, ...p.visual, fx: { ...dv.fx, ...p.visual?.fx }, tempo: { ...dv.tempo, ...p.visual?.tempo } };
  out.saved = Array.isArray(p.saved) ? p.saved : [];
  out.clips = p.clips ?? []; out.drums = p.drums ?? []; out.samples = p.samples ?? [];
  out.skyTrack = p.skyTrack ?? [];
  const db = defaultBuses();
  out.buses = { ambience: { ...db.ambience, ...p.buses?.ambience }, music: { ...db.music, ...p.buses?.music }, imported: { ...db.imported, ...p.buses?.imported }, master: { ...db.master, ...p.buses?.master } };
  out.view = { ...base.view, ...p.view, overlay: { ...base.view.overlay, ...p.view?.overlay }, workspace: { ...base.view.workspace, ...p.view?.workspace } };
  if (!p.view || !("focus" in p.view)) out.view.focus = out.view.audition === "solo" && out.view.instrument ? out.view.instrument : "master";
  if (out.view.focus !== "master" && out.view.focus !== "ambience" && !out.instruments.some(i => i.id === out.view.focus)) out.view.focus = "master";
  if (!out.instruments.some(i => i.id === out.view.instrument)) out.view.instrument = out.instruments.find(i => i.skyId === out.view.sky)?.id ?? out.instruments[0]?.id ?? null;
  if (!skyIds.has(out.view.sky)) out.view.sky = out.skies[0].id;
  out.format = FORMAT; out.version = PROJECT_VERSION;
  return out;
}

/** older projects have no sample mode: derive it from their loop and slice settings */
function withSampleMode(s: SynthParams, raw: unknown) {
  const old = (raw as { sample?: Partial<SampleSettings> } | undefined)?.sample;
  if (old && !old.mode) s.sample.mode = (old.slices ?? 0) > 1 ? "sliced" : old.loop === false ? "pitched" : "loop";
  return s;
}
function deepMerge<T>(a: T, b: unknown): T {
  if (b === undefined || b === null) return a;
  if (Array.isArray(a) || typeof a !== "object" || a === null) return b as T;
  const out: Record<string, unknown> = { ...(a as Record<string, unknown>) };
  for (const [k, v] of Object.entries(b as Record<string, unknown>)) out[k] = k in out ? deepMerge(out[k], v) : v;
  return out as T;
}

/** A portable atmosphere preset: one sky without ids tied to a project. */
export function skyPreset(s: Sky) { return { format: "cloudsynth-atmosphere", version: PROJECT_VERSION, sky: { ...s, id: undefined } }; }
export function fromSkyPreset(json: string): Sky {
  const d = JSON.parse(json);
  if (d.format !== "cloudsynth-atmosphere") throw new Error("Not a CloudSynth atmosphere preset");
  const base = defaultSky();
  return { ...base, ...d.sky, id: uid("sky"), weather: { ...base.weather, ...d.sky.weather }, physics: { ...base.physics, ...d.sky.physics } };
}
