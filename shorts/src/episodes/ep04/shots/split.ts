// Cram vs spaced: same flashcards, two schedules. Left: one big pile, tower shoots up and collapses.
// Right: four small sessions, the tower grows a little each day and stays. Then the crammer's confident thumbs-up.
import * as THREE from "three";
import { CamPose, applyCam, clamp, lerp, path, v3 } from "../../../engine/util";
import { C, S, Tower, box, desk, glow, lights, mat, rubble, student } from "./kit";

function cards(parent: THREE.Object3D, n: number, x: number, y: number, z: number) {
  const g = new THREE.Group(); g.position.set(x, y, z); parent.add(g);
  for (let i = 0; i < n; i++) { const c = box(0.5, 0.035, 0.34, mat(i % 2 ? C.paper : 0xfff6d6, { roughness: 1 }), Math.sin(i * 7.3) * 0.04, 0.02 + i * 0.04, Math.cos(i * 5.1) * 0.03, g); c.rotation.y = Math.sin(i * 3.1) * 0.15; }
  return g;
}

export interface SplitBeats { spreading: number; beat: number; nine: number; most: number; swore: number; confidently: number; incorrectly: number; dur: number }
export const SPLIT = { L: -1.45, R: 1.45, deskH: 0.9 };
export function splitShot(b: SplitBeats): S {
  const scene = new THREE.Scene(); const camera = new THREE.PerspectiveCamera(28, 9 / 16, 1, 120);
  scene.background = new THREE.Color(0x23243c);
  const floor = new THREE.Mesh(new THREE.PlaneGeometry(40, 40), mat(C.floor)); floor.rotation.x = -Math.PI / 2; floor.receiveShadow = true; scene.add(floor);
  lights(scene, 0xffe2b8, 1.7, 14);
  // divider
  box(0.08, 3.2, 2.6, glow(0x3b3e5c, 1.0), 0, 1.6, -0.3, scene);
  const sides = [SPLIT.L, SPLIT.R].map((x, k) => {
    const g = new THREE.Group(); g.position.x = x; scene.add(g);
    desk(2.6, 1.3, SPLIT.deskH, g);
    const st = student(k ? 0x2fa37a : 0xd8573f, k ? 0x111111 : 0x6b3b1e, k ? C.skin3 : C.skin2, { cap: k === 0, long: k === 1 });
    st.g.position.set(-0.55, 0.55, -0.95); g.add(st.g);
    box(0.9, 1.1, 0.12, mat(0x40455c), -0.55, 1.0, -1.35, g);
    return { g, st };
  });
  // left: one big pile of cards; right: four small piles, one per day
  const big = cards(sides[0].g, 24, -0.6, SPLIT.deskH, 0.3);
  const small = [0, 1, 2, 3].map((i) => cards(sides[1].g, 6, -0.95 + i * 0.42, SPLIT.deskH, 0.42 - (i % 2) * 0.1));
  small.forEach((s) => s.scale.setScalar(0.82));
  const n = 16;
  const TL = new Tower(n, v3(SPLIT.L + 0.45, SPLIT.deskH, 0.05), v3(SPLIT.L - 0.6, SPLIT.deskH + 0.9, 0.3), 0.3);
  const TR = new Tower(n, v3(SPLIT.R + 0.4, SPLIT.deskH, 0.05), v3(SPLIT.R - 0.6, SPLIT.deskH + 0.6, 0.4), 0.3);
  scene.add(TL.mesh, TR.mesh);
  TL.build(b.spreading - 0.2, b.spreading + 1.0);                              // all at once
  const days = [b.spreading, b.spreading + 0.9, b.spreading + 1.8, b.spreading + 2.7];
  for (let i = 0; i < n; i++) TR.appear[i] = days[Math.floor(i / 4)] + (i % 4) * 0.12;   // one layer per session
  const lf = rubble(16, v3(SPLIT.L + 0.1, 0, 1.25), 2.4, 1.0, 0.3, 3);
  TL.crumble(b.beat + 0.1, lf, 0.4);
  const cam = (lt: number): CamPose => ({ pos: path([[-0.5, v3(0, 4.2, 21.5)], [b.most, v3(0, 4.0, 20.6)], [b.dur + 0.5, v3(-0.12, 3.9, 20.8)]], lt), look: path([[0, v3(0, 1.6, 0)], [b.dur, v3(-0.12, 1.55, 0)]], lt), fov: 28 });
  return {
    id: "split", scene, camera, cam,
    essentials: [{ name: "left desk", obj: sides[0].st.head }, { name: "right desk", obj: sides[1].st.head }, { name: "right tower", obj: TR.mesh, when: (lt) => lt > days[3] + 0.6 }],
    checks: [],
    update(lt) {
      applyCam(camera, cam(lt));
      TL.update(lt, clamp((lt - (b.beat - 0.6)) / 0.5) * (lt < b.beat + 0.15 ? 1.2 : 0)); TR.update(lt);
      // card piles shrink as they become blocks
      big.scale.y = Math.max(0.05, 1 - clamp((lt - b.spreading + 0.2) / 1.2) * 0.9);
      small.forEach((s, i) => (s.scale.y = 0.82 * Math.max(0.05, 1 - clamp((lt - days[i]) / 0.5) * 0.9)));
      for (const [k, sd] of sides.entries()) { const st = sd.st;
        st.armR.rotation.x = -0.9 + Math.sin(lt * (k ? 6 : 15)) * 0.15; st.armL.rotation.x = -0.9 + Math.sin(lt * (k ? 5 : 13) + 1) * 0.1; st.armR.rotation.z = 0; }
      // the crammer: big confident thumbs-up on "swore"/"confidently" while his tower is rubble behind him
      const st = sides[0].st; const th = clamp((lt - b.swore + 0.1) / 0.25);
      st.armR.rotation.x = lerp(st.armR.rotation.x, -2.3, th); st.armR.rotation.z = lerp(0, 0.35, th);
      st.head.rotation.z = th * 0.12 + (lt > b.incorrectly ? Math.sin((lt - b.incorrectly) * 30) * 0.05 * Math.exp(-(lt - b.incorrectly) * 4) : 0);
      st.eyes.forEach((e) => e.scale.set(1, th > 0.5 ? 0.35 : 1, 1)); // smug squint
      // spaced student: calm nod each session
      const s2 = sides[1].st; s2.head.rotation.x = Math.max(0, Math.sin((lt - days[0]) * Math.PI / 0.9)) * 0.08;
    },
  };
}
