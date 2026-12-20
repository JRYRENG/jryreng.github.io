// The weekend plan on a turntable of three day-dioramas: FRI (study a bit, then SLEEP, phone off),
// SAT (friends quiz each other with flashcards, notes closed), SUN (again) -> their tower grows and locks in.
import * as THREE from "three";
import { CamPose, applyCam, clamp, lerp, path, smoother, v3 } from "../../../engine/util";
import { C, S, Tower, box, desk, glow, lights, mat, pop, student } from "./kit";
import { book } from "./dorm";

function bed(parent: THREE.Object3D) {
  const g = new THREE.Group(); parent.add(g);
  box(2.4, 0.4, 1.3, mat(C.wood2), 0, 0.2, 0, g); box(2.3, 0.22, 1.22, mat(0xe9e4d6), 0, 0.5, 0, g);
  box(1.6, 0.18, 1.26, mat(0x5a63d8), 0.35, 0.62, 0, g); box(0.5, 0.18, 0.8, mat(C.paper), -0.85, 0.66, 0, g);
  box(0.16, 0.9, 1.3, mat(C.wood2), -1.2, 0.45, 0, g);
  return g;
}

export interface WeekendBeats { plan: number; friday: number; sleep: number; actually: number; saturday: number; quiz: number; notes: number; sunday: number; again: number; same: number; sticks: number; dur: number }
export function weekendShot(b: WeekendBeats): S {
  const scene = new THREE.Scene(); const camera = new THREE.PerspectiveCamera(28, 9 / 16, 1, 120);
  scene.background = new THREE.Color(0x22243a);
  lights(scene, 0xfff0d8, 1.9, 16);
  // turntable: three wedges at 0, 120, 240 degrees
  const table = new THREE.Group(); scene.add(table);
  const disc = new THREE.Mesh(new THREE.CylinderGeometry(4.4, 4.5, 0.4, 36), mat(0x3a3350)); disc.position.y = -0.2; disc.receiveShadow = true; table.add(disc);
  const day = (k: number) => { const g = new THREE.Group(); const a = -k * (Math.PI * 2 / 3); g.position.set(Math.sin(a) * 2.3, 0, Math.cos(a) * 2.3); g.rotation.y = a; table.add(g); return g; };
  // FRIDAY: desk with book -> bed, student asleep, phone face-down
  const fri = day(0);
  const fDesk = new THREE.Group(); fri.add(fDesk); fDesk.position.set(0, 0, 0.1); desk(1.8, 1.0, 0.85, fDesk); book(fDesk, 0, 0.85, 0.15);
  const studying = student(0x5a63d8, 0x2a1c14, C.skin1); studying.g.position.set(0, 0.45, -0.75); studying.g.scale.setScalar(0.85); fDesk.add(studying.g);
  const fBed = bed(fri); fBed.position.set(0.1, 0, 0.1);
  const sleeper = student(0x5a63d8, 0x2a1c14, C.skin1); sleeper.g.rotation.z = Math.PI / 2; sleeper.g.position.set(0.65, 0.98, 0.12); sleeper.g.scale.setScalar(0.9); sleeper.armL.visible = false; sleeper.armR.visible = false; fri.add(sleeper.g);
  const ph = box(0.22, 0.04, 0.4, glow(0x9fd0ff, 1.4), 1.25, 0.66, -0.45, fri); // phone on the duvet edge
  const zz = new THREE.InstancedMesh(new THREE.BoxGeometry(0.16, 0.16, 0.05), glow(0xbfd1ff, 1.4), 3); zz.frustumCulled = false; fri.add(zz);
  // SATURDAY + SUNDAY: three friends round a table
  const friends = (g: THREE.Group) => {
    desk(1.8, 1.2, 0.75, g);
    const f = [student(0x5a63d8, 0x2a1c14, C.skin1), student(0xd8573f, 0x6b3b1e, C.skin2, { cap: true }), student(0x2fa37a, 0x111111, C.skin3, { long: true })];
    const pos = [[-1.25, -0.1, 0.0, Math.PI / 2], [0, -0.85, 0, 0], [1.25, -0.1, 0, -Math.PI / 2]];
    f.forEach((s, i) => { s.g.position.set(pos[i][0], 0.45, pos[i][1]); s.g.rotation.y = pos[i][3]; s.g.scale.setScalar(0.85); g.add(s.g); });
    const notes = box(0.7, 0.05, 0.5, mat(0x3d6fd6), 0.45, 0.78, 0.25, g); // closed notebook
    const card = box(0.42, 0.03, 0.3, mat(C.paper, { roughness: 1 }), 0, 1.2, 0, g);
    return { f, notes, card };
  };
  const sat = day(1), sun = day(2);
  const S1 = friends(sat), S2 = friends(sun);
  // loop arrow above Sunday
  const arrow = new THREE.Mesh(new THREE.TorusGeometry(0.42, 0.07, 6, 18, Math.PI * 1.6), glow(C.amber, 1.4)); arrow.position.set(0, 2.5, 0); sun.add(arrow);
  const head = new THREE.Mesh(new THREE.ConeGeometry(0.16, 0.3, 4), glow(C.amber, 1.4)); arrow.add(head); head.position.set(0.42, 0, 0); head.rotation.z = Math.PI;
  // their shared tower (Sunday, back of the table) grows over the weekend
  const T = new Tower(20, v3(0, 0.75, 0.15), v3(0, 1.3, 0.2), 0.27); sun.add(T.mesh);
  const turn = (lt: number) => {               // yaw of the turntable: FRI faces camera, then SAT, then SUN
    const k1 = smoother(clamp((lt - (b.saturday - 0.55)) / 0.6)), k2 = smoother(clamp((lt - (b.sunday - 0.5)) / 0.6));
    return (k1 + k2) * (Math.PI * 2 / 3);
  };
  for (let i = 0; i < 20; i++) T.appear[i] = i < 8 ? b.quiz + i * 0.22 : (i < 12 ? b.again + (i - 8) * 0.15 : b.same + (i - 12) * 0.16);
  const cam = (lt: number): CamPose => ({ pos: path([[-0.5, v3(0, 5.6, 16.0)], [b.same, v3(0, 5.4, 15.4)], [b.dur + 0.5, v3(0, 5.8, 14.4)]], lt), look: path([[0, v3(0, 0.55, 2.0)], [b.same, v3(0, 0.85, 2.0)], [b.dur, v3(0, 1.35, 2.0)]], lt), fov: 28 });
  const m4 = new THREE.Matrix4();
  return {
    id: "weekend", scene, camera, cam,
    essentials: [{ name: "friday", obj: fBed, when: (lt) => lt > b.friday && lt < b.saturday - 0.6 }, { name: "saturday", obj: S1.notes, when: (lt) => lt > b.saturday + 0.2 && lt < b.sunday - 0.6 }, { name: "sunday tower", obj: T.mesh, when: (lt) => lt > b.again + 0.3 }],
    checks: [],
    update(lt) {
      applyCam(camera, cam(lt));
      table.rotation.y = turn(lt);
      // only the day facing the camera is shown (the others shrink away as they turn off)
      [fri, sat, sun].forEach((g, k) => { const a = table.rotation.y - k * (Math.PI * 2 / 3); const f = clamp((Math.cos(a) - 0.2) / 0.6); g.scale.setScalar(Math.max(1e-4, smoother(f))); });
      // FRIDAY: study a bit (book glows), then lights off -> sleep; "actually sleep": phone screen goes dark
      // desk + book first, then the bed takes its place on "sleep"
      const toBed = clamp((lt - (b.sleep - 0.35)) / 0.3);
      fDesk.scale.setScalar(Math.max(1e-4, 1 - smoother(toBed))); fBed.scale.setScalar(Math.max(1e-4, pop(lt, b.sleep - 0.3)));
      const st0 = studying; st0.g.visible = toBed < 1; st0.armR.rotation.x = -0.9 + Math.sin(lt * 6) * 0.2;
      const sl = clamp((lt - b.sleep + 0.2) / 0.3);
      sleeper.g.visible = sl > 0; sleeper.g.scale.setScalar(Math.max(1e-4, pop(lt, b.sleep - 0.25) * 0.9));
      (ph.material as THREE.MeshBasicMaterial).color.set(lt > b.actually + 0.3 ? 0x101018 : 0x9fd0ff).multiplyScalar(lt > b.actually + 0.3 ? 1 : 1.4);
      ph.rotation.x = lt > b.actually + 0.3 ? Math.PI : 0;
      for (let i = 0; i < 3; i++) { const u = ((lt - b.actually) * 0.8 + i / 3) % 1; const on = lt > b.actually ? 1 : 0;
        m4.compose(v3(-0.6 + u * 0.5, 1.5 + u * 1.0, 0.2), new THREE.Quaternion(), v3(1, 1, 1).multiplyScalar(Math.max(1e-4, on * Math.sin(u * Math.PI)))); zz.setMatrixAt(i, m4); }
      zz.instanceMatrix.needsUpdate = true;
      // SAT/SUN: a flashcard flips between friends; notes stay shut
      for (const [k, Sx] of [S1, S2].entries()) {
        const t0 = k ? b.again : b.quiz; const u = Math.max(0, lt - t0);
        const who = Math.floor(u / 0.6) % 3; const f = (u % 0.6) / 0.6;
        const a = [v3(-0.8, 1.25, 0), v3(0, 1.25, -0.55), v3(0.8, 1.25, 0)];
        const p = a[who].clone().lerp(a[(who + 1) % 3], smoother(f)); p.y += Math.sin(f * Math.PI) * 0.35;
        Sx.card.position.copy(p); Sx.card.rotation.z = f * Math.PI * 2; Sx.card.visible = lt > t0;
        Sx.f.forEach((s, i) => { const up = i === (who + 1) % 3 ? Math.sin(f * Math.PI) : 0; s.armR.rotation.x = lerp(-0.6, -2.2, up); });
        // cheer when it sticks (Sunday)
        if (k === 1) { const ch = clamp((lt - b.sticks) / 0.25); Sx.f.forEach((s) => { s.armL.rotation.x = lerp(s.armL.rotation.x, -2.9, ch); s.armR.rotation.x = lerp(s.armR.rotation.x, -2.9, ch); }); }
      }
      arrow.rotation.z = -(lt - b.again) * 3 * (lt > b.again ? 1 : 0); arrow.scale.setScalar(Math.max(1e-4, pop(lt, b.again - 0.1)));
      T.update(lt);
      // lock-in pulse on "sticks"
      const pulse = Math.exp(-Math.max(0, lt - b.sticks) * 3) * (lt > b.sticks ? 1 : 0);
      T.mesh.scale.setScalar(1 + pulse * 0.06);
    },
  };
}
