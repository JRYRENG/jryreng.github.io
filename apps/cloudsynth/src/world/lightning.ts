// Persistent lightning regions ("storm cells"): a marked part of the sky that is electrically active.
// Four modes:
//   manual  - strikes only when you click it with the lightning tool
//   auto    - charge accumulates (faster under thick, charged cloud) and discharges by itself
//   timed   - a fixed period in seconds, plus optional strikes cued at song beats on the timeline
//   beat    - locked to the transport: every N beats (with offset and probability)
// Pure functions: the app runs them per simulation step (auto, timed) or per scheduler window (beat,
// cues) so beat strikes land on exact audio times.
import type { LightningRegion } from "../state/project.ts";

export interface RegionState { charge: number; nextAt: number; lastStrike: number }
export const newRegionState = (): RegionState => ({ charge: 0, nextAt: -1, lastStrike: -1e9 });

/** Minimum time between two strikes of one region, whatever the mode (keeps bolts and thunder distinct). */
export const MIN_GAP = 0.12;

/**
 * Advance a region by dt seconds at time t. `cloud` is the local cloud density (0..~1.5) and `field`
 * the simulated charge there (0..~1.5). Returns true when the region strikes now.
 */
export function stepRegion(r: LightningRegion, st: RegionState, dt: number, t: number, cloud: number, field: number, rand: () => number): boolean {
  if (!r.enabled) return false;
  if (r.mode === "auto") {
    // accumulation: a full charge takes about 60/rate s at accumulation 0.5 under average cloud
    const env = 0.35 + 0.65 * Math.min(1.2, cloud * 0.9 + field * 0.6);
    st.charge = Math.min(1.25, st.charge + dt * (r.rate / 60) * (0.4 + 1.2 * r.accumulation) * env);
    if (st.charge >= 1 && t - st.lastStrike >= MIN_GAP && rand() < dt * 6) { discharge(r, st, t); return true; }
    return false;
  }
  if (r.mode === "timed") {
    const period = 60 / Math.max(0.5, r.rate);
    if (st.nextAt < 0) st.nextAt = t + period * (0.3 + 0.7 * rand());
    st.charge = Math.min(1, 1 - (st.nextAt - t) / period);
    if (t >= st.nextAt) { st.nextAt += period; if (st.nextAt < t) st.nextAt = t + period; if (t - st.lastStrike >= MIN_GAP) { discharge(r, st, t); return true; } }
    return false;
  }
  // manual and beat: charge only shows the time since the last strike
  st.charge = Math.max(0, st.charge - dt * 0.8);
  return false;
}

function discharge(r: LightningRegion, st: RegionState, t: number) {
  st.lastStrike = t;
  // a sheet discharge leaves some charge behind (flickering), a single bolt empties the cell
  st.charge = r.discharge === "sheet" ? 0.45 : r.discharge === "branched" ? 0.1 : 0;
}

/** Absolute beats in [b0, b1) on which a beat-mode region strikes (deterministic for a seed). */
export function beatStrikes(r: LightningRegion, b0: number, b1: number, seed = 1): number[] {
  if (!r.enabled || r.mode !== "beat") return [];
  const every = Math.max(0.25, r.every), out: number[] = [];
  let k = Math.ceil((b0 - r.offset) / every - 1e-9);
  for (; r.offset + k * every < b1; k++) {
    const b = r.offset + k * every; if (b < b0) continue;
    if (r.chance >= 1 || hash01(seed, k) < r.chance) out.push(b);
  }
  return out;
}

/** Song positions in [s0, s1) cued on the timeline (timed mode). */
export function cueStrikes(r: LightningRegion, s0: number, s1: number): number[] {
  if (!r.enabled || r.mode !== "timed") return [];
  return r.cues.filter(c => c >= s0 && c < s1);
}

/** A strike point inside the region's ellipse (screen-sky coordinates, x wraps). */
export function pointIn(r: LightningRegion, rand: () => number) {
  const a = rand() * Math.PI * 2, d = Math.sqrt(rand()) * 0.85;
  return { x: (((r.x + Math.cos(a) * r.rx * d) % 1) + 1) % 1, y: Math.max(0.12, Math.min(0.97, r.y + Math.sin(a) * r.ry * d)) };
}

/** Is a screen-sky point inside the region? (aspect: screen units per sky x unit) */
export function inRegion(r: LightningRegion, x: number, y: number, aspect = 1) {
  let dx = Math.abs(x - r.x); dx = Math.min(dx, 1 - dx);
  return Math.hypot((dx * aspect) / Math.max(0.01, r.rx * aspect), (y - r.y) / Math.max(0.01, r.ry)) <= 1;
}

/** Seconds from flash to thunder: fixed, or from distance (depth 0 near .. 1 far). */
export const thunderDelay = (r: { thunderDelay: number } | null, depth: number) => (r && r.thunderDelay >= 0 ? r.thunderDelay : 0.25 + depth * 2.6);
/** Distance of a strike: stronger regions are nearer. */
export const strikeDepth = (intensity: number, rand: () => number) => Math.min(1, Math.max(0, (1 - intensity) * 0.8 + rand() * 0.25));

function hash01(seed: number, k: number) { let h = (seed * 374761393 + k * 668265263) | 0; h = Math.imul(h ^ (h >>> 13), 1274126177); return ((h ^ (h >>> 16)) >>> 0) / 4294967296; }
