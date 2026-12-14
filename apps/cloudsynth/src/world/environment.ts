// Turns a sky (its settings, its live readback grid and its event envelopes) into normalised
// environmental variables. These are the "sources" the modulation engine maps onto sound.
import { RW, RH } from "../sim/atmosphere.ts";
import type { Sky } from "../state/project.ts";
import { sunPos, moonPos, moonIllumination } from "./celestial.ts";

export interface EnvVars {
  timeOfDay: number; sunElevation: number; sunBrightness: number; sunLight: number;
  moonPhase: number; moonHeight: number; moonLight: number; night: number;
  cloudDensity: number; cloudCover: number; cloudVariance: number; highCloud: number; lowCloud: number;
  windSpeed: number; windDir: number; turbulence: number;
  rain: number; fog: number; charge: number; lightning: number; thunder: number;
  aurora: number; stars: number; birds: number; flockHeight: number; flockSpread: number;
  pressure: number; energy: number; temperature: number; meteor: number;
}
export const ENV_KEYS: (keyof EnvVars)[] = ["timeOfDay", "sunElevation", "sunBrightness", "sunLight", "moonPhase", "moonHeight", "moonLight", "night", "cloudDensity", "cloudCover", "cloudVariance", "highCloud", "lowCloud", "windSpeed", "windDir", "turbulence", "rain", "fog", "charge", "lightning", "thunder", "aurora", "stars", "birds", "flockHeight", "flockSpread", "pressure", "energy", "temperature", "meteor"];

export interface Readback { D: Float32Array; S: Float32Array; V: Float32Array; stamp: number }
export interface Events { lightning: number; thunder: number; meteor: number; birds: number; flockHeight: number; flockSpread: number }

const clamp01 = (v: number) => (v < 0 ? 0 : v > 1 ? 1 : Number.isFinite(v) ? v : 0);
const smooth = (a: number, b: number, x: number) => { const t = clamp01((x - a) / (b - a)); return t * t * (3 - 2 * t); };

/** Bilinear sample of one channel of a readback grid at sky coordinates (x periodic). */
export function sampleGrid(g: Float32Array, ch: number, x: number, y: number) {
  const fx = (((x % 1) + 1) % 1) * RW - 0.5, fy = Math.max(0, Math.min(RH - 1, y * RH - 0.5));
  const x0 = Math.floor(fx), y0 = Math.floor(fy), tx = fx - x0, ty = fy - y0;
  const xi = (i: number) => ((i % RW) + RW) % RW, y1 = Math.min(RH - 1, y0 + 1);
  const at = (i: number, j: number) => g[(j * RW + xi(i)) * 4 + ch];
  return (at(x0, y0) * (1 - tx) + at(x0 + 1, y0) * tx) * (1 - ty) + (at(x0, y1) * (1 - tx) + at(x0 + 1, y1) * tx) * ty;
}

/** Optical depth along the line of sight to a point, summed over the three layers (Beer–Lambert input). */
export function columnDensity(rb: Readback, x: number, y: number) {
  return 0.55 * sampleGrid(rb.D, 0, x, y) + sampleGrid(rb.D, 1, x, y) + 0.8 * sampleGrid(rb.D, 2, x, y);
}

export function summarize(sky: Sky, rb: Readback, ev: Events): EnvVars {
  const we = sky.weather, ph = sky.physics, n = RW * RH;
  let sum = 0, sum2 = 0, cover = 0, hi = 0, lo = 0, rain = 0, Q = 0, E = 0, T = 0, p2 = 0, ux = 0, uy = 0, uu = 0;
  for (let i = 0; i < n; i++) {
    const d = rb.D, s = rb.S, v = rb.V, k = i * 4;
    const rho = 0.2 * d[k] + 0.5 * d[k + 1] + 0.3 * d[k + 2];
    sum += rho; sum2 += rho * rho;
    if (d[k] + d[k + 1] + d[k + 2] > 0.3) cover++;
    hi += d[k]; lo += d[k + 2];
    rain += s[k + 3]; Q = Math.max(Q, s[k + 1]); E += s[k + 2]; T += s[k];
    p2 += v[k + 3]; ux += v[k]; uy += v[k + 1]; uu += v[k] * v[k] + v[k + 1] * v[k + 1];
  }
  const mean = sum / n, varc = Math.sqrt(Math.max(0, sum2 / n - mean * mean));
  const sun = sunPos(sky.timeOfDay), moon = moonPos(sky.timeOfDay, sky.moon.offset);
  const sunB = sky.sun.brightness * smooth(-0.08, 0.18, sun.elevation);
  // I = I0 exp(-sigma * rho * d): transmittance of the column in front of the sun / moon
  const trS = Math.exp(-ph.extinction * 0.35 * columnDensity(rb, sun.x, Math.max(0.02, sun.y)));
  const trM = Math.exp(-ph.extinction * 0.35 * columnDensity(rb, moon.x, Math.max(0.02, moon.y)));
  const night = smooth(0.12, -0.18, sun.elevation);
  const moonH = clamp01(moon.elevation);
  const dynWind = Math.hypot(ux / n, uy / n), gust = Math.sqrt(uu / n);
  return {
    timeOfDay: sky.timeOfDay, sunElevation: sun.elevation, sunBrightness: sunB, sunLight: clamp01(sunB * trS),
    moonPhase: sky.moon.phase, moonHeight: moonH, moonLight: clamp01(moonIllumination(sky.moon.phase) * moonH * trM * night),
    night,
    cloudDensity: clamp01(mean * 1.6), cloudCover: cover / n, cloudVariance: clamp01(varc * 3), highCloud: clamp01(hi / n * 2), lowCloud: clamp01(lo / n * 2),
    windSpeed: clamp01(we.wind * 0.8 + dynWind / 12), windDir: Math.cos(we.windDir), turbulence: clamp01(we.turbulence * 0.6 + gust / 14),
    rain: clamp01((rain / n) * 4 + we.rain * 0.3), fog: clamp01(we.fog), charge: clamp01(Q),
    lightning: clamp01(ev.lightning), thunder: clamp01(ev.thunder),
    aurora: clamp01(we.aurora * (0.25 + 0.75 * night)), stars: clamp01(we.stars * night),
    birds: clamp01(ev.birds), flockHeight: clamp01(ev.flockHeight), flockSpread: clamp01(ev.flockSpread),
    pressure: clamp01(Math.sqrt(p2 / n) * 2), energy: clamp01(E / n), temperature: clamp01(0.5 + T / n / 4), meteor: clamp01(ev.meteor),
  };
}

export function emptyEnv(): EnvVars { return Object.fromEntries(ENV_KEYS.map(k => [k, 0])) as unknown as EnvVars; }
