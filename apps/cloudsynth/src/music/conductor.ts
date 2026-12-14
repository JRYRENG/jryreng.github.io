// The generative conductor. It owns the global musical frame (key, scale, tempo, meter, progression,
// motifs, density, complexity, song section) and lets each sky's weather steer what its instruments
// play inside that frame. Decisions use a seeded PRNG keyed by bar, so the same seed and the same
// weather give the same music. Every note it emits is kept in a capture buffer (freeze -> MIDI clip).
import { Rand } from "../audio/dsp/core.ts";
import { scaleOf, degreeToMidi, chordPitchClasses, voiceLead, quantize } from "./theory.ts";
import type { Music, Role, Note } from "../state/project.ts";
import type { EnvVars } from "../world/environment.ts";

export interface GenNote { instrument: string; pitch: number; beat: number; dur: number; vel: number; source: "conductor" | "birds" | "stars" | "rain" }
export interface GenPerc { beat: number; kind: "kick" | "snare" | "hat" | "tom" | "crash"; vel: number; sky: string }
export interface PlayerSpec { id: string; role: Role; octave: number; skyId: string; active: boolean }
export interface SkyInputs { env: EnvVars; flock: { height: number; spread: number; speed: number; dir: number; activity: number }; stars: { x: number; y: number; brightness: number }[]; constellationTarget: string | null }
export type Section = "calm" | "gathering" | "storm" | "clearing";

const STEPS = 4; // sixteenths per beat
type Motif = { deg: number; len: number; rest: boolean }[];

export class Conductor {
  music: Music; rand: Rand;
  chordRoot = 0; chordSize = 3; chordBar = -1; nextChordBar = 0; progression: number[] = [];
  section: Section = "calm"; sectionBar = 0; tension = 0.2; densityNow = 0.5; phrase = 0; chordChanged = 0;
  voicing: number[] = [];
  motifs = new Map<string, Motif>(); motifStep = new Map<string, number>();
  arpIndex = new Map<string, number>();
  lastLead = new Map<string, number>();
  capture: GenNote[] = []; captureLimit = 4000;
  frozenMotifs = new Map<string, Motif>();
  private lastStep = -1;

  constructor(music: Music) { this.music = music; this.rand = new Rand(music.seed); }
  setMusic(m: Music) { const reseed = m.seed !== this.music.seed; this.music = m; if (reseed) this.reset(); }
  reset() { this.rand = new Rand(this.music.seed); this.chordBar = -1; this.nextChordBar = 0; this.progression = []; this.voicing = []; this.motifs.clear(); this.lastStep = -1; this.capture = []; }

  get scale() { return scaleOf(this.music.scale); }
  barLen() { return this.music.meter[0] * (4 / this.music.meter[1]); }
  chordPCs() { return chordPitchClasses(this.music.key, this.scale, this.chordRoot, this.chordSize); }
  chordName() { return `${["I", "II", "III", "IV", "V", "VI", "VII"][((this.chordRoot % 7) + 7) % 7]}${this.chordSize > 3 ? (this.chordSize > 4 ? "9" : "7") : ""}`; }

  /** Section and tension follow the weather: charge and rain build tension, clearing skies resolve it. */
  private updateSection(bar: number, envs: EnvVars[]) {
    const avg = (k: keyof EnvVars) => envs.reduce((s, e) => s + e[k], 0) / Math.max(1, envs.length);
    const storm = Math.max(avg("charge"), avg("rain") * 0.9, avg("lightning")), clouds = avg("cloudCover");
    const target = Math.min(1, 0.15 + storm * 0.75 + clouds * 0.15 + this.music.complexity * 0.15);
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
    this.densityNow = Math.min(1, this.music.density * sectionK * (0.75 + 0.5 * activity));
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
    opts = opts.map(([d, w]) => [d, w * (d === 4 || d === 6 ? 1 + t * 1.5 : 1) * (d === 0 ? (this.section === "clearing" ? 3 : 1.2 - t * 0.6) : 1)]);
    let tot = opts.reduce((s, o) => s + o[1], 0), x = r.next() * tot, pick = opts[0][0];
    for (const [d, w] of opts) { x -= w; if (x <= 0) { pick = d; break; } }
    if (this.scale.length < 7) pick = [0, 3, 4, 5, 1][Math.floor(r.next() * 5)] % this.scale.length;
    this.chordRoot = pick;
    const cx = this.music.complexity + t * 0.4;
    this.chordSize = r.next() < cx * 0.7 ? (r.next() < cx * 0.5 ? 5 : 4) : 3;
    const span = this.densityNow < 0.35 || this.section === "calm" && r.next() < 0.4 ? 2 : 1;
    this.chordBar = bar; this.nextChordBar = bar + span; this.chordChanged = 1;
    this.progression.push(pick); if (this.progression.length > 16) this.progression.shift();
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
        this.updateSection(bar, envs);
        if (bar >= this.nextChordBar) this.nextChord(bar); else this.chordChanged = 0;
        if (bar % 2 === 0) this.phrase++;
      }
      const r = this.rand, pcs = this.chordPCs(), dens = this.densityNow, swing = (step % 2 === 1) ? this.music.swing * 0.08 : 0;
      for (const p of players) {
        if (!p.active) continue;
        const sky = skies.get(p.skyId); if (!sky) continue;
        const e = sky.env, oct = p.octave * 12, b = beat + swing;
        const push = (pitch: number, dur: number, vel: number, source: GenNote["source"] = "conductor") => {
          const n = { instrument: p.id, pitch: Math.max(12, Math.min(108, pitch)), beat: b, dur, vel: Math.max(0.05, Math.min(1, vel)), source };
          notes.push(n); this.capture.push(n);
        };
        switch (p.role) {
          case "pad": {
            if (inBar === 0 && bar === this.chordBar) {
              this.voicing = voiceLead(this.voicing, pcs, 50 + oct, 76 + oct, this.chordSize >= 4 ? 4 : 3 + (dens > 0.5 ? 1 : 0));
              const len = (this.nextChordBar - bar) * this.barLen();
              for (const m of this.voicing) push(m, len - 0.05, 0.45 + 0.25 * (1 - e.cloudDensity) + r.next() * 0.1);
            }
            break;
          }
          case "bass": {
            const root = degreeToMidi(key, sc, this.chordRoot, 36 + oct);
            const fifth = degreeToMidi(key, sc, this.chordRoot + (sc.length >= 7 ? 4 : 3), 36 + oct); // the scale's own fifth (diminished on ii in minor)
            if (inBar === 0) push(root, this.section === "storm" ? 0.9 : 1.8, 0.8);
            else if (inBar % 8 === 0 && r.next() < dens * 0.8) push(r.next() < 0.6 ? root : fifth, 0.9, 0.6);
            else if (inBar % 4 === 2 && r.next() < dens * (this.section === "storm" ? 0.7 : 0.15)) push(r.next() < 0.5 ? root + 12 : fifth, 0.4, 0.5);
            break;
          }
          case "arp": {
            // birds: flock height sets register, spread the range, speed the rate, heading the direction
            const f = sky.flock, rate = f.speed > 0.05 || dens > 0.7 ? 1 : 2; // 16ths or 8ths
            if (step % rate !== 0 || f.activity <= 0.01 && dens < 0.2) break;
            if (r.next() > 0.35 + dens * 0.6 + f.activity * 0.2) break;
            const tones = this.chordDegrees();
            const range = 2 + Math.round(f.spread * 6);
            let idx = (this.arpIndex.get(p.id) ?? 0) + (f.dir >= 0 ? 1 : -1);
            if (idx >= range * tones.length / 3 + tones.length) idx = 0; if (idx < 0) idx = Math.floor(range * tones.length / 3 + tones.length) - 1;
            this.arpIndex.set(p.id, idx);
            const d = tones[idx % tones.length] + Math.floor(idx / tones.length) * sc.length;
            const base = 55 + oct + Math.round((f.height - 0.4) * 18);
            push(degreeToMidi(key, sc, d, base - key - (base - key) % 12), rate * 0.25 * 0.9, 0.45 + 0.35 * r.next(), "birds");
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
          case "texture": {
            if (inBar === 0 && bar === this.chordBar) {
              const root = degreeToMidi(key, sc, this.chordRoot, 48 + oct);
              push(root, (this.nextChordBar - bar) * this.barLen(), 0.6); if (r.next() < 0.6) push(degreeToMidi(key, sc, this.chordRoot + (sc.length >= 7 ? 4 : 3), 48 + oct), (this.nextChordBar - bar) * this.barLen(), 0.4);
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
