// Runs every sky: a GPU Atmosphere and CPU WorldObjects each, stepped on a fixed 30 Hz clock that is
// independent of the display rate (rendering interpolates between the last two steps).
import { Atmosphere, SIM_DT, type StepExtras } from "../sim/atmosphere.ts";
import { WorldObjects, type Camera, type WorldEvents } from "./objects.ts";
import { summarize, emptyEnv, type EnvVars } from "./environment.ts";
import { Renderer, type Pane } from "../render/renderer.ts";
import type { Sky } from "../state/project.ts";
import { sunPos } from "./celestial.ts";

export const FIELD_SIZES = { low: [160, 72], medium: [224, 100], high: [288, 128] } as const;
export type FieldQuality = keyof typeof FIELD_SIZES;

export interface SkyRuntime {
  id: string; sim: Atmosphere; world: WorldObjects; cam: Camera; env: EnvVars;
  extras: StepExtras; lastReadback: number;
}

export class SkyEngine {
  runtimes = new Map<string, SkyRuntime>();
  acc = 0; simSteps = 0; paused = false; timeScale = 1;
  cameraDrift = 0.004; // field widths per second for the Cinema / idle pan
  fieldQuality: FieldQuality = "medium";
  /** How many times the watchdog has reset a sky (shown in Laboratory, checked by the tests). */
  resets = 0;
  onStep: ((rt: SkyRuntime, sky: Sky) => void) | null = null;
  onEnv: ((rt: SkyRuntime, sky: Sky) => void) | null = null;

  renderer: Renderer; private events: (skyId: string) => WorldEvents;
  constructor(renderer: Renderer, events: (skyId: string) => WorldEvents) { this.renderer = renderer; this.events = events; }

  ensure(skies: Sky[]) {
    const ids = new Set(skies.map(s => s.id));
    for (const [id, rt] of this.runtimes) if (!ids.has(id)) { rt.sim.dispose(); this.runtimes.delete(id); }
    for (const s of skies) if (!this.runtimes.has(s.id)) this.create(s);
  }

  create(sky: Sky, prewarm = 150) {
    const [w, h] = FIELD_SIZES[this.fieldQuality];
    const sim = new Atmosphere(this.renderer.gl, this.renderer.quad, sky, w, h);
    const rt: SkyRuntime = {
      id: sky.id, sim, world: new WorldObjects(sky.seed, this.events(sky.id)), cam: { x: 0, aspect: 1 }, env: emptyEnv(),
      extras: { sunElevation: 0, turbulenceBoost: 0, condenseFromSound: 0, rainBias: 0, pressureGain: 1 }, lastReadback: 0,
    };
    this.runtimes.set(sky.id, rt);
    // open on a sky that has already been alive for a while
    for (let i = 0; i < prewarm; i++) { rt.extras.sunElevation = sunPos(sky.timeOfDay).elevation; sim.step(sky, rt.extras); }
    sim.requestReadback(); sim.pollReadback(true);
    rt.env = summarize(sky, sim.readback, this.eventEnv(rt));
    return rt;
  }

  rebuild(skies: Sky[]) { for (const rt of this.runtimes.values()) rt.sim.dispose(); this.runtimes.clear(); this.ensure(skies); }

  private eventEnv(rt: SkyRuntime) {
    const f = rt.world.flockStats();
    return { lightning: rt.world.lightningEnv, thunder: rt.world.thunderEnv, meteor: rt.world.meteorEnv, birds: f.activity, flockHeight: f.height, flockSpread: f.spread };
  }

  /** Advance all skies by real time dt (s). Returns interpolation alpha for rendering. */
  advance(dt: number, skies: Sky[]) {
    if (this.paused) return 1;
    this.acc += Math.min(dt, 0.25) * this.timeScale;
    let n = 0;
    while (this.acc >= SIM_DT && n < 4) {
      for (const sky of skies) {
        const rt = this.runtimes.get(sky.id); if (!rt) continue;
        if (sky.daySpeed) sky.timeOfDay = (sky.timeOfDay + (sky.daySpeed / 60) * SIM_DT) % 1;
        rt.cam.x += this.cameraDrift * SIM_DT;
        rt.extras.sunElevation = sunPos(sky.timeOfDay).elevation;
        this.onStep?.(rt, sky);
        rt.sim.step(sky, rt.extras);
        rt.world.update(SIM_DT, sky, rt.sim.readback, rt.cam);
      }
      this.acc -= SIM_DT; n++; this.simSteps++;
    }
    if (n === 4) this.acc = 0; // fell behind: drop time rather than spiral
    // readback at ~15 Hz per sky
    for (const sky of skies) {
      const rt = this.runtimes.get(sky.id); if (!rt) continue;
      if (rt.sim.pollReadback()) {
        // watchdog: a non-finite value anywhere means the fields are unusable; restart this sky cleanly
        const rb = rt.sim.readback;
        if (!finite(rb.D) || !finite(rb.S) || !finite(rb.V)) { console.warn(`CloudSynth: sky "${sky.name}" produced a non-finite value; its fields were reset`); rt.sim.reset(sky); this.resets++; continue; }
        rt.env = summarize(sky, rb, this.eventEnv(rt)); this.onEnv?.(rt, sky);
      }
      if (rt.sim.steps - rt.lastReadback >= 2) { if (rt.sim.requestReadback()) rt.lastReadback = rt.sim.steps; }
    }
    return this.acc / SIM_DT;
  }

  /** Panes for the current view: one full-screen sky, or every sky side by side (panorama). */
  panes(skies: Sky[], viewSky: string, panorama: boolean, cssW: number, cssH: number): Pane[] {
    const list = panorama ? skies : skies.filter(s => s.id === viewSky).slice(0, 1);
    if (!list.length && skies.length) list.push(skies[0]);
    const n = list.length, gap = panorama && n > 1 ? 0.003 : 0, w = (1 - gap * (n - 1)) / n;
    return list.map((sky, i) => {
      const rt = this.runtimes.get(sky.id)!;
      const pw = w * cssW, ph = cssH * (1 - (sky.horizon === "sea" ? 0.2 : sky.horizon === "hills" ? 0.17 : 0));
      // show about one field width per pane; cells stay square on 16:9
      rt.cam.aspect = Math.max(0.3, Math.min(1.1, (pw / ph) / (rt.sim.w / rt.sim.h)));
      if (panorama) rt.cam.aspect = Math.max(0.3, rt.cam.aspect);
      return { sky, sim: rt.sim, world: rt.world, cam: rt.cam, rect: [i * (w + gap), 0, w, 1] as [number, number, number, number], selected: sky.id === viewSky };
    });
  }
}

function finite(a: Float32Array) { for (let i = 0; i < a.length; i++) if (!Number.isFinite(a[i])) return false; return true; }
