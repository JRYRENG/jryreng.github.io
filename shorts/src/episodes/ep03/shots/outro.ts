// Outro: the brain as data -> the voxels condense into one clear output symbol (a screen with a play mark).
import * as THREE from "three";
import { CamPose, applyCam, clamp, path, rng, smoother, v3 } from "../../../engine/util";
import { makeBrain } from "./brain";
import { C, S, studio } from "./kit";

export interface OutroBeats { but: number; dur: number }
export function outroShot(b: OutroBeats): S {
  const scene = new THREE.Scene(); const camera = new THREE.PerspectiveCamera(28, 9 / 16, 1, 140);
  studio(scene, 60, 0xfff1dc, false);
  const brain = makeBrain(0.18, 9); brain.mesh.visible = false; // only its cell layout is reused
  const n = brain.cells.length; const r = rng(31);
  const cubes = new THREE.InstancedMesh(new THREE.BoxGeometry(0.15, 0.15, 0.15), new THREE.MeshBasicMaterial({ color: 0xffffff }), n);
  cubes.frustumCulled = false; scene.add(cubes);
  const CENTER = v3(0, 3.4, 0);
  // symbol: rounded screen outline + play triangle on a 0.18 grid, in the x-y plane
  const sym: THREE.Vector3[] = []; const G = 0.13;
  for (let i = -11; i <= 11; i++) for (let j = -8; j <= 8; j++) {
    const x = i * G, y = j * G; const edge = (Math.abs(i) >= 10 || Math.abs(j) >= 7) && !(Math.abs(i) >= 10 && Math.abs(j) >= 7);
    const tri = i >= -3 && i <= 4 && Math.abs(j) <= (4 - i) * 0.62 + 0.4 && Math.abs(j) <= 4;
    if (edge || tri) sym.push(v3(x, y, 0.6));
  }
  // assign: every brain cell gets a symbol slot (extra cells dissolve into the slots as duplicates)
  const order = brain.cells.map((p, i) => ({ i, k: p.x + p.y * 0.3 + r() * 0.2 })).sort((a, c) => a.k - c.k);
  const target = new Array<THREE.Vector3>(n); const delay = new Float32Array(n); const keep = new Uint8Array(n);
  order.forEach((o, rank) => { const s = sym[Math.floor(rank / n * sym.length)]; target[o.i] = s; delay[o.i] = r() * 0.9; keep[o.i] = rank % Math.ceil(n / sym.length) === 0 ? 1 : 0; });
  const teal = new THREE.Color(C.teal).multiplyScalar(1.3), amber = new THREE.Color(C.amber).multiplyScalar(1.5), col = new THREE.Color();
  const m = new THREE.Matrix4(), q = new THREE.Quaternion(), sc = new THREE.Vector3();
  const cam = (lt: number): CamPose => ({ pos: path([[-0.6, v3(0.8, 4.4, 19.5)], [b.dur + 0.6, v3(0, 3.8, 17.5)]], lt), look: v3(0, 2.75, 0), fov: 28 });
  const holder = new THREE.Object3D(); holder.position.copy(CENTER); scene.add(holder);
  const symBox = new THREE.Mesh(new THREE.BoxGeometry(23 * G, 17 * G, 0.2), new THREE.MeshBasicMaterial({ visible: false })); symBox.position.copy(CENTER).add(v3(0, 0, 0.6)); scene.add(symBox);
  return {
    id: "outro", scene, camera, cam,
    essentials: [{ name: "symbol", obj: symBox }],
    checks: [],
    update(lt) {
      applyCam(camera, cam(lt));
      const rot = lt * 0.25;
      for (let i = 0; i < n; i++) {
        const p0 = brain.cells[i].clone().applyAxisAngle(v3(0, 1, 0), rot).add(CENTER);
        const u = smoother(clamp((lt - b.but - delay[i]) / 1.4));
        const p = p0.lerp(target[i].clone().add(CENTER), u);
        const s = u < 1 ? 1 : keep[i] ? 1 : 0;
        // brain-as-data shimmer, then the calm symbol
        col.copy(teal).multiplyScalar(0.6 + 0.4 * Math.sin(lt * 3 + i)).lerp(amber, u);
        cubes.setColorAt(i, col); m.compose(p, q, sc.setScalar(Math.max(0.0001, s * (1 - 0.15 * u)))); cubes.setMatrixAt(i, m);
      }
      cubes.instanceMatrix.needsUpdate = true; cubes.instanceColor!.needsUpdate = true;
    },
  };
}
