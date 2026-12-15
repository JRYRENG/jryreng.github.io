// The generative conductor. It owns the global musical frame (key, scale, tempo, meter, progression,
// motifs, density, complexity, song section) and lets each sky's weather steer what its instruments
// play inside that frame. Decisions use a seeded PRNG keyed by bar, so the same seed and the same
// weather give the same music. Every note it emits is kept in a capture buffer (freeze -> MIDI clip).
import { Rand } from "../audio/dsp/core.ts";
import { scaleOf, degreeToMidi, chordPitchClasses, voiceLead, quantize } from "./theory.ts";
import { chordAt, chordPcs, chordSymbol, type ChordSpec } from "./chords.ts";
import type { Music, Role, Note } from "../state/project.ts";
import type { EnvVars } from "../world/environment.ts";

export interface GenNote { instrument: string; pitch: number; beat: number; dur: number; vel: number; source: "conductor" | "birds" | "stars" | "rain" }
export interface GenPerc { beat: number; kind: "kick" | "snare" | "hat" | "tom" | "crash"; vel: number; sky: string }
export interface PlayerSpec { id: string; role: Role; octave: number; skyId: string; active: boolean;
  /** a notes lock: this pattern repeats instead of new generation (beats from the pattern start) */
  locked?: { len: number; notes: { off: number; pitch: number; dur: number; vel: number }[] } | null }
export interface SkyInputs { env: EnvVars; flock: { height: number; spread: number; speed: number; dir: number; activity: number }; stars: { x: number; y: number; brightness: number }[]; constellationTarget: string | null }
export type Section = "calm" | "gathering" | "storm" | "clearing";
export type SongPart = "intro" | "verse" | "chorus" | "bridge" | "outro";
/** the song form: parts and their length in bars (it repeats) */
export const SONG_FORM: [SongPart, number][] = [["intro", 4], ["verse", 8], ["chorus", 8], ["verse", 8], ["chorus", 8], ["bridge", 4], ["chorus", 8], ["outro", 4]];
/** which roles play in each part, and how dense the part is */
const PARTS: Record<SongPart, { roles: Role[]; density: number }> = {
  intro: { roles: ["pad", "texture", "keys"], density: 0.5 },
  verse: { roles: ["pad", "texture", "keys", "bass", "lead", "pluck"], density: 0.75 },
  chorus: { roles: ["pad", "texture", "keys", "bass", "lead", "arp", "pluck"], density: 1.1 },
  bridge: { roles: ["pad", "texture", "keys", "arp"], density: 0.7 },
  outro: { roles: ["pad", "texture"], density: 0.4 },
};
export function songPart(bar: number): { part: SongPart; start: number; index: number } {
  const total = SONG_FORM.reduce((a, [, n]) => a + n, 0); let b = ((bar % total) + total) % total, start = bar - b;
  for (let i = 0; i < SONG_FORM.length; i++) { const [part, n] = SONG_FORM[i]; if (b < n) return { part, start, index: i }; b -= n; start += n; }
  return { part: "outro", start, index: SONG_FORM.length - 1 };
}
/** the chord that is sounding: tones and extended voicing as pitch classes, its root and bass, and its span in beats */
export interface ChordNow { tones: number[]; ext: number[]; root: number; bass: number; name: string; start: number; end: number }
type DegChord = { deg: number; size: number };

const STEPS = 4; // sixteenths per beat
type Motif = { deg: number; len: number; rest: boolean }[];

export class Conductor {
  music: Music; rand: Rand;
  chordRoot = 0; chordSize = 3; chordBar = -1; nextChordBar = 0; progression: number[] = [];
  section: Section = "calm"; sectionBar = 0; tension = 0.2; densityNow = 0.5; phrase = 0; chordChanged = 0;
  voicing: number[] = [];
  motifs = new Map<string, Motif>(); motifStep = new Map<string, number>();
  arpIndex = new Map<string, number>(); keysVoicing = new Map<string, number[]>();
  lastLead = new Map<string, number>();
  capture: GenNote[] = []; captureLimit = 4000;
  frozenMotifs = new Map<string, Motif>();
  private lastStep = -1;
  chord: ChordNow = { tones: [0, 4, 7], ext: [0, 4, 7, 2], root: 0, bass: 0, name: "", start: 0, end: 0 };
  /** the generated progressions for Loop and Song (verse, chorus, bridge), and the chords a harmony lock holds */
  loopProgs: DegChord[][] = []; history: DegChord[] = []; held: DegChord[] | null = null;
  part: SongPart = "verse"; private chordStep = -1;

  constructor(music: Music) { this.music = music; this.rand = new Rand(music.seed); }
  setMusic(m: Music) { const reseed = m.seed !== this.music.seed; this.music = m; if (reseed) this.reset(); }
  reset() { this.rand = new Rand(this.music.seed); this.chordBar = -1; this.nextChordBar = 0; this.progression = []; this.voicing = []; this.motifs.clear(); this.lastStep = -1; this.capture = []; this.loopProgs = []; this.history = []; this.held = null; this.chord.end = 0; }

  get scale() { return scaleOf(this.music.scale); }
  barLen() { return this.music.meter[0] * (4 / this.music.meter[1]); }
  chordPCs() { return chordPitchClasses(this.music.key, this.scale, this.chordRoot, this.chordSize); }
  chordName() { return this.chord.name || `${["I", "II", "III", "IV", "V", "VI", "VII"][((this.chordRoot % 7) + 7) % 7]}${this.chordSize > 3 ? (this.chordSize > 4 ? "9" : "7") : ""}`; }
  private get W() { return this.music.weather ?? { timbre: 1, harmony: 1, arrangement: 1 }; }
  private get form() { return this.music.form ?? "sky"; }
  /** the nearest scale degree to a pitch class (the lead's motif follows it) */
  private degreeOf(pc: number) { const sc = this.scale; let best = 0, bd = 99; for (let d = 0; d < sc.length; d++) { const x = (this.music.key + sc[d]) % 12, dist = Math.min((x - pc + 12) % 12, (pc - x + 12) % 12); if (dist < bd) { bd = dist; best = d; } } return best; }
  /** chords written by degree (Markov, loop, song): fill the chord state */
  private setDegChord(c: DegChord, startBeat: number, endBeat: number) {
    this.chordRoot = c.deg; this.chordSize = c.size;
    const tones = chordPitchClasses(this.music.key, this.scale, c.deg, c.size);
    this.chord = { tones, ext: chordPitchClasses(this.music.key, this.scale, c.deg, Math.max(4, Math.min(5, c.size + 1))), root: tones[0], bass: tones[0], name: "", start: startBeat, end: endBeat };
    this.chord.name = this.chordName();
  }
  private setSpecChord(c: ChordSpec, startBeat: number, endBeat: number) {
    const { tones, ext } = chordPcs(c);
    this.chordRoot = this.degreeOf(c.root); this.chordSize = Math.min(5, tones.length);
    this.chord = { tones, ext, root: c.root, bass: c.bass ?? c.root, name: chordSymbol(c), start: startBeat, end: endBeat };
  }
  /** Four chords from the Markov chain, deterministic per seed (one progression per song part). */
  private makeProg(salt: number, startDeg: number): DegChord[] {
    const save = { r: this.rand, root: this.chordRoot, size: this.chordSize, nb: this.nextChordBar, cb: this.chordBar, prog: this.progression.slice(), cc: this.chordChanged };
    this.rand = new Rand(this.music.seed * 31 + salt * 7717); this.chordRoot = startDeg;
    const out: DegChord[] = [{ deg: startDeg, size: this.rand.next() < this.music.complexity ? 4 : 3 }];
    for (let i = 1; i < 4; i++) { this.nextChord(-1); out.push({ deg: this.chordRoot, size: this.chordSize }); }
    Object.assign(this, { rand: save.r, chordRoot: save.root, chordSize: save.size, nextChordBar: save.nb, chordBar: save.cb, progression: save.prog, chordChanged: save.cc });
    return out;
  }

  /** Section and tension follow the weather: charge and rain build tension, clearing skies resolve it. */
  private updateSection(bar: number, envs: EnvVars[]) {
    const avg = (k: keyof EnvVars) => envs.reduce((s, e) => s + e[k], 0) / Math.max(1, envs.length);
    const storm = Math.max(avg("charge"), avg("rain") * 0.9, avg("lightning")), clouds = avg("cloudCover");
    const hw = this.music.harmonyLock ? 0 : this.W.harmony;
    const target = Math.min(1, 0.15 + hw * (storm * 0.75 + clouds * 0.15) + this.music.complexity * 0.15);
    this.tension += (target - this.tension) * 0.35;
    const prev = this.section;
    if (bar - this.sectionBar >= 4 || storm > 0.6) {
      if (storm > 0.55) this.section = "storm";
      else if (prev === "storm") this.section = "clearing";
      else if (clouds > 0.35 || storm > 0.25) this.section = "gathering";
      else this.section = "calm";
      if (this.section !== prev) this.sectionBar = bar;
    }
    const activity = avg("windSpeed") * 0.3 + avg("rain") * 0.4 + avg("birds") * 0.2 + avg("energy") * 0.3;
    const sectionK = { calm: 0.65, gathering: 0.9, storm: 1.2, clearing: 0.55 }[this.section];
    // the weather's reach into the arrangement is its own control: at 0 the density is what you set
    const aw = this.W.arrangement, weatherK = sectionK * (0.75 + 0.5 * activity);
    const partK = this.form === "song" ? PARTS[this.part].density : 1;
    this.densityNow = Math.min(1, this.music.density * partK * (1 + (weatherK - 1) * aw));
  }

  /** Functional-harmony Markov chain on scale degrees, nudged by tension; resolves home after storms. */
  private nextChord(bar: number) {
    const r = this.rand, t = this.tension;
    const MOVES: Record<number, [number, number][]> = {
      0: [[3, 3], [5, 2.5], [1, 1.5], [4, 2], [2, 0.8]], 1: [[4, 4], [6, 0.8], [3, 1]], 2: [[5, 3], [3, 1.5]],
      3: [[4, 3], [0, 2.5], [1, 1.5], [6, 0.5]], 4: [[0, 4], [5, 2], [3, 0.6]], 5: [[3, 3], [1, 2.5], [4, 1]], 6: [[0, 3], [2, 1]],
    };
    const cur = ((this.chordRoot % 7) + 7) % 7;
    let opts = MOVES[cur] ?? MOVES[0];
    const hw = this.W.harmony;
    opts = opts.map(([d, w]) => [d, w * (d === 4 || d === 6 ? 1 + t * 1.5 : 1) * (d === 0 ? (this.section === "clearing" ? 1 + 2 * hw : 1.2 - t * 0.6) : 1)]);
    let tot = opts.reduce((s, o) => s + o[1], 0), x = r.next() * tot, pick = opts[0][0];
    for (const [d, w] of opts) { x -= w; if (x <= 0) { pick = d; break; } }
    if (this.scale.length < 7) pick = [0, 3, 4, 5, 1][Math.floor(r.next() * 5)] % this.scale.length;
    this.chordRoot = pick;
    const cx = this.music.complexity + t * 0.4;
    this.chordSize = r.next() < cx * 0.7 ? (r.next() < cx * 0.5 ? 5 : 4) : 3;
    const span = this.densityNow < 0.35 || this.section === "calm" && r.next() < 0.4 ? 2 : 1;
    this.chordBar = bar; this.nextChordBar = bar + span; this.chordChanged = 1;
    this.progression.push(pick); if (this.progression.length > 16) this.progression.shift();
    if (bar >= 0) { this.history.push({ deg: pick, size: this.chordSize }); if (this.history.length > 16) this.history.shift(); }
  }

  private motif(id: string, role: Role): Motif {
    let m = this.frozenMotifs.get(id) ?? this.motifs.get(id);
    if (!m) {
      const r = this.rand, len = role === "lead" ? 8 : 6; m = [];
      let deg = 0;
      for (let i = 0; i < len; i++) {
        deg += [0, 1, -1, 2, -2, 1, -1, 3, -3, 4][Math.floor(r.next() * 10)];
        deg = Math.max(-3, Math.min(9, deg));
        m.push({ deg, len: [1, 1, 2, 2, 2, 4, 3, 6][Math.floor(r.next() * 8)], rest: r.next() < 0.15 });
      }
      this.motifs.set(id, m);
    }
    return m;
  }

  /** Learn motifs from a captured or edited clip so generation continues from it. */
  seedFromNotes(id: string, notes: Note[]) {
    if (notes.length < 2) return;
    const sorted = [...notes].sort((a, b) => a.start - b.start), sc = this.scale, key = this.music.key;
    const ref = sorted[0].pitch;
    const toDeg = (p: number) => { let best = 0, bd = 1e9; for (let d = -14; d <= 21; d++) { const m = degreeToMidi(key, sc, d, ref - ((ref - key) % 12 + 12) % 12 - key); if (Math.abs(m - p) < bd) { bd = Math.abs(m - p); best = d; } } return best; };
    const m: Motif = sorted.slice(0, 12).map((n, i) => ({ deg: toDeg(n.pitch) - toDeg(ref), len: Math.max(1, Math.round(((sorted[i + 1]?.start ?? n.start + n.dur) - n.start) * STEPS)), rest: false }));
    this.frozenMotifs.set(id, m);
  }

  /**
   * Notes and percussion for sixteenth steps in [fromStep, toStep). `players` are the instruments the
   * conductor drives; `skies` gives each sky's environment, flock and constellation.
   */
  generate(fromStep: number, toStep: number, players: PlayerSpec[], skies: Map<string, SkyInputs>): { notes: GenNote[]; perc: GenPerc[] } {
    const notes: GenNote[] = [], perc: GenPerc[] = [];
    const barSteps = this.barLen() * STEPS, sc = this.scale, key = this.music.key;
    const envs = [...skies.values()].map(s => s.env);
    for (let step = Math.max(fromStep, this.lastStep + 1); step < toStep; step++) {
      this.lastStep = step;
      const beat = step / STEPS, inBar = step % barSteps, bar = Math.floor(step / barSteps);
      if (inBar === 0) {
        this.rand = new Rand(this.music.seed * 7919 + bar * 104729); // bar-keyed determinism
        if (this.form === "song") this.part = songPart(bar).part;
        this.updateSection(bar, envs);
        if (bar % 2 === 0) this.phrase++;
      }
      this.chooseChord(step, bar, inBar, beat, barSteps);
      const r = this.rand, pcs = this.chord.tones, dens = this.densityNow, swing = (step % 2 === 1) ? this.music.swing * 0.08 : 0;
      const atChord = this.chordStep === step, ch = this.chord;
      for (const p of players) {
        if (!p.active) continue;
        if (this.form === "song" && !p.locked && !PARTS[this.part].roles.includes(p.role)) continue;
        if (p.locked) {
          // a notes lock: the frozen pattern repeats; nothing new is generated for this track
          const L = Math.max(0.25, p.locked.len), pos = ((beat % L) + L) % L;
          for (const n of p.locked.notes) if (Math.abs(n.off - pos) < 0.125 - 1e-9 || Math.abs(n.off - pos - L) < 0.125 - 1e-9) {
            const g = { instrument: p.id, pitch: n.pitch, beat, dur: n.dur, vel: n.vel, source: "conductor" as const }; notes.push(g); this.capture.push(g);
          }
          continue;
        }
        const sky = skies.get(p.skyId); if (!sky) continue;
        const e = sky.env, oct = p.octave * 12, b = beat + swing;
        const push = (pitch: number, dur: number, vel: number, source: GenNote["source"] = "conductor") => {
          const n = { instrument: p.id, pitch: Math.max(12, Math.min(108, pitch)), beat: b, dur, vel: Math.max(0.05, Math.min(1, vel)), source };
          notes.push(n); this.capture.push(n);
        };
        switch (p.role) {
          case "pad": {
            if (atChord) {
              this.voicing = voiceLead(this.voicing, pcs, 50 + oct, 76 + oct, this.chordSize >= 4 ? 4 : 3 + (dens > 0.5 ? 1 : 0));
              const len = ch.end - beat;
              for (const m of this.voicing) push(m, len - 0.05, 0.45 + 0.25 * (1 - e.cloudDensity) + r.next() * 0.1);
            }
            break;
          }
          case "bass": {
            const near = (pc: number, base: number) => base + ((pc - base) % 12 + 12) % 12;
            const root = near(ch.bass, 36 + oct);
            // the chord's own fifth (diminished on ii in minor; the sus or borrowed tone where there is one)
            const fifth = near(ch.tones.find(t => (t - ch.root + 12) % 12 === 7) ?? ch.tones[Math.min(2, ch.tones.length - 1)], root);
            if (inBar === 0 || atChord) push(root, Math.min(this.section === "storm" ? 0.9 : 1.8, Math.max(0.25, ch.end - beat - 0.05)), 0.8);
            else if (inBar % 8 === 0 && r.next() < dens * 0.8) push(r.next() < 0.6 ? root : fifth, 0.9, 0.6);
            else if (inBar % 4 === 2 && r.next() < dens * (this.section === "storm" ? 0.7 : 0.15)) push(r.next() < 0.5 ? root + 12 : fifth, 0.4, 0.5);
            break;
          }
          case "arp": {
            // birds: flock height sets register, spread the range, speed the rate, heading the direction
            const f = sky.flock, rate = f.speed > 0.05 || dens > 0.7 ? 1 : 2; // 16ths or 8ths
            if (step % rate !== 0 || f.activity <= 0.01 && dens < 0.2) break;
            if (r.next() > 0.35 + dens * 0.6 + f.activity * 0.2) break;
            const tones = ch.tones.map(t => (t - ch.root + 12) % 12).sort((a, b) => a - b);
            const range = 2 + Math.round(f.spread * 6);
            let idx = (this.arpIndex.get(p.id) ?? 0) + (f.dir >= 0 ? 1 : -1);
            if (idx >= range * tones.length / 3 + tones.length) idx = 0; if (idx < 0) idx = Math.floor(range * tones.length / 3 + tones.length) - 1;
            this.arpIndex.set(p.id, idx);
            const base = 55 + oct + Math.round((f.height - 0.4) * 18), rootM = base - ((base - ch.root) % 12 + 12) % 12;
            push(rootM + tones[idx % tones.length] + 12 * Math.floor(idx / tones.length), rate * 0.25 * 0.9, 0.45 + 0.35 * r.next(), "birds");
            break;
          }
          case "lead": {
            const m = this.motif(p.id, "lead");
            let st = this.motifStep.get(p.id) ?? 0;
            if (step % 2 !== 0) break;
            const ev = m[st % m.length];
            const cycle = Math.floor(st / m.length);
            if ((inBar === 0 && bar % 2 === 0) || this.lastLead.get(p.id) === undefined || step >= (this.lastLead.get(p.id) ?? 0)) {
              if (r.next() < dens * 0.85 + 0.1 && !ev.rest) {
                // variation: transpose by phrase, invert every 4th cycle, snap the phrase end to a chord tone
                let deg = ev.deg * (cycle % 4 === 3 ? -1 : 1) + this.chordRoot + (cycle % 3 === 2 ? 2 : 0);
                let pitch = degreeToMidi(key, sc, deg, 60 + oct);
                // a borrowed chord tone (the C♯ of A7 in D minor) replaces the scale tone a semitone away
                const pc = ((pitch % 12) + 12) % 12;
                for (const t of ch.tones) if (!sc.includes((t - key + 12) % 12) && (t === (pc + 1) % 12 || t === (pc + 11) % 12) && !ch.tones.includes(pc)) { pitch += t === (pc + 1) % 12 ? 1 : -1; break; }
                if (st % m.length === m.length - 1) { let best = pitch, bd = 99; for (let k = -6; k <= 6; k++) if (pcs.includes(((pitch + k) % 12 + 12) % 12) && Math.abs(k) < bd) { bd = Math.abs(k); best = pitch + k; } pitch = best; }
                push(pitch, ev.len * 0.25 * 0.95, 0.55 + 0.3 * r.next() + 0.2 * e.sunLight);
              }
              this.lastLead.set(p.id, step + ev.len);
              this.motifStep.set(p.id, st + 1); st++;
            }
            break;
          }
          case "pluck": {
            // rain melody: drops fall on random sixteenths, high chord tones
            if (r.next() < 0.03 + e.rain * 0.5 * dens + (this.section === "storm" ? 0.1 : 0)) {
              const pc = pcs[Math.floor(r.next() * pcs.length)];
              const m = 72 + oct + ((pc - 72 % 12 + 12) % 12) + (r.next() < 0.3 ? 12 : 0);
              push(m, 0.2, 0.3 + 0.5 * r.next(), "rain");
            }
            break;
          }
          case "keys": {
            // comping: extended voicings (sevenths and ninths) in the middle register, on a syncopated
            // pattern chosen per bar; the first hit of a chord bar always sounds
            const PATS = [[0, 6, 10], [0, 3, 8, 12], [0, 10], [0, 6, 8, 14]];
            const pat = PATS[(bar * 5 + (this.music.seed % 4)) % PATS.length];
            const at = pat.indexOf(inBar); if (at < 0 && !atChord) break;
            if (!atChord && r.next() > 0.35 + dens * 0.6) break;
            const ext = ch.ext;
            const v = voiceLead(this.keysVoicing.get(p.id) ?? [], ext, 53 + oct, 74 + oct, 4); this.keysVoicing.set(p.id, v);
            const next = pat.find(x => x > inBar) ?? barSteps, dur = Math.max(0.5, Math.min((next - inBar) * 0.25, ch.end - beat) * 0.92);
            for (const m of v) push(m, dur, 0.42 + 0.2 * r.next() + (inBar === 0 ? 0.12 : 0));
            break;
          }
          case "texture": {
            if (atChord) {
              const base = 48 + oct, root = base + ((ch.root - base) % 12 + 12) % 12, len = ch.end - beat;
              const fifthPc = ch.tones.find(t => (t - ch.root + 12) % 12 === 7);
              push(root, len, 0.6); if (fifthPc !== undefined && r.next() < 0.6) push(root + ((fifthPc - root) % 12 + 12) % 12, len, 0.4);
            }
            break;
          }
        }
      }
      // stars: the constellation plays in order, one star per eighth note, on its target instrument
      for (const [, sky] of skies) {
        if (!sky.constellationTarget || !sky.stars.length || step % 2 !== 0) continue;
        const target = players.find(p => p.id === sky.constellationTarget); if (!target) continue;
        const s = sky.stars[(step / 2) % sky.stars.length | 0];
        const pitch = quantize(48 + s.y * 36 + target.octave * 12, key, sc);
        const n = { instrument: target.id, pitch, beat, dur: 0.45, vel: 0.35 + 0.6 * s.brightness, source: "stars" as const };
        notes.push(n); this.capture.push(n);
      }
      // environmental percussion: thunder thumps, rain splashes and droplet ticks; never a drum machine grid
      const pAmt = this.music.percussion;
      if (pAmt > 0.01 && this.music.full) for (const [skyId, sky] of skies) {
        const e = sky.env, storm = this.section === "storm";
        if (inBar === 0 && (storm || this.section === "gathering") && r.next() < pAmt * (storm ? 1 : 0.5)) perc.push({ beat, kind: "kick", vel: 0.6 + e.charge * 0.4, sky: skyId });
        if (storm && inBar === barSteps / 2 && r.next() < pAmt * 0.8) perc.push({ beat, kind: "kick", vel: 0.5, sky: skyId });
        if ((inBar === STEPS || inBar === STEPS * 3) && r.next() < pAmt * (storm ? 0.9 : e.rain * 0.6)) perc.push({ beat, kind: "snare", vel: 0.4 + e.rain * 0.4, sky: skyId });
        if (step % 2 === 0 && r.next() < pAmt * e.rain * 0.8) perc.push({ beat, kind: "hat", vel: 0.2 + r.next() * 0.4, sky: skyId });
        if (e.lightning > 0.8 && inBar % 8 === 0 && r.next() < pAmt) perc.push({ beat, kind: "crash", vel: 0.6, sky: skyId });
      }
    }
    if (this.capture.length > this.captureLimit) this.capture.splice(0, this.capture.length - this.captureLimit);
    return { notes, perc };
  }

  chordDegrees() { return Array.from({ length: this.chordSize }, (_, i) => this.chordRoot + i * 2); }

  /** The chord for this step: an explicit progression, a repeating loop, the song part's progression,
   *  the chords a harmony lock holds, or (Sky) the weather-steered Markov chain. Changes happen at bar
   *  lines, or where an explicit progression puts them. */
  private chooseChord(step: number, bar: number, inBar: number, beat: number, barSteps: number) {
    const bl = this.barLen(), prog = this.music.progression ?? [];
    this.chordChanged = 0;
    if (prog.length) {
      if (beat >= this.chord.end - 1e-9 || beat < this.chord.start - 1e-9 || this.chordStep < 0) {
        // song bridge: the progression from its third chord
        const at = this.form === "song" && this.part === "bridge" ? beat + prog.slice(0, Math.min(2, prog.length - 1)).reduce((a, c) => a + c.beats, 0) : beat;
        const c = chordAt(prog, at), off = at - beat;
        this.setSpecChord(c.chord, c.start - off, c.end - off);
        this.chordChanged = 1; this.chordStep = step; this.chordBar = bar;
      }
      return;
    }
    if (inBar !== 0) return;
    if (this.music.harmonyLock && !this.held) this.held = this.history.slice(-4).length ? this.history.slice(-4) : [{ deg: this.chordRoot, size: this.chordSize }];
    if (!this.music.harmonyLock) this.held = null;
    let loop: DegChord[] | null = null, k = bar;
    if (this.held) loop = this.held;
    else if (this.form === "loop" || this.form === "song") {
      if (!this.loopProgs.length) this.loopProgs = [this.makeProg(1, 0), this.makeProg(2, 3), this.makeProg(3, 5)];
      if (this.form === "song") { const sp = songPart(bar); loop = this.loopProgs[sp.part === "chorus" ? 1 : sp.part === "bridge" ? 2 : 0]; k = bar - sp.start; }
      else loop = this.loopProgs[0];
    }
    if (loop) {
      const c = loop[((k % loop.length) + loop.length) % loop.length];
      if (c.deg !== this.chordRoot || c.size !== this.chordSize || this.chordStep < 0 || bar !== this.chordBar) {
        this.setDegChord(c, bar * bl, (bar + 1) * bl); this.chordBar = bar; this.nextChordBar = bar + 1; this.chordChanged = 1; this.chordStep = step;
      }
      return;
    }
    if (bar >= this.nextChordBar) { this.nextChord(bar); this.setDegChord({ deg: this.chordRoot, size: this.chordSize }, bar * bl, this.nextChordBar * bl); this.chordStep = step; }
  }

  /** Captured notes of the last `bars` bars ending at `nowBeat`, as clip-relative notes per instrument. */
  freeze(bars: number, nowBeat: number) {
    const bl = this.barLen(), end = Math.floor(nowBeat / bl) * bl, start = end - bars * bl;
    const by = new Map<string, Note[]>();
    for (const n of this.capture) {
      if (n.beat < start || n.beat >= end) continue;
      const list = by.get(n.instrument) ?? []; by.set(n.instrument, list);
      list.push({ id: `n${list.length}_${Math.round(n.beat * 100)}`, pitch: n.pitch, start: +(n.beat - start).toFixed(4), dur: Math.min(n.dur, end - n.beat), vel: n.vel });
    }
    return { start, length: bars * bl, notes: by };
  }

  vars() { return { tension: this.tension, density: this.densityNow, phrase: (this.phrase % 4) / 4, chordChange: this.chordChanged }; }
}
