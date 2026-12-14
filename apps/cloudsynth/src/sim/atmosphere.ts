// One sky's GPU simulation: fixed-step, persistent fields, async readback of a reduced grid.
import { type GL, Program, Quad, VERT_FS, makeTexture } from "../render/gl.ts";
import { INIT_FS, STEP_FS, WAVE_FS, REDUCE_FS } from "./shaders.ts";
import type { Sky } from "../state/project.ts";

export const SIM_DT = 1 / 30;
export const RW = 32, RH = 18; // readback grid

export interface Impulse { x: number; y: number; r: number; p: number; energy: number; condense: number; heat: number }
export interface Brush { x: number; y: number; r: number; amount: number; mode: number; layer: number; vx: number; vy: number }

/** Values the simulation consumes each step that do not live in the Sky itself (modulation, sound->env). */
export interface StepExtras { sunElevation: number; turbulenceBoost: number; condenseFromSound: number; rainBias: number; pressureGain: number }

type Programs = { init: Program; step: Program; wave: Program; reduce: Program };
const programCache = new WeakMap<GL, Programs>();

export class Atmosphere {
  readonly w: number; readonly h: number;
  D: WebGLTexture[]; S: WebGLTexture[]; V: WebGLTexture[];
  cur = 0; vcur = 0;
  time = 0; steps = 0;
  private fbos = new Map<string, WebGLFramebuffer>();
  private reduceFbo: WebGLFramebuffer; private reduceTex: WebGLTexture[];
  private pbos: WebGLBuffer[]; private fence: WebGLSync | null = null;
  readback = { D: new Float32Array(RW * RH * 4), S: new Float32Array(RW * RH * 4), V: new Float32Array(RW * RH * 4), stamp: 0 };
  private impulses: Impulse[] = [];
  private discharges: { x: number; y: number; r: number; s: number }[] = [];
  brush: Brush | null = null;
  /** Wind drift of each free cloud object (field x units), kept at runtime so it never floods undo. */
  drift = new Map<string, number>();
  objX(c: { id: string; x: number }) { const x = c.x + (this.drift.get(c.id) ?? 0); return x - Math.floor(x); }
  private prog: Programs;
  private buf = { clouds: new Float32Array(64), meta: new Float32Array(64), vort: new Float32Array(32), imp: new Float32Array(96), impE: new Float32Array(96), dis: new Float32Array(16) };

  private gl: GL; private quad: Quad;
  constructor(gl: GL, quad: Quad, sky: Sky, w = 192, h = 108) {
    this.gl = gl; this.quad = quad;
    this.w = w; this.h = h;
    let pr = programCache.get(gl);
    if (!pr) {
      pr = { init: new Program(gl, VERT_FS, INIT_FS, "sim-init"), step: new Program(gl, VERT_FS, STEP_FS, "sim-step"), wave: new Program(gl, VERT_FS, WAVE_FS, "sim-wave"), reduce: new Program(gl, VERT_FS, REDUCE_FS, "sim-reduce") };
      programCache.set(gl, pr);
    }
    this.prog = pr;
    const mk = () => makeTexture(gl, w, h, { float: true, wrapX: "repeat" });
    this.D = [mk(), mk()]; this.S = [mk(), mk()]; this.V = [mk(), mk()];
    this.reduceTex = [0, 1, 2].map(() => makeTexture(gl, RW, RH, { float: true, linear: false }));
    this.reduceFbo = this.fbo(this.reduceTex);
    // one pixel-pack buffer per channel group: each is written once per fence and read once
    this.pbos = [0, 1, 2].map(() => { const b = gl.createBuffer()!; gl.bindBuffer(gl.PIXEL_PACK_BUFFER, b); gl.bufferData(gl.PIXEL_PACK_BUFFER, RW * RH * 16, gl.STREAM_READ); return b; });
    gl.bindBuffer(gl.PIXEL_PACK_BUFFER, null);
    this.reset(sky);
  }

  private fbo(texs: WebGLTexture[]) {
    const gl = this.gl, f = gl.createFramebuffer()!;
    gl.bindFramebuffer(gl.FRAMEBUFFER, f);
    texs.forEach((t, i) => gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0 + i, gl.TEXTURE_2D, t, 0));
    gl.drawBuffers(texs.map((_, i) => gl.COLOR_ATTACHMENT0 + i));
    return f;
  }
  private fboFor(key: string, texs: () => WebGLTexture[]) {
    let f = this.fbos.get(key); if (!f) { f = this.fbo(texs()); this.fbos.set(key, f); } return f;
  }

  reset(sky: Sky) {
    const gl = this.gl;
    const target = this.fboFor(`init${this.cur}`, () => [this.D[this.cur], this.S[this.cur]]);
    gl.bindFramebuffer(gl.FRAMEBUFFER, target); gl.viewport(0, 0, this.w, this.h);
    this.prog.init.use().f("uSize", this.w, this.h).f("uTexel", 1 / this.w, 1 / this.h).f("uSeed", (sky.seed % 97) * 0.37).f("uHumidity", sky.weather.humidity);
    this.quad.draw();
    for (const v of this.V) { // zero the wind / pressure fields
      const f = this.fboFor(`clearV${this.V.indexOf(v)}`, () => [v]);
      gl.bindFramebuffer(gl.FRAMEBUFFER, f); gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT);
    }
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  }

  inject(i: Impulse) { if (this.impulses.length < 24) this.impulses.push(i); else { this.impulses[23].p += i.p; this.impulses[23].energy += i.energy; } }
  discharge(x: number, y: number, r: number, s: number) { if (this.discharges.length < 4) this.discharges.push({ x, y, r, s }); }

  step(sky: Sky, ex: StepExtras) {
    const gl = this.gl, w = this.w, h = this.h, ph = sky.physics, we = sky.weather, b = this.buf;
    const nxt = 1 - this.cur, vn = 1 - this.vcur;
    // uniforms: objects
    const clouds = sky.clouds.slice(0, 16);
    // free cloud objects drift with the mean wind of their layer, as the field they shape does
    const LAYER_SPEED = [1.35, 1, 0.8];
    for (const c of clouds) {
      if (c.anchored) continue;
      const u = Math.cos(we.windDir) * we.wind * 16 * (0.8 + 0.3 * c.y) * LAYER_SPEED[c.layer] / w;
      this.drift.set(c.id, ((this.drift.get(c.id) ?? 0) + u * SIM_DT) % 1);
    }
    clouds.forEach((c, i) => {
      b.clouds.set([this.objX(c), c.y, c.rx, c.ry], i * 4);
      b.meta.set([c.density, c.layer, c.kind === "cumulus" ? 0 : c.kind === "stratus" ? 1 : 2, (i * 7.3) % 50], i * 4);
    });
    const vort = sky.vortices.slice(0, 8); vort.forEach((v, i) => b.vort.set([v.x, v.y, v.radius, v.strength], i * 4));
    const imps = this.impulses.slice(0, 24);
    imps.forEach((m, i) => { b.imp.set([m.x, m.y, m.r, m.p * ex.pressureGain], i * 4); b.impE.set([m.energy, m.condense, m.heat, 0], i * 4); });
    const dis = this.discharges; dis.forEach((d, i) => b.dis.set([d.x, d.y, d.r, d.s], i * 4));
    const windSpeed = we.wind * 16, turb = (we.turbulence + ex.turbulenceBoost) * 30;
    const br = this.brush;

    gl.bindFramebuffer(gl.FRAMEBUFFER, this.fboFor(`step${nxt}${vn}`, () => [this.D[nxt], this.S[nxt], this.V[vn]]));
    gl.viewport(0, 0, w, h);
    const p = this.prog.step.use();
    p.tex("uD", 0, this.D[this.cur]).tex("uS", 1, this.S[this.cur]).tex("uV", 2, this.V[this.vcur]);
    p.f("uSize", w, h).f("uTexel", 1 / w, 1 / h).f("uDt", SIM_DT).f("uTime", this.time)
      .f("uWind", Math.cos(we.windDir) * windSpeed, Math.sin(we.windDir) * windSpeed * 0.25, turb, 0.05 + 0.1 * we.turbulence)
      .f("uP1", ph.diffusion, ph.condensation, ph.evaporation, ph.rainRate)
      .f("uP2", ph.rhoCrit, ph.buoyancy, ph.drag, ph.pressureCoupling)
      .f("uP3", ph.chargeRate * (0.2 + 1.6 * we.storm), we.humidity, ph.solarHeating * Math.max(0, ex.sunElevation), we.temperature)
      .f("uP4", we.rain + ex.rainBias, ex.condenseFromSound, (sky.seed % 97) * 0.37, 0)
      .f("uP5", ph.persistence ?? 0.75, ph.cloudLifetime ?? 180, sky.lockClouds ? 1 : 0, 0)
      .fv("uClouds", b.clouds, 4).fv("uCloudMeta", b.meta, 4).i("uNClouds", clouds.length)
      .fv("uVort", b.vort, 4).i("uNVort", vort.length)
      .fv("uImp", b.imp, 4).fv("uImpE", b.impE, 4).i("uNImp", imps.length)
      .fv("uDis", b.dis, 4).i("uNDis", dis.length)
      .f("uBrushA", br ? br.x : 0, br ? br.y : 0, br ? br.r : 0.1, br ? br.amount : 0)
      .f("uBrushB", br ? br.mode : 0, br ? br.layer : 1, br ? br.vx : 0, br ? br.vy : 0);
    this.quad.draw();
    this.cur = nxt; this.vcur = vn;

    // pressure waves: sub-step so c*dt <= 0.7 cells
    const c = Math.max(1, ph.waveSpeed), n = Math.min(6, Math.max(1, Math.ceil((c * SIM_DT) / 0.7)));
    const wp = this.prog.wave.use();
    wp.f("uSize", w, h).f("uTexel", 1 / w, 1 / h).f("uDt", SIM_DT / n).f("uC", c).f("uGamma", ph.waveDamping);
    for (let k = 0; k < n; k++) {
      const vn2 = 1 - this.vcur;
      gl.bindFramebuffer(gl.FRAMEBUFFER, this.fboFor(`wave${vn2}`, () => [this.V[vn2]]));
      wp.tex("uV", 0, this.V[this.vcur]).fv("uImp", b.imp, 4).i("uNImp", k === 0 ? imps.length : 0);
      this.quad.draw();
      this.vcur = vn2;
    }
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    this.impulses.length = 0; this.discharges.length = 0;
    this.time += SIM_DT; this.steps++;
  }

  /** Kick off an async readback of the reduced grid; results land in this.readback when the GPU is done. */
  requestReadback() {
    const gl = this.gl;
    if (this.fence) return false;
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.reduceFbo); gl.viewport(0, 0, RW, RH);
    this.prog.reduce.use().tex("uD", 0, this.D[this.cur]).tex("uS", 1, this.S[this.cur]).tex("uV", 2, this.V[this.vcur])
      .f("uSize", this.w, this.h).f("uTexel", 1 / this.w, 1 / this.h).f("uOut", RW, RH);
    this.quad.draw();
    for (let i = 0; i < 3; i++) { gl.bindBuffer(gl.PIXEL_PACK_BUFFER, this.pbos[i]); gl.readBuffer(gl.COLOR_ATTACHMENT0 + i); gl.readPixels(0, 0, RW, RH, gl.RGBA, gl.FLOAT, 0); }
    gl.bindBuffer(gl.PIXEL_PACK_BUFFER, null);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    this.fence = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
    gl.flush();
    return true;
  }
  /** Returns true when fresh data was copied. `force` blocks (offline rendering, tests). */
  pollReadback(force = false) {
    const gl = this.gl; if (!this.fence) return false;
    const st = gl.clientWaitSync(this.fence, 0, 0);
    if (!force && st !== gl.ALREADY_SIGNALED && st !== gl.CONDITION_SATISFIED) return false;
    gl.deleteSync(this.fence); this.fence = null;
    const dst = [this.readback.D, this.readback.S, this.readback.V];
    for (let i = 0; i < 3; i++) { gl.bindBuffer(gl.PIXEL_PACK_BUFFER, this.pbos[i]); gl.getBufferSubData(gl.PIXEL_PACK_BUFFER, 0, dst[i]); }
    gl.bindBuffer(gl.PIXEL_PACK_BUFFER, null);
    this.readback.stamp = this.steps;
    return true;
  }

  dispose() {
    const gl = this.gl;
    [...this.D, ...this.S, ...this.V, ...this.reduceTex].forEach(t => gl.deleteTexture(t));
    this.fbos.forEach(f => gl.deleteFramebuffer(f)); gl.deleteFramebuffer(this.reduceFbo); this.pbos.forEach(b => gl.deleteBuffer(b));
  }
}
