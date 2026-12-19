// Shared set pieces for ep02: lab bench, culture wells, the four muscle robots, materials and pixel tags.
// Scale: 1 world unit = 1 cm. The ETH actuators are ~1.5 cm long, muscle on a soft hydrogel scaffold.
import * as THREE from "three";
import { pixelTex, TEX } from "../../../engine/textures";
import { Motes, paperLayer, stdMat } from "../../../engine/kit";
import { clamp, rng, v3 } from "../../../engine/util";

const hex = (h: number): [number, number, number] => [(h >> 16) & 255, (h >> 8) & 255, h & 255];

/** Skeletal-muscle texture: striations run across the fibre (along y), fibres along x. */
export const muscleTex = () => pixelTex(32, (x, y, r) => {
  if (x % 4 === 0) return hex(0x9e2f45);
  if (y % 7 === 0) return hex(0xb83c55);
  if (r() < 0.06) return hex(0xf29aa6);
  return hex([0xd8566e, 0xe06a7c, 0xcf4c66][Math.floor(r() * 3) % 3]);
}, 21);

export function muscleMat() {
  return new THREE.MeshStandardMaterial({ map: muscleTex(), roughness: 0.6, flatShading: true, emissive: 0xff3b5c, emissiveIntensity: 0 });
}
export function gelMat(opacity = 0.62) {
  return new THREE.MeshStandardMaterial({ color: 0xbfeef2, roughness: 0.15, metalness: 0, flatShading: true, transparent: true, opacity, emissive: 0x2f8a99, emissiveIntensity: 0.25 });
}

/** Stimulation: one electrical pulse per second; returns contraction 0..1 (fast twitch, slower relax). */
export const PULSE_HZ = 1.0;
export function twitch(t: number, phase = 0) {
  const u = ((t * PULSE_HZ - phase) % 1 + 1) % 1;
  const ss = (x: number) => { x = clamp(x); return x * x * (3 - 2 * x); };
  return u < 0.3 ? ss(u / 0.3) : 1 - ss((u - 0.3) / 0.6);
}
export const pulseIndex = (t: number, phase = 0) => Math.floor(t * PULSE_HZ - phase);

/** A strip of N box segments bending with curvature k (1/cm); centre at origin, length along x, bends in xy. */
export class BendStrip {
  mesh: THREE.InstancedMesh; n: number; len: number; m = new THREE.Matrix4(); q = new THREE.Quaternion();
  constructor(n: number, len: number, thick: number, width: number, mat: THREE.Material) {
    this.n = n; this.len = len;
    this.mesh = new THREE.InstancedMesh(new THREE.BoxGeometry(len / n * 1.08, thick, width), mat, n);
    this.mesh.castShadow = true; this.mesh.frustumCulled = false;
  }
  /** position/angle at arc length s (from centre) for curvature k, offset along the bend normal */
  at(s: number, k: number, off = 0) {
    const th = k * s;
    const p = Math.abs(k) < 1e-4 ? v3(s, 0.5 * k * s * s, 0) : v3(Math.sin(th) / k, (1 - Math.cos(th)) / k, 0);
    const nrm = v3(-Math.sin(th), Math.cos(th), 0);
    return { p: p.add(nrm.multiplyScalar(off)), th };
  }
  clamped = false;
  set(k: number, off = 0, shrink = 1) {
    for (let i = 0; i < this.n; i++) {
      const s = this.clamped ? ((i + 0.5) / this.n) * this.len * shrink : ((i + 0.5) / this.n - 0.5) * this.len * shrink;
      const { p, th } = this.at(s, k, off);
      this.q.setFromAxisAngle(v3(0, 0, 1), th);
      this.m.compose(p, this.q, v3(shrink, 1, 1)); this.mesh.setMatrixAt(i, this.m);
    }
    this.mesh.instanceMatrix.needsUpdate = true;
  }
}

/** Pixel paper tag (canvas text). worldPerPx = world size of one low-res screen pixel at the viewing distance. */
export function tag(text: string, worldPerPx: number, style: "paper" | "warn" | "dark" = "paper", fontPx = 13) {
  fontPx = Math.max(16, fontPx);
  const c = document.createElement("canvas"); const g = c.getContext("2d")!;
  g.font = `700 ${fontPx}px PixelifySans`; const w = Math.ceil(g.measureText(text).width) + 10;
  c.width = w; c.height = fontPx + 8;
  const [bg, fg] = style === "warn" ? ["#ffd84a", "#2b1838"] : style === "dark" ? ["#231a4e", "#f4e8cf"] : ["#f4e8cf", "#3b2547"];
  g.fillStyle = bg; g.fillRect(1, 1, w - 2, c.height - 2);
  g.fillStyle = fg; g.fillRect(0, c.height - 2, w, 2);
  if (style === "warn") { g.fillRect(0, 0, w, 1); g.fillRect(0, 0, 1, c.height); g.fillRect(w - 1, 0, 1, c.height); }
  g.font = `700 ${fontPx}px PixelifySans`; g.textBaseline = "middle"; g.fillStyle = fg; g.fillText(text, 5, c.height / 2 + 0.5);
  const img = g.getImageData(0, 0, c.width, c.height);
  for (let i = 3; i < img.data.length; i += 4) img.data[i] = img.data[i] > 100 ? 255 : 0;
  g.putImageData(img, 0, 0);
  const t = new THREE.CanvasTexture(c); t.magFilter = t.minFilter = THREE.NearestFilter; t.colorSpace = THREE.SRGBColorSpace;
  const m = new THREE.Mesh(new THREE.PlaneGeometry(c.width * worldPerPx, c.height * worldPerPx), new THREE.MeshBasicMaterial({ map: t, transparent: true, alphaTest: 0.5, fog: false }));
  m.renderOrder = 5; m.userData.px = worldPerPx; return m;
}
export const pxAt = (dist: number, fov = 40) => (2 * dist * Math.tan((fov * Math.PI) / 360)) / 640;
/** pop a tag in at t0 (scale bounce), keep it facing the camera */
export function popTag(m: THREE.Mesh, cam: THREE.Camera, lt: number, t0: number, t1 = 1e9) {
  const k = clamp((lt - t0) / 0.22) * (1 - clamp((lt - t1) / 0.2));
  m.visible = k > 0;
  if (!m.visible) return;
  const pc = cam as THREE.PerspectiveCamera;
  if (!m.userData.base) m.userData.base = m.position.clone();
  // keep labels out of the caption band (captions sit at ~66% up the frame, see Ep02.tsx)
  const p = (m.userData.base as THREE.Vector3).clone(); const ndc = p.clone().project(pc);
  if (ndc.y > 0.45 && ndc.y < 0.84 && ndc.z < 1) { ndc.y = ndc.y < 0.645 ? 0.42 : 0.88; p.copy(ndc.unproject(pc)); }
  m.position.copy(p);
  // one texel = one screen pixel at the tag's actual distance, so the pixel font stays crisp
  const d = pc.position.distanceTo(p); const crisp = pxAt(d, pc.fov) / (m.userData.px || pxAt(d, pc.fov));
  const pop = k < 1 ? 0.6 + 0.4 * k + Math.sin(k * Math.PI) * 0.15 : 1;
  m.scale.setScalar(Math.max(0.001, crisp * (k < 1 ? Math.round(pop * 4) / 4 : 1)));
  m.quaternion.copy(cam.quaternion);
}

/** Night lab: paper backdrop (shelves, flasks), bench top, warm lamp, cool window light. */
export function labBench(scene: THREE.Scene, width = 40, back = 0) {
  scene.background = new THREE.Color(0x120c2a);
  scene.fog = new THREE.FogExp2(0x120c2a, 0.035);
  const paper = TEX.paper(); paper.repeat.set(width / 4, 2);
  const top = new THREE.Mesh(new THREE.BoxGeometry(width, 0.6, 14 + back * 2), new THREE.MeshStandardMaterial({ map: paper, color: 0xaeb6d8, roughness: 1, flatShading: true }));
  top.position.set(0, -0.3, 0); top.receiveShadow = true; scene.add(top);
  const edge = new THREE.Mesh(new THREE.BoxGeometry(width, 0.12, 0.2), stdMat(0x8a7fb0)); edge.position.set(0, -0.05, 7); scene.add(edge);
  // backdrop: paper-cut shelves with flasks and bottles
  const r = rng(77);
  [0x231a4e, 0x2d2262].forEach((col, i) => {
    const wall = paperLayer(width * 1.4, 7, col, 300 + i * 9, 5 + i, 0.3); wall.position.set(0, 2.5 + i * 0.6, -9 - i * 2.5 - back); scene.add(wall);
  });
  for (let i = 0; i < 16; i++) {
    const x = -width / 2 + 2 + i * (width / 16) + (r() - 0.5);
    const h = 0.8 + r() * 1.6; const kind = r();
    const s = new THREE.Shape();
    if (kind < 0.5) { // conical flask
      s.moveTo(-0.6, 0); s.lineTo(0.6, 0); s.lineTo(0.15, h * 0.7); s.lineTo(0.15, h); s.lineTo(-0.15, h); s.lineTo(-0.15, h * 0.7); s.lineTo(-0.6, 0);
    } else { s.moveTo(-0.35, 0); s.lineTo(0.35, 0); s.lineTo(0.35, h); s.lineTo(0.15, h * 1.15); s.lineTo(-0.15, h * 1.15); s.lineTo(-0.35, h); s.lineTo(-0.35, 0); }
    const m = new THREE.Mesh(new THREE.ExtrudeGeometry(s, { depth: 0.04, bevelEnabled: false }), stdMat([0x3b2f78, 0x46388a, 0x2f2666][i % 3]));
    m.position.set(x, 1.2 + (i % 2) * 0.2, -6.5 - (i % 3) * 0.4 - back); scene.add(m);
    if (r() < 0.5) { const liq = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.25, 0.05), new THREE.MeshBasicMaterial({ color: new THREE.Color([0x7fd8ff, 0xff9db0, 0x9dffb8][i % 3]).multiplyScalar(0.8) })); liq.position.set(x, 1.35 + (i % 2) * 0.2, -6.4 - (i % 3) * 0.4 - back); scene.add(liq); }
  }
  const shelf = new THREE.Mesh(new THREE.BoxGeometry(width, 0.15, 1.2), stdMat(0x2a2160)); shelf.position.set(0, 1.12, -6.8 - back); scene.add(shelf);
  scene.add(new THREE.HemisphereLight(0xb8a8ff, 0x1a1030, 0.75));
  const key = new THREE.DirectionalLight(0xffe2b8, 2.0); key.position.set(-4, 9, 6); key.castShadow = true;
  key.shadow.mapSize.set(1024, 1024); Object.assign(key.shadow.camera, { left: -12, right: 12, top: 12, bottom: -12, far: 40 }); scene.add(key);
  const rim = new THREE.DirectionalLight(0x8fd0ff, 1.0); rim.position.set(5, 3, -6); scene.add(rim);
  return new Motes(scene, 160, new THREE.Box3(v3(-width / 2, 0, -6 - back), v3(width / 2, 6, 6)), 0xffe0a0, 0.04, 1.2, 41);
}

/** A culture well: glass dish, pink (phenol-red) medium, two stimulation electrodes. */
export function well(scene: THREE.Scene, x: number, z: number, R = 1.35) {
  const g = new THREE.Group(); g.position.set(x, 0, z); scene.add(g);
  const glass = new THREE.Mesh(new THREE.CylinderGeometry(R, R, 0.42, 28, 1, true), new THREE.MeshStandardMaterial({ color: 0xdff4ff, transparent: true, opacity: 0.28, roughness: 0.05, side: THREE.DoubleSide, flatShading: true, depthWrite: false }));
  glass.position.y = 0.21; g.add(glass);
  const rimM = new THREE.Mesh(new THREE.TorusGeometry(R, 0.03, 4, 28), new THREE.MeshBasicMaterial({ color: 0xeaf8ff })); rimM.rotation.x = Math.PI / 2; rimM.position.y = 0.42; g.add(rimM);
  const base = new THREE.Mesh(new THREE.CylinderGeometry(R, R, 0.04, 28), new THREE.MeshStandardMaterial({ color: 0xcfe9f5, transparent: true, opacity: 0.5, flatShading: true })); base.position.y = 0.02; base.receiveShadow = true; g.add(base);
  const medium = new THREE.Mesh(new THREE.CylinderGeometry(R * 0.98, R * 0.98, 0.3, 28), new THREE.MeshStandardMaterial({ color: 0xf59a8a, transparent: true, opacity: 0.22, roughness: 0.1, flatShading: true, depthWrite: false, emissive: 0x80304a, emissiveIntensity: 0.3 }));
  medium.position.y = 0.19; g.add(medium);
  const elMat = new THREE.MeshStandardMaterial({ color: 0x3a3a48, metalness: 0.6, roughness: 0.4, flatShading: true });
  const sparks: THREE.Mesh[] = [];
  [-1, 1].forEach((sd) => {
    const e = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.6, R * 1.2), elMat); e.position.set(sd * R * 0.8, 0.3, 0); g.add(e);
    const tip = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.05, R * 1.2), new THREE.MeshBasicMaterial({ color: 0xffd27a })); tip.position.set(sd * R * 0.8, 0.04, 0); g.add(tip);
    const sp = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.1, R * 1.1), new THREE.MeshBasicMaterial({ color: new THREE.Color(0x9ef0ff).multiplyScalar(2.5), transparent: true, opacity: 0 })); sp.position.set(sd * R * 0.8, 0.12, 0); g.add(sp); sparks.push(sp);
  });
  return {
    g, medium,
    pulse(c: number) { sparks.forEach((s) => ((s.material as THREE.MeshBasicMaterial).opacity = c)); (medium.material as THREE.MeshStandardMaterial).emissiveIntensity = 0.3 + 0.5 * c; },
  };
}

export interface Robot { g: THREE.Group; update(t: number): void; muscle: THREE.MeshStandardMaterial }

/** Walker: a hydrogel arch on two feet, muscle band under the arch; each twitch arches it, feet ratchet forward. */
export function walker(speed = 0.62 /* cm/s, ETH walker 6.2 mm/s */, Rc = 0.5): Robot {
  const g = new THREE.Group(); const gm = gelMat(); const mm = muscleMat();
  const beam = new BendStrip(14, 1.5, 0.12, 0.45, gm); const band = new BendStrip(12, 1.3, 0.09, 0.32, mm);
  g.add(beam.mesh, band.mesh);
  const feet = [0, 1].map(() => { const f = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.42, 0.5), gm); f.castShadow = true; g.add(f); return f; });
  const outer = new THREE.Group(); outer.add(g);
  return {
    g: outer, muscle: mm,
    update(t) {
      const c = twitch(t); const k = -(0.55 + 1.1 * c);
      beam.set(k); band.set(k, -0.09, 0.9);
      const L = beam.at(-0.75, k), R = beam.at(0.75, k);
      [L, R].forEach((e, i) => { feet[i].position.copy(e.p).add(v3(0, -0.2, 0)); feet[i].rotation.z = e.th * 0.8; });
      const lift = -Math.min(L.p.y, R.p.y) + 0.41;
      // forward progress along a circle inside the well (ratchets a little on each twitch)
      const a = (t * speed + 0.03 * Math.sin(t * Math.PI * 2 * PULSE_HZ)) / Rc;
      g.position.set(Math.cos(a) * Rc, lift, Math.sin(a) * Rc); g.rotation.y = -a - Math.PI / 2 + Math.PI;
      mm.emissiveIntensity = 0.9 * c;
    },
  };
}
/** Swimmer: hydrogel body with a muscle-driven tail fin, gliding round the well. */
export function swimmer(R = 0.8): Robot {
  const g = new THREE.Group(); const gm = gelMat(); const mm = muscleMat();
  const body = new THREE.Mesh(new THREE.BoxGeometry(0.6, 0.14, 0.45), gm); body.castShadow = true; g.add(body);
  const tail = new BendStrip(10, 1.0, 0.06, 0.4, gm); const band = new BendStrip(8, 0.8, 0.05, 0.22, mm);
  const tailG = new THREE.Group(); tailG.add(tail.mesh, band.mesh); tailG.rotation.x = Math.PI / 2; tailG.position.x = -0.8; g.add(tailG);
  const inner = new THREE.Group(); inner.add(g);
  return {
    g: inner, muscle: mm,
    update(t) {
      const c = twitch(t); const k = Math.sin(t * Math.PI * PULSE_HZ) * (0.35 + 0.9 * c);
      tail.set(k); band.set(k, 0.05, 0.85);
      const a = t * 0.35 + 0.04 * Math.sin(t * Math.PI * 2 * PULSE_HZ); g.position.set(Math.cos(a) * R, 0.2, Math.sin(a) * R); g.rotation.y = -a - Math.PI / 2;
      mm.emissiveIntensity = 0.9 * c;
    },
  };
}
/** Jumper: a bowed hydrogel spring; each twitch flattens it and it hops ~5 mm (0.5 units). */
export function jumper(): Robot {
  const g = new THREE.Group(); const gm = gelMat(); const mm = muscleMat();
  const bow = new BendStrip(14, 1.5, 0.12, 0.5, gm); const band = new BendStrip(12, 1.2, 0.09, 0.34, mm);
  const inner = new THREE.Group(); inner.add(bow.mesh, band.mesh); g.add(inner);
  return {
    g, muscle: mm,
    update(t) {
      const c = twitch(t); const u = ((t * PULSE_HZ) % 1 + 1) % 1;
      const k = 1.3 - 1.0 * c; bow.set(k); band.set(k, -0.09, 0.85);
      const hop = Math.sin(clamp((u - 0.18) / 0.55) * Math.PI) * 0.5;  // ~5 mm hop, eased
      const ends = bow.at(0.75, k).p.y; inner.position.y = 0.08 - 0 * ends + hop; inner.rotation.z = hop * 0.25;
      mm.emissiveIntensity = 0.9 * c;
    },
  };
}
/** Gripper: two hydrogel fingers curl around a bead when the muscle contracts. */
export function gripper(): Robot & { bead: THREE.Mesh } {
  const g = new THREE.Group(); const gm = gelMat(); const mm = muscleMat();
  const fingers = [-1, 1].map((sd) => {
    const f = new BendStrip(10, 1.0, 0.1, 0.4, gm); const b = new BendStrip(8, 0.85, 0.07, 0.26, mm);
    const fg = new THREE.Group(); fg.add(f.mesh, b.mesh); fg.position.set(sd * 0.32, 0.9, 0); fg.rotation.z = sd > 0 ? -Math.PI / 2 : Math.PI / 2; fg.scale.y = sd; g.add(fg);
    return { f, b, sd };
  });
  const palm = new THREE.Mesh(new THREE.BoxGeometry(0.9, 0.16, 0.45), gm); palm.position.y = 1.42; palm.castShadow = true; g.add(palm);
  const bead = new THREE.Mesh(new THREE.IcosahedronGeometry(0.2, 1), new THREE.MeshStandardMaterial({ color: 0x9dffb8, flatShading: true, emissive: 0x2a7a4a, emissiveIntensity: 0.4 }));
  bead.castShadow = true; g.add(bead);
  return {
    g, muscle: mm, bead,
    update(t) {
      // hold a grip: contract on pulses, stay partly closed between them
      const c = 0.55 * clamp(t / 1.5) + 0.45 * twitch(t);
      fingers.forEach(({ f, b }) => { const k = 0.2 + 2.2 * c; f.set(k); b.set(k, 0.08, 0.85); });
      const lift = clamp((c - 0.6) / 0.4) * 0.25;
      bead.position.set(0, 0.25 + lift, 0); g.position.y = 0.05 + lift; mm.emissiveIntensity = 0.9 * twitch(t);
    },
  };
}
