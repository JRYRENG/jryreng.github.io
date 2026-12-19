// The house look: low-res render -> ink outline -> pixel dissolve transitions -> bloom ->
// grade -> ordered-dither palette -> paper grain. The canvas is shown at 3x with nearest
// upscaling, so every rendered pixel becomes a crisp 3x3 block in the 1080x1920 frame.
import * as THREE from "three";

export const LOW_W = 360, LOW_H = 640;

export interface Shot {
  id: string;
  scene: THREE.Scene;
  camera: THREE.PerspectiveCamera;
  update(lt: number): void;      // lt = seconds since the shot started
}

const fsVert = `varying vec2 vUv; void main(){ vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }`;

const INK_MIX = `out highp vec4 pc_fragColor;
#define gl_FragColor pc_fragColor

uniform sampler2D tA, tDA, tB, tDB;
uniform vec4 camA, camB; // near, far, inkAmount, unused
uniform float mixAmt, mode, time;
varying vec2 vUv;
float lin(float d, vec4 c){ float z = d * 2.0 - 1.0; return (2.0 * c.x * c.y) / (c.y + c.x - z * (c.y - c.x)); }
float bayer8(vec2 p){
  ivec2 q = ivec2(mod(p, 8.0));
  int m[64] = int[64](0,32,8,40,2,34,10,42,48,16,56,24,50,18,58,26,12,44,4,36,14,46,6,38,60,28,52,20,62,30,54,22,
                      3,35,11,43,1,33,9,41,51,19,59,27,49,17,57,25,15,47,7,39,13,45,5,37,63,31,55,23,61,29,53,21);
  return (float(m[q.y * 8 + q.x]) + 0.5) / 64.0;
}
vec3 inked(sampler2D tc, sampler2D td, vec4 cam){
  vec2 px = 1.0 / vec2(${LOW_W}.0, ${LOW_H}.0);
  vec3 c = texture2D(tc, vUv).rgb;
  float d = lin(texture2D(td, vUv).r, cam);
  float dl = lin(texture2D(td, vUv - vec2(px.x, 0.0)).r, cam);
  float dr = lin(texture2D(td, vUv + vec2(px.x, 0.0)).r, cam);
  float du = lin(texture2D(td, vUv + vec2(0.0, px.y)).r, cam);
  float dd = lin(texture2D(td, vUv - vec2(0.0, px.y)).r, cam);
  // outline only on the far side of a depth jump -> 1px silhouette like hand-pixelled sprites
  float nearest = min(min(dl, dr), min(du, dd));
  float edge = step(0.06 * d + 0.02, d - nearest);
  vec3 ink = vec3(0.06, 0.035, 0.10);
  return mix(c, ink, edge * cam.z);
}
void main(){
  vec3 a = inked(tA, tDA, camA);
  if (mixAmt <= 0.0) { gl_FragColor = vec4(a, 1.0); return; }
  vec3 b = inked(tB, tDB, camB);
  float th = bayer8(gl_FragCoord.xy);
  vec3 c;
  if (mode < 0.5) {               // pixel dissolve
    c = mixAmt > th ? b : a;
  } else {                        // flash through white
    float k = mixAmt < 0.5 ? mixAmt * 2.0 : (1.0 - mixAmt) * 2.0;
    c = mix(mixAmt < 0.5 ? a : b, vec3(1.25, 1.12, 1.0), k * 0.6);
  }
  gl_FragColor = vec4(c, 1.0);
}`;

const BRIGHT = `out highp vec4 pc_fragColor;
#define gl_FragColor pc_fragColor

uniform sampler2D tSrc; uniform float thresh; varying vec2 vUv;
void main(){ vec3 c = texture2D(tSrc, vUv).rgb; float l = max(c.r, max(c.g, c.b));
  gl_FragColor = vec4(c * smoothstep(thresh, thresh + 0.35, l), 1.0); }`;

const BLUR = `out highp vec4 pc_fragColor;
#define gl_FragColor pc_fragColor

uniform sampler2D tSrc; uniform vec2 dir; varying vec2 vUv;
void main(){ vec3 s = texture2D(tSrc, vUv).rgb * 0.227;
  s += texture2D(tSrc, vUv + dir * 1.385).rgb * 0.316; s += texture2D(tSrc, vUv - dir * 1.385).rgb * 0.316;
  s += texture2D(tSrc, vUv + dir * 3.231).rgb * 0.070; s += texture2D(tSrc, vUv - dir * 3.231).rgb * 0.070;
  gl_FragColor = vec4(s, 1.0); }`;

const FINAL = `out highp vec4 pc_fragColor;
#define gl_FragColor pc_fragColor

uniform sampler2D tSrc, tBloom, tPaper; uniform float bloom, levels, time, exposure, fade;
uniform vec3 lift, gain; varying vec2 vUv;
float bayer4(vec2 p){ ivec2 q = ivec2(mod(p, 4.0));
  int m[16] = int[16](0,8,2,10,12,4,14,6,3,11,1,9,15,7,13,5); return (float(m[q.y*4+q.x]) + 0.5) / 16.0; }
vec3 aces(vec3 x){ return clamp((x*(2.51*x+0.03))/(x*(2.43*x+0.59)+0.14), 0.0, 1.0); }
void main(){
  vec3 c = texture2D(tSrc, vUv).rgb + texture2D(tBloom, vUv).rgb * bloom;
  c = aces(c * exposure);
  c = pow(c, vec3(1.0/2.2));
  // grade: indigo shadows, warm highlights
  float l = dot(c, vec3(0.299, 0.587, 0.114));
  c = c + lift * (1.0 - l) * (1.0 - l) + gain * l * l;
  // paper grain (papercraft touch)
  float p = texture2D(tPaper, vUv * vec2(${(LOW_W / 64).toFixed(4)}, ${(LOW_H / 64).toFixed(4)})).r;
  c *= 0.965 + 0.06 * p;
  // vignette
  vec2 q = vUv - 0.5; c *= 1.0 - 0.55 * dot(q * vec2(0.9, 0.6), q * vec2(0.9, 0.6)) * 2.2;
  // ordered-dither palette quantisation
  float th = bayer4(gl_FragCoord.xy) - 0.5;
  c = floor(c * levels + th + 0.5) / levels;
  c *= fade;
  gl_FragColor = vec4(clamp(c, 0.0, 1.0), 1.0);
}`;

function rt(w: number, h: number, depth = false) {
  const r = new THREE.WebGLRenderTarget(w, h, {
    type: THREE.HalfFloatType, magFilter: THREE.NearestFilter, minFilter: THREE.LinearFilter, depthBuffer: depth,
  });
  if (depth) { r.depthTexture = new THREE.DepthTexture(w, h); r.depthTexture.type = THREE.UnsignedIntType; }
  return r;
}

export class PixelRenderer {
  renderer: THREE.WebGLRenderer;
  A = rt(LOW_W, LOW_H, true); B = rt(LOW_W, LOW_H, true); M = rt(LOW_W, LOW_H);
  bl1 = rt(LOW_W / 4, LOW_H / 4); bl2 = rt(LOW_W / 4, LOW_H / 4);
  quad: THREE.Mesh; qs = new THREE.Scene(); qc = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  mix: THREE.ShaderMaterial; bright: THREE.ShaderMaterial; blur: THREE.ShaderMaterial; fin: THREE.ShaderMaterial;
  ink = 1;

  constructor(canvas: HTMLCanvasElement, paperTex: THREE.Texture) {
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: false, preserveDrawingBuffer: true, powerPreference: "high-performance" });
    this.renderer.setPixelRatio(1);
    this.renderer.setSize(LOW_W, LOW_H, false);
    this.renderer.outputColorSpace = THREE.LinearSRGBColorSpace;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.BasicShadowMap;
    const mk = (fs: string, u: Record<string, THREE.IUniform>) =>
      new THREE.ShaderMaterial({ vertexShader: fsVert, fragmentShader: fs, uniforms: u, depthTest: false, depthWrite: false, glslVersion: THREE.GLSL3 });
    this.mix = mk(INK_MIX, {
      tA: { value: null }, tDA: { value: null }, tB: { value: null }, tDB: { value: null },
      camA: { value: new THREE.Vector4() }, camB: { value: new THREE.Vector4() },
      mixAmt: { value: 0 }, mode: { value: 0 }, time: { value: 0 },
    });
    this.bright = mk(BRIGHT, { tSrc: { value: null }, thresh: { value: 0.9 } });
    this.blur = mk(BLUR, { tSrc: { value: null }, dir: { value: new THREE.Vector2() } });
    this.fin = mk(FINAL, {
      tSrc: { value: null }, tBloom: { value: null }, tPaper: { value: paperTex },
      bloom: { value: 0.6 }, levels: { value: 22 }, time: { value: 0 }, exposure: { value: 1.0 }, fade: { value: 1 },
      lift: { value: new THREE.Vector3(0.015, 0.0, 0.05) }, gain: { value: new THREE.Vector3(0.03, 0.015, -0.02) },
    });
    this.quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), this.mix);
    this.quad.frustumCulled = false;
    this.qs.add(this.quad);
  }

  private pass(mat: THREE.ShaderMaterial, target: THREE.WebGLRenderTarget | null) {
    this.quad.material = mat;
    this.renderer.setRenderTarget(target);
    this.renderer.render(this.qs, this.qc);
  }

  private draw(shot: Shot, lt: number, target: THREE.WebGLRenderTarget) {
    shot.update(lt);
    this.renderer.setRenderTarget(target);
    this.renderer.render(shot.scene, shot.camera);
  }

  /** Render shot a (and b blended in by mixAmt, for transitions). */
  frame(a: Shot, lta: number, b: Shot | null, ltb: number, mixAmt: number, mode: "dissolve" | "flash", time: number, look: { exposure?: number; bloom?: number; fade?: number } = {}) {
    this.draw(a, lta, this.A);
    const m = this.mix.uniforms;
    m.tA.value = this.A.texture; m.tDA.value = this.A.depthTexture;
    m.camA.value.set(a.camera.near, a.camera.far, this.ink, 0);
    if (b && mixAmt > 0) {
      this.draw(b, ltb, this.B);
      m.tB.value = this.B.texture; m.tDB.value = this.B.depthTexture;
      m.camB.value.set(b.camera.near, b.camera.far, this.ink, 0);
      m.mixAmt.value = mixAmt;
    } else {
      m.tB.value = this.A.texture; m.tDB.value = this.A.depthTexture; m.mixAmt.value = 0;
    }
    m.mode.value = mode === "flash" ? 1 : 0; m.time.value = time;
    this.pass(this.mix, this.M);
    // bloom
    this.bright.uniforms.tSrc.value = this.M.texture; this.pass(this.bright, this.bl1);
    for (let i = 0; i < 2; i++) {
      this.blur.uniforms.tSrc.value = this.bl1.texture; this.blur.uniforms.dir.value.set(1 / (LOW_W / 4), 0); this.pass(this.blur, this.bl2);
      this.blur.uniforms.tSrc.value = this.bl2.texture; this.blur.uniforms.dir.value.set(0, 1 / (LOW_H / 4)); this.pass(this.blur, this.bl1);
    }
    const f = this.fin.uniforms;
    f.tSrc.value = this.M.texture; f.tBloom.value = this.bl1.texture; f.time.value = time;
    f.exposure.value = look.exposure ?? 1.0; f.bloom.value = look.bloom ?? 0.6; f.fade.value = look.fade ?? 1;
    this.pass(this.fin, null);
  }
}
