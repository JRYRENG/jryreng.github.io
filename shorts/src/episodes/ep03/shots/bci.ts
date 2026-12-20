// FUTURE CONCEPT (not shown by the Meta study): limited neural signal + camera context -> an AI assistant
// proposes one action -> the person confirms -> an (original) robotic gripper picks up a cube.
import * as THREE from "three";
import { CamPose, applyCam, clamp, path, smooth, smoother, v3 } from "../../../engine/util";
import { makeBrain } from "./brain";
import { C, Check, S, box, glow, mat, studio } from "./kit";

const TABLE_Y = 1.0, CUBE = 0.5, CUBE_X = -0.9, Z = 0.3;
const SH = v3(1.6, 1.75, Z), L1 = 1.7, L2 = 1.5, WRIST = 0.32;          // shoulder pivot, link lengths
const PALM_T = 0.12, FING_L = 0.46, FING_T = 0.08, OPEN = 0.5, CLOSED = CUBE / 2 + FING_T / 2;
const GRASP_Y = TABLE_Y + CUBE / 2 + FING_L / 2 + PALM_T / 2 + WRIST;  // finger centres level with the cube centre (tips 2 cm above the table)

/** 2-link planar IK (elbow up) for wrist point w in the arm's x-y plane. */
function ik(w: THREE.Vector3) {
  const dx = w.x - SH.x, dy = w.y - SH.y, d = Math.min(Math.hypot(dx, dy), L1 + L2 - 1e-3);
  const q2 = Math.acos(clamp((d * d - L1 * L1 - L2 * L2) / (2 * L1 * L2), -1, 1));
  const a1 = Math.atan2(dy, dx) - Math.atan2(L2 * Math.sin(q2), L1 + L2 * Math.cos(q2));  // elbow above the line to the target
  return { a1, a2: a1 + q2 };
}

function makeArm(ghost: boolean) {
  const m = ghost ? new THREE.MeshBasicMaterial({ color: new THREE.Color(C.cyan).multiplyScalar(1.2), transparent: true, opacity: 0.32, depthWrite: false })
    : mat(C.ivory, { roughness: 0.6 });
  const joint = ghost ? m : mat(C.graphite2);
  const g = new THREE.Group();
  if (!ghost) { box(0.7, 0.12, 0.7, mat(C.graphite2), SH.x, TABLE_Y + 0.06, Z, g); box(0.36, SH.y - TABLE_Y - 0.12, 0.36, mat(C.ivory2), SH.x, (SH.y + TABLE_Y + 0.12) / 2, Z, g); }
  const l1 = box(L1, 0.2, 0.22, m, 0, 0, 0, g); l1.geometry.translate(L1 / 2, 0, 0);
  const l2 = box(L2, 0.17, 0.2, m, 0, 0, 0, g); l2.geometry.translate(L2 / 2, 0, 0);
  const j1 = box(0.3, 0.3, 0.3, joint, 0, 0, 0, g), j2 = box(0.26, 0.26, 0.26, joint, 0, 0, 0, g);
  const palm = new THREE.Group(); g.add(palm);
  box(0.8, PALM_T, 0.3, m, 0, 0, 0, palm); box(0.14, WRIST, 0.14, joint, 0, PALM_T / 2 + WRIST / 2, 0, palm);
  const fL = box(FING_T, FING_L, 0.24, ghost ? m : mat(C.amber), 0, -PALM_T / 2 - FING_L / 2, 0, palm);
  const fR = box(FING_T, FING_L, 0.24, ghost ? m : mat(C.amber), 0, -PALM_T / 2 - FING_L / 2, 0, palm);
  const pose = (w: THREE.Vector3, open: number) => {
    const { a1, a2 } = ik(w);
    l1.position.copy(SH); l1.rotation.set(0, 0, a1); j1.position.copy(SH);
    const el = SH.clone().add(v3(Math.cos(a1) * L1, Math.sin(a1) * L1, 0));
    l2.position.copy(el); l2.rotation.set(0, 0, a2); j2.position.copy(el);
    palm.position.copy(w).add(v3(0, -WRIST, 0));
    const gap = CLOSED + (OPEN - CLOSED) * open; fL.position.x = -gap; fR.position.x = gap;
  };
  return { g, pose, palm, fL, fR, l1, l2 };
}

export interface BciBeats { bci: number; instead: number; person: number; limited: number; context: number; interpret: number; confirm: number; go: number; comm: number; prost: number; dur: number }
export function bciShot(b: BciBeats): S {
  const scene = new THREE.Scene(); const camera = new THREE.PerspectiveCamera(28, 9 / 16, 1, 140);
  studio(scene, 60);
  box(4.6, 0.3, 2.6, mat(0x4b4f58), 0.25, TABLE_Y - 0.15, Z, scene);
  for (const [x, z] of [[-1.85, -0.8], [2.35, -0.8], [-1.85, 1.4], [2.35, 1.4]]) box(0.16, TABLE_Y - 0.3, 0.16, mat(C.graphite2), x, (TABLE_Y - 0.3) / 2, z, scene);
  const cube = box(CUBE, CUBE, CUBE, mat(C.teal, { emissive: C.teal, emissiveIntensity: 0.15 }), CUBE_X, TABLE_Y + CUBE / 2, Z, scene);
  const arm = makeArm(false), ghost = makeArm(true); scene.add(arm.g, ghost.g);
  // person's brain (illustrative) and the AI assistant node, linked to the arm
  const brain = makeBrain(0.18, 4); brain.g.scale.setScalar(0.4); brain.mesh.castShadow = false; brain.g.position.set(-1.25, 4.6, 0); scene.add(brain.g);
  const ai = new THREE.Group(); ai.position.set(1.25, 4.4, 0); scene.add(ai);
  const aiCore = box(0.6, 0.6, 0.6, mat(C.ivory), 0, 0, 0, ai); const aiEye = box(0.3, 0.3, 0.04, glow(C.amber, 1.2), 0, 0, 0.32, ai);
  const ring = new THREE.Mesh(new THREE.RingGeometry(0.48, 0.58, 32, 1, 0, Math.PI * 2), glow(C.amber, 1.5, { side: THREE.DoubleSide })); ai.add(ring); ring.position.z = 0.05;
  const lineMat = new THREE.LineDashedMaterial({ color: 0x8a90a0, dashSize: 0.12, gapSize: 0.08 });
  const wire1 = new THREE.Line(new THREE.BufferGeometry().setFromPoints([v3(-0.6, 4.55, 0), v3(0.9, 4.42, 0)]), lineMat); wire1.computeLineDistances(); scene.add(wire1);
  const wire2 = new THREE.Line(new THREE.BufferGeometry().setFromPoints([v3(1.35, 4.05, 0), SH.clone().add(v3(0, 0.2, -Z))]), lineMat); wire2.computeLineDistances(); scene.add(wire2);
  // the old way: a long queue of explicit step-by-step commands (fades away)
  const steps = Array.from({ length: 8 }, (_, i) => box(0.18, 0.18, 0.05, glow(C.violet, 1.1, { transparent: true, opacity: 0 }), -0.55 + i * 0.19, 4.95, 0.05, scene));
  // sparse neural pulses
  const pulses = Array.from({ length: 3 }, () => box(0.14, 0.14, 0.14, glow(C.cyan, 2.2), 0, 0, 0, scene));
  // camera context: translucent view cone from the AI node onto the cube
  const coneLen = 3.9;
  const cone = new THREE.Mesh(new THREE.ConeGeometry(0.75, coneLen, 4, 1, true), new THREE.MeshBasicMaterial({ color: new THREE.Color(C.teal).multiplyScalar(1.2), transparent: true, opacity: 0, side: THREE.DoubleSide, depthWrite: false }));
  scene.add(cone);
  const pathPts = Array.from({ length: 14 }, () => box(0.07, 0.07, 0.07, glow(C.cyan, 1.8, { transparent: true, opacity: 0 }), 0, 0, 0, scene));
  // arm choreography (wrist targets)
  const REST = v3(0.95, 3.0, Z), HOVER = v3(CUBE_X, GRASP_Y + 0.75, Z), GRASP = v3(CUBE_X, GRASP_Y, Z), LIFT = v3(CUBE_X + 0.2, GRASP_Y + 0.55, Z);
  const g0 = b.go, g1 = g0 + 0.9, g2 = g1 + 0.6, g3 = g2 + 0.35, g4 = g3 + 0.8;
  const wrist = (lt: number) => path([[g0, REST], [g1, HOVER], [g2, GRASP], [g3, GRASP], [g4, LIFT]], lt);
  const openAmt = (lt: number) => (lt < g2 ? 1 : 1 - smooth((lt - g2) / (g3 - g2)));
  const grasped = (lt: number) => lt >= g3;
  const cubeOffset = v3(0, -(PALM_T / 2 + FING_L / 2), 0);
  const cam = (lt: number): CamPose => ({ pos: path([[-0.6, v3(-1.5, 8.2, 22.6)], [b.go, v3(-0.8, 7.9, 22.0)], [b.dur + 0.6, v3(-0.3, 7.6, 21.4)]], lt), look: path([[-0.6, v3(0.3, 2.62, 0)], [b.dur + 0.6, v3(0.3, 2.58, 0)]], lt), fov: 28 });
  // ---- geometry checks
  const v = new THREE.Vector3();
  const cubeBox = () => new THREE.Box3().setFromObject(cube);
  const fingersVsCube: Check = (lt) => {
    const cb = cubeBox().expandByScalar(-1e-3);
    for (const f of [arm.fL, arm.fR]) { const fb = new THREE.Box3().setFromObject(f); if (fb.intersectsBox(cb)) return `finger penetrates cube (lt ${lt.toFixed(2)})`; }
    return null;
  };
  const armAboveTable: Check = () => {
    for (const o of [arm.l1, arm.l2, arm.palm, arm.fL, arm.fR]) { const bb = new THREE.Box3().setFromObject(o); if (bb.min.y < TABLE_Y - 1e-3) return "arm below table top"; }
    return null;
  };
  const linksVsCube: Check = () => { const cb = cubeBox(); for (const o of [arm.l1, arm.l2]) { const m = o as THREE.Mesh; const pos = m.geometry.attributes.position;
      for (let i = 0; i < pos.count; i++) { v.fromBufferAttribute(pos, i).applyMatrix4(m.matrixWorld); if (cb.containsPoint(v)) return "link inside cube"; } } return null; };
  const cubeSupported: Check = (lt) => { if (grasped(lt)) { const gap = arm.fR.getWorldPosition(new THREE.Vector3()).x - cube.position.x; return Math.abs(gap - CLOSED) > 1e-3 ? "cube not held between fingers" : null; }
    return Math.abs(cube.position.y - CUBE / 2 - TABLE_Y) > 1e-3 ? "cube floating" : null; };
  return {
    id: "bci", scene, camera, cam,
    essentials: [{ name: "arm+table", obj: arm.g }, { name: "cube", obj: cube }, { name: "brain icon", obj: brain.mesh }, { name: "AI node", obj: aiCore }],
    checks: [fingersVsCube, armAboveTable, linksVsCube, cubeSupported],
    update(lt) {
      applyCam(camera, cam(lt)); scene.updateMatrixWorld();
      brain.g.rotation.y = 0.6 + lt * 0.2; brain.update(lt * 0.8 + 2, 99, lt > b.limited - 0.2 ? 1 : 0.35);
      const w = wrist(lt); arm.pose(w, openAmt(lt));
      arm.g.updateMatrixWorld(true);
      if (grasped(lt)) cube.position.copy(arm.palm.position).add(cubeOffset); else cube.position.set(CUBE_X, TABLE_Y + CUBE / 2, Z);
      // ghost = the AI's proposed grasp, shown before the real move
      const gv = clamp((lt - b.interpret) / 0.4) * (1 - clamp((lt - g2) / 0.5));
      ghost.g.visible = gv > 0.01; ghost.pose(GRASP, 0.0);
      ghost.g.traverse((o) => { const mm = (o as THREE.Mesh).material as THREE.MeshBasicMaterial; if (mm && mm.transparent) mm.opacity = 0.32 * gv; });
      // dotted proposed path
      pathPts.forEach((p, i) => { const u = i / (pathPts.length - 1); const q = path([[0, REST], [0.6, HOVER], [1, GRASP]], u); p.position.copy(q);
        (p.material as THREE.MeshBasicMaterial).opacity = gv * clamp((lt - b.interpret - u * 0.5) / 0.2); });
      // instruction queue: appears, then dissolves when "limited" signals take over
      steps.forEach((s, i) => { (s.material as THREE.MeshBasicMaterial).opacity = clamp((lt - b.instead - i * 0.08) / 0.2) * (1 - clamp((lt - b.person - i * 0.05) / 0.4)); s.visible = (s.material as THREE.MeshBasicMaterial).opacity > 0.01; });
      // three sparse pulses brain -> AI
      pulses.forEach((p, i) => { const u = (lt - b.limited - i * 0.55) / 0.9; p.visible = u > 0 && u < 1 && lt < b.go + 2;
        p.position.copy(v3(-0.6, 4.55, 0).lerp(v3(0.9, 4.42, 0), clamp(u))); });
      // context cone onto the cube
      const cu = clamp((lt - b.context) / 0.4) * (1 - clamp((lt - g1) / 0.6));
      const from = ai.position.clone().add(v3(0, -0.3, 0)), to = v3(CUBE_X, TABLE_Y + 0.1, Z);
      const dir = to.clone().sub(from); cone.position.copy(from).addScaledVector(dir, 0.5); cone.scale.set(1, dir.length() / coneLen, 1);
      cone.quaternion.setFromUnitVectors(v3(0, -1, 0), dir.normalize()); (cone.material as THREE.MeshBasicMaterial).opacity = 0.22 * cu; cone.visible = cu > 0.01;
      // confirmation ring fills (amber) then turns teal on confirm
      const fill = clamp((lt - b.confirm) / 0.7);
      ring.geometry.dispose(); ring.geometry = new THREE.RingGeometry(0.48, 0.58, 32, 1, Math.PI / 2, -Math.max(0.001, fill) * Math.PI * 2);
      (ring.material as THREE.MeshBasicMaterial).color.set(fill >= 1 ? C.teal : C.amber).multiplyScalar(1.6); ring.visible = lt > b.confirm - 0.05 && lt < g4 + 1.5;
      (aiEye.material as THREE.MeshBasicMaterial).color.set(lt > b.context ? C.teal : C.amber).multiplyScalar(1.2 + 0.4 * Math.sin(lt * 4));
      scene.updateMatrixWorld();
    },
  };
}
