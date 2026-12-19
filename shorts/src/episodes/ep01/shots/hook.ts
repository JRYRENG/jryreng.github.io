// Shot 1 (hook): a braided white music wave rolls toward us out of a paper-cut night valley and
// unbraids into pure tones: a literal Fourier split of the sound into its frequencies.
import * as THREE from "three";
import { Shot } from "../../../engine/pixel";
import { Motes, VoxelChain, paperLayer, stdMat } from "../../../engine/kit";
import { TEX } from "../../../engine/textures";
import { CamPose, applyCam, clamp, freqColor, inv, lerp, smooth, smoother, v3 } from "../../../engine/util";

export const HOOK_FREQS = [110, 330, 880, 2600, 7000];
const K = [0.55, 1.0, 1.75, 2.9, 4.6];     // spatial frequency of each tone (visual)
const W = [2.2, 3.4, 5.0, 7.0, 9.5];       // temporal frequency (visual)
const A = [0.34, 0.24, 0.17, 0.12, 0.09];  // amplitude in the braided sum
const N = 170, Z0 = 1.0, Z1 = -18;

export function hookShot(): Shot & { cam: (lt: number) => CamPose } {
  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x0c0a22);
  scene.fog = new THREE.FogExp2(0x0c0a22, 0.055);
  const camera = new THREE.PerspectiveCamera(42, 9 / 16, 0.1, 60);

  // backdrop: pixel night sky + paper-cut hills on both sides make a valley
  const sky = new THREE.Mesh(new THREE.PlaneGeometry(40, 30), new THREE.MeshBasicMaterial({ map: (() => { const t = TEX.night(); t.repeat.set(6, 5); return t; })() }));
  sky.position.set(0, 4, -22); scene.add(sky);
  const hillCols = [0x3a2f86, 0x46379a, 0x5341ad, 0x6550c4];
  for (let i = 0; i < 4; i++) {
    for (const side of [-1, 1]) {
      const p = paperLayer(10, 3 + i * 0.4, hillCols[i], 11 + i * 5 + (side > 0 ? 50 : 0), 3 + i, 0.5);
      p.position.set(side * (3.6 + i * 0.6), -1.6 + i * 0.25, -3 - i * 3.6);
      p.rotation.y = side * -0.5;
      scene.add(p);
    }
  }
  const floor = new THREE.Mesh(new THREE.PlaneGeometry(30, 40), new THREE.MeshStandardMaterial({ map: (() => { const t = TEX.night(); t.repeat.set(8, 10); return t; })(), roughness: 1 }));
  floor.rotation.x = -Math.PI / 2; floor.position.set(0, -1.1, -8); floor.receiveShadow = true; scene.add(floor);

  scene.add(new THREE.HemisphereLight(0x6a5cff, 0x1a1030, 0.7));
  const moon = new THREE.DirectionalLight(0xffe2b0, 1.6); moon.position.set(-3, 6, -6); scene.add(moon);
  const rim = new THREE.DirectionalLight(0x8fd0ff, 0.9); rim.position.set(4, 2, 3); scene.add(rim);
  const lights = HOOK_FREQS.map((f) => { const l = new THREE.PointLight(freqColor(f), 0, 4, 1.6); scene.add(l); return l; });

  const mat = new THREE.MeshBasicMaterial({ color: 0xffffff });
  const strands = HOOK_FREQS.map(() => new VoxelChain(scene, N, 0.075, mat));
  const motes = new Motes(scene, 160, new THREE.Box3(v3(-4, -1, -16), v3(4, 4, 3)), 0xffd98a, 0.025, 1.4, 21);

  const white = new THREE.Color(1.25, 1.15, 0.95);
  const cols = HOOK_FREQS.map((f) => freqColor(f, 0.55).multiplyScalar(1.35));

  const cam = (lt: number): CamPose => {
    const u = smoother(clamp(lt / 4.5));
    return {
      pos: v3(lerp(0.75, 0.35, u), lerp(1.75, 1.45, u), lerp(4.6, 3.9, u)),
      look: v3(lerp(-0.1, 0, u), lerp(-0.35, -0.2, u), -7),
      fov: 44, roll: lerp(-0.035, -0.015, u),
    };
  };

  return {
    id: "hook", scene, camera, cam,
    update(lt) {
      applyCam(camera, cam(lt));
      // split front: starts unbraiding at 0.45 s (on "separates"), sweeping far into the valley
      const front = lerp(Z0 + 1, Z1 - 2, smooth(inv(0.45, 3.2, lt)));
      const c = new THREE.Color();
      for (let z = 0; z < N; z++) {
        const zz = lerp(Z0, Z1, z / (N - 1));
        const u = smooth(clamp((zz - front) / 2.5)); // 1 = fully split near the camera
        let sum = 0;
        for (let i = 0; i < 5; i++) sum += A[i] * Math.sin(K[i] * zz + W[i] * lt);
        for (let i = 0; i < 5; i++) {
          const pure = 0.32 * Math.sin(K[i] * zz + W[i] * lt);
          const x = lerp(0, (i - 2) * 0.36, u) + Math.sin(zz * 0.2) * 0.08;
          const y = lerp(sum, pure + (i - 2) * 0.12, u) + 0.1;
          c.copy(white).lerp(cols[i], u);
          const s = 1 + 0.25 * Math.sin(lt * 6 + z * 0.4 + i);
          strands[i].set(z, v3(x, y, zz), s, c);
        }
      }
      strands.forEach((s) => s.done());
      lights.forEach((l, i) => { l.position.set((i - 2) * 0.36, 0.3, -0.5); l.intensity = 1.2 * smooth(inv(0.6, 1.6, lt)); });
      motes.update(lt, v3(0, 0.05, 0.4));
    },
  };
}
