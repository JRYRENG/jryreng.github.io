// Shared math helpers: easing, seeded randomness, colour.
import * as THREE from "three";

export const clamp = (x: number, a = 0, b = 1) => Math.min(b, Math.max(a, x));
export const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
export const inv = (a: number, b: number, x: number) => clamp((x - a) / (b - a));
export const smooth = (t: number) => { t = clamp(t); return t * t * (3 - 2 * t); };
export const smoother = (t: number) => { t = clamp(t); return t * t * t * (t * (t * 6 - 15) + 10); };
export const easeOut = (t: number) => 1 - Math.pow(1 - clamp(t), 3);
export const easeIn = (t: number) => Math.pow(clamp(t), 3);
export const win = (a: number, b: number, x: number, fade = 0.3) =>
  Math.min(inv(a, a + fade, x), 1 - inv(b - fade, b, x));

export function rng(seed: number) {
  let s = seed >>> 0 || 1;
  return () => { s ^= s << 13; s ^= s >>> 17; s ^= s << 5; return ((s >>> 0) % 100000) / 100000; };
}

export const v3 = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);
export const lerpV = (a: THREE.Vector3, b: THREE.Vector3, t: number) => a.clone().lerp(b, t);

/** Keyframed vector path with smootherstep segments. keys: [time, vec] */
export function path(keys: [number, THREE.Vector3][], t: number, ease = smoother) {
  if (t <= keys[0][0]) return keys[0][1].clone();
  for (let i = 0; i < keys.length - 1; i++) {
    const [ta, a] = keys[i], [tb, b] = keys[i + 1];
    if (t <= tb) return a.clone().lerp(b, ease((t - ta) / (tb - ta)));
  }
  return keys[keys.length - 1][1].clone();
}
export function pathN(keys: [number, number][], t: number, ease = smoother) {
  if (t <= keys[0][0]) return keys[0][1];
  for (let i = 0; i < keys.length - 1; i++) {
    const [ta, a] = keys[i], [tb, b] = keys[i + 1];
    if (t <= tb) return lerp(a, b, ease((t - ta) / (tb - ta)));
  }
  return keys[keys.length - 1][1];
}

/** Tonotopic colour: log-frequency -> hue. Bass = warm red, treble = violet. */
export function freqColor(f: number, light = 0.58) {
  const u = clamp((Math.log10(f) - Math.log10(60)) / (Math.log10(12000) - Math.log10(60)));
  return new THREE.Color().setHSL(lerp(0.0, 0.76, u), 0.9, light);
}

/** Greenwood (1990) human place-frequency map. Returns distance from the BASE, 0..1. */
export function greenwoodPlace(f: number) {
  const A = 165.4, a = 2.1, k = 0.88;
  const fromApex = Math.log10(f / A + k) / a;
  return clamp(1 - fromApex);
}

export interface CamPose { pos: THREE.Vector3; look: THREE.Vector3; fov?: number; roll?: number }
export function applyCam(cam: THREE.PerspectiveCamera, p: CamPose) {
  cam.position.copy(p.pos);
  cam.up.set(0, 1, 0);
  cam.lookAt(p.look);
  if (p.roll) cam.rotateZ(p.roll);
  if (p.fov && cam.fov !== p.fov) { cam.fov = p.fov; cam.updateProjectionMatrix(); }
  cam.updateMatrixWorld();
}
