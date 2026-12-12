// Pure data generation: particle rest states for the origin sphere and the galaxy, and project placement.
// No Three.js here so it can be unit-tested in Node.
import type { Project } from "../config/projects.ts";

export const GALAXY = { arms: 2, a: 0.55, b: 0.3, rMin: 0.7, rMax: 9.2 } as const;
/** Angular speed of the spiral pattern (rad/s); arms and projects rotate together at this rate. */
export const PATTERN_SPEED = 0.02;

export function rng(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const hex = (h: string): [number, number, number] => {
  const n = parseInt(h.slice(1), 16);
  return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
};
/** sRGB -> linear light: particles are blended additively in linear space, then tone mapped and encoded once. */
const lin = (c: number[]) => c.map(v => (v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4)));

/** Colour anchors: where each project sits in the galaxy (t = 0) and its palette. */
export interface ColorAnchor { x: number; z: number; colors: string[] }
/** Defaults mirror src/design/palette.json (kept here so this module stays free of imports for unit tests). */
const FIELD = ["#C4B5E5", "#AEBFEA", "#B7D9EA", "#BCE3CD", "#E8BACB", "#EDC5AD", "#E8DDAE"].map(hex);
const WARM_WHITE = hex("#E8E6DE"), BUTTER = hex("#E8DDAE"), PEACH = hex("#EDC5AD");
/** suggested art-direction weights: neutral, project, secondary, highlight */
export const COLOR_WEIGHTS = { neutral: 0.45, project: 0.35, secondary: 0.15, highlight: 0.05 };

export interface ParticleData {
  size: number;      // texture side; count = size * size
  count: number;
  sphere: Float32Array; // xyz rest on the origin sphere, w = orbit speed around its own axis
  axis: Float32Array;   // xyz orbit axis, w = random seed 0..1
  galaxy: Float32Array; // r, theta0, height, kind (0 disk, 1 arm, 2 core, 3 halo, 4 nebula knot)
  color: Float32Array;  // rgb, w = brightness
}

/** Logarithmic spiral r = a·e^(bθ)  →  θ = ln(r/a)/b */
export const spiralTheta = (r: number) => Math.log(r / GALAXY.a) / GALAXY.b;

export function generateParticles(requested: number, seed = 1, anchors: ColorAnchor[] = []): ParticleData {
  const size = Math.ceil(Math.sqrt(requested));
  const count = size * size;
  const R = rng(seed);
  const gauss = () => { let u = 0, v = 0; while (u === 0) u = R(); v = R(); return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v); };
  const unit = (): [number, number, number] => { const z = R() * 2 - 1, a = R() * Math.PI * 2, s = Math.sqrt(1 - z * z); return [s * Math.cos(a), z, s * Math.sin(a)]; };
  const sphere = new Float32Array(count * 4), axis = new Float32Array(count * 4), galaxy = new Float32Array(count * 4), color = new Float32Array(count * 4);
  // a few tilted orbital rings inside the sphere
  const rings = Array.from({ length: 4 }, (_, k) => ({ n: unit(), r: 0.55 + k * 0.32 }));
  const mixc = (a: number[], b: number[], t: number) => [0, 1, 2].map(i => a[i] * (1 - t) + b[i] * t);
  const anc = anchors.map(a => ({ x: a.x, z: a.z, c: a.colors.map(hex) }));
  // smooth, low-frequency colour field over the disk: neighbouring stars share hues, no hard boundaries
  const field = (x: number, z: number) => {
    const v = 0.5 + 0.25 * Math.sin(x * 0.31 + z * 0.17 + 1.3) + 0.25 * Math.sin(z * 0.27 - x * 0.11 + Math.sin(x * 0.2) * 1.5);
    const f = v * (FIELD.length - 1), i = Math.min(FIELD.length - 2, Math.floor(f));
    return mixc(FIELD[i], FIELD[i + 1], f - i);
  };
  const paint = (x: number, z: number, warm: boolean): [number[], number] => {
    const u = R(), W = COLOR_WEIGHTS;
    // nearby project: chosen with a soft gaussian weight so its colour fades into the field
    let best: (typeof anc)[number] | undefined, bw = 0;
    for (const a of anc) { const w = Math.exp(-((x - a.x) ** 2 + (z - a.z) ** 2) / 9) * (0.5 + R()); if (w > bw) { bw = w; best = a; } }
    if (u < W.highlight) return [best && bw > 0.3 ? best.c[1] : WARM_WHITE, 1.15 + R() * 0.35];
    if (u < W.highlight + W.neutral) return [mixc(warm ? mixc(WARM_WHITE, BUTTER, 0.35) : WARM_WHITE, field(x, z), R() * 0.2), 0.45 + R() * 0.5];
    if (u < W.highlight + W.neutral + W.project && best && bw > 0.25 + R() * 0.25) return [mixc(best.c[0], best.c[2], R() * 0.6), 0.55 + R() * 0.5];
    return [mixc(field(x, z), warm ? PEACH : field(x * 0.5, z * 0.5), R() * 0.3), 0.45 + R() * 0.5];
  };

  for (let i = 0; i < count; i++) {
    const o = i * 4, u = R();
    // ---- origin sphere ----
    let p: number[], ax: number[], speed: number;
    if (u < 0.1) {                       // dense luminous core
      const d = unit(), r = Math.abs(gauss()) * 0.16;
      p = d.map(x => x * r); ax = unit(); speed = 0.9 + R() * 0.8;
    } else if (u < 0.28) {               // orbital rings: travel along the ring
      const ring = rings[Math.floor(R() * rings.length)], n = ring.n;
      const t = Math.abs(n[0]) < 0.9 ? [1, 0, 0] : [0, 1, 0];
      const e1 = norm(cross(n, t)), e2 = cross(n, e1), a = R() * Math.PI * 2, r = ring.r + gauss() * 0.02;
      p = [0, 1, 2].map(k => (e1[k] * Math.cos(a) + e2[k] * Math.sin(a)) * r + n[k] * gauss() * 0.015);
      ax = n; speed = (0.35 + R() * 0.15) * (R() < 0.5 ? 1 : -1);
    } else {                             // nested shells, denser near the surface
      const shell = R() < 0.55 ? 1.35 : R() < 0.6 ? 1.0 : 0.7;
      const d = unit(), r = shell + gauss() * 0.06 * shell;
      p = d.map(x => x * r); ax = unit(); speed = (0.05 + R() * 0.12) / shell;
    }
    sphere.set([p[0], p[1], p[2], speed], o);
    const seedv = R();
    axis.set([ax[0], ax[1], ax[2], seedv], o);

    // ---- galaxy ----
    const g = R();
    let r: number, th: number, y: number, kind: number;
    if (g < 0.13) {                      // bulge
      r = Math.abs(gauss()) * 0.75 + 0.25; th = R() * Math.PI * 2; y = gauss() * 0.22 * Math.max(0.2, 1 - r / 1.6);
      kind = 2;
    } else if (g < 0.7) {                // spiral arms
      r = GALAXY.rMin + (GALAXY.rMax - GALAXY.rMin) * Math.pow(R(), 1.35);
      const arm = Math.floor(R() * GALAXY.arms);
      const spread = 0.16 + 0.1 * (r / GALAXY.rMax);
      th = arm * (Math.PI * 2 / GALAXY.arms) + spiralTheta(r) + gauss() * spread;
      r += gauss() * 0.12 * (1 + r * 0.06);
      y = gauss() * (0.06 + 0.02 * r);
      kind = 1;
    } else if (g < 0.74) {               // star-forming knots along the arms (red / green)
      r = GALAXY.rMin + 1 + (GALAXY.rMax - GALAXY.rMin - 2) * R();
      const arm = Math.floor(R() * GALAXY.arms);
      th = arm * (Math.PI * 2 / GALAXY.arms) + spiralTheta(r) + gauss() * 0.08 + 0.15;
      y = gauss() * 0.05; kind = 4;
    } else if (g < 0.93) {               // thin exponential disk between the arms
      r = Math.min(GALAXY.rMax * 1.1, -Math.log(1 - R() * 0.97) * 2.6 + 0.4); th = R() * Math.PI * 2; y = gauss() * 0.1;
      kind = 0;
    } else {                             // surrounding field stars
      r = 11 + R() * 26; th = R() * Math.PI * 2; y = gauss() * 9;
      kind = 3;
    }
    galaxy.set([Math.max(0.05, r), th, y, kind], o);
    let [col, bright] = paint(r * Math.cos(th), r * Math.sin(th), kind === 2 || r < 1.8);
    if (kind === 0 || kind === 3) bright *= 0.55;          // inter-arm disk and field stars stay quiet
    if (kind === 4) bright *= 1.25;                        // knots along the arms
    const c = lin(col);
    color.set([c[0], c[1], c[2], bright], o);
  }
  return { size, count, sphere, axis, galaxy, color };
}

function cross(a: number[], b: number[]) { return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]; }
function norm(a: number[]) { const l = Math.hypot(a[0], a[1], a[2]) || 1; return a.map(x => x / l); }

// ---------------- project placement ----------------
export interface Placed { project: Project; radius: number; angle: number; speed: number; y: number }

const MIN_GAP = 2.2;      // galaxy units between project symbols (at time 0)
const RINGS = [4.2, 5.4, 6.6, 7.8, 3.2, 8.6];

const posOf = (p: { radius: number; angle: number }) => [p.radius * Math.cos(p.angle), p.radius * Math.sin(p.angle)];
const gap = (a: Placed, b: { radius: number; angle: number }) => { const [ax, ay] = posOf(a), [bx, by] = posOf(b); return Math.hypot(ax - bx, ay - by); };

/** Keeps every explicit orbit, then places the rest on rings with golden-angle steps until they clear MIN_GAP. */
export function placeProjects(list: Project[]): Placed[] {
  const placed: Placed[] = [];
  for (const p of list) if (p.visible && p.orbit) placed.push({ project: p, ...p.orbit });
  let k = 0;
  for (const p of list) {
    if (!p.visible || p.orbit) continue;
    let spot: Placed | undefined;
    for (let tries = 0; tries < 400 && !spot; tries++, k++) {
      const radius = RINGS[Math.floor(tries / 24) % RINGS.length];
      const angle = (k * 2.399963) % (Math.PI * 2);
      const cand = { radius, angle };
      if (placed.every(q => gap(q, cand) >= MIN_GAP)) spot = { project: p, radius, angle, speed: PATTERN_SPEED, y: 0.4 + (k % 3) * 0.2 };
    }
    // shortcut: past ~40 projects the rings fill up; then add rings further out or shrink MIN_GAP
    placed.push(spot ?? { project: p, radius: 9.5 + placed.length * 0.4, angle: k * 2.399963, speed: PATTERN_SPEED, y: 0.6 });
  }
  return placed;
}

export const minPairGap = (ps: Placed[]) => {
  let m = Infinity;
  for (let i = 0; i < ps.length; i++) for (let j = i + 1; j < ps.length; j++) m = Math.min(m, gap(ps[i], ps[j]));
  return m;
};
