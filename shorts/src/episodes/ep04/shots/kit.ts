// ep04 set kit: warm dorm palette, pixel students, glowing memory-block towers, the phone.
import * as THREE from "three";
import { clamp, easeOut, lerp, rng, smoother, v3 } from "../../../engine/util";
export { box, mat, glow, canvasTex } from "../../ep03/shots/kit";
export type { S, Check, Essential } from "../../ep03/shots/kit";
import { box, mat, glow } from "../../ep03/shots/kit";

export const C = {
  night: 0x1b1d2e, wall: 0x2c2f4a, wall2: 0x353857, floor: 0x3b3346, wood: 0x8a5a3c, wood2: 0x6e4630,
  ivory: 0xe9e4d6, paper: 0xf4efe2, ink: 0x15131c, cyan: 0x63e6ff, teal: 0x2fd3c8, amber: 0xffb347, red: 0xff5a5a,
  violet: 0x8f7fd6, green: 0x6dd36a, skin1: 0xe8b98f, skin2: 0xb57a52, skin3: 0x7a4a2e, phone: 0x22242c, screen: 0x14182a,
  chatGrey: 0x3a3f55, chatBlue: 0x3d7dff, moon: 0xfff1c4, sky: 0x232a55, dawn: 0xf2a86b,
};
export const HEX = { cyan: "#63e6ff", amber: "#ffb347", red: "#ff6b6b", green: "#7be07a", violet: "#a99cf0", ivory: "#e9e4d6", blue: "#6fa0ff" };

/** Soft warm room lighting with a lamp-coloured key. */
export function lights(scene: THREE.Scene, key = 0xffe2b8, k = 2.0, size = 20) {
  scene.add(new THREE.HemisphereLight(0xc9d2ff, 0x221c2a, 0.85));
  const d = new THREE.DirectionalLight(key, k); d.position.set(5, 10, 9); d.castShadow = true;
  d.shadow.mapSize.set(1024, 1024); const sc = d.shadow.camera as THREE.OrthographicCamera;
  sc.left = -size / 2; sc.right = size / 2; sc.top = size / 2; sc.bottom = -size / 2; sc.far = 50; scene.add(d);
  const rim = new THREE.DirectionalLight(0x8fb6ff, 0.7); rim.position.set(-7, 6, -8); scene.add(rim);
  return d;
}

export interface Student { g: THREE.Group; head: THREE.Group; eyes: THREE.Mesh[]; eyeMat: THREE.MeshStandardMaterial; armL: THREE.Group; armR: THREE.Group; torso: THREE.Mesh }
/** A chunky pixel student, seated (hips at y=0, facing +z). */
export function student(shirt: number, hair: number, skin: number, opts: { cap?: boolean; long?: boolean } = {}): Student {
  const g = new THREE.Group();
  const torso = box(0.78, 0.82, 0.46, mat(shirt), 0, 0.45, 0, g);
  box(0.8, 0.28, 0.9, mat(0x3a4664), 0, 0.05, 0.26, g);           // thighs (seated)
  const head = new THREE.Group(); head.position.set(0, 0.88, 0); g.add(head);
  const sk = mat(skin);
  box(0.62, 0.62, 0.58, sk, 0, 0.33, 0, head);
  box(0.66, 0.2, 0.62, mat(hair), 0, 0.68, -0.02, head);               // hair top
  box(0.66, 0.42, 0.14, mat(hair), 0, 0.46, -0.27, head);              // back hair
  if (opts.long) { box(0.14, 0.5, 0.5, mat(hair), -0.36, 0.3, -0.04, head); box(0.14, 0.5, 0.5, mat(hair), 0.36, 0.3, -0.04, head); }
  if (opts.cap) { box(0.7, 0.16, 0.66, mat(0xd8473f), 0, 0.72, 0, head); box(0.5, 0.06, 0.3, mat(0xd8473f), 0, 0.66, 0.42, head); }
  const eyeMat = mat(C.ink, { emissive: new THREE.Color(0x000000) });
  const eyes = [box(0.1, 0.12, 0.04, eyeMat, -0.14, 0.38, 0.3, head), box(0.1, 0.12, 0.04, eyeMat, 0.14, 0.38, 0.3, head)];
  const arm = (sx: number) => { const a = new THREE.Group(); a.position.set(sx * 0.5, 0.8, 0); g.add(a);
    box(0.22, 0.62, 0.24, mat(shirt), 0, -0.27, 0, a); box(0.2, 0.16, 0.22, sk, 0, -0.64, 0, a); return a; };
  return { g, head, eyes, eyeMat, armL: arm(-1), armR: arm(1), torso };
}

/** A desk (top surface at y = h) with four legs. */
export function desk(w = 3.4, d = 1.6, h = 1.0, parent?: THREE.Object3D) {
  const g = new THREE.Group(); parent?.add(g);
  box(w, 0.12, d, mat(C.wood), 0, h - 0.06, 0, g);
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) box(0.12, h - 0.12, 0.12, mat(C.wood2), sx * (w / 2 - 0.12), (h - 0.12) / 2, sz * (d / 2 - 0.12), g);
  return g;
}

/** Memory blocks stacked 2x2 per layer. Each block: appear time (flies in from `src`), optional fall. */
export class Tower {
  mesh: THREE.InstancedMesh; n: number; s: number; base: THREE.Vector3;
  appear: Float32Array; fall: Float32Array; land: THREE.Vector3[]; col: THREE.Color[]; src: THREE.Vector3;
  ghost: Float32Array; // time a block turns hollow-red ("to redo")
  bonk = -1; bonkAt = 1e9; head: THREE.Vector3 | null = null;
  pull = -1; pullT0 = 1e9; pullT1 = 1e9; pullDir = new THREE.Vector3();
  private m = new THREE.Matrix4(); private q = new THREE.Quaternion(); private e = new THREE.Euler();
  constructor(n: number, base: THREE.Vector3, src: THREE.Vector3, s = 0.34, palette = [C.cyan, C.teal, C.amber]) {
    this.n = n; this.s = s; this.base = base; this.src = src;
    this.mesh = new THREE.InstancedMesh(new THREE.BoxGeometry(s, s, s), new THREE.MeshBasicMaterial({ color: 0xffffff }), n);
    this.mesh.frustumCulled = false; this.mesh.castShadow = true;
    this.appear = new Float32Array(n).fill(-1e9); this.fall = new Float32Array(n).fill(1e9); this.ghost = new Float32Array(n).fill(1e9);
    this.land = Array.from({ length: n }, () => base.clone());
    const r = rng(n * 7 + 3); this.col = Array.from({ length: n }, () => new THREE.Color(palette[Math.floor(r() * palette.length)]).multiplyScalar(0.95));
  }
  slot(i: number) { const L = Math.floor(i / 4), k = i % 4; const h = this.s / 2 + 0.012;
    return v3(this.base.x + (k % 2 ? h : -h), this.base.y + this.s / 2 + L * (this.s + 0.005), this.base.z + (k < 2 ? h : -h)); }
  /** Build-up schedule: n blocks between t0 and t1. */
  build(t0: number, t1: number, ease = (x: number) => x) { for (let i = 0; i < this.n; i++) this.appear[i] = t0 + ease(i / Math.max(1, this.n - 1)) * (t1 - t0); }
  /** Top layers go first; land(i) gives rest positions. */
  crumble(t: number, land: (i: number) => THREE.Vector3, spread = 0.5) {
    const layers = Math.ceil(this.n / 4);
    for (let i = 0; i < this.n; i++) { const L = Math.floor(i / 4); this.fall[i] = t + (layers - 1 - L) / layers * spread + (i % 4) * 0.02; this.land[i] = land(i); }
  }
  height(lt: number) { let c = 0; for (let i = 0; i < this.n; i++) if (lt >= this.appear[i] + 0.35 && lt < this.fall[i]) c++; return Math.ceil(c / 4) * (this.s + 0.005); }
  pos(i: number, lt: number, wob = 0) {
    const home = this.slot(i);
    if (i === this.pull) home.addScaledVector(this.pullDir, smoother(clamp((lt - this.pullT0) / (this.pullT1 - this.pullT0))));
    if (lt < this.appear[i]) return null;
    const u = clamp((lt - this.appear[i]) / 0.35);
    let p = home.clone();
    if (u < 1) { p = this.src.clone().lerp(home, easeOut(u)); p.y += Math.sin(u * Math.PI) * 0.9; }
    // pre-crumble wobble grows with height
    if (wob > 0) { const L = Math.floor(i / 4); p.x += Math.sin(lt * 9 + L * 0.5) * wob * L * 0.02; }
    if (lt >= this.fall[i]) {
      const dt = lt - this.fall[i]; const end = this.land[i];
      if (i === this.bonk && this.head) {             // bonk: drop onto the head, bounce off to the landing slot
        const T1 = 0.32, T2 = 0.5;
        if (dt < T1) { const a = smoother(dt / T1); p = home.clone().lerp(this.head, a); p.y = lerp(home.y, this.head.y, a * a); }
        else { const a = clamp((dt - T1) / T2); p = this.head.clone().lerp(end, a); p.y = lerp(this.head.y, end.y, a * a) + Math.sin(a * Math.PI) * 0.7; }
        return p;
      }
      const T = 0.45 + Math.sqrt(Math.max(0, home.y - end.y)) * 0.18; const a = clamp(dt / T);
      p = home.clone().lerp(end, a); p.y = lerp(home.y, end.y, a * a) + Math.sin(a * Math.PI) * 0.35 * (1 - a);
    }
    return p;
  }
  bonkTime() { return this.fall[this.bonk] + 0.32; }
  update(lt: number, wob = 0) {
    const r = rng(11); const c = new THREE.Color();
    for (let i = 0; i < this.n; i++) {
      const p = this.pos(i, lt, wob); const rr = r(), r2 = r();
      if (!p) { this.m.makeScale(0, 0, 0); this.mesh.setMatrixAt(i, this.m); continue; }
      const fallen = lt >= this.fall[i]; const a = fallen ? clamp((lt - this.fall[i]) / 0.7) : 0;
      this.e.set(a * (rr - 0.5) * 2.4, a * (r2 - 0.5) * 3, a * (rr - 0.5) * 1.5); this.q.setFromEuler(this.e);
      const g = clamp((lt - this.ghost[i]) / 0.25);
      const sc = 1 - 0.35 * g;
      this.m.compose(p, this.q, v3(sc, sc, sc)); this.mesh.setMatrixAt(i, this.m);
      c.copy(this.col[i]).multiplyScalar(fallen ? lerp(1, 0.45, a) : 1).lerp(new THREE.Color(C.red).multiplyScalar(0.9), g);
      this.mesh.setColorAt(i, c);
    }
    this.mesh.instanceMatrix.needsUpdate = true; if (this.mesh.instanceColor) this.mesh.instanceColor.needsUpdate = true;
  }
}

/** Rubble landing slots in a loose grid on a surface (no two share a cell). */
export function rubble(n: number, center: THREE.Vector3, w: number, d: number, s = 0.34, seed = 5) {
  const r = rng(seed); const cols = Math.max(1, Math.floor(w / (s * 1.15))), rows = Math.max(1, Math.floor(d / (s * 1.15)));
  const cells: THREE.Vector3[] = [];
  for (let j = 0; j < rows; j++) for (let i = 0; i < cols; i++) cells.push(v3(center.x - w / 2 + (i + 0.5) * w / cols, center.y + s / 2, center.z - d / 2 + (j + 0.5) * d / rows));
  for (let i = cells.length - 1; i > 0; i--) { const k = Math.floor(r() * (i + 1)); [cells[i], cells[k]] = [cells[k], cells[i]]; }
  // overflow stacks a second layer
  return (i: number) => { const c = cells[i % cells.length].clone(); c.y += Math.floor(i / cells.length) * s; return c; };
}

export interface Phone { g: THREE.Group; screen: THREE.Mesh; bubbles: THREE.Mesh[]; main: THREE.Mesh; thumbs: THREE.Group[]; header: THREE.Mesh; plane: THREE.Group; send: THREE.Mesh }
/** A big phone facing +z with a group chat: grey friend bubbles, one big blue bubble, thumbs-up reactions. */
export function phone(): Phone {
  const g = new THREE.Group();
  box(3.3, 6.4, 0.32, mat(C.phone, { roughness: 0.5 }), 0, 0, 0, g);
  const screen = box(3.0, 6.0, 0.02, glow(C.screen, 1.0), 0, 0, 0.17, g);
  const header = box(3.0, 0.7, 0.03, glow(0x262c48, 1.1), 0, 2.65, 0.18, g);
  box(0.42, 0.42, 0.03, glow(C.amber, 1.2), -1.1, 2.65, 0.2, g);  // group avatar
  const bubbles: THREE.Mesh[] = [];
  const bub = (w: number, h: number, x: number, y: number, c: number) => { const b = box(w, h, 0.04, glow(c, 1.15), x, y, 0.2, g); bubbles.push(b); return b; };
  bub(1.7, 0.5, -0.55, 1.75, C.chatGrey); bub(1.2, 0.5, -0.8, 1.1, C.chatGrey); bub(1.9, 0.5, -0.45, 0.45, C.chatGrey);
  // lines of "text" on grey bubbles (unreadable squiggles)
  for (const [w, x, y] of [[1.2, -0.65, 1.75], [0.8, -0.85, 1.1], [1.4, -0.5, 0.45]] as [number, number, number][]) box(w, 0.1, 0.02, glow(0x8a90a8, 1.0), x, y, 0.23, g);
  const main = box(2.5, 0.9, 0.05, glow(C.chatBlue, 1.0), 0.15, -0.3, 0.21, g);
  const thumbs: THREE.Group[] = [];
  for (let i = 0; i < 3; i++) {
    const t = new THREE.Group(); t.position.set(-0.6 + i * 0.62, -1.08, 0.3); g.add(t);
    box(0.5, 0.42, 0.06, glow(0x2a3150, 1.2), 0, 0, -0.02, t);           // reaction pill
    box(0.2, 0.18, 0.08, glow(C.amber, 1.3), 0, -0.04, 0.03, t);          // fist
    box(0.08, 0.16, 0.08, glow(C.amber, 1.3), -0.04, 0.12, 0.03, t);      // thumb
    thumbs.push(t);
  }
  const send = box(2.6, 0.5, 0.03, glow(0x262c48, 1.1), 0, -2.6, 0.18, g);
  // paper plane (share)
  const plane = new THREE.Group(); g.add(plane);
  const pm = glow(0xffffff, 1.3);
  const geo = new THREE.BufferGeometry().setFromPoints([v3(0.45, 0, 0), v3(-0.35, 0.28, 0), v3(-0.15, 0, 0.02), v3(0.45, 0, 0), v3(-0.15, 0, 0.02), v3(-0.35, -0.28, 0)]);
  geo.computeVertexNormals(); const pl = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ color: 0xffffff, side: THREE.DoubleSide })); plane.add(pl); void pm;
  return { g, screen, bubbles, main, thumbs, header, plane, send };
}

/** Pop-in scale with a little overshoot (0 before t0, 1 after t0+d). */
export const pop = (lt: number, t0: number, d = 0.28) => { const u = clamp((lt - t0) / d); if (u <= 0) return 0; const c1 = 1.70158, c3 = c1 + 1, x = u - 1; return 1 + c3 * x * x * x + c1 * x * x; };
