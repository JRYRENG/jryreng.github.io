// Dorm, Sunday 3 AM: a student stacks a huge glowing tower of memory blocks... then it collapses and bonks him.
import * as THREE from "three";
import { CamPose, applyCam, clamp, lerp, path, smoother, v3 } from "../../../engine/util";
import { C, S, Tower, box, desk, glow, lights, mat, rubble, student } from "./kit";

export function room(scene: THREE.Scene, w = 12, d = 8) {
  scene.background = new THREE.Color(C.night);
  const floor = new THREE.Mesh(new THREE.PlaneGeometry(w * 2, d * 2), mat(C.floor)); floor.rotation.x = -Math.PI / 2; floor.receiveShadow = true; scene.add(floor);
  const back = box(w * 2, 7, 0.2, mat(C.wall), 0, 3.5, -3.2, scene);
  box(w * 2, 0.25, 0.25, mat(C.wall2), 0, 0.12, -3.05, scene);  // skirting
  // window with sky + moon
  const win = new THREE.Group(); win.position.set(-2.1, 4.1, -3.05); scene.add(win);
  const sky = box(1.9, 1.5, 0.05, glow(C.sky, 1.0), 0, 0, 0, win);
  for (const [w2, h2, x, y] of [[2.1, 0.12, 0, 0.8], [2.1, 0.12, 0, -0.8], [0.12, 1.7, -1.0, 0], [0.12, 1.7, 1.0, 0], [0.08, 1.5, 0, 0]] as number[][]) box(w2, h2, 0.14, mat(C.ivory), x, y, 0.05, win);
  const moon = box(0.32, 0.32, 0.04, glow(C.moon, 1.4), 0.5, 0.35, 0.04, win);
  // pinboard + posters (colour only)
  box(1.6, 1.1, 0.06, mat(0x9b6a43), 1.9, 4.2, -3.07, scene);
  for (const [x, y, c] of [[1.55, 4.4, C.amber], [2.2, 4.0, C.cyan], [1.7, 3.95, C.paper]] as number[][]) box(0.42, 0.5, 0.03, mat(c), x, y, -3.0, scene);
  void back;
  return { sky, moon };
}

export function lamp(parent: THREE.Object3D, x: number, y: number, z: number) {
  const g = new THREE.Group(); g.position.set(x, y, z); parent.add(g);
  box(0.42, 0.08, 0.32, mat(0x2b2b35), 0, 0.04, 0, g); box(0.07, 0.95, 0.07, mat(0x2b2b35), 0, 0.5, 0, g);
  const shade = box(0.5, 0.28, 0.4, mat(C.amber, { emissive: new THREE.Color(C.amber), emissiveIntensity: 0.6 }), 0.18, 0.98, 0.05, g); shade.rotation.z = -0.35;
  const pl = new THREE.PointLight(0xffc27a, 6, 7, 1.6); pl.position.set(0.25, 0.75, 0.2); g.add(pl);
  return g;
}
export function cans(parent: THREE.Object3D, x: number, y: number, z: number, n = 3) {
  const geo = new THREE.CylinderGeometry(0.11, 0.11, 0.34, 8);
  for (let i = 0; i < n; i++) { const m = new THREE.Mesh(geo, mat([0x47e06a, 0xff4fa0, 0x47e06a][i % 3])); m.position.set(x + i * 0.26 - (i === 2 ? 0.12 : 0), y + 0.17, z + (i === 2 ? 0.25 : 0)); m.castShadow = true; parent.add(m);
    if (i === 2) { m.rotation.z = Math.PI / 2; m.position.y = y + 0.11; } }
}
export function book(parent: THREE.Object3D, x: number, y: number, z: number, c = 0x3d6fd6) {
  const g = new THREE.Group(); g.position.set(x, y, z); parent.add(g);
  box(0.9, 0.06, 0.65, mat(C.paper), -0.22, 0.05, 0, g).rotation.z = 0.06; box(0.9, 0.06, 0.65, mat(C.paper), 0.22, 0.05, 0, g).rotation.z = -0.06;
  box(1.84, 0.04, 0.7, mat(c), 0, 0.01, 0, g); return g;
}

export interface DormBeats { cram: number; amazing: number; genius: number; jenga: number; slippery: number; blocks: number; brain: number; thisW: number; monday: number; dur: number }
export const DORM = { deskH: 1.0, tower: v3(0.95, 1.0, 0.05), studentY: 0.62, studentZ: -1.25, n: 28 };
export function dormShot(b: DormBeats): S {
  const scene = new THREE.Scene(); const camera = new THREE.PerspectiveCamera(28, 9 / 16, 1, 120);
  const R = room(scene); lights(scene, 0xffd9a8, 1.3, 14);
  desk(3.6, 1.7, DORM.deskH, scene);
  // chair back
  box(1.1, 1.3, 0.14, mat(0x40455c), 0, 1.15, DORM.studentZ - 0.45, scene);
  const st = student(0x5a63d8, 0x2a1c14, C.skin1, { cap: false }); st.g.position.set(0, DORM.studentY, DORM.studentZ); scene.add(st.g);
  lamp(scene, -1.45, DORM.deskH, -0.45); cans(scene, -1.35, DORM.deskH, 0.35); const bk = book(scene, -0.35, DORM.deskH, 0.25);
  const T = new Tower(DORM.n, DORM.tower, v3(-0.35, DORM.deskH + 0.3, 0.25), 0.3); scene.add(T.mesh);
  T.build(b.cram + 0.1, b.genius + 0.6, (x) => 1 - Math.pow(1 - x, 1.6));
  const onDesk = rubble(10, v3(1.05, DORM.deskH, 0.15), 1.1, 1.2, 0.34, 7), onFloor = rubble(40, v3(0.4, 0, 1.75), 4.2, 1.4, 0.34, 9);
  T.crumble(b.thisW + 0.05, (i) => (i % 5 === 0 ? onDesk(i / 5) : onFloor(i)), 0.55);
  T.pull = 12; T.pullT0 = b.jenga - 0.1; T.pullT1 = b.blocks + 0.4; T.pullDir.set(-0.26, 0, 0);
  T.bonk = DORM.n - 2; const headTop = v3(0, DORM.studentY + 0.88 + 0.78 + 0.17, DORM.studentZ); T.head = headTop; T.land[T.bonk] = onFloor(39);
  // sparkles (genius)
  const spark = new THREE.InstancedMesh(new THREE.BoxGeometry(0.08, 0.08, 0.08), glow(0xfff2a8, 1.8), 8); spark.frustumCulled = false; scene.add(spark);
  const dizzy = new THREE.InstancedMesh(new THREE.BoxGeometry(0.09, 0.09, 0.09), glow(C.amber, 1.6), 5); dizzy.frustumCulled = false; scene.add(dizzy);
  const m4 = new THREE.Matrix4();
  const cam = (lt: number): CamPose => ({
    pos: path([[-0.4, v3(1.6, 3.4, 16.4)], [b.genius, v3(1.0, 3.7, 16.0)], [b.blocks, v3(0.6, 3.3, 14.8)], [b.thisW - 0.2, v3(0.7, 3.5, 16.4)], [b.dur + 0.5, v3(0.3, 3.2, 15.4)]], lt),
    look: path([[0, v3(0.25, 2.1, 0)], [b.genius + 0.5, v3(0.3, 2.25, 0)], [b.thisW + 0.6, v3(0.3, 2.0, 0.3)], [b.dur, v3(0.3, 1.9, 0.3)]], lt), fov: 28 });
  const head0 = st.head.position.clone();
  return {
    id: "dorm", scene, camera, cam,
    essentials: [
      { name: "student", obj: st.head },
      { name: "tower", obj: T.mesh, when: (lt) => lt > b.cram + 1 && lt < b.thisW },
      { name: "rubble", obj: T.mesh, when: (lt) => lt > b.thisW + 1.4 },
    ],
    checks: [(lt) => (T.height(lt) + DORM.deskH > 5.4 ? `tower too tall ${T.height(lt).toFixed(2)}` : null)],
    update(lt) {
      applyCam(camera, cam(lt));
      const wob = (clamp((lt - b.slippery) / 1.5) * 0.45 + clamp((lt - b.brain) / 0.6) * 0.55) * (lt < b.thisW + 0.1 ? 1 : 0);
      T.update(lt, wob);
      // student: types/scribbles, eyes glow from "amazing", bonk recoil, dazed
      const bonk = T.bonkTime(); const hit = lt - bonk;
      const busy = lt < b.thisW ? 1 : 0;
      st.armR.rotation.x = -0.9 + Math.sin(lt * 14) * 0.18 * busy; st.armL.rotation.x = -0.9 + Math.sin(lt * 13 + 1) * 0.12 * busy;
      // genius: right arm punches up
      const gArm = clamp((lt - b.genius) / 0.25) * (1 - clamp((lt - b.genius - 0.9) / 0.3));
      st.armR.rotation.x = lerp(st.armR.rotation.x, -2.9, gArm); st.armR.rotation.z = lerp(0, 0.25, gArm);
      // Jenga: carefully reaching for a block in the middle of the tower (held until the collapse)
      const reach = clamp((lt - (b.jenga - 0.5)) / 0.4) * (1 - clamp((lt - b.thisW) / 0.2));
      st.armR.rotation.x = lerp(st.armR.rotation.x, -1.25, reach); st.armR.rotation.z = lerp(st.armR.rotation.z, 0.75, reach);
      const glowK = clamp((lt - b.amazing) / 0.3) * (1 - clamp((lt - bonk) / 0.1));
      st.eyeMat.emissive.setRGB(0.39 * glowK * 2.2, 0.9 * glowK * 2.2, 1.0 * glowK * 2.2);
      st.head.position.copy(head0);
      if (hit > 0) { const k = Math.exp(-hit * 6); st.head.position.y = head0.y - Math.sin(Math.min(hit, 0.2) * Math.PI / 0.4) * 0.12 * (hit < 0.4 ? 1 : 0); st.head.rotation.z = Math.sin(hit * 9) * 0.2 * k + (hit > 0.4 ? Math.sin(lt * 2.4) * 0.06 : 0); }
      else st.head.rotation.z = 0;
      // dazed eyes: squash to lines
      const dz = clamp(hit / 0.12); st.eyes.forEach((e) => e.scale.set(1 + dz * 0.6, 1 - dz * 0.75, 1));
      // sparkles around his head on "genius"
      const sp = clamp((lt - b.genius) / 0.2) * (1 - clamp((lt - b.genius - 1.2) / 0.3));
      for (let i = 0; i < 8; i++) { const a = i / 8 * Math.PI * 2 + lt * 2; const r = 0.75 + 0.1 * Math.sin(lt * 5 + i);
        m4.compose(v3(Math.cos(a) * r, DORM.studentY + 1.95 + Math.sin(lt * 4 + i) * 0.15, DORM.studentZ + Math.sin(a) * r * 0.5), new THREE.Quaternion(), v3(1, 1, 1).multiplyScalar(Math.max(1e-4, sp * (0.7 + 0.3 * Math.sin(lt * 9 + i))))); spark.setMatrixAt(i, m4); }
      spark.instanceMatrix.needsUpdate = true;
      // dizzy stars after the bonk
      const dzs = clamp((hit - 0.35) / 0.3);
      for (let i = 0; i < 5; i++) { const a = i / 5 * Math.PI * 2 + lt * 3.2;
        m4.compose(v3(Math.cos(a) * 0.5, headTop.y + 0.12, DORM.studentZ + Math.sin(a) * 0.32), new THREE.Quaternion(), v3(1, 1, 1).multiplyScalar(Math.max(1e-4, dzs))); dizzy.setMatrixAt(i, m4); }
      dizzy.instanceMatrix.needsUpdate = true;
      // window: night -> Monday dawn
      const dawn = smoother(clamp((lt - b.monday) / 0.8));
      (R.sky.material as THREE.MeshBasicMaterial).color.set(C.sky).lerp(new THREE.Color(C.dawn), dawn).multiplyScalar(1.0);
      R.moon.visible = dawn < 0.5;
      void bk;
    },
  };
}
