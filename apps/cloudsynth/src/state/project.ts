// CloudSynth project model: one serialisable state shared by Simple and Advanced modes, the
// simulation, the audio engine, the conductor and the exporters. Pure data, no DOM, so it is unit-tested.
// Bump PROJECT_VERSION when the shape changes and add a step to MIGRATIONS.

export const PROJECT_VERSION = 2;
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
}

export interface Env { a: number; d: number; s: number; r: number }
export type LfoShape = "sine" | "triangle" | "saw" | "square" | "random" | "smooth";
export interface Lfo { shape: LfoShape; rate: number; pitch: number; filter: number; pan: number; amp: number; morph: number }

export interface SynthParams {
  morph: { follow: boolean; anchors: MorphAnchor[]; manual: WaveWeights; shift: number };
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
  sample: { assetId: string | null; root: number; loop: boolean; reverse: boolean; start: number; end: number; slices: number; mix: number };
}

export interface GranularParams {
  assetId: string | null;
  position: number; spray: number; size: number; density: number; pitch: number; pitchRand: number;
  envelope: number; overlap: number; spread: number; reverse: number; gain: number; freeze: boolean; drone: boolean;
}

export interface Mix { gain: number; pan: number; reverb: number; delay: number; chorus: number; mute: boolean; solo: boolean }

export type InstrumentKind = "synth" | "granular";
export type Role = "pad" | "lead" | "bass" | "arp" | "pluck" | "texture";
export type NoteSource = "generative" | "arrangement" | "both";
export interface Instrument {
  id: string; name: string; skyId: string; kind: InstrumentKind; role: Role; source: NoteSource; octave: number;
  synth: SynthParams; granular: GranularParams; mix: Mix; color: string;
}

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
}

export type ModCurve = "linear" | "exp" | "smooth" | "invert";
export interface ModRoute { id: string; source: string; target: string; amount: number; curve: ModCurve; smooth: number; enabled: boolean; instrument: string }
export interface Influence { env2sound: number; sound2env: number; env2env: number }

export interface VisualMapping { sensitivity: number; bass: number; mids: number; highs: number; transients: number; light: number; rain: number; celestial: number }

export interface SampleAsset { id: string; name: string; duration: number; sampleRate: number; channels: number }

export interface Project {
  format: typeof FORMAT; version: number; id: string; name: string; created: number; updated: number;
  skies: Sky[]; instruments: Instrument[]; clips: Clip[]; drums: DrumHit[];
  music: Music;
  mod: { routes: ModRoute[]; influence: Influence };
  visual: VisualMapping;
  samples: SampleAsset[];
  view: { sky: string; panorama: boolean };
}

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
});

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
    sample: { assetId: null, root: 60, loop: true, reverse: false, start: 0, end: 1, slices: 0, mix: 1 },
  };
  if (role === "bass") { s.ampEnv = env(0.01, 0.4, 0.7, 0.35); s.filter.cutoff = 600; s.filter.envAmount = 2; s.unison.voices = 1; s.sub.level = 0.5; s.filterEnv = env(0.005, 0.35, 0.2, 0.3); s.lfo1.pitch = 0; s.lfo1.pan = 0; }
  if (role === "lead") { s.ampEnv = env(0.02, 0.3, 0.6, 0.6); s.filter.cutoff = 3200; s.filterEnv = env(0.01, 0.4, 0.4, 0.5); s.glide = 0.04; s.unison.voices = 2; }
  if (role === "pluck" || role === "arp") { s.ampEnv = env(0.003, 0.35, 0.0, 0.45); s.filterEnv = env(0.002, 0.25, 0.1, 0.3); s.filter.envAmount = 2.6; s.filter.cutoff = 900; s.unison.voices = 1; s.lfo1.pitch = 0; }
  if (role === "texture") { s.ampEnv = env(1.5, 1, 0.8, 3); s.noise.level = 0.2; }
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
  };
}

export const defaultMusic = (): Music => ({
  key: 2, scale: "lydian", tempo: 76, meter: [4, 4], autonomy: "auto", seed: 1234, full: false, complexity: 0.45, density: 0.5,
  loop: { on: false, start: 0, end: 16 }, swing: 0, percussion: 0.5,
});

export const defaultVisual = (): VisualMapping => ({ sensitivity: 0.7, bass: 0.8, mids: 0.6, highs: 0.5, transients: 0.7, light: 0.6, rain: 0.4, celestial: 0.4 });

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
    visual: defaultVisual(), samples: [],
    view: { sky: sky.id, panorama: false },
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
    r("env.lightning", "synth.drive", 0.8, "linear", 0.02),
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

// ---------- serialisation ----------
type Raw = Record<string, unknown> & { version?: number };
const MIGRATIONS: Record<number, (p: Raw) => Raw> = {
  // v1 had no visual mapping and no drums
  1: p => ({ ...p, visual: (p.visual as VisualMapping) ?? defaultVisual(), drums: p.drums ?? [], version: 2 }),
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
  out.skies = (p.skies?.length ? p.skies : base.skies).map(s => ({ ...defaultSky(), ...s, weather: { ...defaultWeather(), ...s.weather }, physics: { ...defaultPhysics(), ...s.physics }, sun: { ...base.skies[0].sun, ...s.sun }, moon: { ...base.skies[0].moon, ...s.moon }, clouds: s.clouds ?? [], vortices: s.vortices ?? [], stars: s.stars ?? [] }));
  const skyIds = new Set(out.skies.map(s => s.id));
  out.instruments = (p.instruments ?? base.instruments).map((ins, i) => {
    const d = defaultInstrument(out.skies[0].id, ins.role ?? "pad", ins.name, i);
    return { ...d, ...ins, skyId: skyIds.has(ins.skyId) ? ins.skyId : out.skies[0].id, synth: deepMerge(d.synth, ins.synth), granular: { ...d.granular, ...ins.granular }, mix: { ...d.mix, ...ins.mix } };
  });
  out.music = { ...defaultMusic(), ...p.music };
  out.mod = { routes: p.mod?.routes ?? defaultRoutes(), influence: { ...base.mod.influence, ...p.mod?.influence } };
  out.visual = { ...defaultVisual(), ...p.visual };
  out.clips = p.clips ?? []; out.drums = p.drums ?? []; out.samples = p.samples ?? [];
  out.view = { ...base.view, ...p.view };
  if (!skyIds.has(out.view.sky)) out.view.sky = out.skies[0].id;
  out.format = FORMAT; out.version = PROJECT_VERSION;
  return out;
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
