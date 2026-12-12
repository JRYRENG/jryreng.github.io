// The origin's focal point (a soft glow) and the black hole it becomes: event horizon, accretion disk with
// Doppler-style brightening, and a thin photon ring with a lensed arc of the far side of the disk.
import * as THREE from "three";

const glowFrag = `
uniform float uIntensity; uniform vec3 uColor; varying vec2 vUv;
void main() {
  float d = length(vUv - 0.5) * 2.0;
  float a = exp(-d * d * 9.0) * 1.4 + exp(-d * 3.2) * 0.35;
  gl_FragColor = vec4(uColor * a * uIntensity * smoothstep(1.0, 0.7, d), 1.0);
}`;
const billboardVert = `varying vec2 vUv; void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`;

const diskVert = `
varying vec3 vPos; varying vec3 vWorld;
void main() { vPos = position; vec4 w = modelMatrix * vec4(position, 1.0); vWorld = w.xyz; gl_Position = projectionMatrix * viewMatrix * w; }`;
const diskFrag = `
uniform float uTime; uniform float uHover; uniform float uOpacity; uniform float uInner; uniform float uOuter;
varying vec3 vPos; varying vec3 vWorld;
float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float noise(vec2 p) { vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i), hash(i + vec2(1, 0)), f.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), f.x), f.y); }
void main() {
  float r = length(vPos.xy), a = atan(vPos.y, vPos.x);
  float x = (r - uInner) / (uOuter - uInner);
  float omega = 1.6 / pow(max(r, 0.2), 1.5);                 // Keplerian shear makes the streaks spiral
  float sw = a + uTime * omega;
  float bands = noise(vec2(sw * 3.0, x * 9.0)) * 0.65 + noise(vec2(sw * 9.0, x * 30.0)) * 0.35;
  float edge = smoothstep(0.0, 0.06, x) * pow(1.0 - clamp(x, 0.0, 1.0), 1.8);
  vec3 view = normalize(cameraPosition - vWorld);
  vec3 tang = normalize(vec3(-vPos.y, 0.0, vPos.x));
  float doppler = 1.0 + 0.65 * dot(normalize(vec3(tang.x, 0.0, -tang.z)), normalize(vec3(view.x, 0.0, view.z)));
  // pastel palette (warm white -> peach -> rose), authored in sRGB, blended in linear light
  vec3 hot = pow(vec3(0.97, 0.95, 0.89), vec3(2.2)), warm = pow(vec3(0.93, 0.77, 0.68), vec3(2.2)), cool = pow(vec3(0.85, 0.66, 0.74), vec3(2.2));
  vec3 col = mix(hot, warm, smoothstep(0.0, 0.35, x));
  col = mix(col, cool, smoothstep(0.35, 1.0, x));
  float I = edge * (0.3 + bands) * doppler * (0.55 + 0.45 * uHover);
  gl_FragColor = vec4(col * I * uOpacity, 1.0);
}`;

const ringFrag = `
uniform float uR; uniform float uHover; uniform float uOpacity; uniform float uTime; varying vec2 vUv;
void main() {
  vec2 p = (vUv - 0.5) * 2.0;
  float d = length(p);
  float ring = exp(-pow((d - uR) / 0.012, 2.0)) * 1.2 + exp(-pow((d - uR) / 0.06, 2.0)) * 0.25;
  // far side of the disk lensed over the top of the horizon
  float arcY = p.y - sqrt(max(0.0, uR * uR * 1.9 - p.x * p.x)) * 0.62;
  float arc = exp(-pow(arcY / 0.035, 2.0)) * smoothstep(uR * 1.5, uR * 0.2, abs(p.x)) * step(0.0, p.y) * 0.55;
  float flick = 0.92 + 0.08 * sin(uTime * 3.0 + atan(p.y, p.x) * 5.0);
  vec3 col = pow(mix(vec3(0.93, 0.84, 0.72), vec3(0.97, 0.95, 0.89), ring), vec3(2.2));
  gl_FragColor = vec4(col * (ring + arc) * flick * (0.8 + 0.6 * uHover) * uOpacity, 1.0);
}`;

export class BlackHole {
  readonly group = new THREE.Group();
  readonly glow: THREE.Mesh;
  readonly horizon: THREE.Mesh;
  private disk: THREE.Mesh;
  private ring: THREE.Mesh;
  readonly u = {
    glow: { uIntensity: { value: 1 }, uColor: { value: new THREE.Color("#F3E9D6") } },
    disk: { uTime: { value: 0 }, uHover: { value: 0 }, uOpacity: { value: 0 }, uInner: { value: 0.3 }, uOuter: { value: 1.3 } },
    ring: { uR: { value: 0.32 }, uHover: { value: 0 }, uOpacity: { value: 0 }, uTime: { value: 0 } },
  };
  /** 0 = origin glow only, 1 = full black hole */
  formed = 0;

  constructor() {
    const add = { transparent: true, depthWrite: false, blending: THREE.AdditiveBlending } as const;
    this.glow = new THREE.Mesh(new THREE.PlaneGeometry(1.1, 1.1), new THREE.ShaderMaterial({ uniforms: this.u.glow, vertexShader: billboardVert, fragmentShader: glowFrag, ...add }));
    this.horizon = new THREE.Mesh(new THREE.SphereGeometry(0.22, 48, 24), new THREE.MeshBasicMaterial({ color: 0x000000 }));
    this.disk = new THREE.Mesh(new THREE.RingGeometry(0.3, 1.3, 160, 8), new THREE.ShaderMaterial({ uniforms: this.u.disk, vertexShader: diskVert, fragmentShader: diskFrag, side: THREE.DoubleSide, ...add }));
    this.disk.rotation.x = -Math.PI / 2 + 0.12;
    this.ring = new THREE.Mesh(new THREE.PlaneGeometry(1.5, 1.5), new THREE.ShaderMaterial({ uniforms: this.u.ring, vertexShader: billboardVert, fragmentShader: ringFrag, ...add }));
    this.horizon.renderOrder = 2; this.disk.renderOrder = 3; this.ring.renderOrder = 4; this.glow.renderOrder = 5;
    this.group.add(this.horizon, this.disk, this.ring, this.glow);
    this.setFormed(0);
  }

  setFormed(f: number) {
    this.formed = f;
    const s = THREE.MathUtils.smoothstep(f, 0, 1);
    this.horizon.scale.setScalar(Math.max(0.001, s));
    this.horizon.visible = s > 0.01;
    this.disk.scale.setScalar(0.3 + 0.7 * s);
    this.u.disk.uOpacity.value = s;
    this.u.ring.uOpacity.value = s;
  }

  update(t: number, camera: THREE.Camera, hover: number) {
    this.u.disk.uTime.value = t;
    this.u.ring.uTime.value = t;
    this.u.disk.uHover.value = hover;
    this.u.ring.uHover.value = hover;
    this.glow.quaternion.copy(camera.quaternion);
    this.ring.quaternion.copy(camera.quaternion);
  }
}
