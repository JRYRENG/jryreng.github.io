// Track locks: each freezes one domain of a track and nothing else.
//  notes:       the generated part repeats a frozen pattern (see the conductor)
//  waveform:    the oscillator shape stays put: no time-of-day morph, no weather routes into the oscillator
//  effects:     no weather routes into the track's sends (reverb, delay, chorus)
//  environment: no weather routes into this track at all
import type { ModRoute, TrackLocks } from "../state/project.ts";
import { domainOf } from "./matrix.ts";

/** route targets that shape the oscillator (the waveform domain) */
export const WAVEFORM_TARGETS = new Set(["synth.morph", "synth.wavetable", "synth.fm", "synth.ring", "synth.detune", "synth.noise", "synth.sub", "synth.layers"]);

/** whether a weather -> sound route may reach this track under its locks */
export function routeAllowed(r: ModRoute, locks: TrackLocks | undefined) {
  if (!locks || domainOf(r) !== "env2sound") return true;
  if (locks.environment) return false;
  if (locks.waveform && WAVEFORM_TARGETS.has(r.target)) return false;
  if (locks.effects && r.target.startsWith("fx.")) return false;
  return true;
}
export function lockedRoutes(routes: ModRoute[], locks: TrackLocks | undefined) {
  return locks && (locks.environment || locks.waveform || locks.effects) ? routes.filter(r => routeAllowed(r, locks)) : routes;
}
