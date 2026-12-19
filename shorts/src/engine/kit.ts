// Reusable set dressing for the series: drifting motes, paper-cut backdrops, voxel chains, lights.
import * as THREE from "three";
import { rng } from "./util";

export function stdMat(color: THREE.ColorRepresentation, opts: Partial<THREE.MeshStandardMaterialParameters> = {}) {
  return new THREE.MeshStandardMaterial({ color, roughness: 0.85, metalness: 0, flatShading: true, ...opts });
}
export function glowMat(color: THREE.ColorRepresentation, intensity = 2) {
  return new THREE.MeshBasicMaterial({ color: new THREE.Color(color).multiplyScalar(intensity) });
}

/** Floating dust/fluid motes: instanced tiny cubes that drift deterministically with time. */
export class Motes {
  mesh: THREE.InstancedMesh; seeds: Float32Array; box: THREE.Box3; m = new THREE.Matrix4();
  constructor(scene: THREE.Scene, count: number, box: THREE.Box3, color: THREE.ColorRepresentation, size = 0.02, glow = 1.6, seed = 3) {
    this.mesh = new THREE.InstancedMesh(new THREE.BoxGeometry(size, size, size), glowMat(color, glow), count);
    this.mesh.frustumCulled = false;
    const r = rng(seed); this.seeds = new Float32Array(count * 5);
    for (let i = 0; i < count * 5; i++) this.seeds[i] = r();
    this.box = box; scene.add(this.mesh);
  }
  update(t: number, flow = new THREE.Vector3(0, 0.05, 0)) {
    const { min, max } = this.box; const s = this.seeds; const n = this.mesh.count;
    const size = max.clone().sub(min);
    for (let i = 0; i < n; i++) {
      const k = i * 5;
      const x = min.x + (((s[k] * size.x + flow.x * t + Math.sin(t * 0.7 + s[k + 3] * 9) * 0.05) % size.x) + size.x) % size.x;
      const y = min.y + (((s[k + 1] * size.y + flow.y * t + Math.sin(t * 0.9 + s[k + 4] * 7) * 0.05) % size.y) + size.y) % size.y;
      const z = min.z + (((s[k + 2] * size.z + flow.z * t) % size.z) + size.z) % size.z;
      const tw = 0.6 + 0.4 * Math.sin(t * 3 + s[k + 3] * 20);
      this.m.makeScale(tw, tw, tw).setPosition(x, y, z);
      this.mesh.setMatrixAt(i, this.m);
    }
    this.mesh.instanceMatrix.needsUpdate = true;
  }
}

/** A paper-cut layer: a flat shape with a wobbly torn top edge, cast-shadow friendly. */
export function paperLayer(width: number, height: number, color: THREE.ColorRepresentation, seed: number, bumps = 7, amp = 0.25) {
  const r = rng(seed); const s = new THREE.Shape();
  s.moveTo(-width / 2, -height / 2); s.lineTo(width / 2, -height / 2);
  const steps = 48;
  for (let i = steps; i >= 0; i--) {
    const u = i / steps; const x = -width / 2 + u * width;
    const y = height / 2 + Math.sin(u * Math.PI * bumps + seed) * amp + (r() - 0.5) * amp * 0.35;
    s.lineTo(x, y);
  }
  const geo = new THREE.ExtrudeGeometry(s, { depth: 0.02, bevelEnabled: false });
  const mat = new THREE.MeshStandardMaterial({ color, roughness: 1, flatShading: true });
  const mesh = new THREE.Mesh(geo, mat); mesh.castShadow = true; mesh.receiveShadow = true;
  return mesh;
}

/** Instanced chain of voxels along a polyline that is recomputed every frame. */
export class VoxelChain {
  mesh: THREE.InstancedMesh; m = new THREE.Matrix4(); q = new THREE.Quaternion(); c = new THREE.Color();
  constructor(scene: THREE.Scene, count: number, size: number, mat: THREE.Material) {
    this.mesh = new THREE.InstancedMesh(new THREE.BoxGeometry(size, size, size), mat, count);
    this.mesh.frustumCulled = false; scene.add(this.mesh);
  }
  set(i: number, p: THREE.Vector3, scale = 1, color?: THREE.Color) {
    this.m.compose(p, this.q, new THREE.Vector3(scale, scale, scale));
    this.mesh.setMatrixAt(i, this.m);
    if (color) this.mesh.setColorAt(i, color);
  }
  done() { this.mesh.instanceMatrix.needsUpdate = true; if (this.mesh.instanceColor) this.mesh.instanceColor.needsUpdate = true; }
}
