// Illustrative voxel brain with slow blood-oxygen (BOLD-style) colour changes in a few regions, plus a
// horizontal slab "slice" whose voxels can be laid out flat as an fMRI-style axial slice panel.
import * as THREE from "three";
import { clamp, rng } from "../../../engine/util";
import { C, mat } from "./kit";

export interface Brain { g: THREE.Group; mesh: THREE.InstancedMesh; cells: THREE.Vector3[]; update(t: number, slice?: number, glowAmt?: number): void; activation(i: number, t: number): number; colorOf(i: number, t: number, out: THREE.Color): THREE.Color; cell: number }

const REGIONS = [
  { name: "visual", test: (p: THREE.Vector3) => p.z < -1.05 && p.y > -0.5, f: 0.23, ph: 0.0 },
  { name: "auditory", test: (p: THREE.Vector3) => Math.abs(p.x) > 0.95 && p.y < 0.15 && p.y > -0.55 && p.z > -0.7 && p.z < 0.7, f: 0.31, ph: 1.7 },
  { name: "language", test: (p: THREE.Vector3) => p.x < -0.55 && p.z > 0.35 && p.y > -0.3 && p.y < 0.6, f: 0.19, ph: 3.1 },
  { name: "motor", test: (p: THREE.Vector3) => p.y > 0.75 && Math.abs(p.z) < 0.35, f: 0.27, ph: 4.4 },
];

export function makeBrain(cell = 0.18, seed = 9): Brain {
  const g = new THREE.Group(); const r = rng(seed);
  const cells: THREE.Vector3[] = []; const region: number[] = []; const base: number[] = [];
  for (let x = -1.6; x <= 1.6; x += cell) for (let y = -1.25; y <= 1.3; y += cell) for (let z = -2.0; z <= 2.0; z += cell) {
    const hx = Math.abs(x) - 0.07; if (hx < 0) continue;                     // midline fissure
    const e = (hx - 0.72) ** 2 / 0.78 ** 2 + ((y - 0.15) / 1.12) ** 2 + (z / 1.95) ** 2;   // two hemispheres
    const temporal = ((hx - 1.05) / 0.5) ** 2 + ((y + 0.35) / 0.42) ** 2 + ((z - 0.25) / 1.1) ** 2;
    const cereb = ((hx - 0.38) / 0.5) ** 2 + ((y + 0.62) / 0.32) ** 2 + ((z + 1.3) / 0.55) ** 2;   // cerebellum (back, below)
    const stem = Math.abs(x) < 0.24 && z > -1.0 && z < -0.45 && y < -0.4 && y > -1.25;               // brainstem
    const cerebrum = (e <= 1 || temporal <= 1) && !(y < -0.65 && z < 0.9);
    if (!cerebrum && cereb > 1 && !stem) continue;
    const surf = cerebrum ? Math.sin(x * 9 + z * 4) * Math.sin(z * 7 - y * 5) * 0.5 + 0.5 : (stem ? 0.35 : (Math.round(y / cell) % 2 ? 0.1 : 0.55));  // gyri / folia shading
    cells.push(new THREE.Vector3(x, y, z)); base.push(surf);
    region.push(REGIONS.findIndex((R) => R.test(new THREE.Vector3(x, y, z))));
  }
  const mesh = new THREE.InstancedMesh(new THREE.BoxGeometry(cell * 0.92, cell * 0.92, cell * 0.92), mat(0xffffff, { roughness: 0.7 }), cells.length);
  mesh.castShadow = true; mesh.frustumCulled = false; g.add(mesh);
  const m = new THREE.Matrix4(); cells.forEach((p, i) => { m.makeTranslation(p.x, p.y, p.z); mesh.setMatrixAt(i, m); });
  const jitter = cells.map(() => r() * 0.6);
  const baseCol = new THREE.Color(0xd8d1c2), dark = new THREE.Color(0xa89f90), hot = new THREE.Color(C.amber), cold = new THREE.Color(0x7a6fc0), tealC = new THREE.Color(C.teal);
  // BOLD is slow: each region swells over seconds, not milliseconds
  const activation = (i: number, t: number) => {
    const k = region[i]; if (k < 0) return 0;
    const R = REGIONS[k]; const s = Math.sin(t * 2 * Math.PI * R.f + R.ph + jitter[i] * 0.8);
    return clamp(s * 0.9 + 0.1, -1, 1);
  };
  const colorOf = (i: number, t: number, out: THREE.Color) => {
    out.copy(dark).lerp(baseCol, base[i]);
    const a = activation(i, t);
    return a > 0 ? out.lerp(hot, a * 0.85) : out.lerp(cold, -a * 0.45);
  };
  const c = new THREE.Color();
  function update(t: number, slice = 99, glowAmt = 1) {
    for (let i = 0; i < cells.length; i++) {
      colorOf(i, t, c); if (glowAmt < 1) c.lerp(baseCol, 1 - glowAmt);
      if (Math.abs(cells[i].y - slice) < cell * 0.55) c.lerp(tealC, 0.55);
      mesh.setColorAt(i, c);
    }
    mesh.instanceColor!.needsUpdate = true;
  }
  return { g, mesh, cells, update, activation, colorOf, cell };
}

/** Flat axial slice panel: the brain's voxels within one horizontal slab, drawn as squares (x -> right, z -> up). */
export class SlicePanel {
  g = new THREE.Group(); squares: THREE.InstancedMesh; frame: THREE.Mesh; n: number; m = new THREE.Matrix4(); c = new THREE.Color();
  constructor(private brain: Brain, scale = 1) {
    this.n = brain.cells.length;
    this.squares = new THREE.InstancedMesh(new THREE.PlaneGeometry(brain.cell * 0.9 * scale, brain.cell * 0.9 * scale), new THREE.MeshBasicMaterial({ color: 0xffffff }), this.n);
    this.squares.frustumCulled = false;
    this.frame = new THREE.Mesh(new THREE.PlaneGeometry(3.6 * scale, 4.4 * scale), new THREE.MeshBasicMaterial({ color: 0x0c0d11 }));
    this.frame.position.z = -0.02; this.g.add(this.frame, this.squares); this.scale = scale;
  }
  scale: number;
  update(t: number, slice: number) {
    const b = this.brain; const s = this.scale;
    for (let i = 0; i < this.n; i++) {
      const p = b.cells[i];
      if (Math.abs(p.y - slice) < b.cell * 0.55) {
        b.colorOf(i, t, this.c); this.c.multiplyScalar(1.15); this.squares.setColorAt(i, this.c);
        this.m.makeTranslation(p.x * s, -p.z * s, 0);
      } else this.m.makeScale(0, 0, 0);
      this.squares.setMatrixAt(i, this.m);
    }
    this.squares.instanceMatrix.needsUpdate = true; this.squares.instanceColor!.needsUpdate = true;
  }
}
