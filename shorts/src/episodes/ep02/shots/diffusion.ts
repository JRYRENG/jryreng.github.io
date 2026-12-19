// Scaling up: a slab of muscle cells grows; oxygen/nutrients only reach a thin rim (~0.1-0.2 mm) so the
// core greys out; then a branching vessel network grows through it and the core comes back to life.
import * as THREE from "three";
import { Shot } from "../../../engine/pixel";
import { Motes } from "../../../engine/kit";
import { CamPose, applyCam, clamp, path, rng, smooth, v3 } from "../../../engine/util";
import { popTag, pxAt, tag } from "./common";

export interface DiffusionBeats { bigger: number; oxygen: number; fraction: number; dying: number; larger: number; circulatory: number; dur: number }

export function diffusionShot(b: DiffusionBeats): Shot & { cam: (lt: number) => CamPose } {
  const scene = new THREE.Scene(); scene.background = new THREE.Color(0x120c2a); scene.fog = new THREE.FogExp2(0x120c2a, 0.03);
  const camera = new THREE.PerspectiveCamera(40, 9 / 16, 0.05, 80);
  scene.add(new THREE.HemisphereLight(0xffd8e8, 0x1a1030, 0.9));
  const key = new THREE.DirectionalLight(0xffe2c8, 1.6); key.position.set(-3, 6, 6); scene.add(key);
  const motes = new Motes(scene, 70, new THREE.Box3(v3(-5, -7, -3), v3(5, 7, 2)), 0xffe0a0, 0.04, 1.1, 31);

  // slab of cells in the xy plane (portrait): NX x NY cubes
  const NX = 22, NY = 38, S = 0.24;
  const cells = new THREE.InstancedMesh(new THREE.BoxGeometry(S * 0.9, S * 0.9, S * 0.9), new THREE.MeshStandardMaterial({ color: 0xffffff, flatShading: true, roughness: 0.7 }), NX * NY);
  scene.add(cells);
  const cx = (i: number) => (i - (NX - 1) / 2) * S, cy = (j: number) => (j - (NY - 1) / 2) * S;
  const edge = (i: number, j: number) => Math.min(i, j, NX - 1 - i, NY - 1 - j);       // cells from the surface
  const core = (i: number, j: number) => Math.hypot(cx(i) / (NX * S / 2), cy(j) / (NY * S / 2));  // 0 centre -> ~1 edge
  const RIM = 2.5;  // cells oxygen can reach by diffusion

  // vessel tree (deterministic L-system) growing down from the top
  type Seg = { a: THREE.Vector2; b: THREE.Vector2; d: number; w: number };
  const segs: Seg[] = []; const rr = rng(23);
  const grow = (p: THREE.Vector2, ang: number, len: number, w: number, d: number) => {
    if (d > 6 || len < 0.25) return;
    const q = p.clone().add(new THREE.Vector2(Math.cos(ang), Math.sin(ang)).multiplyScalar(len));
    q.x = clamp(q.x, -NX * S / 2 + 0.3, NX * S / 2 - 0.3); q.y = clamp(q.y, -NY * S / 2 + 0.3, NY * S / 2);
    segs.push({ a: p, b: q, d, w });
    const n = d < 2 ? 2 : (rr() < 0.75 ? 2 : 1);
    for (let k = 0; k < n; k++) grow(q, ang + (k === 0 ? -1 : 1) * (0.35 + rr() * 0.45), len * (0.72 + rr() * 0.12), w * 0.72, d + 1);
  };
  grow(new THREE.Vector2(0, NY * S / 2 + 0.4), -Math.PI / 2, 2.2, 0.16, 0);
  const vMat = new THREE.MeshStandardMaterial({ color: 0xe23a50, flatShading: true, emissive: 0xa01428, emissiveIntensity: 0.7 });
  const vessels = segs.map((s) => {
    const len = s.a.distanceTo(s.b);
    const m = new THREE.Mesh(new THREE.BoxGeometry(len, s.w, s.w), vMat);
    m.position.set((s.a.x + s.b.x) / 2, (s.a.y + s.b.y) / 2, S * 0.6); m.rotation.z = Math.atan2(s.b.y - s.a.y, s.b.x - s.a.x);
    scene.add(m); return { m, s, len };
  });
  const distToVessel = (x: number, y: number, upto: number) => {
    let d = 99; for (const s of segs) { if (s.d > upto) continue;
      const ab = s.b.clone().sub(s.a); const t = clamp(new THREE.Vector2(x, y).sub(s.a).dot(ab) / ab.lengthSq());
      d = Math.min(d, s.a.clone().add(ab.multiplyScalar(t)).distanceTo(new THREE.Vector2(x, y))); }
    return d;
  };
  const vd = Array.from({ length: NX * NY }, (_, k) => distToVessel(cx(k % NX), cy(Math.floor(k / NX)), 99));

  // oxygen particles: diffuse in from the slab edges, but only a few cells deep
  const NO = 160; const o2 = new THREE.InstancedMesh(new THREE.BoxGeometry(0.07, 0.07, 0.07), new THREE.MeshBasicMaterial({ color: new THREE.Color(0x8fd0ff).multiplyScalar(2) }), NO); scene.add(o2);
  const os = Array.from({ length: NO }, () => [rr(), rr(), rr()]);

  const px = pxAt(15.4);
  const tScale = tag("~0.1-0.2 mm reach", px, "dark"); tScale.position.set(-NX * S / 2 + 0.6, -NY * S / 2 - 0.45, 0.4); scene.add(tScale);
  const tO2 = tag("oxygen + nutrients", px); tO2.position.set(0, NY * S / 2 + 0.5, 0.4); scene.add(tO2);
  const tDie = tag("cells starve", px, "warn"); tDie.position.set(0, 0, 0.6); scene.add(tDie);
  const tVes = tag("blood vessels needed", px); tVes.position.set(0, NY * S / 2 + 0.5, 0.4); scene.add(tVes);
  const m4 = new THREE.Matrix4(); const col = new THREE.Color();
  const alive = new THREE.Color(0xe06a7c), dead = new THREE.Color(0x4d4358), rich = new THREE.Color(0xff9aa8);

  const cam = (lt: number): CamPose => ({
    pos: path([[-0.5, v3(0.6, 0.8, 4.2)], [b.bigger + 1.2, v3(0.4, 0.3, 15.4)], [b.circulatory, v3(0.2, 0.2, 15.8)], [b.dur + 0.5, v3(-0.6, 0.5, 14.8)]], lt),
    look: path([[-0.5, v3(0, 0, 0)], [b.dur + 0.5, v3(0, 0.1, 0)]], lt), fov: 40, roll: -0.02,
  });
  return {
    id: "diffusion", scene, camera, cam,
    update(lt) {
      applyCam(camera, cam(lt));
      const grow = smooth(clamp((lt - b.bigger + 0.2) / 1.4));        // slab grows from a small strip
      const starve = smooth(clamp((lt - b.dying + 0.3) / 1.0));
      const vesGrow = clamp((lt - b.circulatory + 0.6) / 1.8) * 7;      // depth of the tree that has grown
      const revive = (k: number) => clamp(vesGrow / 7 * 1.4 - vd[k] * 0.35);
      for (let j = 0; j < NY; j++) for (let i = 0; i < NX; i++) {
        const k = j * NX + i; const cr = core(i, j);
        const show = clamp((0.25 + grow * 1.2 - cr) * 6);
        const e = edge(i, j); const deep = e > RIM ? clamp((e - RIM) / 2) : 0;
        col.copy(alive).lerp(dead, deep * starve);
        const rv = revive(k); if (rv > 0) col.lerp(rich, rv);
        const s = show * (1 - 0.15 * deep * starve * (1 - rv));
        m4.makeScale(s + 1e-3, s + 1e-3, s + 1e-3).setPosition(cx(i), cy(j), 0); cells.setMatrixAt(k, m4); cells.setColorAt(k, col);
      }
      cells.instanceMatrix.needsUpdate = true; if (cells.instanceColor) cells.instanceColor.needsUpdate = true;
      vessels.forEach(({ m, s }) => { const g = clamp(vesGrow - s.d); m.visible = g > 0; m.scale.x = Math.max(0.001, g); });
      // oxygen: from the edges (only a short way in); once vessels exist, also out of the vessels
      const oOn = clamp((lt - b.oxygen + 0.3) / 0.5);
      os.forEach(([a, u0, w], n) => {
        const u = (lt * 0.5 + u0) % 1; let x: number, y: number;
        if (n % 3 === 0 && vesGrow > 1) { const sg = segs[Math.floor(a * segs.length)]; const p = sg.a.clone().lerp(sg.b, w); x = p.x + (a - 0.5) * u * 0.6; y = p.y + (w - 0.5) * u * 0.6; }
        else {
          const side = Math.floor(a * 4); const along = w; const depth = u * RIM * S * 1.2;
          x = side < 2 ? (side ? 1 : -1) * (NX * S / 2 - depth) : (along - 0.5) * NX * S;
          y = side < 2 ? (along - 0.5) * NY * S : (side === 2 ? 1 : -1) * (NY * S / 2 - depth);
        }
        const s = oOn * grow * (1 - u);
        m4.makeScale(s + 1e-3, s + 1e-3, s + 1e-3).setPosition(x, y, S * 0.7); o2.setMatrixAt(n, m4);
      });
      o2.instanceMatrix.needsUpdate = true;
      popTag(tO2, camera, lt, b.oxygen, b.circulatory - 0.6); popTag(tScale, camera, lt, b.fraction);
      popTag(tDie, camera, lt, b.dying, b.circulatory + 0.6); popTag(tVes, camera, lt, b.circulatory - 0.3);
      motes.update(lt, v3(0.03, 0.06, 0));
    },
  };
}
