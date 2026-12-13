// WebGL2 renderer. Every visible layer is a mapping of real simulation data:
//   chemical clouds = trail concentration C and food attractant A (the diffusing fields agents sense)
//   biomass         = occupancy history (time-averaged agent density), independent of the chemicals
//   veins           = slow occupancy history (routes used for a long time)
//   particles       = actual agent positions over the last few snapshots
// Colours/opacities are presentation only. Exports re-render the same data at the export resolution.
import { CELL } from "../sim/engine.ts";
import { hexToLinear, layerColors, ROLE, type Look } from "./look.ts";

export interface FrameData {   // envShown: terrain as drawn (experimental symbol walls), never simulated
  w: number; h: number; tick: number; n: number; agents: Float32Array;
  fields: Record<string, Float32Array>; env: Uint8Array | null; envShown?: Uint8Array | null; food: { x: number; y: number; r: number; amount: number; consumable: boolean }[];
}
/** Experimental canvas warp, in grid cells: rings [x, y, radius, amplitude]..., hubs [x, y]..., hub reach, buzz 0..1, gain, time s. */
export interface Speaker { rings: number[]; hubs: number[]; reach: number; buzz: number; gain: number; t: number; nuclei: number[]; mark: number }
export interface View { cx: number; cy: number; zoom: number; fit: "contain" | "cover"; rot?: number }
export type HeatField = "none" | "C" | "A" | "occ";

const VS = `#version 300 es
in vec2 p; void main(){ gl_Position = vec4(p, 0., 1.); }`;

// Grid-resolution stages: pack the four fields (normalised to 0..1 so 8-bit targets also work), then blur each
// channel by its own radius in cells. Doing this at grid resolution keeps the screen pass cheap and makes
// softness independent of output resolution (exports look like the screen).
const PACK_FS = `#version 300 es
precision highp float;
uniform sampler2D tC, tA, tOcc, tVein; uniform float uTrailMax; out vec4 o;
void main(){ ivec2 p = ivec2(gl_FragCoord.xy);
  float c = texelFetch(tC, p, 0).r / uTrailMax, a = texelFetch(tA, p, 0).r, b = texelFetch(tOcc, p, 0).r, v = texelFetch(tVein, p, 0).r;
  o = vec4(clamp(c, 0., 1.), log(1. + max(a, 0.)) / log(51.), 1. - exp(-b * 1.6), 1. - exp(-v * 2.2)); }`;
const GBLUR_FS = `#version 300 es
precision highp float;
uniform sampler2D t; uniform vec2 uTexel, uDir; uniform vec4 uR; out vec4 o;
void main(){ vec2 uv = gl_FragCoord.xy * uTexel; vec4 s = vec4(0.); float wsum = 0.;
  for (int k = -4; k <= 4; k++) { float fk = float(k), w = exp(-fk * fk / 8.); wsum += w;
    vec4 off = uR * fk * 0.25;
    s += w * vec4(texture(t, uv + uDir * uTexel * off.x).r, texture(t, uv + uDir * uTexel * off.y).g, texture(t, uv + uDir * uTexel * off.z).b, texture(t, uv + uDir * uTexel * off.w).a); }
  o = s / wsum; }`;

const FIELD_FS = `#version 300 es
precision highp float;
uniform sampler2D tB, tC, tA, tOcc, tEnv;
uniform vec2 uGrid, uOffset, uRes; uniform float uScale;
uniform vec3 cBg, cChem, cFood, cBio, cVein, cCore, cWall, cWater, cHaz;
uniform float oChem, oFood, oBio, vContrast, oMap, uVeinOn, uHeat, uHeatMax;
uniform vec4 uFood[48]; uniform float uFoodN, uMarkers;
uniform vec4 uNuc[8]; uniform float uNucN, uNucA;   // experimental nuclei: centre (cells), radius, contraction 0..1
uniform vec3 cRamp[5];
out vec4 o;
vec2 g2uv(vec2 g){ return g / uGrid; }
// terrain is stored per cell; a small weighted blur of bilinear samples rounds the staircase into smooth shapes whose
// 0.5 contour follows the cell boundaries (the collision mask) closely
vec4 envS(vec2 g){ vec4 s = vec4(0.); for (int j = -1; j <= 1; j++) for (int i = -1; i <= 1; i++) { float w = (i == 0 && j == 0) ? 4. : (i == 0 || j == 0) ? 2. : 1.; s += w * texture(tEnv, g2uv(g + vec2(i, j) * 0.7)); } return s / 16.; }
// antialiased fill and thin rim line of a smoothed mask at its 0.5 contour
vec2 contour(float e){ float a = max(fwidth(e), 1e-4); return vec2(smoothstep(0.5 - a, 0.5 + a, e), 1. - smoothstep(0., a * 1.6, abs(e - 0.5))); }
vec3 ramp(float x){ x = clamp(x, 0., 1.) * 4.; int i = int(min(floor(x), 3.)); return mix(cRamp[i], cRamp[i + 1], x - float(i)); }
void main(){
  vec2 px = vec2(gl_FragCoord.x, uRes.y - gl_FragCoord.y);
  vec2 g = (px - uOffset) / uScale;
  vec3 col = cBg;
  if (g.x < 0. || g.y < 0. || g.x > uGrid.x || g.y > uGrid.y) { o = vec4(col, 1.); return; }
  vec4 env = texture(tEnv, g2uv(g));
  if (uHeat > 0.5) {
    float v = uHeat < 1.5 ? texture(tC, g2uv(g)).r : uHeat < 2.5 ? texture(tA, g2uv(g)).r : texture(tOcc, g2uv(g)).r;
    o = vec4(mix(ramp(v / uHeatMax), cWall, env.r), 1.); return;
  }
  vec4 B = texture(tB, g2uv(g));
  vec4 es = envS(g);
  // terrain under the organism: smooth translucent shapes with a thin rim, like the slime's own outlines
  vec2 wt = contour(es.g), hz = contour(es.b * 2.);
  col = mix(col, cWater * 0.45, wt.x * 0.45 * oMap); col = mix(col, cWater, wt.y * 0.55 * oMap);
  col = mix(col, cHaz * 0.35, hz.x * 0.3 * oMap); col = mix(col, cHaz, hz.y * 0.4 * oMap);
  col += vec3(0.014) * smoothstep(0.3, 0.6, es.a) * (1. - smoothstep(0.6, 0.9, es.a)) * oMap;
  // chemical clouds: trail concentration, then food attractant; opacity follows concentration
  float chem = 1. - exp(-B.r * 3.2);
  col = mix(col, cChem, chem * oChem);
  col = mix(col, cFood, B.g * B.g * oFood);
  // biomass with gel-like shading from its own gradient
  float bx = texture(tB, g2uv(g + vec2(1, 0))).b - texture(tB, g2uv(g - vec2(1, 0))).b;
  float by = texture(tB, g2uv(g + vec2(0, 1))).b - texture(tB, g2uv(g - vec2(0, 1))).b;
  vec3 n = normalize(vec3(-bx, -by, 0.35));
  float shade = 0.7 + 0.5 * max(0., dot(n, normalize(vec3(-0.5, -0.6, 0.8))));
  // crisp silhouette: one antialiased isocontour (about one screen pixel wide) at the density the network
  // extraction uses (occupancy ~0.12), a faint translucent skirt outside it, brighter where biomass is dense
  float aa = max(fwidth(B.b), 1e-4);
  float body = smoothstep(0.3 - aa, 0.3 + aa, B.b);
  float skirt = pow(smoothstep(0.004, 0.3, B.b), 0.8) * (1. - body) * 0.38;   // translucent bloom: faint wandering biomass outside the crisp body, amplified
  float fill = 0.28 + 0.42 * smoothstep(0.3, 0.9, B.b);
  col = mix(col, cBio * shade * fill, (body * 0.85 + skirt) * oBio);
  col += cVein * body * (1. - smoothstep(0.3, 0.42, B.b)) * 0.22 * oBio;   // thin bright rim, like a gel edge
  // colony cores: where biomass is most concentrated (density-derived, not a drawn sphere)
  float core = smoothstep(0.6, 0.85, B.b);
  col += cCore * core * 0.25 * oBio;
  // veins: contours of long-term traffic, so a busier route is both wider and brighter and thins out (tapers) as traffic drops
  float va = max(fwidth(B.a), 1e-4), vein = pow(B.a, vContrast);
  col = mix(col, cVein, smoothstep(0.04, 0.5, B.a) * (1. - body) * 0.3 * uVeinOn);   // remaining paths: old routes stay as faint traces after the traffic has left
  float vline = smoothstep(0.5 - va, 0.5 + va, B.a) * body;
  col = mix(col, cVein, vline * (0.3 + 0.6 * vein) * uVeinOn);
  col += cVein * vein * vline * uVeinOn * 0.2;
  // nuclei: the centre of a lumped mass (a transport hub) reads as a cream kernel in a thin membrane, not just denser biomass;
  // it tightens when its hub contracts
  for (int i = 0; i < 8; i++) {
    if (float(i) >= uNucN) break;
    vec4 nu = uNuc[i]; float d = length(g - nu.xy), r = nu.z * (1. - 0.3 * nu.w), fw = max(fwidth(d) * 1.5, 0.15);
    float mem = smoothstep(fw * 2.5, 0., abs(d - r * 1.3)), ker = exp(-d * d / (r * r * 0.35));
    col = mix(col, cBg, mem * 0.55 * uNucA);                                       // a darker membrane separates it from the bright biomass
    col = mix(col, mix(cFood, cCore, 0.4) * (1.25 + 0.35 * nu.w), ker * 0.8 * uNucA);   // and a warm kernel that flares as its hub contracts
  }
  vec2 wl = contour(es.r);
  col = mix(col, cWall, wl.x * max(oMap, 0.6));
  col = mix(col, mix(cWall, cVein, 0.32), wl.y * 0.7 * max(oMap, 0.6));   // wall outline
  if (uMarkers > 0.5) for (int i = 0; i < 48; i++) {
    if (float(i) >= uFoodN) break;
    vec4 f = uFood[i]; float d = length(g - f.xy);
    float ring = smoothstep(1.2, 0.0, abs(d - f.z)) * 0.55 + smoothstep(f.z * 0.6, 0., d) * 0.35 * f.w;
    col = mix(col, cFood, clamp(ring, 0., 1.));
  }
  o = vec4(col, 1.);
}`;

const PART_VS = `#version 300 es
in vec2 a; uniform vec2 uOffset, uRes; uniform float uScale, uSize;
void main(){ vec2 px = a * uScale + uOffset; gl_Position = vec4(px.x / uRes.x * 2. - 1., 1. - px.y / uRes.y * 2., 0., 1.); gl_PointSize = uSize; }`;
const PART_FS = `#version 300 es
precision highp float; uniform vec3 uColor; uniform float uAlpha; out vec4 o;
void main(){ float d = length(gl_PointCoord - 0.5) * 2.; float a = smoothstep(1., 0.2, d); o = vec4(uColor * a * uAlpha, a * uAlpha); }`;

const BRIGHT_FS = `#version 300 es
precision highp float; uniform sampler2D t; uniform vec2 uTexel; out vec4 o;
void main(){ vec2 uv = gl_FragCoord.xy * uTexel; vec3 c = texture(t, uv).rgb; float l = dot(c, vec3(.2126,.7152,.0722)); o = vec4(c * smoothstep(0.25, 0.9, l), 1.); }`;
const BLUR_FS = `#version 300 es
precision highp float; uniform sampler2D t; uniform vec2 uTexel, uDir; out vec4 o;
void main(){ vec2 uv = gl_FragCoord.xy * uTexel; vec3 s = texture(t, uv).rgb * 0.227;
  s += (texture(t, uv + uDir * uTexel * 1.38).rgb + texture(t, uv - uDir * uTexel * 1.38).rgb) * 0.316;
  s += (texture(t, uv + uDir * uTexel * 3.23).rgb + texture(t, uv - uDir * uTexel * 3.23).rgb) * 0.07; o = vec4(s, 1.); }`;
const FINAL_FS = `#version 300 es
precision highp float; uniform sampler2D tScene, tBloom; uniform vec2 uRes; uniform float uBloom, uGrain, uVig, uExpo, uSeed; out vec4 o;
// experimental: every food hub is its own speaker. uRip = ring (centre px, radius px, amplitude), uHub = hub (centre px, reach px),
// uSpk = (warp gain, buzz, time s, px per cell). Same rings the simulation's agents feel; this only moves the picture.
uniform vec4 uRip[12]; uniform vec3 uHub[12]; uniform vec4 uSpk; uniform float uRipN, uHubN;
float hash(vec2 p){ p = fract(p * vec2(443.897, 441.423)); p += dot(p, p.yx + 19.19); return fract((p.x + p.y) * p.x); }
void main(){ vec2 uv = gl_FragCoord.xy / uRes;
  if (uSpk.x > 0.) {
    vec2 q = gl_FragCoord.xy, disp = vec2(0.); float bz = 0., sg = 6. * uSpk.w;
    for (int i = 0; i < 12; i++) { if (float(i) >= uRipN) break;
      vec2 d = q - uRip[i].xy; float r = length(d), x = (r - uRip[i].z) / (sg * (.6 + .8 * min(1., uRip[i].w)));   // a hard hit swells wide, a light one ripples tight
      if (r > 1e-3 && abs(x) < 3.) disp += d / r * uRip[i].w * exp(-.5 * x * x) * sin(x * 2.69) * 16. * uSpk.w; }   // up to ~16 cells per unit of ring amplitude: a ring you can see
    if (uSpk.y > 0.001) for (int i = 0; i < 12; i++) { if (float(i) >= uHubN) break;   // the buzz only when there is rough sound
      float r = length(q - uHub[i].xy); if (r < uHub[i].z) bz += (1. - r / uHub[i].z) * (.4 + .6 * abs(cos(r / uSpk.w * .45))); }
    vec2 cell = floor(q / 3.), fr = vec2(floor(uSpk.z * 60.)), j = vec2(hash(cell + fr), hash(cell.yx + 3.1 + fr)) - .5;
    disp *= uSpk.x; float dl = length(disp), cap = 6. * uSpk.w; if (dl > cap) disp *= cap / dl;   // never tears the picture
    uv = (q + disp + j * uSpk.y * min(1., bz) * 5.) / uRes;
  }
  vec3 c = texture(tScene, uv).rgb + texture(tBloom, uv).rgb * uBloom;
  c = 1. - exp(-c * 1.35 * uExpo);                     // soft tone map, never clips
  float v = length((uv - .5) * vec2(uRes.x / uRes.y, 1.)); c *= 1. - uVig * smoothstep(0.35, 1.0, v);
  c = pow(c, vec3(1. / 2.2));
  c += (hash(gl_FragCoord.xy + uSeed) - .5) * uGrain;
  o = vec4(c, 1.); }`;

function compile(gl: WebGL2RenderingContext, vs: string, fs: string) {
  const p = gl.createProgram()!;
  for (const [type, src] of [[gl.VERTEX_SHADER, vs], [gl.FRAGMENT_SHADER, fs]] as const) {
    const s = gl.createShader(type)!; gl.shaderSource(s, src); gl.compileShader(s);
    if (!gl.getShaderParameter(s, gl.COMPILE_STATUS) && !gl.isContextLost()) throw new Error(gl.getShaderInfoLog(s) ?? "shader");
    gl.attachShader(p, s);
  }
  gl.bindAttribLocation(p, 0, "p"); gl.bindAttribLocation(p, 0, "a");
  gl.linkProgram(p);
  if (!gl.getProgramParameter(p, gl.LINK_STATUS) && !gl.isContextLost()) throw new Error(gl.getProgramInfoLog(p) ?? "link");
  const u: Record<string, WebGLUniformLocation | null> = {};
  return { p, u: (n: string) => (n in u ? u[n] : (u[n] = gl.getUniformLocation(p, n))) };
}

interface Target { fb: WebGLFramebuffer; tex: WebGLTexture; w: number; h: number }

export class GLRenderer {
  gl: WebGL2RenderingContext; canvas: HTMLCanvasElement;
  private progs; private quad: WebGLBuffer; private pbuf: WebGLBuffer;
  private tex: Record<string, WebGLTexture> = {}; private grid = [0, 0];
  private history: Float32Array[] = []; private hdr: boolean; private lerpBufs: Float32Array[] = [];
  private targets = new Map<string, Target>();
  frame: FrameData | null = null; seed = 0;

  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas;
    const gl = canvas.getContext("webgl2", { antialias: false, premultipliedAlpha: false, preserveDrawingBuffer: false });
    if (!gl) throw new Error("WebGL2 is not available");
    this.gl = gl;
    this.hdr = !!gl.getExtension("EXT_color_buffer_float");
    gl.getExtension("OES_texture_float_linear");
    this.progs = { pack: compile(gl, VS, PACK_FS), gblur: compile(gl, VS, GBLUR_FS), field: compile(gl, VS, FIELD_FS), part: compile(gl, PART_VS, PART_FS), bright: compile(gl, VS, BRIGHT_FS), blur: compile(gl, VS, BLUR_FS), fin: compile(gl, VS, FINAL_FS) };
    this.quad = gl.createBuffer()!; gl.bindBuffer(gl.ARRAY_BUFFER, this.quad);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
    this.pbuf = gl.createBuffer()!;
  }

  get maxSize() { return this.gl.getParameter(this.gl.MAX_TEXTURE_SIZE) as number; }

  private fieldTex(name: string, data: Float32Array | Uint8Array, w: number, h: number, rgba8 = false) {
    const gl = this.gl;
    let t = this.tex[name];
    if (!t) { t = this.tex[name] = gl.createTexture()!; }
    gl.bindTexture(gl.TEXTURE_2D, t);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
    if (rgba8) gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, data);
    else gl.texImage2D(gl.TEXTURE_2D, 0, gl.R16F, w, h, 0, gl.RED, gl.FLOAT, data);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  }

  /** Accepts a worker snapshot: uploads fields, keeps the agent history ring for temporal trails. */
  setFrame(f: FrameData, historyLen: number) {
    const fresh = !this.frame || f.w !== this.grid[0] || f.h !== this.grid[1];
    this.grid = [f.w, f.h];
    for (const k of ["C", "A", "occ", "vein"]) this.fieldTex(k, f.fields[k], f.w, f.h);
    if (f.envShown || f.env || fresh) {
      const env = f.envShown ?? f.env ?? new Uint8Array(f.w * f.h), m = new Uint8Array(f.w * f.h * 4);
      for (let i = 0; i < env.length; i++) {
        const t = env[i];
        m[4 * i] = t === CELL.WALL ? 255 : 0; m[4 * i + 1] = t === CELL.WATER ? 255 : 0;
        m[4 * i + 2] = t === CELL.HAZARD ? 255 : t === CELL.REPEL ? 128 : 0;
        m[4 * i + 3] = t === CELL.ROUGH ? 128 : t === CELL.FAST ? 255 : t === CELL.ATTRACT ? 64 : 0;
      }
      this.fieldTex("env", m, f.w, f.h, true);
    }
    if (fresh) this.history = [];
    this.history.unshift(f.agents);
    this.history.length = Math.min(this.history.length, Math.max(1, historyLen) + 1);   // one extra snapshot to interpolate from
    this.frame = f;
  }

  private target(key: string, w: number, h: number, hdr: boolean): Target {
    const gl = this.gl, old = this.targets.get(key);
    if (old && old.w === w && old.h === h) return old;
    if (old) { gl.deleteFramebuffer(old.fb); gl.deleteTexture(old.tex); }
    const tex = gl.createTexture()!;
    gl.bindTexture(gl.TEXTURE_2D, tex);
    if (hdr && this.hdr) gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA16F, w, h, 0, gl.RGBA, gl.HALF_FLOAT, null);
    else gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    const fb = gl.createFramebuffer()!;
    gl.bindFramebuffer(gl.FRAMEBUFFER, fb); gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
    const t = { fb, tex, w, h }; this.targets.set(key, t); return t;
  }

  /** Pixel transform for a view: grid cell → screen pixel. */
  static transform(gw: number, gh: number, W: number, H: number, v: View) {
    const fit = v.fit === "cover" ? Math.max(W / gw, H / gh) : Math.min(W / gw, H / gh);
    const scale = fit * v.zoom;
    return { scale, ox: W / 2 - v.cx * scale, oy: H / 2 - v.cy * scale };
  }

  private drawQuad() { const gl = this.gl; gl.bindBuffer(gl.ARRAY_BUFFER, this.quad); gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0); gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4); }

  /** Renders to the canvas (out = null) or to an offscreen RGBA8 target of size W×H for export. */
  /** Agent positions part-way (t) from snapshot k+1 to snapshot k, so slow simulations still move smoothly at the display rate. */
  private between(k: number, t: number) {
    const a = this.history[k], b = this.history[k + 1];
    if (t >= 1 || !b) return a;
    let o = this.lerpBufs[k]; if (!o || o.length < a.length) o = this.lerpBufs[k] = new Float32Array(a.length * 1.5);
    const n = Math.min(a.length, b.length);
    for (let i = 0; i < n; i += 2) {
      const dx = a[i] - b[i], dy = a[i + 1] - b[i + 1];
      if (dx * dx + dy * dy > 16) { o[i] = a[i]; o[i + 1] = a[i + 1]; continue; }   // a different agent took this slot: no streak
      o[i] = b[i] + dx * t; o[i + 1] = b[i + 1] + dy * t;
    }
    o.set(a.subarray(n), n);
    return o.subarray(0, a.length);
  }

  render(look: Look, view: View, W: number, H: number, opts: { heat?: HeatField; heatMax?: number; out?: "screen" | "export"; seed?: number; lerp?: number; speaker?: Speaker | null } = {}) {
    const gl = this.gl, f = this.frame; if (!f || gl.isContextLost()) return;
    const [gw, gh] = this.grid, { scale, ox, oy } = GLRenderer.transform(gw, gh, W, H, view);
    const col = layerColors(look), L = (h: string) => hexToLinear(h);
    const scene = this.target("scene" + opts.out, W, H, true);
    // ---- grid stages: pack + per-channel blur (radii in cells) ----
    const gp = this.target("gpack", gw, gh, true), g1 = this.target("gb1", gw, gh, true), g2 = this.target("gb2", gw, gh, true);
    gl.disable(gl.BLEND); gl.viewport(0, 0, gw, gh);
    const K = this.progs.pack; gl.useProgram(K.p); gl.bindFramebuffer(gl.FRAMEBUFFER, gp.fb);
    ["tC", "tA", "tOcc", "tVein"].forEach((n, i) => { gl.activeTexture(gl.TEXTURE0 + i); gl.bindTexture(gl.TEXTURE_2D, this.tex[["C", "A", "occ", "vein"][i]]); gl.uniform1i(K.u(n), i); });
    gl.uniform1f(K.u("uTrailMax"), 12); this.drawQuad();
    const G = this.progs.gblur; gl.useProgram(G.p); gl.uniform1i(G.u("t"), 0); gl.uniform2f(G.u("uTexel"), 1 / gw, 1 / gh);
    const sft = look.edgeSoftness; gl.uniform4f(G.u("uR"), sft * 2.4, sft * 2, Math.max(0.6, sft * 0.8), Math.max(0.3, look.trailThickness * 0.6));
    gl.activeTexture(gl.TEXTURE0);
    gl.bindFramebuffer(gl.FRAMEBUFFER, g1.fb); gl.bindTexture(gl.TEXTURE_2D, gp.tex); gl.uniform2f(G.u("uDir"), 1, 0); this.drawQuad();
    gl.bindFramebuffer(gl.FRAMEBUFFER, g2.fb); gl.bindTexture(gl.TEXTURE_2D, g1.tex); gl.uniform2f(G.u("uDir"), 0, 1); this.drawQuad();
    // ---- composite fields at output resolution ----
    const P = this.progs.field; gl.useProgram(P.p);
    gl.bindFramebuffer(gl.FRAMEBUFFER, scene.fb); gl.viewport(0, 0, W, H);
    ["tB", "tC", "tA", "tOcc", "tEnv"].forEach((n, i) => { gl.activeTexture(gl.TEXTURE0 + i); gl.bindTexture(gl.TEXTURE_2D, i === 0 ? g2.tex : this.tex[["", "C", "A", "occ", "env"][i]]); gl.uniform1i(P.u(n), i); });
    gl.uniform2f(P.u("uGrid"), gw, gh); gl.uniform2f(P.u("uOffset"), ox, oy); gl.uniform2f(P.u("uRes"), W, H); gl.uniform1f(P.u("uScale"), scale);
    const c3 = (n: string, h: string) => gl.uniform3fv(P.u(n), L(h));
    c3("cBg", look.background); c3("cChem", col.chem); c3("cFood", col.foodChem); c3("cBio", col.biomass); c3("cVein", col.vein); c3("cCore", col.core);
    c3("cWall", ROLE.wall); c3("cWater", ROLE.water); c3("cHaz", ROLE.hazard);
    gl.uniform1f(P.u("oChem"), look.chemOn ? look.chemOpacity : 0); gl.uniform1f(P.u("oFood"), look.foodChemOn ? look.foodChemOpacity : 0);
    gl.uniform1f(P.u("oBio"), look.biomassOn ? look.biomassOpacity : 0); gl.uniform1f(P.u("uVeinOn"), look.veinsOn ? 1 : 0); gl.uniform1f(P.u("vContrast"), look.veinContrast);
    gl.uniform1f(P.u("oMap"), look.mapOn ? 1 : 0);
    const heat = { none: 0, C: 1, A: 2, occ: 3 }[opts.heat ?? "none"];
    gl.uniform1f(P.u("uHeat"), heat); gl.uniform1f(P.u("uHeatMax"), opts.heatMax ?? 12);
    gl.uniform3fv(P.u("cRamp"), new Float32Array(["#050506", ...col.stops.slice(0, 3), "#FFFFFF"].slice(0, 5).flatMap(L)));
    const fd = new Float32Array(48 * 4); f.food.slice(0, 48).forEach((q, i) => fd.set([q.x, q.y, q.r, q.consumable ? q.amount : 1], i * 4));
    const nu = new Float32Array(32), sk = heat ? null : opts.speaker, nn = sk && sk.mark > 0 ? Math.min(8, sk.nuclei.length >> 2) : 0;
    if (nn) nu.set(sk!.nuclei.slice(0, nn * 4));
    gl.uniform4fv(P.u("uNuc"), nu); gl.uniform1f(P.u("uNucN"), nn); gl.uniform1f(P.u("uNucA"), sk ? Math.min(1, sk.mark) : 0);
    gl.uniform4fv(P.u("uFood"), fd); gl.uniform1f(P.u("uFoodN"), Math.min(48, f.food.length)); gl.uniform1f(P.u("uMarkers"), look.markersOn && heat === 0 ? 1 : 0);
    this.drawQuad();
    // ---- particles: agent history ring, older snapshots fainter ----
    if (look.particlesOn && heat === 0) {
      const Q = this.progs.part; gl.useProgram(Q.p);
      gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
      gl.uniform2f(Q.u("uOffset"), ox, oy); gl.uniform2f(Q.u("uRes"), W, H); gl.uniform1f(Q.u("uScale"), scale);
      gl.uniform1f(Q.u("uSize"), Math.max(1, look.particleSize * scale * 0.55)); gl.uniform3fv(Q.u("uColor"), L(col.particle));
      gl.bindBuffer(gl.ARRAY_BUFFER, this.pbuf); gl.enableVertexAttribArray(0);
      const len = Math.max(1, Math.min(this.history.length, look.particleHistory));
      for (let k = len - 1; k >= 0; k--) {
        const a = this.between(k, opts.lerp ?? 1); if (!a.length) continue;
        gl.bufferData(gl.ARRAY_BUFFER, a, gl.STREAM_DRAW); gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
        gl.uniform1f(Q.u("uAlpha"), look.particleOpacity * (1 - k / len) ** 1.6 * 0.6);
        gl.drawArrays(gl.POINTS, 0, a.length / 2);
      }
      gl.disable(gl.BLEND);
    }
    // ---- bloom at quarter resolution ----
    const bw = Math.max(1, W >> 2), bh = Math.max(1, H >> 2), b1 = this.target("b1" + opts.out, bw, bh, true), b2 = this.target("b2" + opts.out, bw, bh, true);
    gl.viewport(0, 0, bw, bh);
    const B = this.progs.bright; gl.useProgram(B.p); gl.bindFramebuffer(gl.FRAMEBUFFER, b1.fb);
    gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, scene.tex); gl.uniform1i(B.u("t"), 0); gl.uniform2f(B.u("uTexel"), 1 / bw, 1 / bh); this.drawQuad();
    const R = this.progs.blur; gl.useProgram(R.p); gl.uniform1i(R.u("t"), 0); gl.uniform2f(R.u("uTexel"), 1 / bw, 1 / bh);
    for (let i = 0; i < 2; i++) {
      gl.bindFramebuffer(gl.FRAMEBUFFER, b2.fb); gl.bindTexture(gl.TEXTURE_2D, b1.tex); gl.uniform2f(R.u("uDir"), 1, 0); this.drawQuad();
      gl.bindFramebuffer(gl.FRAMEBUFFER, b1.fb); gl.bindTexture(gl.TEXTURE_2D, b2.tex); gl.uniform2f(R.u("uDir"), 0, 1); this.drawQuad();
    }
    // ---- final ----
    const out = opts.out === "export" ? this.target("export", W, H, false) : null;
    gl.bindFramebuffer(gl.FRAMEBUFFER, out ? out.fb : null); gl.viewport(0, 0, W, H);
    const F = this.progs.fin; gl.useProgram(F.p);
    gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, scene.tex); gl.uniform1i(F.u("tScene"), 0);
    gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, b1.tex); gl.uniform1i(F.u("tBloom"), 1);
    gl.uniform2f(F.u("uRes"), W, H); gl.uniform1f(F.u("uBloom"), heat ? 0 : look.bloom); gl.uniform1f(F.u("uGrain"), heat ? 0 : look.grain);
    const sp = heat ? null : opts.speaker, rp = new Float32Array(48), hb = new Float32Array(36), nr = sp ? Math.min(8, sp.rings.length >> 2) : 0, nh = sp ? Math.min(12, sp.hubs.length >> 1) : 0;
    for (let i = 0; i < nr; i++) { const r = sp!.rings; rp.set([ox + r[i * 4] * scale, H - (oy + r[i * 4 + 1] * scale), r[i * 4 + 2] * scale, r[i * 4 + 3]], i * 4); }
    for (let i = 0; i < nh; i++) hb.set([ox + sp!.hubs[i * 2] * scale, H - (oy + sp!.hubs[i * 2 + 1] * scale), sp!.reach * scale], i * 3);
    gl.uniform4fv(F.u("uRip"), rp); gl.uniform3fv(F.u("uHub"), hb); gl.uniform1f(F.u("uRipN"), nr); gl.uniform1f(F.u("uHubN"), nh);
    gl.uniform4f(F.u("uSpk"), sp && (nr || sp.buzz > 0.01) ? sp.gain : 0, sp ? sp.buzz * sp.gain : 0, sp ? sp.t : 0, scale);
    gl.uniform1f(F.u("uVig"), heat ? 0 : look.vignette); gl.uniform1f(F.u("uExpo"), look.exposure); gl.uniform1f(F.u("uSeed"), opts.seed ?? (this.seed = (this.seed + 1) % 1000));
    this.drawQuad();
    if (out) {
      const px = new Uint8Array(W * H * 4);
      gl.readPixels(0, 0, W, H, gl.RGBA, gl.UNSIGNED_BYTE, px);
      const row = W * 4, tmp = new Uint8Array(row);   // GL rows are bottom-up
      for (let y = 0; y < H >> 1; y++) { const a = y * row, b = (H - 1 - y) * row; tmp.set(px.subarray(a, a + row)); px.copyWithin(a, b, b + row); px.set(tmp, b); }
      // free the large export targets right away
      for (const k of ["sceneexport", "b1export", "b2export", "export"]) { const t = this.targets.get(k); if (t) { gl.deleteFramebuffer(t.fb); gl.deleteTexture(t.tex); this.targets.delete(k); } }
      return px;
    }
  }
}

/** Canvas2D fallback when WebGL2 is unavailable or lost: same layers from the same data, without blur/bloom. */
export class CanvasRenderer {
  private ctx: CanvasRenderingContext2D; frame: FrameData | null = null; private img: ImageData | null = null; private off = document.createElement("canvas");
  constructor(public canvas: HTMLCanvasElement) { this.ctx = canvas.getContext("2d")!; }
  get maxSize() { return 4096; }
  setFrame(f: FrameData) { this.frame = f; if (f.envShown || f.env) this.env = f.envShown ?? f.env; }
  private env: Uint8Array | null = null;
  render(look: Look, view: View, W: number, H: number, opts: { out?: "screen" | "export"; heat?: HeatField; heatMax?: number } = {}) {
    const f = this.frame; if (!f) return;
    const col = layerColors(look), rgb = (h: string) => { const n = parseInt(h.slice(1), 16); return [(n >> 16) & 255, (n >> 8) & 255, n & 255]; };
    const bg = rgb(look.background), ch = rgb(col.chem), bi = rgb(col.biomass), ve = rgb(col.vein), co = rgb(col.core), wa = rgb(ROLE.wall);
    if (!this.img || this.img.width !== f.w || this.img.height !== f.h) { this.img = new ImageData(f.w, f.h); this.off.width = f.w; this.off.height = f.h; }
    const d = this.img.data, { C, occ, vein } = f.fields;
    for (let i = 0; i < f.w * f.h; i++) {
      let r = bg[0], g = bg[1], b = bg[2];
      const mix = (c: number[], t: number) => { r += (c[0] - r) * t; g += (c[1] - g) * t; b += (c[2] - b) * t; };
      if (opts.heat && opts.heat !== "none") { const v = Math.min(1, (opts.heat === "C" ? C[i] : opts.heat === "A" ? f.fields.A[i] : occ[i]) / (opts.heatMax ?? 12)); mix(bi, v); }
      else {
        if (look.chemOn) mix(ch, (1 - Math.exp(-C[i] / 12 * 3.2)) * look.chemOpacity);
        if (look.biomassOn) { mix(bi, (1 - Math.exp(-occ[i] * 1.6)) * look.biomassOpacity); if (occ[i] > 1.2) mix(co, Math.min(1, (occ[i] - 1.2) / 0.8) * 0.35); }
        if (look.veinsOn) mix(ve, Math.pow(1 - Math.exp(-vein[i] * 1.4), look.veinContrast) * 0.85);
      }
      if (this.env && this.env[i] === CELL.WALL) mix(wa, 1);
      d[4 * i] = r; d[4 * i + 1] = g; d[4 * i + 2] = b; d[4 * i + 3] = 255;
    }
    const target = opts.out === "export" ? Object.assign(document.createElement("canvas"), { width: W, height: H }) : this.canvas;
    const ctx = opts.out === "export" ? target.getContext("2d")! : this.ctx;
    this.off.getContext("2d")!.putImageData(this.img, 0, 0);
    const { scale, ox, oy } = GLRenderer.transform(f.w, f.h, W, H, view);
    ctx.fillStyle = look.background; ctx.fillRect(0, 0, W, H);
    ctx.imageSmoothingEnabled = true; ctx.drawImage(this.off, ox, oy, f.w * scale, f.h * scale);
    if (look.particlesOn && (!opts.heat || opts.heat === "none")) {
      ctx.fillStyle = col.particle; ctx.globalAlpha = look.particleOpacity * 0.6; const s = Math.max(1, look.particleSize * scale * 0.5);
      for (let i = 0; i < f.agents.length; i += 2) ctx.fillRect(f.agents[i] * scale + ox, f.agents[i + 1] * scale + oy, s, s);
      ctx.globalAlpha = 1;
    }
    if (opts.out === "export") return new Uint8Array(ctx.getImageData(0, 0, W, H).data.buffer);
  }
}
