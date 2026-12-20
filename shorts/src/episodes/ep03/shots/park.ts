// The one invented teaching scene reused through the episode: a figure walking beside a pond while a
// yellow ball rolls along a bench. makePark(false) = the "original" illustration; makePark(true) = a rough
// block "reconstruction" with the same broad layout but visibly different details (illustration only).
import * as THREE from "three";
import { clamp, rng, smooth, smoother } from "../../../engine/util";
import { C, Check, box, glow, mat } from "./kit";

// diorama layout (units ~ metres); the base top is y = 0
export const PARK = {
  w: 8, d: 5, baseH: 0.4,
  pond: { x0: -3.3, x1: -0.7, z0: -2.0, z1: 0.0 },
  bench: { x0: 0.7, x1: 3.1, z: -1.15, seatY: 0.48, seatD: 0.5 },
  walkZ: 1.05, walkX0: -3.2, walkX1: 3.3, walkSpeed: 0.85,
  ballR: 0.13,
};
const P = PARK;
/** Ball x along the seat: rolls in from the left end, decelerates, stops short of the right end. */
export function ballX(t: number) {
  const u = smoother(clamp(t / 4.6));
  return P.bench.x0 + P.ballR + 0.08 + u * (P.bench.x1 - P.bench.x0 - 2 * P.ballR - 0.3);
}
/** Figure x on the path (walks, then turns round at the end and comes back: always on the base). */
export function walkX(t: number) {
  const L = P.walkX1 - P.walkX0, s = ((t * P.walkSpeed) % (2 * L) + 2 * L) % (2 * L);
  return s < L ? P.walkX0 + s : P.walkX1 - (s - L);
}
const walkDir = (t: number) => { const L = P.walkX1 - P.walkX0, s = ((t * P.walkSpeed) % (2 * L) + 2 * L) % (2 * L); return s < L ? 1 : -1; };

export interface Park { g: THREE.Group; update(t: number, build?: number, scan?: number): void; checks: Check[]; ball: THREE.Object3D; person: THREE.Object3D; parts: Record<string, THREE.Object3D> }

export function makePark(rough: boolean, seed = 5): Park {
  const g = new THREE.Group(); const r = rng(seed);
  const parts: Record<string, THREE.Object3D> = {};
  // ---- static layout as coloured boxes: [w,h,d,x,y,z,color]
  type B = [number, number, number, number, number, number, number];
  const base: B[] = [[P.w, P.baseH, P.d, 0, -P.baseH / 2, 0, 0x5b4636]];
  const grass: B[] = [];
  for (let ix = 0; ix < 16; ix++) for (let iz = 0; iz < 10; iz++) {
    const x = -P.w / 2 + 0.25 + ix * 0.5, z = -P.d / 2 + 0.25 + iz * 0.5;
    if (x > P.pond.x0 && x < P.pond.x1 && z > P.pond.z0 && z < P.pond.z1) continue;
    const path = Math.abs(z - P.walkZ) < 0.5;
    grass.push([0.5, 0.06, 0.5, x, 0.03, z, path ? 0xc9b48a : [0x6dbf6a, 0x63b462, 0x78c873][(ix * 7 + iz * 3) % 3]]);
  }
  const pond: B[] = [[P.pond.x1 - P.pond.x0, 0.04, P.pond.z1 - P.pond.z0, (P.pond.x0 + P.pond.x1) / 2, 0.0, (P.pond.z0 + P.pond.z1) / 2, 0x3d8fd0]];
  const b = P.bench, seatTop = b.seatY;
  const bench: B[] = [
    [b.x1 - b.x0, 0.08, b.seatD, (b.x0 + b.x1) / 2, seatTop - 0.04, b.z, 0x9a6a3e],
    [b.x1 - b.x0, 0.42, 0.08, (b.x0 + b.x1) / 2, seatTop + 0.25, b.z - b.seatD / 2 + 0.04, 0x8a5c34],
    [0.1, seatTop - 0.08, 0.4, b.x0 + 0.15, (seatTop - 0.08) / 2, b.z, 0x4b4f58],
    [0.1, seatTop - 0.08, 0.4, b.x1 - 0.15, (seatTop - 0.08) / 2, b.z, 0x4b4f58],
  ];
  const tree: B[] = [[0.3, 1.3, 0.3, 3.35, 0.65, -1.95, 0x6b4a2e], [1.3, 1.0, 1.1, 3.35, 1.65, -1.95, 0x3f9a55], [0.9, 0.7, 0.8, 3.35, 2.35, -1.95, 0x4fae62]];
  const statics: Record<string, B[]> = { base, grass, pond, bench, tree };
  // rough version: same arrangement, coarser cells, shifted/miscoloured details
  const roughShift: Record<string, [number, number, number]> = { pond: [0.35, 0, 0.15], bench: [-0.25, 0, 0.1], tree: [-0.4, 0, 0] };
  const roughTint: Record<string, number> = { pond: 0x2fb5b0, bench: 0xb07a52, tree: 0x5c9e3c };
  const builders: { mesh: THREE.InstancedMesh; home: THREE.Vector3[]; from: THREE.Vector3[]; delay: number[] }[] = [];
  for (const [name, list] of Object.entries(statics)) {
    const grp = new THREE.Group(); g.add(grp); parts[name] = grp;
    if (!rough) { for (const [w, h, d, x, y, z, c] of list) box(w, h, d, mat(c), x, y, z, grp); continue; }
    // voxelise into coarse cubes
    const cell = name === "grass" ? 0.5 : 0.34; const pts: { p: THREE.Vector3; c: number; s: THREE.Vector3 }[] = [];
    const sh = roughShift[name] ?? [0, 0, 0];
    for (const [w, h, d, x, y, z, c] of list) {
      const nx = Math.max(1, Math.round(w / cell)), ny = Math.max(1, Math.round(h / cell)), nz = Math.max(1, Math.round(d / cell));
      for (let i = 0; i < nx; i++) for (let j = 0; j < ny; j++) for (let k = 0; k < nz; k++) {
        if (name !== "base" && name !== "grass" && r() < 0.08) continue; // dropouts
        pts.push({ p: new THREE.Vector3(x - w / 2 + (i + 0.5) * w / nx + sh[0], y - h / 2 + (j + 0.5) * h / ny + sh[1], z - d / 2 + (k + 0.5) * d / nz + sh[2]),
          c: roughTint[name] ?? c, s: new THREE.Vector3(w / nx, h / ny, d / nz) });
      }
    }
    const m = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1), mat(0xffffff), pts.length);
    m.castShadow = true; m.receiveShadow = true; m.frustumCulled = false; grp.add(m);
    const col = new THREE.Color(); const home: THREE.Vector3[] = [], from: THREE.Vector3[] = [], delay: number[] = [];
    pts.forEach((q, i) => {
      col.setHex(q.c).offsetHSL((r() - 0.5) * 0.06, (r() - 0.5) * 0.2, (r() - 0.5) * 0.12); m.setColorAt(i, col);
      home.push(q.p); from.push(q.p.clone().add(new THREE.Vector3((r() - 0.5) * 1.5, 2.5 + r() * 3, (r() - 0.5) * 1.5)));
      delay.push(name === "base" ? 0 : name === "grass" ? r() * 0.25 : 0.15 + r() * 0.45);
      m.setMatrixAt(i, new THREE.Matrix4().compose(q.p, new THREE.Quaternion(), q.s.clone().multiplyScalar(0.94)));
      (m.userData.sizes ??= []).push(q.s.clone().multiplyScalar(0.94));
    });
    builders.push({ mesh: m, home, from, delay });
  }
  // ---- figure
  const person = new THREE.Group(); g.add(person); parts.person = person;
  const skin = mat(0xf0c8a0), shirt = mat(rough ? 0xd06a5a : 0xe0573f), pants = mat(rough ? 0x4a5a7a : 0x3b4a6b);
  let legL: THREE.Mesh, legR: THREE.Mesh, armL: THREE.Mesh, armR: THREE.Mesh;
  if (!rough) {
    legL = box(0.12, 0.42, 0.14, pants, 0, 0, 0); legR = box(0.12, 0.42, 0.14, pants, 0, 0, 0);
    [legL, legR].forEach((m, i) => { m.geometry.translate(0, -0.21, 0); m.position.set(0, 0.42, i ? -0.08 : 0.08); person.add(m); });
    box(0.22, 0.4, 0.3, shirt, 0, 0.62, 0, person); box(0.2, 0.2, 0.2, skin, 0, 0.94, 0, person);
    armL = box(0.08, 0.36, 0.1, shirt, 0, 0, 0); armR = box(0.08, 0.36, 0.1, shirt, 0, 0, 0);
    [armL, armR].forEach((m, i) => { m.geometry.translate(0, -0.18, 0); m.position.set(0, 0.8, i ? -0.2 : 0.2); person.add(m); });
  } else {
    legL = box(0.3, 0.4, 0.3, pants, 0, 0.2, 0, person); legR = legL; armL = legL; armR = legL;
    box(0.34, 0.36, 0.34, shirt, 0, 0.58, 0, person); box(0.3, 0.26, 0.3, skin, 0.03, 0.9, 0, person);
  }
  // ---- ball
  const ball = rough ? box(0.24, 0.24, 0.24, mat(0xff8a2a), 0, 0, 0) : new THREE.Mesh(new THREE.IcosahedronGeometry(P.ballR, 1), mat(0xffd23a));
  ball.castShadow = true; g.add(ball); parts.ball = ball;
  const ballY = seatTop + (rough ? 0.12 : P.ballR);
  // scan plane (teal sweep across the rough scene)
  const scanM = new THREE.Mesh(new THREE.BoxGeometry(0.06, 3.2, P.d + 0.2), glow(C.teal, 2.2, { transparent: true, opacity: 0 }));
  g.add(scanM); parts.scan = scanM;

  const tmpM = new THREE.Matrix4(), q = new THREE.Quaternion();
  function update(t: number, build = 1, scan = -1) {
    // figure
    const x = walkX(t), dir = walkDir(t);
    person.position.set(x + (rough ? 0.25 : 0), 0.06, P.walkZ + (rough ? -0.2 : 0));
    person.rotation.y = dir > 0 ? 0 : Math.PI;
    if (!rough) {
      const sw = Math.sin(t * P.walkSpeed * 2 * Math.PI / 0.75) * 0.5;
      legL.rotation.z = sw; legR.rotation.z = -sw; armL.rotation.z = -sw * 0.8; armR.rotation.z = sw * 0.8;
      person.position.y = 0.06 + Math.abs(Math.cos(t * P.walkSpeed * 2 * Math.PI / 0.75)) * 0.025;
    } else person.position.y = 0.06 + (Math.round(t * 6) % 2) * 0.03; // choppy, like a low frame-rate guess
    // ball rolls along the seat (rotation matches distance: no sliding)
    const bx = ballX(t) + (rough ? -0.25 : 0);
    ball.position.set(bx, ballY, P.bench.z + (rough ? 0.1 : 0.02));
    ball.rotation.z = rough ? 0 : -(bx - P.bench.x0) / P.ballR;
    // rough scene assembles from falling blocks
    for (const bd of builders) {
      const sz: THREE.Vector3[] = bd.mesh.userData.sizes;
      bd.home.forEach((h, i) => {
        const u = smooth(clamp((build - bd.delay[i]) / 0.5));
        const p = bd.from[i].clone().lerp(h, u);
        tmpM.compose(p, q, sz[i].clone().multiplyScalar(u < 0.02 ? 0.0001 : 1)); bd.mesh.setMatrixAt(i, tmpM);
      });
      bd.mesh.instanceMatrix.needsUpdate = true;
    }
    if (rough) { person.visible = build > 0.6; ball.visible = build > 0.7; }
    const sm = scanM.material as THREE.MeshBasicMaterial;
    sm.opacity = scan >= 0 && scan <= 1 ? 0.85 * Math.sin(Math.PI * scan) : 0; scanM.visible = sm.opacity > 0.01;
    scanM.position.set(-P.w / 2 + scan * P.w, 1.3, 0);
  }
  // ---- containment checks (park-local coordinates)
  const checks: Check[] = [
    () => { const x = person.position.x, z = person.position.z; if (x < -P.w / 2 + 0.2 || x > P.w / 2 - 0.2) return `figure off base x=${x.toFixed(2)}`;
      if (x > P.pond.x0 - 0.2 && x < P.pond.x1 + 0.2 && z > P.pond.z0 - 0.2 && z < P.pond.z1 + 0.2) return "figure in pond"; return null; },
    () => { const bx = ball.position.x, h = rough ? 0.12 : P.ballR; const lo = P.bench.x0 - (rough ? 0.25 : 0), hi = P.bench.x1 - (rough ? 0.25 : 0);
      if (bx - h < lo || bx + h > hi) return `ball off seat x=${bx.toFixed(2)}`;
      if (Math.abs(ball.position.y - h - seatTop) > 1e-3) return "ball not resting on seat"; return null; },
  ];
  return { g, update, checks, ball, person, parts };
}
