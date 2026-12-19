// Travelling-wave model of the basilar membrane (after von Bekesy): each tone's ripple grows
// slowly from the base, peaks at its Greenwood place, then dies away within a short distance.
// Real audio frequencies are far too fast to see, so each tone also gets a slowed "visual" rate.
import { greenwoodPlace, clamp } from "../../engine/util";

export interface Tone { f: number; amp: number }

export function visualRate(f: number) {
  const u = clamp((Math.log10(f) - 2) / 2); // 100 Hz -> 0, 10 kHz -> 1
  return 0.9 + u * 5.5;                       // cycles per second on screen
}

/** displacement at position s (0 = base/oval window, 1 = apex), time t */
export function membrane(s: number, t: number, tones: Tone[]) {
  let d = 0;
  for (const { f, amp } of tones) {
    if (amp <= 0) continue;
    const sc = greenwoodPlace(f);
    const x = s - sc;
    const env = x < 0 ? Math.exp(-((x / 0.22) ** 2)) : Math.exp(-((x / 0.035) ** 2));
    // wavelength shortens as the wave nears its peak (phase accumulates faster)
    const g = s / Math.max(sc, 0.05);
    const phase = 2 * Math.PI * 3.2 * Math.pow(g, 1.7);
    d += amp * env * Math.sin(2 * Math.PI * visualRate(f) * t - phase);
  }
  return d;
}

/** envelope only (for colouring / lights) */
export function excitation(s: number, tones: Tone[]) {
  let e = 0;
  for (const { f, amp } of tones) {
    const x = s - greenwoodPlace(f);
    e += amp * (x < 0 ? Math.exp(-((x / 0.22) ** 2)) : Math.exp(-((x / 0.035) ** 2)));
  }
  return e;
}
