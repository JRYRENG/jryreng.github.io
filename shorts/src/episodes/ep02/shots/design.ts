// Co-design: inside the simulation, scaffold + muscle shapes evolve together; then the earlier design
// and the co-designed one twitch side by side. The comparison is MOVEMENT (range of motion), not strength.
import * as THREE from "three";
import { Shot } from "../../../engine/pixel";
import { Motes } from "../../../engine/kit";
import { CamPose, applyCam, clamp, path, rng, smooth, v3 } from "../../../engine/util";
import { BendStrip, gelMat, muscleMat, popTag, pxAt, tag, twitch } from "./common";

export interface DesignBeats { computer: number; achieved: number; eleven: number; movement: number; previous: number; dur: number }

function actuator(len: number, thick: number, gel: THREE.Material, mus: THREE.Material) {
  const g = new THREE.Group();
  const scaffold = new BendStrip(18, len, thick, 0.7, gel); scaffold.clamped = true;
  const band = new BendStrip(16, len * 0.92, 0.09, 0.42, mus); band.clamped = true;
  const clamp_ = new THREE.Mesh(new THREE.BoxGeometry(0.3, 0.7, 0.9), new THREE.MeshStandardMaterial({ color: 0x5a5090, flatShading: true }));
  clamp_.position.set(-0.15, 0, 0); g.add(scaffold.mesh, band.mesh, clamp_);
  return { g, scaffold, band };
}

export function designShot(b: DesignBeats): Shot & { cam: (lt: number) => CamPose } {
  const scene = new THREE.Scene(); scene.background = new THREE.Color(0x0d0b26); scene.fog = new THREE.FogExp2(0x0d0b26, 0.05);
  const camera = new THREE.PerspectiveCamera(40, 9 / 16, 0.05, 80);
  const grid = new THREE.GridHelper(40, 40, 0x7fd8ff, 0x2b3a7a); grid.position.y = -2.2; scene.add(grid);
  const gridMat = grid.material as THREE.LineBasicMaterial; gridMat.transparent = true;
  const back = new THREE.GridHelper(40, 40, 0x7fd8ff, 0x231f5a); back.rotation.x = Math.PI / 2; back.position.z = -6; scene.add(back);
  scene.add(new THREE.HemisphereLight(0xb8d8ff, 0x1a1030, 0.9));
  const key = new THREE.DirectionalLight(0xffe2b8, 1.8); key.position.set(-3, 5, 5); scene.add(key);
  const rim = new THREE.DirectionalLight(0x7fd8ff, 1.2); rim.position.set(3, 1, -4); scene.add(rim);
  const motes = new Motes(scene, 80, new THREE.Box3(v3(-4, -2, -5), v3(4, 5, 3)), 0x7fd8ff, 0.03, 1.4, 12);

  // evolving candidates: the scaffold thickness + muscle placement change each "generation"
  const gel = gelMat(0.7), mus = muscleMat();
  const evo = actuator(2.4, 0.22, gel, mus); evo.g.position.set(-1.2, 1.2, 0); scene.add(evo.g);
  const ghosts = Array.from({ length: 4 }, (_, i) => {
    const gm = new THREE.MeshBasicMaterial({ color: 0x7fd8ff, wireframe: true, transparent: true, opacity: 0.25 });
    const a = actuator(2.4, 0.22, gm, gm); a.g.position.set(-1.2, 1.2, -0.3 - i * 0.25); scene.add(a.g); return a;
  });
  const gen = tag("simulated generations", pxAt(6.5), "dark", 11); gen.position.set(0, 3.3, 0); scene.add(gen);

  // comparison: earlier design (top) vs co-designed (bottom), same amount of muscle
  const oldA = actuator(2.4, 0.34, gelMat(0.7), muscleMat()); oldA.g.position.set(-1.2, 1.3, 0); scene.add(oldA.g);
  const newA = actuator(2.4, 0.16, gelMat(0.7), muscleMat()); newA.g.position.set(-1.2, -1.0, 0); scene.add(newA.g);
  const trails = [oldA, newA].map(() => {
    const n = 40; const geo = new THREE.BufferGeometry(); geo.setAttribute("position", new THREE.BufferAttribute(new Float32Array(n * 3), 3));
    const line = new THREE.Line(geo, new THREE.LineBasicMaterial({ color: 0xffd27a })); scene.add(line); return line;
  });
  const px = pxAt(8.2);
  const tOld = tag("earlier design", px); tOld.position.set(0, 0.95, 0.3); scene.add(tOld);
  const tNew = tag("co-designed", px); tNew.position.set(-0.3, -1.75, 0.3); scene.add(tNew);
  const t11 = tag("up to 11x more movement", px, "warn"); t11.position.set(0.2, 0.35, 0.4); scene.add(t11);
  const tNot = tag("(range of motion, not strength)", pxAt(6.5), "dark", 11); tNot.position.set(0.2, -0.05, 0.4); scene.add(tNot);

  const K_OLD = 0.1, K_NEW = 1.1;  // curvature at full twitch -> ~11x more tip travel at small angles
  const cam = (lt: number): CamPose => ({ pos: path([[-0.5, v3(0.8, 1.9, 6.4)], [b.achieved - 0.2, v3(0.3, 1.4, 6.2)], [b.achieved + 0.4, v3(0.2, 0.7, 8.2)], [b.dur + 0.5, v3(0.0, 0.5, 8.6)]], lt), look: path([[-0.5, v3(0, 1.3, 0)], [b.achieved - 0.2, v3(0, 1.3, 0)], [b.achieved + 0.4, v3(0, 0.4, 0)], [b.dur + 0.5, v3(0, 0.3, 0)]], lt), fov: 40, roll: 0.02 });
  const r = rng(5); const shapes = Array.from({ length: 12 }, () => [0.12 + r() * 0.3, 0.3 + r() * 0.8]);
  return {
    id: "design", scene, camera, cam,
    update(lt) {
      applyCam(camera, cam(lt));
      const evoOn = lt < b.achieved - 0.2; const cmpOn = !evoOn;
      evo.g.visible = evoOn; ghosts.forEach((g) => (g.g.visible = evoOn)); gen.visible = evoOn;
      if (evoOn) {
        const GEN = 0.9; const gi = Math.floor(lt / GEN); const fr = smooth((lt / GEN - gi) / 0.6);
        const md = (x: number) => ((x % shapes.length) + shapes.length) % shapes.length;
        const th = shapes[md(gi)][0] + (shapes[md(gi + 1)][0] - shapes[md(gi)][0]) * fr, kk = shapes[md(gi)][1] + (shapes[md(gi + 1)][1] - shapes[md(gi)][1]) * fr;
        const progress = clamp(lt / (b.achieved - 0.2));
        const c = twitch(lt);
        const thick = th * (1 - progress) + 0.16 * progress, k = (kk * (1 - progress) + K_NEW * progress) * c;
        evo.scaffold.mesh.scale.y = 1; evo.scaffold.set(k); evo.band.set(k, thick / 2 + 0.05);
        (evo.scaffold.mesh.geometry as THREE.BoxGeometry).parameters; evo.scaffold.mesh.scale.set(1, thick / 0.22, 1);
        (mus as THREE.MeshStandardMaterial).emissiveIntensity = 0.9 * c;
        ghosts.forEach((g, i) => { const [gt, gk] = shapes[md(gi + 11 - i)]; g.scaffold.set(gk * 0.6); g.band.set(gk * 0.6, gt / 2 + 0.05); });
        popTag(gen, camera, lt, 0.1, b.achieved - 0.3);
        gridMat.opacity = 0.6 + 0.4 * smooth(clamp((lt - b.computer) / 0.3)) * (0.7 + 0.3 * Math.sin(lt * 12));
      }
      oldA.g.visible = newA.g.visible = cmpOn; trails.forEach((t) => (t.visible = cmpOn));
      if (cmpOn) {
        const u = lt - b.achieved; const c = twitch(u * 1.0 + 0.85);
        [[oldA, K_OLD, 0.34], [newA, K_NEW, 0.16]].forEach(([a, K, th], i) => {
          const A = a as ReturnType<typeof actuator>; const k = (K as number) * c;
          A.scaffold.set(k); A.band.set(k, (th as number) / 2 + 0.05); A.scaffold.mesh.scale.set(1, (th as number) / 0.22, 1);
          ((A.band.mesh.material) as THREE.MeshStandardMaterial).emissiveIntensity = 0.9 * c;
          // tip path for the full twitch
          const pos = trails[i].geometry.getAttribute("position") as THREE.BufferAttribute;
          for (let j = 0; j < pos.count; j++) {
            const kk = (K as number) * (j / (pos.count - 1)); const p = A.scaffold.at(2.4, kk);
            pos.setXYZ(j, p.p.x + A.g.position.x, p.p.y + A.g.position.y, 0.3);
          }
          pos.needsUpdate = true;
        });
        popTag(tOld, camera, lt, b.achieved - 0.1); popTag(tNew, camera, lt, b.achieved + 0.1);
        popTag(t11, camera, lt, b.eleven - 0.1); popTag(tNot, camera, lt, b.movement);
      } else [tOld, tNew, t11, tNot].forEach((t) => (t.visible = false));
      motes.update(lt, v3(0.02, 0.05, 0));
    },
  };
}
