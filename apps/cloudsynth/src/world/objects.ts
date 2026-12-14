// CPU-side atmospheric objects that ride on the simulated fields: a boids flock, pooled rain,
// lightning bolts and meteors. Positions are in screen-sky space: x 0..1 across the view (wraps),
// y 0 at the horizon. `fieldX` maps a screen x to a layer's field x (parallax camera).
import type { Sky } from "../state/project.ts";
import { sampleGrid, type Readback } from "./environment.ts";
import { RW } from "../sim/atmosphere.ts";

export interface Camera { x: number; aspect: number }
export const PARALLAX = [0.55, 0.8, 1.0];
export const fieldX = (cam: Camera, sx: number, layer = 1) => sx * cam.aspect + cam.x * PARALLAX[layer];

export class Rng { s: number; constructor(s: number) { this.s = s; } next() { let t = (this.s += 0x6d2b79f5); t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; } range(a: number, b: number) { return a + (b - a) * this.next(); } }

export interface Bird { x: number; y: number; vx: number; vy: number; flap: number; size: number }
export interface Bolt { pts: number[]; branches: number[][]; age: number; life: number; x: number; y: number; depth: number; intensity: number; delay: number; silent: boolean; region: string | null; sheet: boolean }
export interface StrikeOpts { intensity?: number; delay?: number; discharge?: "single" | "branched" | "sheet"; silent?: boolean; region?: string | null }
export interface Meteor { x: number; y: number; vx: number; vy: number; age: number; life: number }

export interface WorldEvents {
  lightning?: (b: Bolt) => void;
  meteor?: (m: Meteor) => void;
  chirp?: (b: Bird, i: number) => void;
}

const MAX_RAIN = 3000;

export class WorldObjects {
  birds: Bird[] = [];
  rain = { x: new Float32Array(MAX_RAIN), y: new Float32Array(MAX_RAIN), v: new Float32Array(MAX_RAIN), len: new Float32Array(MAX_RAIN), n: 0 };
  bolts: Bolt[] = [];
  meteors: Meteor[] = [];
  splashes: { x: number; age: number }[] = [];
  flash = 0; lightningEnv = 0; thunderEnv = 0; meteorEnv = 0;
  pendingThunder: { at: number; strength: number }[] = [];
  rng: Rng; time = 0; private boltCooldown = 2;
  events: WorldEvents;
  constructor(seed: number, events: WorldEvents = {}) { this.rng = new Rng(seed); this.events = events; }

  flockStats() {
    const b = this.birds; if (!b.length) return { activity: 0, height: 0, spread: 0, speed: 0, cx: 0.5 };
    let cx = 0, cy = 0, sp = 0; const ref = b[0].x;
    for (const o of b) { cx += ref + (((o.x - ref + 0.5) % 1 + 1) % 1) - 0.5; cy += o.y; sp += Math.hypot(o.vx, o.vy); }
    cx /= b.length; cy /= b.length;
    let spread = 0; for (const o of b) spread += Math.hypot(((o.x - cx + 0.5) % 1 + 1) % 1 - 0.5, o.y - cy);
    return { activity: Math.min(1, b.length / 30), height: cy, spread: Math.min(1, (spread / b.length) * 6), speed: sp / b.length, cx: ((cx % 1) + 1) % 1 };
  }

  update(dt: number, sky: Sky, rb: Readback, cam: Camera) {
    this.time += dt;
    const we = sky.weather, r = this.rng;
    this.updateBirds(dt, Math.round(we.birds), rb, cam);
    this.updateRain(dt, rb, cam, sky);
    // lightning: charge above threshold somewhere in the readback grid
    this.boltCooldown -= dt;
    if (this.boltCooldown <= 0 && we.storm > 0.02) {
      let best = 0, bi = 0;
      for (let i = 0; i < rb.S.length / 4; i++) if (rb.S[i * 4 + 1] > best) { best = rb.S[i * 4 + 1]; bi = i; }
      const thr = sky.physics.lightningThreshold;
      if (best > thr && r.next() < (best - thr) * 6 * dt + we.storm * 0.02) {
        const gx = (bi % RW + 0.5) / RW, gy = (Math.floor(bi / RW) + 0.5) / (rb.S.length / 4 / RW);
        const sx = (((gx - cam.x * PARALLAX[1]) / cam.aspect) % 1 + 1) % 1;
        this.strike(sx, Math.max(0.25, gy), r.range(0.2, 1));
      }
    }
    for (const b of this.bolts) b.age += dt;
    this.bolts = this.bolts.filter(b => b.age < b.life);
    this.flash *= Math.exp(-dt * 7); this.lightningEnv *= Math.exp(-dt * 5); this.thunderEnv *= Math.exp(-dt * 1.2); this.meteorEnv *= Math.exp(-dt * 3);
    for (const t of this.pendingThunder) if (t.at <= this.time) this.thunderEnv = Math.min(1, this.thunderEnv + t.strength);
    this.pendingThunder = this.pendingThunder.filter(t => t.at > this.time);
    // meteors at night
    const night = Math.max(0, -Math.sin((sky.timeOfDay - 0.25) * Math.PI * 2));
    if (r.next() < we.meteors * night * dt * 0.35) this.spawnMeteor();
    for (const m of this.meteors) { m.age += dt; m.x += m.vx * dt; m.y += m.vy * dt; }
    this.meteors = this.meteors.filter(m => m.age < m.life);
    for (const s of this.splashes) s.age += dt;
    this.splashes = this.splashes.filter(s => s.age < 0.6);
  }

  /** Branching bolt by midpoint displacement. depth 0..1: near (loud, immediate thunder) to far. */
  spawnMeteor() {
    const r = this.rng, m = { x: r.range(0.05, 0.95), y: r.range(0.75, 1), vx: r.range(-0.35, 0.35) || 0.2, vy: -r.range(0.12, 0.3), age: 0, life: r.range(0.6, 1.4) };
    this.meteors.push(m); this.meteorEnv = 1; this.events.meteor?.(m);
  }
  /** A strike at (x, y). `silent`: the sound was already scheduled at an exact audio time (beat mode). */
  strike(x: number, y: number, depth: number, o: StrikeOpts = {}) {
    const r = this.rng, pts: number[] = [], branches: number[][] = [];
    const kind = o.discharge ?? "branched", sheet = kind === "sheet", maxBr = kind === "single" ? 0 : 4;
    let cx = x, cy = y; pts.push(cx, cy);
    const end = sheet ? y - r.range(0.04, 0.1) : r.range(-0.02, 0.05);
    while (cy > end) {
      cy -= r.range(0.015, 0.04); cx += r.range(-0.018, 0.018); pts.push(cx, cy);
      if (r.next() < 0.12 && branches.length < maxBr) {
        const br: number[] = [cx, cy]; let bx = cx, by = cy; const dir = r.next() < 0.5 ? -1 : 1;
        for (let k = 0; k < 6; k++) { by -= r.range(0.01, 0.03); bx += dir * r.range(0.005, 0.025); br.push(bx, by); }
        branches.push(br);
      }
    }
    const intensity = o.intensity ?? 1, delay = o.delay ?? 0.25 + depth * 2.6;
    const b: Bolt = { pts, branches, age: 0, life: sheet ? 0.3 : 0.45, x, y, depth, intensity, delay, silent: !!o.silent, region: o.region ?? null, sheet };
    this.bolts.push(b); this.flash = Math.max(this.flash, sheet ? 0.6 : 0.5 + 0.5 * intensity); this.lightningEnv = Math.max(this.lightningEnv, intensity); this.boltCooldown = 1.2 + r.next() * 2;
    this.pendingThunder.push({ at: this.time + delay, strength: (1 - 0.6 * depth) * intensity });
    this.events.lightning?.(b);
    return b;
  }

  private updateBirds(dt: number, n: number, rb: Readback, cam: Camera) {
    const r = this.rng, B = this.birds;
    while (B.length < n) B.push({ x: r.next(), y: r.range(0.3, 0.6), vx: r.range(0.02, 0.05), vy: 0, flap: r.next() * 6, size: r.range(0.8, 1.2) });
    if (B.length > n) B.length = n;
    for (let i = 0; i < B.length; i++) {
      const b = B[i];
      let ax = 0, ay = 0, cx = 0, cy = 0, avx = 0, avy = 0, cnt = 0;
      for (let j = 0; j < B.length; j++) {
        if (i === j) continue; const o = B[j];
        let dx = o.x - b.x; dx -= Math.round(dx); const dy = o.y - b.y, d2 = dx * dx + dy * dy;
        if (d2 < 0.012) { cx += dx; cy += dy; avx += o.vx; avy += o.vy; cnt++; if (d2 < 0.0004) { ax -= dx / (d2 + 1e-4) * 0.00006; ay -= dy / (d2 + 1e-4) * 0.00006; } }
      }
      if (cnt) { ax += cx / cnt * 0.5 + (avx / cnt - b.vx) * 0.8; ay += cy / cnt * 0.5 + (avy / cnt - b.vy) * 0.8; }
      // wind and cloud avoidance from the simulated fields (mid layer)
      const fx = fieldX(cam, b.x, 1);
      const wx = sampleGrid(rb.V, 0, fx, b.y) / 192 * 0.6, wy = sampleGrid(rb.V, 1, fx, b.y) / 108 * 0.6;
      const ahead = sampleGrid(rb.D, 1, fieldX(cam, b.x + b.vx * 0.6, 1), b.y + b.vy * 0.6);
      if (ahead > 0.4) ay += (b.y > 0.45 ? 1 : -1) * ahead * 0.08;
      ax += (r.next() - 0.5) * 0.03; ay += (r.next() - 0.5) * 0.03 + (0.45 - b.y) * 0.05;
      b.vx += (ax + wx) * dt; b.vy += (ay + wy) * dt;
      const sp = Math.hypot(b.vx, b.vy), lo = 0.025, hi = 0.07;
      if (sp > hi) { b.vx *= hi / sp; b.vy *= hi / sp; } else if (sp < lo) { b.vx *= lo / (sp + 1e-6); b.vy *= lo / (sp + 1e-6); }
      b.x = ((b.x + b.vx * dt) % 1 + 1) % 1; b.y = Math.max(0.08, Math.min(0.9, b.y + b.vy * dt));
      b.flap += dt * (7 + sp * 60);
      if (r.next() < dt * 0.05) this.events.chirp?.(b, i);
    }
  }

  private updateRain(dt: number, rb: Readback, cam: Camera, sky: Sky) {
    const R = this.rain, r = this.rng;
    const wind = Math.cos(sky.weather.windDir) * sky.weather.wind;
    // spawn: sample columns, spawn under raining cells
    for (let k = 0; k < 40; k++) {
      const sx = r.next(), sy = r.range(0.2, 0.85);
      const rate = sampleGrid(rb.S, 3, fieldX(cam, sx, 2), sy);
      if (rate > 0.02 && R.n < MAX_RAIN && r.next() < rate * dt * 260) {
        const i = R.n++; R.x[i] = sx; R.y[i] = sy - 0.03; R.v[i] = r.range(0.9, 1.4); R.len[i] = r.range(0.012, 0.028);
      }
    }
    for (let i = 0; i < R.n; i++) {
      R.y[i] -= R.v[i] * dt; R.x[i] += wind * 0.35 * dt;
      if (R.y[i] < 0) {
        if (this.splashes.length < 60 && r.next() < 0.08) this.splashes.push({ x: R.x[i], age: 0 });
        const j = --R.n; R.x[i] = R.x[j]; R.y[i] = R.y[j]; R.v[i] = R.v[j]; R.len[i] = R.len[j]; i--;
      }
    }
  }
}
