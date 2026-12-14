// The atmosphere's own voice: rain bed and pitched droplets, wind, thunder, lightning cracks,
// FM bird chirps, meteors and environmental percussion (no drum machine: every hit is a weather sound).
import { SVF, Rand, fsin, softclip, mtof } from "./core.ts";

export interface WeatherParams { rain: number; dropRate: number; dropNotes: number[]; wind: number; gust: number; gain: number; perc: number; width: number }
export type WeatherEvent =
  | { t: "thunder"; time: number; strength: number; note: number }
  | { t: "crack"; time: number; strength: number }
  | { t: "chirp"; time: number; note: number; pan: number; vel: number; count: number }
  | { t: "meteor"; time: number; pan: number }
  | { t: "perc"; time: number; kind: "kick" | "snare" | "hat" | "tom" | "crash"; vel: number; pan: number }
  | { t: "params"; time: number; p: Partial<WeatherParams> };

interface OneShot { kind: string; age: number; dur: number; a: number; b: number; c: number; pan: number; vel: number; ph: number; ph2: number; f: SVF; state: number; n: number }

export class WeatherCore {
  fs: number; rand: Rand;
  p: WeatherParams = { rain: 0, dropRate: 6, dropNotes: [72, 74, 76, 79, 81, 84], wind: 0.2, gust: 0.3, gain: 0.8, perc: 0.8, width: 0.7 };
  sm = { rain: 0, wind: 0 };
  events: WeatherEvent[] = []; shots: OneShot[] = [];
  rainF = new SVF(); rainF2 = new SVF(); windL = new SVF(); windR = new SVF();
  pink = 0; brown = 0; gustV = 0; gustT = 0; gustTarget = 0; cnt = 0;
  peak = 0;

  constructor(fs: number, seed = 11) { this.fs = fs; this.rand = new Rand(seed); }

  push(ev: WeatherEvent) { const e = this.events; let i = e.length; while (i > 0 && e[i - 1].time > ev.time) i--; e.splice(i, 0, ev); }

  private shot(kind: string, dur: number, a: number, b: number, c: number, pan: number, vel: number) {
    if (this.shots.length >= 48) this.shots.shift();
    const s: OneShot = { kind, age: 0, dur, a, b, c, pan, vel, ph: 0, ph2: 0, f: new SVF(), state: 0, n: 0 };
    this.shots.push(s); return s;
  }

  private apply(ev: WeatherEvent) {
    const r = this.rand;
    switch (ev.t) {
      case "params": Object.assign(this.p, ev.p); break;
      case "thunder": { const s = this.shot("thunder", 3 + 3 * ev.strength, ev.strength, mtof(ev.note), 0.05 + r.next() * 0.25, r.bi() * 0.4, 1); s.f.set(110, 0.1, this.fs); break; }
      case "crack": { const s = this.shot("crack", 0.06, ev.strength, 0, 0, r.bi() * 0.6, 1); s.f.set(2200, 0.2, this.fs); break; }
      case "chirp": for (let k = 0; k < ev.count; k++) this.shot("chirp", 0.09 + r.next() * 0.05, mtof(ev.note) * (1 + r.bi() * 0.02), 1.35 + r.next() * 0.4, -k * 0.11, ev.pan, ev.vel); break;
      case "meteor": this.shot("meteor", 1.2, 2600, 700, 0, ev.pan, 1); break;
      case "perc": {
        const s = this.shot(ev.kind, ({ kick: 0.45, snare: 0.22, hat: 0.07, tom: 0.4, crash: 1.6 } as Record<string, number>)[ev.kind], 0, 0, 0, ev.pan, ev.vel);
        if (ev.kind === "snare") s.f.set(1600, 0.35, this.fs);
        if (ev.kind === "hat") s.f.set(8500, 0.55, this.fs);
        if (ev.kind === "crash") s.f.set(5000, 0.1, this.fs);
        break;
      }
    }
  }

  process(L: Float32Array, R: Float32Array, n: number, startTime: number) {
    let i = 0;
    while (i < n) {
      const tNow = startTime + i / this.fs;
      while (this.events.length && this.events[0].time <= tNow + 0.5 / this.fs) this.apply(this.events.shift()!);
      let end = n;
      if (this.events.length) { const k = i + Math.ceil((this.events[0].time - tNow) * this.fs); if (k > i && k < end) end = k; }
      this.render(L, R, i, end - i); i = end;
    }
  }

  private render(L: Float32Array, R: Float32Array, off: number, n: number) {
    const P = this.p, fs = this.fs, r = this.rand;
    const a = 1 - Math.exp(-n / (0.08 * fs));
    this.sm.rain += (P.rain - this.sm.rain) * a; this.sm.wind += (P.wind - this.sm.wind) * a;
    // gusts: smooth random walk
    this.gustT -= n / fs; if (this.gustT <= 0) { this.gustT = 0.6 + r.next() * 1.8; this.gustTarget = r.next() * P.gust; }
    this.gustV += (this.gustTarget - this.gustV) * (1 - Math.exp(-n / (0.7 * fs)));
    const wc = 250 + 1100 * (this.sm.wind * 0.6 + this.gustV);
    this.windL.set(wc, 0.55, fs); this.windR.set(wc * 1.13, 0.55, fs);
    this.rainF.set(3200 + 1500 * this.sm.rain, 0.1, fs); this.rainF2.set(700, 0.05, fs);
    const dropP = (P.dropRate * this.sm.rain) / fs;
    for (let i = 0; i < n; i++) {
      const wn = r.bi();
      this.pink = 0.985 * this.pink + 0.12 * wn;
      this.brown = Math.max(-1, Math.min(1, 0.997 * this.brown + 0.03 * wn));
      let l = 0, rr = 0;
      // rain bed: hiss plus a low patter
      if (this.sm.rain > 0.002) { const h = this.rainF.tick(wn, 1) * 0.5 + this.rainF2.tick(this.pink, 0) * 0.4; l += h * this.sm.rain * 0.16; rr += this.rainF.tick(r.bi(), 1) * 0 + h * this.sm.rain * 0.16 * (0.8 + 0.2 * r.next()); }
      // pitched droplets quantised to the current scale
      if (r.next() < dropP && P.dropNotes.length) { const note = P.dropNotes[(r.next() * P.dropNotes.length) | 0]; this.shot("drop", 0.05 + r.next() * 0.12, mtof(note), 0, 0, r.bi() * P.width, 0.35 + r.next() * 0.65); }
      // wind
      if (this.sm.wind > 0.002) { const g = (this.sm.wind * 0.6 + this.gustV) * 0.11; l += this.windL.tick(wn, 1) * g; rr += this.windR.tick(this.pink * 0.3 + wn * 0.7, 1) * g; }
      // one-shots
      for (let k = 0; k < this.shots.length; k++) {
        const s = this.shots[k]; s.age += 1 / fs;
        if (s.age < 0) continue; // delayed (chirp repeats)
        const t = s.age, u = t / s.dur; let y = 0;
        switch (s.kind) {
          case "drop": { const f = s.a * (1 + 0.15 * Math.exp(-t * 60)); s.ph += f / fs; y = fsin(s.ph) * Math.exp(-t * 28) * 0.22 * s.vel + (t < 0.002 ? wn * 0.05 * s.vel : 0); break; }
          case "thunder": {
            const env = (1 - Math.exp(-t / s.c)) * Math.exp(-t * (0.9 / (0.5 + s.a)));
            const rumble = 0.6 + 0.4 * fsin(t * 2.3 + s.ph2) * fsin(t * 0.7);
            s.ph += (s.b * (1 + 0.25 * Math.exp(-t * 3))) / fs;
            y = (s.f.tick(this.brown, 0) * 2.2 * rumble + fsin(s.ph) * 0.35 * Math.exp(-t * 1.2)) * env * s.a * 0.9; break;
          }
          case "crack": y = softclip(s.f.tick(wn, 2) * 4) * Math.exp(-t * 70) * s.a * 0.45; break;
          case "chirp": { const f = s.a * Math.pow(s.b, u) ; s.ph2 += (f * 2) / fs; s.ph += (f * (1 + 0.8 * (1 - u) * fsin(s.ph2))) / fs; y = fsin(s.ph) * Math.sin(Math.PI * Math.min(1, u)) * 0.12 * s.vel; break; }
          case "meteor": { const f = s.a * Math.pow(s.b / s.a, u); s.ph += f / fs; s.ph2 += (f * 2.01) / fs; y = (fsin(s.ph) * 0.6 + fsin(s.ph2) * 0.25) * Math.sin(Math.PI * u) * 0.08; break; }
          case "kick": { const f = 48 + 70 * Math.exp(-t * 28); s.ph += f / fs; y = (fsin(s.ph) * Math.exp(-t * 7) + this.brown * Math.exp(-t * 40) * 0.6) * s.vel * 0.55; break; }
          case "snare": y = (s.f.tick(wn, 1) * 1.6 + fsin((s.ph += 190 / fs)) * 0.3) * Math.exp(-t * 18) * s.vel * 0.3; break;
          case "hat": y = s.f.tick(wn, 2) * Math.exp(-t * 70) * s.vel * 0.22; break;
          case "tom": { const f = 95 + 60 * Math.exp(-t * 14); s.ph += f / fs; y = fsin(s.ph) * Math.exp(-t * 6) * s.vel * 0.45; break; }
          case "crash": y = s.f.tick(wn, 2) * Math.exp(-t * 2.6) * s.vel * 0.12; break;
        }
        const pl = Math.cos((s.pan + 1) * Math.PI / 4), pr = Math.sin((s.pan + 1) * Math.PI / 4);
        l += y * pl * 1.414; rr += y * pr * 1.414;
      }
      const g = P.gain;
      L[off + i] += l * g; R[off + i] += rr * g;
      const m = Math.max(Math.abs(l * g), Math.abs(rr * g)); if (m > this.peak) this.peak = m;
    }
    // retire finished one-shots
    this.shots = this.shots.filter(s => s.age < s.dur);
  }
}
