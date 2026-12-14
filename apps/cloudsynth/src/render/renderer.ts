// Draws one or more skies (panes) into a half-float scene buffer, adds line particles (rain, birds,
// lightning, meteors, constellations), then bloom, sea reflection, painterly filter and tone mapping.
import { type GL, Program, Quad, Target, VERT_FS } from "./gl.ts";
import { NOISE_FS, SCENE_FS, LINES_VS, LINES_FS, BRIGHT_FS, BLUR_FS, POST_FS } from "./shaders.ts";
import type { Atmosphere } from "../sim/atmosphere.ts";
import type { Sky } from "../state/project.ts";
import { type WorldObjects, type Camera } from "../world/objects.ts";
import { palette, sunPos, moonPos, moonIllumination, type RGB } from "../world/celestial.ts";

export interface Quality { scale: number; painterly: boolean; bloom: boolean; steps: 0 | 1 | 2; grain: number }
export interface Pane { sky: Sky; sim: Atmosphere; world: WorldObjects; cam: Camera; rect: [number, number, number, number]; selected?: boolean }
export interface Overlay {
  constellation: boolean; showObjects: boolean; selectedId?: string | null;
  /** storm cells: dashed outlines that glow with their charge (Sculpt only; hidden with the interface) */
  regions?: boolean; selectedRegion?: string | null; charge?: (id: string) => number;
}

const lin = (c: RGB): RGB => [c[0] ** 2.2, c[1] ** 2.2, c[2] ** 2.2];
const MAXV = 90000, STRIDE = 7;
export const HORIZON = { sea: 0.2, hills: 0.17, none: 0 };

export class Renderer {
  gl: GL; quad: Quad;
  private p: Record<string, Program>;
  private noise: Target; private scene!: Target; private bloomA!: Target; private bloomB!: Target;
  private lines: { vao: WebGLVertexArrayObject; buf: WebGLBuffer; data: Float32Array; n: number; add: Float32Array; na: number };
  w = 1; h = 1; time = 0;
  quality: Quality = { scale: 1, painterly: false, bloom: true, steps: 1, grain: 0.025 };
  overlay: Overlay = { constellation: true, showObjects: true };

  canvas: HTMLCanvasElement;
  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas;
    const gl = canvas.getContext("webgl2", { antialias: false, alpha: false, depth: false, stencil: false, premultipliedAlpha: false, preserveDrawingBuffer: false, powerPreference: "high-performance" });
    if (!gl) throw new Error("WebGL 2 is not available in this browser");
    if (!gl.getExtension("EXT_color_buffer_float")) throw new Error("This GPU cannot render to floating-point textures (EXT_color_buffer_float)");
    gl.getExtension("OES_texture_float_linear");
    this.gl = gl; this.quad = new Quad(gl);
    this.p = {
      noise: new Program(gl, VERT_FS, NOISE_FS, "noise"), scene: new Program(gl, VERT_FS, SCENE_FS, "scene"),
      lines: new Program(gl, LINES_VS, LINES_FS, "lines"), bright: new Program(gl, VERT_FS, BRIGHT_FS, "bright"),
      blur: new Program(gl, VERT_FS, BLUR_FS, "blur"), post: new Program(gl, VERT_FS, POST_FS, "post"),
    };
    // cached procedural texture: baked once
    this.noise = new Target(gl, 256, 256, 1, { float: false, linear: true, wrapX: "repeat" });
    gl.bindTexture(gl.TEXTURE_2D, this.noise.tex[0]); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.REPEAT);
    this.noise.bind(); this.p.noise.use(); this.quad.draw();
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    // line batches
    const vao = gl.createVertexArray()!; gl.bindVertexArray(vao);
    const buf = gl.createBuffer()!; gl.bindBuffer(gl.ARRAY_BUFFER, buf); gl.bufferData(gl.ARRAY_BUFFER, MAXV * STRIDE * 4, gl.DYNAMIC_DRAW);
    const prog = this.p.lines.prog;
    const at = (name: string, size: number, off: number) => { const l = gl.getAttribLocation(prog, name); if (l < 0) return; gl.enableVertexAttribArray(l); gl.vertexAttribPointer(l, size, gl.FLOAT, false, STRIDE * 4, off * 4); };
    at("aPos", 2, 0); at("aCol", 4, 2); at("aAcross", 1, 6);
    gl.bindVertexArray(null);
    this.lines = { vao, buf, data: new Float32Array(MAXV * STRIDE), n: 0, add: new Float32Array(MAXV * STRIDE), na: 0 };
    this.resize(canvas.width || 2, canvas.height || 2);
  }

  resize(cssW: number, cssH: number) {
    const s = this.quality.scale;
    const w = Math.max(2, Math.round(cssW * s)), h = Math.max(2, Math.round(cssH * s));
    if (w === this.w && h === this.h && this.scene) return;
    this.w = w; this.h = h; this.canvas.width = w; this.canvas.height = h;
    this.scene?.dispose(); this.bloomA?.dispose(); this.bloomB?.dispose();
    this.scene = new Target(this.gl, w, h, 1, { float: true });
    const bw = Math.max(2, w >> 2), bh = Math.max(2, h >> 2);
    this.bloomA = new Target(this.gl, bw, bh, 1, { float: true }); this.bloomB = new Target(this.gl, bw, bh, 1, { float: true });
  }

  render(panes: Pane[], alpha: number, dt: number) {
    const gl = this.gl; this.time += dt;
    this.scene.bind();
    gl.disable(gl.BLEND);
    for (const pane of panes) this.drawSky(pane, alpha);
    // particles on top of the sky, in each pane's rectangle
    this.lines.n = 0; this.lines.na = 0;
    for (const pane of panes) this.buildLines(pane);
    gl.viewport(0, 0, this.w, this.h);
    this.flushLines();
    // bloom
    if (this.quality.bloom) {
      this.bloomA.bind(); this.p.bright.use().tex("uTex", 0, this.scene.tex[0]).f("uThresh", 1.0); this.quad.draw();
      for (let i = 0; i < 2; i++) {
        this.bloomB.bind(); this.p.blur.use().tex("uTex", 0, this.bloomA.tex[0]).f("uDir", 1 / this.bloomA.w * (1 + i), 0); this.quad.draw();
        this.bloomA.bind(); this.p.blur.use().tex("uTex", 0, this.bloomB.tex[0]).f("uDir", 0, 1 / this.bloomA.h * (1 + i)); this.quad.draw();
      }
    }
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    for (const pane of panes) this.post(pane);
  }

  private paneViewport(r: Pane["rect"]) { const [x, y, w, h] = r; this.gl.viewport(Math.round(x * this.w), Math.round(y * this.h), Math.round(w * this.w), Math.round(h * this.h)); }

  private drawSky(pane: Pane, alpha: number) {
    const { sky, sim, world, cam } = pane;
    this.paneViewport(pane.rect);
    const pal = palette(sky.timeOfDay), sun = sunPos(sky.timeOfDay), moon = moonPos(sky.timeOfDay, sky.moon.offset);
    const sunI = sky.sun.brightness * Math.max(0, Math.min(1, (sun.elevation + 0.1) / 0.3));
    const night = Math.max(0, Math.min(1, (0.12 - sun.elevation) / 0.3));
    const moonI = night * (0.25 + 0.75 * moonIllumination(sky.moon.phase)) * (moon.elevation > -0.05 ? 1 : 0);
    const hz = HORIZON[sky.horizon];
    const last = world.bolts[world.bolts.length - 1];
    const pw = pane.rect[2] * this.w, ph = pane.rect[3] * this.h;
    const p = this.p.scene.use();
    p.tex("uDa", 0, sim.D[1 - sim.cur]).tex("uDb", 1, sim.D[sim.cur]).tex("uSa", 2, sim.S[1 - sim.cur]).tex("uSb", 3, sim.S[sim.cur]).tex("uV", 4, sim.V[sim.vcur]).tex("uNoise", 5, this.noise.tex[0]);
    p.f("uAlpha", alpha).f("uTime", this.time).f("uAspect", cam.aspect).f("uCamX", cam.x).f("uHorizon", hz).f("uFieldAspect", sim.w / sim.h).f("uPx", pw, ph);
    const L = (k: keyof typeof pal) => lin(pal[k]);
    p.f("uZenith", ...L("zenith")).f("uHorizonCol", ...L("horizon")).f("uSunCol", ...L("sun")).f("uGlow", ...L("glow")).f("uLit", ...L("lit")).f("uMid", ...L("mid")).f("uShadow", ...L("shadow")).f("uAurora", ...L("aurora"));
    p.f("uSun", sun.x, sun.y, sunI, sky.sun.size).f("uMoon", moon.x, moon.y, sky.moon.phase, moonI);
    p.f("uWeather", sky.weather.fog, sky.weather.aurora * (0.2 + 0.8 * night), sky.weather.stars * night, sky.weather.rain);
    p.f("uLook", sky.physics.extinction, this.quality.painterly ? 1 : 0.6, this.quality.steps, world.flash);
    p.f("uBolt", last ? last.x : 0.5, last ? last.y : 0.5, last ? 1 : 0, 0);
    this.quad.draw();
  }

  private post(pane: Pane) {
    const { sky } = pane, pal = palette(sky.timeOfDay), sun = sunPos(sky.timeOfDay);
    this.paneViewport(pane.rect);
    const pw = pane.rect[2] * this.w, ph = pane.rect[3] * this.h;
    const sunI = sky.sun.brightness * Math.max(0, Math.min(1, (sun.elevation + 0.05) / 0.25));
    this.p.post.use().tex("uScene", 0, this.scene.tex[0]).tex("uBloom", 1, this.bloomA.tex[0])
      .f("uPane", ...pane.rect).f("uHorizon", HORIZON[sky.horizon]).f("uTime", this.time).f("uMode", sky.horizon === "sea" ? 1 : sky.horizon === "hills" ? 2 : 0)
      .f("uExposure", 1.05).f("uBloomAmt", this.quality.bloom ? 0.45 : 0).f("uGrain", this.quality.grain).f("uAspect", pw / ph).f("uSunX", sun.x).f("uSunI", sunI)
      .f("uPainterly", this.quality.painterly ? 1 : 0).f("uSeed", (sky.seed % 13) * 1.7)
      .f("uWater", ...lin(pal.water)).f("uHorizonCol", ...lin(pal.horizon)).f("uZenith", ...lin(pal.zenith)).f("uSunCol", ...lin(pal.sun)).f("uPx", pw, ph);
    this.quad.draw();
  }

  // ---------- line particles ----------
  private seg(add: boolean, r: Pane["rect"], hz: number, x0: number, y0: number, x1: number, y1: number, w0: number, w1: number, c0: number[], c1: number[] = c0) {
    const arr = add ? this.lines.add : this.lines.data; let n = add ? this.lines.na : this.lines.n;
    if (n + 6 > MAXV) return;
    const toClip = (x: number, y: number) => [(r[0] + x * r[2]) * 2 - 1, (r[1] + (hz + y * (1 - hz)) * r[3]) * 2 - 1];
    const [ax, ay] = toClip(x0, y0), [bx, by] = toClip(x1, y1);
    const dxp = (bx - ax) * this.w, dyp = (by - ay) * this.h, len = Math.hypot(dxp, dyp) || 1;
    const nx = -dyp / len, ny = dxp / len;  // pixel-space normal
    const ox0 = nx * w0 / this.w, oy0 = ny * w0 / this.h, ox1 = nx * w1 / this.w, oy1 = ny * w1 / this.h;
    const v = (x: number, y: number, c: number[], a: number) => { const o = n * STRIDE; arr[o] = x; arr[o + 1] = y; arr[o + 2] = c[0]; arr[o + 3] = c[1]; arr[o + 4] = c[2]; arr[o + 5] = c[3]; arr[o + 6] = a; n++; };
    v(ax + ox0, ay + oy0, c0, -1); v(ax - ox0, ay - oy0, c0, 1); v(bx + ox1, by + oy1, c1, -1);
    v(ax - ox0, ay - oy0, c0, 1); v(bx - ox1, by - oy1, c1, 1); v(bx + ox1, by + oy1, c1, -1);
    if (add) this.lines.na = n; else this.lines.n = n;
  }

  private buildLines(pane: Pane) {
    const { sky, world, rect } = pane, hz = HORIZON[sky.horizon], pal = palette(sky.timeOfDay);
    const sc = Math.max(0.6, this.h / 900);
    const sun = sunPos(sky.timeOfDay); const day = Math.max(0, Math.min(1, (sun.elevation + 0.1) / 0.3));
    // rain
    const R = world.rain, rc = lin(pal.lit).map(v => v * (0.6 + 0.4 * day)), wind = Math.cos(sky.weather.windDir) * sky.weather.wind;
    for (let i = 0; i < R.n; i++) this.seg(false, rect, hz, R.x[i], R.y[i], R.x[i] - wind * 0.012, R.y[i] + R.len[i], 0.7 * sc, 0.5 * sc, [rc[0], rc[1], rc[2], 0], [rc[0], rc[1], rc[2], 0.35]);
    for (const s of world.splashes) { const a = 1 - s.age / 0.6, wv = 0.006 * (1 + s.age * 4); this.seg(false, rect, hz, s.x - wv, -0.003, s.x + wv, -0.003, 0.6 * sc, 0.6 * sc, [...rc, 0.3 * a]); }
    // birds: dark silhouettes against bright sky, faintly lit at night
    const bc = day > 0.3 ? [0.02, 0.02, 0.04, 0.85] : [...lin(pal.lit).map(v => v * 0.25), 0.8];
    for (const b of world.birds) {
      const s = 0.009 * b.size, f = Math.sin(b.flap) * s * 0.9, dir = b.vx >= 0 ? 1 : -1;
      this.seg(false, rect, hz, b.x - s, b.y + f, b.x, b.y, 1.1 * sc, 1.4 * sc, bc);
      this.seg(false, rect, hz, b.x, b.y, b.x + s, b.y + f * 0.9 + 0.0012 * dir, 1.4 * sc, 1.1 * sc, bc);
    }
    // constellation: user stars and their links (they are the sequencer in Compose)
    if (this.overlay.constellation && sky.stars.length) {
      const night = Math.max(0.25, 1 - day);
      const sc4 = [0.95, 0.93, 1.0, 0.55 * night];
      for (let i = 1; i < sky.stars.length; i++) { const a = sky.stars[i - 1], b = sky.stars[i]; this.seg(true, rect, hz, a.x, a.y, b.x, b.y, 0.8 * sc, 0.8 * sc, [0.6, 0.65, 1, 0.25 * night]); }
      for (const s of sky.stars) {
        const tw = 0.7 + 0.3 * Math.sin(this.time * 2 + s.x * 40), r = (0.004 + 0.004 * s.brightness) * tw;
        this.seg(true, rect, hz, s.x - r, s.y, s.x + r, s.y, 1.2 * sc, 1.2 * sc, sc4); this.seg(true, rect, hz, s.x, s.y - r * 1.6, s.x, s.y + r * 1.6, 1.2 * sc, 1.2 * sc, sc4);
        this.seg(true, rect, hz, s.x - 0.0015, s.y, s.x + 0.0015, s.y, 4 * sc, 4 * sc, [1, 1, 1, 0.9 * night]);
      }
    }
    // lightning (additive, flickering)
    for (const b of world.bolts) {
      const life = 1 - b.age / b.life, flick = (Math.sin(b.age * 90) > -0.3 ? 1 : 0.25) * life;
      const glow = [0.55 * flick, 0.5 * flick, 0.95 * flick, 1], core = [2.5 * flick, 2.4 * flick, 3 * flick, 1];
      const draw = (pts: number[], wd: number) => { for (let i = 2; i < pts.length; i += 2) { this.seg(true, rect, hz, pts[i - 2], pts[i - 1], pts[i], pts[i + 1], wd * 5 * sc, wd * 5 * sc, glow); this.seg(true, rect, hz, pts[i - 2], pts[i - 1], pts[i], pts[i + 1], wd * 1.2 * sc, wd * sc, core); } };
      draw(b.pts, 1 - b.depth * 0.5); for (const br of b.branches) draw(br, 0.5);
    }
    // meteors
    for (const m of world.meteors) {
      const a = Math.sin(Math.PI * m.age / m.life);
      this.seg(true, rect, hz, m.x - m.vx * 0.25, m.y - m.vy * 0.25, m.x, m.y, 0.3 * sc, 1.8 * sc, [0.6, 0.7, 1, 0], [2 * a, 2 * a, 2.2 * a, 1]);
    }
    // storm cells: dashed ellipse, brighter as the cell charges, solid when selected
    if (this.overlay.regions) for (const r of sky.lightning ?? []) {
      const q = Math.max(0, Math.min(1, this.overlay.charge?.(r.id) ?? 0)), sel = r.id === this.overlay.selectedRegion;
      const col = r.enabled ? [0.72 + 0.28 * q, 0.75 + 0.2 * q, 1, (sel ? 0.55 : 0.28) + 0.4 * q] : [0.7, 0.7, 0.75, 0.2];
      const rx = r.rx, ry = r.ry, N = 48;
      for (let k = 0; k < N; k++) { if (!sel && k % 2) continue; const a0 = k / N * Math.PI * 2, a1 = (k + 1) / N * Math.PI * 2; this.seg(!!q, rect, hz, r.x + Math.cos(a0) * rx, r.y + Math.sin(a0) * ry, r.x + Math.cos(a1) * rx, r.y + Math.sin(a1) * ry, (sel ? 1.4 : 1) * sc, (sel ? 1.4 : 1) * sc, col); }
      // mode glyph: a small bolt in the centre
      const g = 0.012; this.seg(false, rect, hz, r.x + g * 0.3, r.y + g, r.x - g * 0.2, r.y, sc, sc, col); this.seg(false, rect, hz, r.x - g * 0.2, r.y, r.x + g * 0.2, r.y, sc, sc, col); this.seg(false, rect, hz, r.x + g * 0.2, r.y, r.x - g * 0.3, r.y - g, sc, sc, col);
    }
    // selected / editable object outlines (Sculpt)
    if (this.overlay.showObjects) for (const c of sky.clouds) {
      const sel = c.id === this.overlay.selectedId; if (!sel) continue;
      const fx = (cx: number) => ((cx - pane.cam.x * [0.55, 0.8, 1][c.layer]) / pane.cam.aspect);
      const x = ((fx(pane.sim.objX(c)) % 1) + 1) % 1, rx = c.rx / pane.cam.aspect, ry = c.ry;
      const col = [1, 1, 1, 0.5];
      for (let k = 0; k < 40; k++) { const a0 = k / 40 * Math.PI * 2, a1 = (k + 1) / 40 * Math.PI * 2; if (k % 2) continue; this.seg(false, rect, hz, x + Math.cos(a0) * rx, c.y + Math.sin(a0) * ry, x + Math.cos(a1) * rx, c.y + Math.sin(a1) * ry, 1 * sc, 1 * sc, col); }
    }
  }

  private flushLines() {
    const gl = this.gl, L = this.lines;
    this.p.lines.use(); gl.bindVertexArray(L.vao); gl.bindBuffer(gl.ARRAY_BUFFER, L.buf); gl.enable(gl.BLEND);
    if (L.n) { gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA); gl.bufferSubData(gl.ARRAY_BUFFER, 0, L.data, 0, L.n * STRIDE); gl.drawArrays(gl.TRIANGLES, 0, L.n); }
    if (L.na) { gl.blendFunc(gl.SRC_ALPHA, gl.ONE); gl.bufferSubData(gl.ARRAY_BUFFER, 0, L.add, 0, L.na * STRIDE); gl.drawArrays(gl.TRIANGLES, 0, L.na); }
    gl.disable(gl.BLEND); gl.bindVertexArray(null);
  }

  /** Sky coordinates of a canvas point within a pane (y 0 at horizon), or null below the horizon. */
  toSky(pane: Pane, cx: number, cy: number) {
    const [x, y, w, h] = pane.rect, u = (cx - x) / w, v = (cy - y) / h, hz = HORIZON[pane.sky.horizon];
    return { x: u, y: (v - hz) / (1 - hz), inside: u >= 0 && u <= 1 && v >= 0 && v <= 1 };
  }

  setScale(s: number, cssW: number, cssH: number) { this.quality.scale = s; this.resize(cssW, cssH); }
}
