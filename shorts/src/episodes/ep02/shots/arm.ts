// THEORETICAL concept (clearly labelled): a limb with grown muscle on artificial bone, its own blood
// vessels, and a nerve interface. It answers thoughts (nerve pulses close the hand), adapts to exercise
// (curls, muscles bulk up), and repairs a tear.
import * as THREE from "three";
import { Shot } from "../../../engine/pixel";
import { Motes } from "../../../engine/kit";
import { CamPose, applyCam, clamp, path, pathN, rng, smooth, v3 } from "../../../engine/util";
import { muscleTex, popTag, pxAt, tag } from "./common";

export interface ArmBeats { nerve: number; grow: number; thoughts: number; exercise: number; repair: number; dur: number }

const between = (m: THREE.Object3D, a: THREE.Vector3, b: THREE.Vector3) => {
  m.position.copy(a).add(b).multiplyScalar(0.5);
  m.quaternion.setFromUnitVectors(v3(0, 1, 0), b.clone().sub(a).normalize());
};

export function armShot(b: ArmBeats, mode: "full" | "tease" = "full"): Shot & { cam: (lt: number) => CamPose } {
  const scene = new THREE.Scene(); scene.background = new THREE.Color(0x0f0a24); scene.fog = new THREE.FogExp2(0x0f0a24, 0.04);
  const camera = new THREE.PerspectiveCamera(40, 9 / 16, 0.05, 80);
  scene.add(new THREE.HemisphereLight(0xc8b8ff, 0x1a1030, 0.8));
  const key = new THREE.DirectionalLight(0xffe2c8, 2.2); key.position.set(-3, 6, 5); key.castShadow = true;
  key.shadow.mapSize.set(1024, 1024); Object.assign(key.shadow.camera, { left: -5, right: 5, top: 6, bottom: -4 }); scene.add(key);
  const rim = new THREE.DirectionalLight(0x7fd8ff, 1.6); rim.position.set(4, 2, -4); scene.add(rim);
  const motes = new Motes(scene, 100, new THREE.Box3(v3(-4, -2, -4), v3(4, 6, 3)), 0x9dffb8, 0.035, 1.3, 55);

  // holographic pedestal grid (it's a concept, not a product)
  const grid = new THREE.PolarGridHelper(2.6, 12, 6, 48, 0x7fd8ff, 0x3b4f9a); grid.position.y = -1.6; scene.add(grid);
  const ped = new THREE.Mesh(new THREE.CylinderGeometry(2.6, 2.8, 0.25, 36), new THREE.MeshStandardMaterial({ color: 0x231a4e, flatShading: true })); ped.position.y = -1.75; ped.receiveShadow = true; scene.add(ped);

  const boneMat = new THREE.MeshStandardMaterial({ color: 0xe8eef5, metalness: 0.55, roughness: 0.3, flatShading: true });
  const jointMat = new THREE.MeshStandardMaterial({ color: 0x9aa6c0, metalness: 0.7, roughness: 0.3, flatShading: true });
  const musTex = muscleTex(); musTex.repeat.set(1, 3);
  const musMat = () => new THREE.MeshStandardMaterial({ map: musTex, roughness: 0.55, flatShading: true, emissive: 0xff3b5c, emissiveIntensity: 0 });
  const nerveMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(0x7fd8ff).multiplyScalar(1.2) });
  const vesMat = new THREE.MeshStandardMaterial({ color: 0xd8344a, emissive: 0x801020, emissiveIntensity: 0.5, flatShading: true });

  const arm = new THREE.Group(); scene.add(arm);
  const S = v3(0, 3.0, 0), E = v3(0, 0.3, 0);
  // shoulder: nerve interface plate
  const plate = new THREE.Mesh(new THREE.CylinderGeometry(0.62, 0.62, 0.18, 16), jointMat); plate.position.copy(S).add(v3(0, 0.25, 0)); arm.add(plate);
  const ring = new THREE.Mesh(new THREE.TorusGeometry(0.5, 0.04, 4, 20), nerveMat); ring.rotation.x = Math.PI / 2; ring.position.copy(plate.position).add(v3(0, -0.1, 0)); arm.add(ring);
  const cable = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.08, 3, 6), nerveMat); cable.position.copy(S).add(v3(-0.3, 1.9, -0.2)); cable.rotation.z = 0.2; arm.add(cable);
  const humerus = new THREE.Mesh(new THREE.CylinderGeometry(0.13, 0.15, 1, 8), boneMat); humerus.castShadow = true; arm.add(humerus); between(humerus, S, E); humerus.scale.y = S.distanceTo(E);
  const elbow = new THREE.Mesh(new THREE.IcosahedronGeometry(0.26, 0), jointMat); elbow.position.copy(E); arm.add(elbow);
  const shoulderBall = new THREE.Mesh(new THREE.IcosahedronGeometry(0.3, 0), jointMat); shoulderBall.position.copy(S); arm.add(shoulderBall);
  const radius = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.1, 1, 8), boneMat); const ulna = radius.clone(); radius.castShadow = ulna.castShadow = true; arm.add(radius, ulna);
  const biceps = new THREE.Mesh(new THREE.CapsuleGeometry(0.2, 1.25, 4, 10), musMat()); const triceps = new THREE.Mesh(new THREE.CapsuleGeometry(0.17, 1.45, 4, 10), musMat());
  const fore1 = new THREE.Mesh(new THREE.CapsuleGeometry(0.13, 1.15, 4, 10), musMat()); const fore2 = new THREE.Mesh(new THREE.CapsuleGeometry(0.11, 1.05, 4, 10), musMat());
  [biceps, triceps, fore1, fore2].forEach((m) => { m.castShadow = true; arm.add(m); });
  // the tear that heals (on the forearm muscle)
  const tear = new THREE.InstancedMesh(new THREE.BoxGeometry(0.07, 0.07, 0.07), new THREE.MeshBasicMaterial({ color: 0x2a0a14 }), 10); arm.add(tear);
  const heal = new THREE.InstancedMesh(new THREE.BoxGeometry(0.05, 0.05, 0.05), new THREE.MeshBasicMaterial({ color: new THREE.Color(0x9dffb8).multiplyScalar(2.2) }), 16); arm.add(heal);
  // hand: palm + 5 fingers x 3 segments
  const palm = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.7, 0.18), boneMat); palm.castShadow = true; arm.add(palm);
  const fingers = Array.from({ length: 5 }, (_, f) => Array.from({ length: 3 }, (_, k) => {
    const len = f === 0 ? 0.2 : 0.24 - k * 0.04;
    const seg = new THREE.Mesh(new THREE.BoxGeometry(0.09, len, 0.09), k === 0 ? boneMat : boneMat); seg.castShadow = true; arm.add(seg);
    const j = new THREE.Mesh(new THREE.BoxGeometry(0.11, 0.05, 0.11), jointMat); arm.add(j); return { seg, j, len };
  }));
  // nerves + vessels as lines that follow the limb each frame
  const mkLine = (mat: THREE.Material, w: number) => { const m = new THREE.Mesh(new THREE.BoxGeometry(w, 1, w), mat); arm.add(m); return m; };
  const nerveSegs = Array.from({ length: 6 }, () => mkLine(nerveMat, 0.045));
  const vesSegs = Array.from({ length: 6 }, () => mkLine(vesMat, 0.05));
  const spikes = Array.from({ length: 6 }, () => { const m = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.12, 0.12), new THREE.MeshBasicMaterial({ color: new THREE.Color(0xbff6ff).multiplyScalar(2.6) })); arm.add(m); return m; });

  const px = pxAt(8.8);
  const tTheo = tag("THEORETICAL CONCEPT", pxAt(8.8), "warn", 15); tTheo.position.set(0.7, -1.15, 1.8); scene.add(tTheo);
  const tNerve = tag("nerve interface", px, "dark"); tNerve.position.set(1.15, 3.35, 0.6); scene.add(tNerve);
  const tMus = tag("grown muscle", px); tMus.position.set(1.15, 1.9, 0.6); scene.add(tMus);
  const tBone = tag("artificial bone", px); tBone.position.set(-0.15, 1.45, 1.1); scene.add(tBone);
  const tVes = tag("own blood vessels", px); tVes.position.set(0.05, -0.4, 1.1); scene.add(tVes);
  const tTease = tag("THEORETICAL CONCEPT", pxAt(7), "warn", 13); tTease.position.set(0.4, -1.2, 1.2); scene.add(tTease);
  const m4 = new THREE.Matrix4(); const r = rng(4); const healSeeds = Array.from({ length: 16 }, () => [r(), r(), r()]);

  const full = mode === "full";
  const cam = (lt: number): CamPose => full
    ? { pos: path([[-0.5, v3(1.2, 2.2, 2.6)], [b.grow, v3(2.4, 1.4, 8.6)], [b.exercise, v3(1.4, 1.2, 9.0)], [b.dur + 0.5, v3(-1.0, 1.3, 9.2)]], lt),
        look: path([[-0.5, v3(0.2, 1.9, 0)], [b.grow, v3(0.65, 0.8, 0)], [b.dur + 0.5, v3(0.65, 0.8, 0)]], lt), fov: 40, roll: pathN([[-0.5, 0.08], [b.grow, 0]], lt) }
    : { pos: path([[-0.3, v3(-2.6, -0.4, 6.4)], [b.dur + 0.5, v3(-1.2, 0.2, 7.8)]], lt), look: path([[-0.3, v3(0.5, 1.3, 0)], [b.dur + 0.5, v3(0.4, 1.0, 0)]], lt), fov: 42, roll: 0.06 };

  const pt = (p: THREE.Vector3) => p.clone();
  return {
    id: full ? "arm" : "armTease", scene, camera, cam,
    update(lt) {
      applyCam(camera, cam(lt));
      arm.rotation.y = full ? -0.35 + lt * 0.05 : 0.5;
      // elbow angle: rest -> two curls on "exercise"
      const ex = full ? clamp((lt - b.exercise) / 2.2) : 0;
      const curl = full ? Math.sin(ex * Math.PI * 2) ** 2 : 0.2 + 0.2 * Math.sin(lt * 2);
      const alpha = 0.25 + curl * 1.05;                  // forearm angle above horizontal
      const d = v3(Math.cos(alpha), Math.sin(alpha), 0); const W = E.clone().add(d.clone().multiplyScalar(1.95));
      const side = v3(0, 0, 1);
      between(radius, E.clone().add(side.clone().multiplyScalar(0.09)), W.clone().add(side.clone().multiplyScalar(0.08))); radius.scale.y = E.distanceTo(W);
      between(ulna, E.clone().add(side.clone().multiplyScalar(-0.09)), W.clone().add(side.clone().multiplyScalar(-0.08))); ulna.scale.y = E.distanceTo(W);
      const bulk = 1 + (full ? 0.25 * smooth(clamp((lt - b.exercise) / 2.4)) : 0) + 0.25 * curl;
      between(biceps, v3(0.3, 2.6, 0), E.clone().add(d.clone().multiplyScalar(0.55)).add(v3(0.0, 0.2, 0))); biceps.scale.set(bulk, 1, bulk);
      between(triceps, v3(-0.28, 2.7, 0), v3(-0.25, 0.25, 0)); triceps.scale.set(1 + 0.1 * (bulk - 1), 1, 1 + 0.1 * (bulk - 1));
      const fa = E.clone().add(d.clone().multiplyScalar(0.25)).add(v3(-d.y, d.x, 0).multiplyScalar(0.2)), fb = W.clone().add(d.clone().multiplyScalar(-0.35)).add(v3(-d.y, d.x, 0).multiplyScalar(0.12));
      between(fore1, fa, fb); between(fore2, fa.clone().add(v3(0, 0, 0.2)), fb.clone().add(v3(0, 0, 0.15)));
      fore1.scale.set(1 + 0.3 * (bulk - 1), 1, 1 + 0.3 * (bulk - 1));
      // muscles glow with each nerve command
      const think = full ? clamp((lt - b.thoughts + 0.2) / 0.4) * (1 - clamp((lt - b.exercise - 0.3) / 0.5)) : 0.6;
      const pulse = 0.5 + 0.5 * Math.sin(lt * 9);
      [biceps, triceps, fore1, fore2].forEach((m) => ((m.material as THREE.MeshStandardMaterial).emissiveIntensity = 0.25 * think * pulse + 0.5 * curl * 0.6));
      // hand: palm along the forearm, fingers curl into a fist on the thought
      palm.position.copy(W).add(d.clone().multiplyScalar(0.4)); palm.rotation.set(0, 0, alpha - Math.PI / 2);
      const grip = full ? smooth(clamp((lt - b.thoughts - 0.1) / 0.5)) * (1 - smooth(clamp((lt - b.exercise + 0.2) / 0.4))) * 1.0 + 0.15 : 0.3 + 0.5 * pulse;
      fingers.forEach((chain, f) => {
        let p = palm.position.clone().add(d.clone().multiplyScalar(0.35)).add(v3(0, 0, (f - 2) * 0.12));
        let ang = alpha - Math.PI / 2;
        if (f === 0) { p = palm.position.clone().add(v3(-d.y, d.x, 0).multiplyScalar(0.28)); ang += 0.7; }
        chain.forEach(({ seg, j, len }) => {
          ang += grip * (f === 0 ? 0.5 : 1.1) * -1 * -1;
          const dir = v3(Math.cos(ang + Math.PI / 2), Math.sin(ang + Math.PI / 2), 0);
          j.position.copy(p); j.rotation.z = ang; seg.position.copy(p).add(dir.clone().multiplyScalar(len / 2)); seg.rotation.z = ang;
          p = p.clone().add(dir.multiplyScalar(len));
        });
      });
      // nerve path: interface -> shoulder -> along humerus front -> elbow -> forearm -> hand
      const np = [plate.position.clone(), v3(0.18, 2.6, 0.22), v3(0.2, 1.4, 0.3), E.clone().add(v3(0.1, 0.1, 0.3)), E.clone().add(d.clone().multiplyScalar(1.2)).add(v3(0, 0.1, 0.3)), W.clone().add(v3(0, 0, 0.3)), palm.position.clone().add(v3(0, 0, 0.2))];
      nerveSegs.forEach((m, i) => { between(m, np[i], np[i + 1]); m.scale.y = np[i].distanceTo(np[i + 1]); });
      const vp = np.map((p, i) => p.clone().add(v3(-0.15, 0.05 * i, -0.45)));
      vesSegs.forEach((m, i) => { between(m, vp[i], vp[i + 1]); m.scale.y = vp[i].distanceTo(vp[i + 1]); });
      // nerve spikes run to the hand while "thinking"
      spikes.forEach((s, k) => {
        const u = ((((lt * 1.3 + k / spikes.length) % 1) + 1) % 1) * (np.length - 1); const i = Math.min(Math.floor(u), np.length - 2);
        s.position.copy(np[i]).lerp(np[Math.min(i + 1, np.length - 1)], u - i); s.visible = think > 0.05 || (!full);
        s.scale.setScalar(full ? think : 0.8);
      });
      // tear on the forearm muscle heals on "repair"
      const h = full ? smooth(clamp((lt - b.repair) / 1.4)) : 1;
      for (let k = 0; k < 10; k++) {
        const p = fa.clone().lerp(fb, 0.3 + k * 0.035).add(v3(0, 0, 0.22 + (k % 2) * 0.02)).add(v3(-d.y, d.x, 0).multiplyScalar(0.05 * Math.sin(k * 2)));
        const s = (k / 10 < 1 - h ? 1 : 0); m4.makeScale(s + 1e-3, s + 1e-3, s + 1e-3).setPosition(p); tear.setMatrixAt(k, m4);
      }
      tear.instanceMatrix.needsUpdate = true;
      healSeeds.forEach(([a, c, e], k) => {
        const on = full ? Math.sin(clamp((lt - b.repair) / 1.6) * Math.PI) : 0;
        const p = fa.clone().lerp(fb, 0.3 + a * 0.35).add(v3((c - 0.5) * 0.3, (e - 0.5) * 0.3 + on * 0.2, 0.3));
        const s = on * (0.5 + 0.5 * Math.sin(lt * 14 + k)); m4.makeScale(s + 1e-3, s + 1e-3, s + 1e-3).setPosition(p); heal.setMatrixAt(k, m4);
      });
      heal.instanceMatrix.needsUpdate = true;
      if (full) {
        popTag(tTheo, camera, lt, 0.25); popTag(tNerve, camera, lt, b.nerve);
        popTag(tMus, camera, lt, b.grow + 0.1); popTag(tBone, camera, lt, b.grow + 0.35); popTag(tVes, camera, lt, b.grow + 0.6);
        tTease.visible = false;
      } else { [tTheo, tNerve, tMus, tBone, tVes].forEach((t) => (t.visible = false)); popTag(tTease, camera, lt, 0.2); }
      motes.update(lt, v3(0.02, 0.06, 0));
    },
  };
}
