// Sound presets: pads to build songs on, melody makers to write with, and a sub bass. Each one sets an
// instrument's synth from its defaults, then the sky keeps modulating it as usual (clouds still close
// the filter, wind still moves the LFOs). Moods set the key, tempo, sky and every instrument's sound at once.
// Pure data, no DOM, so it is unit-tested.
import { defaultSynth, defaultInstrument, uid, type Instrument, type Project, type Role, type SynthParams, type WaveWeights, type Weather } from "../state/project.ts";

import { parseProgression } from "./chords.ts";
export type SoundGroup = "Pads" | "Keys" | "Melody" | "Bass" | "Texture";
export const SOUND_GROUPS: SoundGroup[] = ["Pads", "Keys", "Melody", "Bass", "Texture"];
export type Palette = "Atmosphere" | "Psychedelic Analog" | "Expansive Psych Rock" | "Dream Pop";
export const PALETTES: Palette[] = ["Psychedelic Analog", "Expansive Psych Rock", "Dream Pop", "Atmosphere"];
export interface SoundPreset {
  id: string; label: string; group: SoundGroup; role: Role; blurb: string; palette?: Palette;
  synth: (s: SynthParams) => void; mix: Partial<Instrument["mix"]>;
}

const W = (sine = 0, tri = 0, sq = 0, saw = 0, ss = 0, wt = 0): WaveWeights => [sine, tri, sq, saw, ss, wt];
const fixed = (s: SynthParams, w: WaveWeights) => { s.morph.follow = false; s.morph.manual = w; };

export const SOUNDS: SoundPreset[] = [
  // ---------- pads: wide, slow, washed ----------
  { id: "haze", label: "Haze pad", group: "Pads", role: "pad", blurb: "Dark detuned saws through a low filter, slow swell, long tail",
    synth: s => { fixed(s, W(0, 0, 0, 0.35, 0.65)); s.supersaw = { voices: 7, detune: 22, spread: 0.9 }; s.filter = { ...s.filter, type: "lp", cutoff: 850, resonance: 0.22, envAmount: 0.6, keytrack: 0.3, drive: 0.12 };
      s.ampEnv = { a: 1.4, d: 1.5, s: 0.85, r: 3.8 }; s.filterEnv = { a: 2.2, d: 2, s: 0.5, r: 3 }; s.lfo2 = { ...s.lfo2, rate: 0.05, filter: 0.5 }; s.drift = 7; s.sub.level = 0.12; },
    mix: { reverb: 0.8, delay: 0.12, chorus: 0.45, gain: 0.7 } },
  { id: "glass", label: "Glass pad", group: "Pads", role: "pad", blurb: "Airy glass wavetable with shimmer, bright but soft",
    synth: s => { fixed(s, W(0.35, 0, 0, 0, 0, 0.65)); s.wavetable = { ...s.wavetable, table: "glass", position: 0.45 }; s.unison = { voices: 3, detune: 9, spread: 0.8 };
      s.filter = { ...s.filter, cutoff: 3400, resonance: 0.1, envAmount: 0.4 }; s.ampEnv = { a: 2, d: 1, s: 0.8, r: 4 }; s.lfo1 = { ...s.lfo1, rate: 0.25, pitch: 3, pan: 0.5 }; s.lfo2 = { ...s.lfo2, rate: 0.08, morph: 0.15 }; },
    mix: { reverb: 0.85, delay: 0.25, chorus: 0.3, gain: 0.6 } },
  { id: "choir", label: "Choir pad", group: "Pads", role: "pad", blurb: "Vowel-like voices from the vocal wavetable",
    synth: s => { fixed(s, W(0.15, 0, 0, 0, 0, 0.85)); s.wavetable = { ...s.wavetable, table: "vocal", position: 0.3 }; s.unison = { voices: 4, detune: 11, spread: 0.85 };
      s.filter = { ...s.filter, cutoff: 2200, resonance: 0.15 }; s.ampEnv = { a: 1.1, d: 1, s: 0.9, r: 3 }; s.lfo1 = { ...s.lfo1, rate: 4.6, pitch: 7, pan: 0 }; s.lfo2 = { ...s.lfo2, rate: 0.06, morph: 0.25 }; s.noise = { level: 0.04, color: 0.8 }; },
    mix: { reverb: 0.75, delay: 0.1, chorus: 0.5, gain: 0.65 } },
  { id: "warm", label: "Warm strings", group: "Pads", role: "pad", blurb: "Soft saw ensemble, rounded, for chords under a vocal",
    synth: s => { fixed(s, W(0.2, 0.2, 0, 0.6)); s.unison = { voices: 4, detune: 14, spread: 0.75 }; s.filter = { ...s.filter, cutoff: 1500, resonance: 0.12, envAmount: 0.8 };
      s.ampEnv = { a: 0.7, d: 1.2, s: 0.8, r: 2.4 }; s.filterEnv = { a: 1, d: 1.5, s: 0.6, r: 2 }; s.drift = 5; },
    mix: { reverb: 0.6, delay: 0.08, chorus: 0.4, gain: 0.65 } },

  // ---------- melody makers: clear attack, room around them ----------
  { id: "bell", label: "Night bell", group: "Melody", role: "lead", blurb: "FM bell with a long ring, made for slow, spaced-out melodies",
    synth: s => { fixed(s, W(1)); s.fm = { ratio: 3.5, index: 1.8 }; s.unison = { voices: 1, detune: 0, spread: 0 }; s.filter = { ...s.filter, cutoff: 7000, resonance: 0.05, envAmount: 0, keytrack: 0 };
      s.ampEnv = { a: 0.003, d: 1.6, s: 0, r: 1.8 }; s.lfo1 = { ...s.lfo1, pitch: 0, pan: 0.2 }; s.sub.level = 0; s.glide = 0; s.velocity = 0.7; },
    mix: { reverb: 0.65, delay: 0.4, chorus: 0.1, gain: 0.55 } },
  { id: "keys", label: "Tape keys", group: "Melody", role: "lead", blurb: "Electric-piano tone with a slow tape wobble",
    synth: s => { fixed(s, W(0.85, 0.15)); s.fm = { ratio: 1, index: 1.1 }; s.unison = { voices: 2, detune: 4, spread: 0.4 }; s.filter = { ...s.filter, cutoff: 3200, envAmount: 0.8, keytrack: 0.5 };
      s.ampEnv = { a: 0.004, d: 1.2, s: 0.25, r: 0.9 }; s.filterEnv = { a: 0.002, d: 0.8, s: 0.2, r: 0.6 }; s.lfo1 = { ...s.lfo1, rate: 0.7, pitch: 9, pan: 0.15 }; s.drift = 9; s.sub.level = 0.05; s.velocity = 0.75; },
    mix: { reverb: 0.5, delay: 0.22, chorus: 0.35, gain: 0.6 } },
  { id: "flute", label: "Breath lead", group: "Melody", role: "lead", blurb: "Breathy flute-like lead with vibrato and glide between notes",
    synth: s => { fixed(s, W(0.55, 0.45)); s.noise = { level: 0.09, color: 0.4 }; s.unison = { voices: 1, detune: 0, spread: 0 }; s.filter = { ...s.filter, cutoff: 2600, resonance: 0.12, envAmount: 0.5 };
      s.ampEnv = { a: 0.07, d: 0.4, s: 0.8, r: 0.5 }; s.lfo1 = { ...s.lfo1, rate: 5.2, pitch: 12, pan: 0 }; s.glide = 0.07; s.sub.level = 0; },
    mix: { reverb: 0.55, delay: 0.3, chorus: 0.05, gain: 0.55 } },
  { id: "pluck", label: "Hazy pluck", group: "Melody", role: "arp", blurb: "Short filtered pluck that echoes into the reverb, good for arpeggios",
    synth: s => { fixed(s, W(0, 0.2, 0, 0.8)); s.unison = { voices: 2, detune: 8, spread: 0.6 }; s.filter = { ...s.filter, cutoff: 650, resonance: 0.3, envAmount: 3 };
      s.ampEnv = { a: 0.002, d: 0.45, s: 0, r: 0.5 }; s.filterEnv = { a: 0.001, d: 0.3, s: 0.05, r: 0.3 }; s.lfo1 = { ...s.lfo1, pitch: 0 }; s.sub.level = 0; },
    mix: { reverb: 0.55, delay: 0.42, chorus: 0.2, gain: 0.55 } },
  { id: "sawlead", label: "Wide saw lead", group: "Melody", role: "lead", blurb: "Big detuned supersaw with a little grit, for a hook that cuts through",
    synth: s => { fixed(s, W(0, 0, 0, 0.3, 0.7)); s.supersaw = { voices: 7, detune: 28, spread: 0.85 }; s.filter = { ...s.filter, cutoff: 4200, resonance: 0.15, envAmount: 0.6, drive: 0.35 };
      s.ampEnv = { a: 0.01, d: 0.4, s: 0.75, r: 0.6 }; s.glide = 0.05; s.lfo1 = { ...s.lfo1, pitch: 0 }; },
    mix: { reverb: 0.45, delay: 0.25, chorus: 0.25, gain: 0.5 } },

  // ---------- bass ----------
  { id: "sub", label: "Sub glide bass", group: "Bass", role: "bass", blurb: "Round sine sub with soft saturation; overlapping notes slide",
    synth: s => { fixed(s, W(1)); s.sub = { level: 0.35, octave: 1 }; s.unison = { voices: 1, detune: 0, spread: 0 }; s.filter = { ...s.filter, cutoff: 900, resonance: 0.05, envAmount: 0.4, drive: 0.4 };
      s.ampEnv = { a: 0.003, d: 1.4, s: 0.55, r: 0.45 }; s.glide = 0.09; s.lfo1 = { ...s.lfo1, pitch: 0, pan: 0 }; s.lfo2 = { ...s.lfo2, filter: 0 }; s.drift = 0; },
    mix: { reverb: 0.05, delay: 0, chorus: 0, gain: 0.6 } },

  // =========== Psychedelic Analog: warm analog synths, tape, phaser, restrained drift ===========
  { id: "solar", label: "Solar Lead", group: "Melody", role: "lead", palette: "Psychedelic Analog", blurb: "Detuned saw and pulse with glide, tape warmth and a slow phaser",
    synth: s => { fixed(s, W(0, 0, 0.42, 0.58)); s.pulseWidth = 0.38; s.unison = { voices: 2, detune: 9, spread: 0.55 }; s.glide = 0.09; s.filter = { ...s.filter, type: "lp", cutoff: 2600, resonance: 0.24, envAmount: 0.9, keytrack: 0.4, drive: 0.22 };
      s.ampEnv = { a: 0.012, d: 0.5, s: 0.8, r: 0.45 }; s.filterEnv = { a: 0.01, d: 0.6, s: 0.45, r: 0.5 }; s.lfo1 = { ...s.lfo1, rate: 5.1, pitch: 6, pan: 0 }; s.drift = 6; s.sub.level = 0; s.velocity = 0.6;
      s.fx = { ...s.fx, tape: 0.35, wow: 0.22, phaser: { mix: 0.35, rate: 0.18, depth: 0.7, feedback: 0.4 } }; },
    mix: { reverb: 0.42, delay: 0.36, chorus: 0.15, gain: 0.5 } },
  { id: "celestial", label: "Celestial Chords", group: "Keys", role: "keys", palette: "Psychedelic Analog", blurb: "Sevenths and ninths on soft saws and triangle, wide chorus and tape",
    synth: s => { fixed(s, W(0, 0.3, 0.15, 0.55)); s.pulseWidth = 0.45; s.unison = { voices: 3, detune: 11, spread: 0.8 }; s.filter = { ...s.filter, cutoff: 1900, resonance: 0.15, envAmount: 0.7, keytrack: 0.3, drive: 0.1 };
      s.ampEnv = { a: 0.02, d: 1.2, s: 0.6, r: 1.4 }; s.filterEnv = { a: 0.01, d: 0.9, s: 0.4, r: 1 }; s.lfo1 = { ...s.lfo1, rate: 0.3, pitch: 3, pan: 0.25 }; s.drift = 5; s.sub.level = 0;
      s.fx = { ...s.fx, tape: 0.25, wow: 0.18 }; },
    mix: { reverb: 0.55, delay: 0.18, chorus: 0.55, gain: 0.5 } },
  { id: "gravity", label: "Gravity Bass", group: "Bass", role: "bass", palette: "Psychedelic Analog", blurb: "Sub plus a filtered saw that blooms on each note, melodic and round",
    synth: s => { fixed(s, W(0.55, 0, 0, 0.45)); s.sub = { level: 0.45, octave: 1 }; s.unison = { voices: 1, detune: 0, spread: 0 }; s.filter = { ...s.filter, type: "lp", cutoff: 520, resonance: 0.28, envAmount: 1.6, keytrack: 0.3, drive: 0.35 };
      s.ampEnv = { a: 0.005, d: 0.6, s: 0.7, r: 0.25 }; s.filterEnv = { a: 0.004, d: 0.25, s: 0.2, r: 0.25 }; s.glide = 0.04; s.lfo1 = { ...s.lfo1, pitch: 0, pan: 0 }; s.lfo2 = { ...s.lfo2, filter: 0 }; s.drift = 2;
      s.fx = { ...s.fx, tape: 0.45 }; },
    mix: { reverb: 0.08, delay: 0, chorus: 0, gain: 0.6 } },
  { id: "atmos", label: "Atmospheric Pad", group: "Pads", role: "pad", palette: "Psychedelic Analog", blurb: "Slow-blooming supersaw and glass with a drifting flanger",
    synth: s => { fixed(s, W(0, 0.3, 0, 0, 0.4, 0.3)); s.wavetable = { ...s.wavetable, table: "glass", position: 0.35 }; s.supersaw = { voices: 7, detune: 16, spread: 0.85 }; s.filter = { ...s.filter, cutoff: 1200, resonance: 0.12, envAmount: 0.5 };
      s.ampEnv = { a: 2.5, d: 2, s: 0.85, r: 5 }; s.filterEnv = { a: 3, d: 2, s: 0.6, r: 4 }; s.lfo2 = { ...s.lfo2, rate: 0.04, filter: 0.4 }; s.drift = 4; s.sub.level = 0.05;
      s.fx = { ...s.fx, tape: 0.15, wow: 0.3, flanger: { mix: 0.25, rate: 0.07, depth: 0.6, feedback: 0.5 } }; },
    mix: { reverb: 0.8, delay: 0.12, chorus: 0.35, gain: 0.6 } },
  { id: "weathertex", label: "Weather Texture", group: "Texture", role: "texture", palette: "Psychedelic Analog", blurb: "Band-passed noise and a vowel table that the weather keeps moving",
    synth: s => { fixed(s, W(0, 0, 0, 0, 0, 1)); s.wavetable = { ...s.wavetable, table: "vocal", position: 0.5 }; s.noise = { level: 0.35, color: 0.7 }; s.filter = { ...s.filter, type: "bp", cutoff: 1400, resonance: 0.4, envAmount: 0.3 };
      s.ampEnv = { a: 2, d: 1, s: 0.8, r: 4 }; s.lfo2 = { ...s.lfo2, rate: 0.05, morph: 0.35, filter: 0.5 };
      s.fx = { ...s.fx, phaser: { mix: 0.4, rate: 0.06, depth: 0.8, feedback: 0.5 } }; },
    mix: { reverb: 0.7, delay: 0.2, chorus: 0.2, gain: 0.45 } },
  { id: "glasspluck", label: "Glass Pluck (guitar-like)", group: "Melody", role: "arp", palette: "Psychedelic Analog", blurb: "A bright plucked tone, like a clean electric guitar through tape and echo",
    synth: s => { fixed(s, W(0, 0.15, 0.25, 0.6)); s.pulseWidth = 0.3; s.unison = { voices: 1, detune: 0, spread: 0 }; s.filter = { ...s.filter, cutoff: 1100, resonance: 0.2, envAmount: 2.8, keytrack: 0.6, drive: 0.2 };
      s.ampEnv = { a: 0.002, d: 0.55, s: 0.1, r: 0.6 }; s.filterEnv = { a: 0.001, d: 0.28, s: 0.12, r: 0.4 }; s.lfo1 = { ...s.lfo1, pitch: 0 }; s.sub.level = 0;
      s.fx = { ...s.fx, tape: 0.3, phaser: { mix: 0.25, rate: 0.3, depth: 0.5, feedback: 0.2 } }; },
    mix: { reverb: 0.45, delay: 0.45, chorus: 0.2, gain: 0.5 } },
  { id: "ekeys", label: "Electric Keys", group: "Keys", role: "keys", palette: "Psychedelic Analog", blurb: "Bell-edged electric piano, phased and wobbling on tape",
    synth: s => { fixed(s, W(0.8, 0.2)); s.fm = { ratio: 1, index: 1.3 }; s.unison = { voices: 2, detune: 5, spread: 0.45 }; s.filter = { ...s.filter, cutoff: 3000, envAmount: 0.8, keytrack: 0.5 };
      s.ampEnv = { a: 0.004, d: 1.4, s: 0.3, r: 0.9 }; s.filterEnv = { a: 0.002, d: 0.8, s: 0.2, r: 0.6 }; s.lfo1 = { ...s.lfo1, rate: 0.6, pitch: 5, pan: 0.2 }; s.drift = 7; s.sub.level = 0; s.velocity = 0.75;
      s.fx = { ...s.fx, tape: 0.3, wow: 0.35, phaser: { mix: 0.45, rate: 0.5, depth: 0.5, feedback: 0.3 } }; },
    mix: { reverb: 0.45, delay: 0.2, chorus: 0.3, gain: 0.5 } },

  // =========== Expansive Psych Rock: driven, phased, flanged ===========
  { id: "fuzzlead", label: "Fuzz Lead", group: "Melody", role: "lead", palette: "Expansive Psych Rock", blurb: "Saturated saw lead with a jet flanger, for long sustained lines",
    synth: s => { fixed(s, W(0, 0, 0.3, 0.7)); s.unison = { voices: 2, detune: 7, spread: 0.5 }; s.filter = { ...s.filter, cutoff: 3500, resonance: 0.2, envAmount: 0.5, drive: 0.7 };
      s.ampEnv = { a: 0.01, d: 0.4, s: 0.85, r: 0.5 }; s.glide = 0.06; s.lfo1 = { ...s.lfo1, rate: 5.5, pitch: 5, pan: 0 }; s.sub.level = 0;
      s.fx = { ...s.fx, tape: 0.7, wow: 0.1, flanger: { mix: 0.3, rate: 0.1, depth: 0.7, feedback: 0.6 } }; },
    mix: { reverb: 0.45, delay: 0.3, chorus: 0.1, gain: 0.45 } },
  { id: "phasechords", label: "Big Phase Chords", group: "Keys", role: "keys", palette: "Expansive Psych Rock", blurb: "A wall of detuned saws swept by a deep phaser",
    synth: s => { fixed(s, W(0, 0.1, 0, 0.9)); s.unison = { voices: 4, detune: 16, spread: 0.85 }; s.filter = { ...s.filter, cutoff: 2400, resonance: 0.12, envAmount: 0.4, drive: 0.3 };
      s.ampEnv = { a: 0.03, d: 1, s: 0.7, r: 1.2 }; s.sub.level = 0;
      s.fx = { ...s.fx, tape: 0.4, phaser: { mix: 0.6, rate: 0.12, depth: 0.8, feedback: 0.55 } }; },
    mix: { reverb: 0.5, delay: 0.15, chorus: 0.2, gain: 0.42 } },
  { id: "rockbass", label: "Driven Bass", group: "Bass", role: "bass", palette: "Expansive Psych Rock", blurb: "Gritty saw and pulse bass that growls on the attack",
    synth: s => { fixed(s, W(0, 0, 0.4, 0.6)); s.sub = { level: 0.3, octave: 1 }; s.unison = { voices: 1, detune: 0, spread: 0 }; s.filter = { ...s.filter, cutoff: 900, resonance: 0.22, envAmount: 1.4, drive: 0.5 };
      s.ampEnv = { a: 0.004, d: 0.5, s: 0.75, r: 0.2 }; s.filterEnv = { a: 0.002, d: 0.2, s: 0.3, r: 0.2 }; s.lfo1 = { ...s.lfo1, pitch: 0, pan: 0 }; s.drift = 1;
      s.fx = { ...s.fx, tape: 0.5 }; },
    mix: { reverb: 0.06, delay: 0, chorus: 0, gain: 0.55 } },

  // =========== Dream Pop: soft, chorused, shimmering ===========
  { id: "shimmer", label: "Shimmer Pad", group: "Pads", role: "pad", palette: "Dream Pop", blurb: "Glass and triangle washed in chorus, a soft flanger and long reverb",
    synth: s => { fixed(s, W(0.2, 0.4, 0, 0, 0, 0.4)); s.wavetable = { ...s.wavetable, table: "glass", position: 0.55 }; s.unison = { voices: 3, detune: 8, spread: 0.9 }; s.filter = { ...s.filter, cutoff: 3600, resonance: 0.08, envAmount: 0.3 };
      s.ampEnv = { a: 1.6, d: 1.5, s: 0.85, r: 4.5 }; s.lfo1 = { ...s.lfo1, rate: 0.2, pitch: 2, pan: 0.5 };
      s.fx = { ...s.fx, wow: 0.4, flanger: { mix: 0.2, rate: 0.05, depth: 0.5, feedback: 0.3 } }; },
    mix: { reverb: 0.9, delay: 0.25, chorus: 0.7, gain: 0.55 } },
  { id: "chorusgtr", label: "Chorus Guitar", group: "Melody", role: "arp", palette: "Dream Pop", blurb: "Jangly pulse pluck through chorus and echo",
    synth: s => { fixed(s, W(0, 0.3, 0.5, 0.2)); s.pulseWidth = 0.25; s.unison = { voices: 2, detune: 6, spread: 0.7 }; s.filter = { ...s.filter, cutoff: 1800, resonance: 0.1, envAmount: 2, keytrack: 0.6 };
      s.ampEnv = { a: 0.002, d: 0.7, s: 0.15, r: 0.8 }; s.filterEnv = { a: 0.001, d: 0.35, s: 0.2, r: 0.4 }; s.sub.level = 0;
      s.fx = { ...s.fx, tape: 0.2, wow: 0.15 }; },
    mix: { reverb: 0.55, delay: 0.5, chorus: 0.65, gain: 0.5 } },
  { id: "softbass", label: "Soft Bass", group: "Bass", role: "bass", palette: "Dream Pop", blurb: "Rounded triangle and sine, warm and unobtrusive",
    synth: s => { fixed(s, W(0.5, 0.5)); s.sub = { level: 0.3, octave: 1 }; s.unison = { voices: 1, detune: 0, spread: 0 }; s.filter = { ...s.filter, cutoff: 700, resonance: 0.08, envAmount: 0.6, drive: 0.1 };
      s.ampEnv = { a: 0.008, d: 0.8, s: 0.6, r: 0.4 }; s.lfo1 = { ...s.lfo1, pitch: 0, pan: 0 }; s.fx = { ...s.fx, tape: 0.2 }; },
    mix: { reverb: 0.12, delay: 0, chorus: 0.05, gain: 0.55 } },
  { id: "dreamlead", label: "Dream Lead", group: "Melody", role: "lead", palette: "Dream Pop", blurb: "Soft sine-triangle line with vibrato, glide and a tape wobble",
    synth: s => { fixed(s, W(0.6, 0.4)); s.unison = { voices: 1, detune: 0, spread: 0 }; s.glide = 0.08; s.filter = { ...s.filter, cutoff: 3000, envAmount: 0.3 };
      s.ampEnv = { a: 0.05, d: 0.5, s: 0.8, r: 0.9 }; s.lfo1 = { ...s.lfo1, rate: 4.8, pitch: 10, pan: 0 }; s.sub.level = 0;
      s.fx = { ...s.fx, wow: 0.3, tape: 0.15 }; },
    mix: { reverb: 0.8, delay: 0.4, chorus: 0.3, gain: 0.5 } },
];


export const soundById = (id: string) => SOUNDS.find(s => s.id === id);

/** Apply a sound to an instrument in place: start from the role's defaults so nothing of the old sound lingers. */
export function applySound(ins: Instrument, preset: SoundPreset) {
  const s = defaultSynth(ins.role);
  s.sample = ins.synth.sample; // keep a loaded sample layer
  preset.synth(s);
  ins.synth = s; ins.kind = "synth";
  ins.mix = { ...ins.mix, ...preset.mix };
}

export interface Mood {
  id: string; label: string; blurb: string;
  key: number; scale: string; tempo: number; complexity: number; density: number; swing: number;
  timeOfDay: number; weather: Partial<Weather>;
  sounds: Partial<Record<Role, string>>; // role -> sound id
  /** roles the mood adds when the project has none (the lead always is) */
  add?: Role[];
  palette?: Palette;
  /** an explicit progression (chord symbols) and the form; moods without one clear written chords */
  chords?: string; form?: "sky" | "loop" | "song";
}

export const MOODS: Mood[] = [
  { id: "psych", label: "Psychedelic Analog", palette: "Psychedelic Analog", blurb: "D minor at 96: Solar Lead over Celestial Chords, Gravity Bass and an atmospheric pad at dusk",
    key: 2, scale: "minor", tempo: 96, complexity: 0.7, density: 0.55, swing: 0.05, timeOfDay: 0.73,
    weather: { humidity: 0.5, fog: 0.18, wind: 0.3, aurora: 0.2, rain: 0 }, sounds: { pad: "atmos", keys: "celestial", lead: "solar", arp: "glasspluck", bass: "gravity", texture: "weathertex" }, add: ["keys"],
    chords: "Dm9 Bbmaj7 Gm9 A7sus4/A7", form: "loop" },
  { id: "psychrock", label: "Expansive Psych Rock", palette: "Expansive Psych Rock", blurb: "E dorian at 112: fuzz lead, phased chord wall and a driven bass under a gathering storm",
    key: 4, scale: "dorian", tempo: 112, complexity: 0.6, density: 0.65, swing: 0, timeOfDay: 0.62,
    weather: { humidity: 0.7, wind: 0.5, storm: 0.45, fog: 0.1 }, sounds: { pad: "atmos", keys: "phasechords", lead: "fuzzlead", arp: "glasspluck", bass: "rockbass" }, add: ["keys"] },
  { id: "dreampop", label: "Dream Pop", palette: "Dream Pop", blurb: "A major at 84: shimmer pad, chorus guitar, a soft bass and a dreamy lead at dawn",
    key: 9, scale: "major", tempo: 84, complexity: 0.55, density: 0.5, swing: 0, timeOfDay: 0.27,
    weather: { humidity: 0.45, fog: 0.25, wind: 0.2, rain: 0, aurora: 0 }, sounds: { pad: "shimmer", keys: "ekeys", lead: "dreamlead", arp: "chorusgtr", bass: "softbass" }, add: ["keys"] },
  { id: "night", label: "Night haze", blurb: "Minor key, slow and wide: haze pad, a bell melody, sub bass under purple fog",
    key: 1, scale: "minor", tempo: 72, complexity: 0.35, density: 0.4, swing: 0.1, timeOfDay: 0.03,
    weather: { fog: 0.35, aurora: 0.45, humidity: 0.6, wind: 0.2, stars: 1, rain: 0 }, sounds: { pad: "haze", lead: "bell", arp: "pluck", bass: "sub" } },
  { id: "dusk", label: "Dusk choir", blurb: "Dorian, gentle: choir pad and a breathy lead over evening light",
    key: 9, scale: "dorian", tempo: 68, complexity: 0.4, density: 0.45, swing: 0, timeOfDay: 0.74,
    weather: { fog: 0.15, aurora: 0, humidity: 0.55, wind: 0.25 }, sounds: { pad: "choir", lead: "flute", arp: "pluck", bass: "sub" } },
  { id: "rain", label: "Rain keys", blurb: "Harmonic minor, a little faster: tape keys and warm strings in light rain",
    key: 4, scale: "harmonic minor", tempo: 84, complexity: 0.5, density: 0.5, swing: 0.15, timeOfDay: 0.6,
    weather: { humidity: 0.8, rain: 0.35, fog: 0.25, wind: 0.3 }, sounds: { pad: "warm", lead: "keys", arp: "pluck", bass: "sub" } },
  { id: "glass", label: "Glass dawn", blurb: "Lydian and bright: glass pad and a wide saw hook as the sun comes up",
    key: 5, scale: "lydian", tempo: 80, complexity: 0.45, density: 0.5, swing: 0, timeOfDay: 0.28,
    weather: { humidity: 0.45, fog: 0.1, wind: 0.35, rain: 0, aurora: 0 }, sounds: { pad: "glass", lead: "sawlead", arp: "pluck", bass: "sub" } },
];

/** Apply a mood to a project in place. Returns the names of instruments it added. */
export function applyMood(p: Project, mood: Mood): string[] {
  Object.assign(p.music, { key: mood.key, scale: mood.scale, tempo: mood.tempo, complexity: mood.complexity, density: mood.density, swing: mood.swing });
  p.music.progression = mood.chords ? parseProgression(mood.chords, p.music.meter[0] * 4 / p.music.meter[1]) ?? [] : [];
  p.music.form = mood.form ?? "sky";
  const sky = p.skies.find(s => s.id === p.view.sky) ?? p.skies[0];
  sky.timeOfDay = mood.timeOfDay; Object.assign(sky.weather, mood.weather);
  const added: string[] = [];
  for (const [role, id] of Object.entries(mood.sounds) as [Role, string][]) {
    const preset = soundById(id); if (!preset) continue;
    let targets = p.instruments.filter(i => i.role === role && i.kind === "synth");
    if (!targets.length && (role === "lead" || mood.add?.includes(role))) {
      const ins = defaultInstrument(sky.id, role, preset.label, p.instruments.length); ins.id = uid("ins");
      p.instruments.push(ins); targets = [ins]; added.push(ins.name);
    }
    for (const ins of targets) { applySound(ins, preset); ins.name = preset.label; }
  }
  return added;
}
