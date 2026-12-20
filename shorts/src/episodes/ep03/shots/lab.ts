// MRI lab: scanner (bore along x), sliding patient table, four volunteer figures, a small movie screen
// behind the bore; then the brain-volume shot with a sweeping slice and its flat axial panel.
import * as THREE from "three";
import { CamPose, applyCam, clamp, path, smoother, v3 } from "../../../engine/util";
import { makeBrain, SlicePanel } from "./brain";
import { C, Check, S, box, canvasTex, glow, mat, studio } from "./kit";

export const BORE = { cy: 1.75, r: 0.9, x0: -1.1, x1: 1.1 };
const TABLE_TOP = 1.1, TABLE_OUT = 2.55, TABLE_IN = 0.15;   // table centre x, out / in

function scanner(scene: THREE.Scene) {
  const g = new THREE.Group(); scene.add(g);
  const sh = new THREE.Shape(); const W = 1.85, H0 = 0.05, H1 = 3.45, rr = 0.45;
  sh.moveTo(-W + rr, H0); sh.lineTo(W - rr, H0); sh.quadraticCurveTo(W, H0, W, H0 + rr); sh.lineTo(W, H1 - rr);
  sh.quadraticCurveTo(W, H1, W - rr, H1); sh.lineTo(-W + rr, H1); sh.quadraticCurveTo(-W, H1, -W, H1 - rr); sh.lineTo(-W, H0 + rr); sh.quadraticCurveTo(-W, H0, -W + rr, H0);
  const hole = new THREE.Path(); hole.absarc(0, BORE.cy, BORE.r, 0, Math.PI * 2, true); sh.holes.push(hole);
  const geo = new THREE.ExtrudeGeometry(sh, { depth: BORE.x1 - BORE.x0, bevelEnabled: false, curveSegments: 20 });
  geo.rotateY(Math.PI / 2); geo.translate(BORE.x0, 0, 0);
  const housing = new THREE.Mesh(geo, mat(C.ivory)); housing.castShadow = true; housing.receiveShadow = true; g.add(housing);
  const liner = new THREE.Mesh(new THREE.CylinderGeometry(BORE.r, BORE.r, BORE.x1 - BORE.x0, 24, 1, true), mat(C.ivory2, { side: THREE.BackSide }));
  liner.rotation.z = Math.PI / 2; liner.position.set(0, BORE.cy, 0); g.add(liner);
  // teal accent ring on the front face
  const ring = new THREE.Mesh(new THREE.TorusGeometry(BORE.r + 0.12, 0.04, 6, 32), glow(C.teal, 1.4)); ring.rotation.y = Math.PI / 2; ring.position.set(BORE.x1 + 0.01, BORE.cy, 0); g.add(ring);
  // table base outside the bore
  box(2.0, 0.85, 0.7, mat(C.ivory2), 2.85, 0.425, 0, g);
  const table = new THREE.Group(); g.add(table);
  box(2.6, 0.1, 0.6, mat(0xf4f0e6), 0, -0.05, 0, table); box(2.6, 0.04, 0.62, glow(C.cyan, 0.9), 0, -0.11, 0, table);
  // patient lying on the table (head toward the bore)
  const pat = new THREE.Group(); table.add(pat);
  const skin = mat(0xe8c09a), gown = mat(0x9fb8d8);
  box(1.05, 0.26, 0.42, gown, -0.12, 0.13, 0, pat); box(0.62, 0.2, 0.36, mat(0x55627a), 0.72, 0.1, 0, pat);
  box(0.24, 0.24, 0.24, skin, -0.82, 0.13, 0, pat);
  box(0.36, 0.3, 0.42, mat(C.ivory2), -0.86, 0.15, 0, pat); // head coil around the head
  // small display behind the bore showing the movie (illustration)
  const tex = canvasTex(48, 32, (g2) => {
    g2.fillStyle = "#9fd6ff"; g2.fillRect(0, 0, 48, 32); g2.fillStyle = "#6dbf6a"; g2.fillRect(0, 18, 48, 14);
    g2.fillStyle = "#3d8fd0"; g2.fillRect(4, 20, 16, 6); g2.fillStyle = "#9a6a3e"; g2.fillRect(28, 17, 14, 3);
    g2.fillStyle = "#ffd23a"; g2.fillRect(34, 14, 3, 3); g2.fillStyle = "#e0573f"; g2.fillRect(22, 14, 3, 7);
  });
  const screen = new THREE.Group(); g.add(screen);
  box(0.08, 1.5, 0.08, mat(C.graphite2), 0, 0.75, 0, screen);
  box(0.06, 0.72, 1.06, mat(0x15171c), 0, 1.75, 0, screen);
  const disp = new THREE.Mesh(new THREE.PlaneGeometry(0.96, 0.64), new THREE.MeshBasicMaterial({ map: tex, color: 0xffffff })); disp.rotation.y = Math.PI / 2; disp.position.set(0.035, 1.75, 0); screen.add(disp);
  screen.position.set(BORE.x0 - 1.1, 0, 0);
  return { g, housing, table, pat, screen, disp };
}

function volunteer(color: number) {
  const g = new THREE.Group();
  box(0.36, 0.5, 0.26, mat(0x4a5470), 0, 0.25, 0, g); box(0.42, 0.55, 0.3, mat(color), 0, 0.78, 0, g); box(0.26, 0.26, 0.26, mat(0xe8c09a), 0, 1.2, 0, g);
  return g;
}

export interface LabBeats { meta: number; four: number; watched: number; movies: number; dur: number }
export function labShot(b: LabBeats): S {
  const scene = new THREE.Scene(); const camera = new THREE.PerspectiveCamera(30, 9 / 16, 0.5, 120);
  studio(scene, 50);
  const sc = scanner(scene);
  const vols = [0xe0573f, 0x2fb5b0, 0xffb347, 0x8f7fd6].map((c, i) => { const v = volunteer(c); v.position.set(-1.2 + i * 0.95, 0, 3.0); scene.add(v); return v; });
  const tableX = (lt: number) => TABLE_OUT + (TABLE_IN - TABLE_OUT) * smoother(clamp((lt - b.watched - 0.2) / 1.6));
  const cam = (lt: number): CamPose => ({
    pos: path([[-0.6, v3(9.8, 11.5, 24.5)], [b.four - 0.2, v3(8.6, 11.0, 25.5)], [b.dur + 0.6, v3(6.8, 9.0, 21.5)]], lt),
    look: path([[-0.6, v3(1.0, 1.4, 0.6)], [b.four - 0.2, v3(0.8, 1.3, 1.0)], [b.dur + 0.6, v3(0.6, 1.4, 0.8)]], lt), fov: 30 });
  // ---- containment: patient & table always inside the bore cylinder (with clearance) and on the table
  const v = new THREE.Vector3();
  const insideBore: Check = () => {
    let worst = 0;
    sc.pat.traverse((o) => { if (!(o as THREE.Mesh).isMesh) return; const m = o as THREE.Mesh; const pos = m.geometry.attributes.position;
      for (let i = 0; i < pos.count; i++) { v.fromBufferAttribute(pos, i).applyMatrix4(m.matrixWorld);
        if (v.x > BORE.x0 - 0.02 && v.x < BORE.x1 + 0.02) { const d = Math.hypot(v.y - BORE.cy, v.z) - (BORE.r - 0.06); worst = Math.max(worst, d); } } });
    return worst > 0 ? `patient intersects bore by ${worst.toFixed(3)}` : null;
  };
  const tableClear: Check = () => {
    let worst = 0;
    sc.table.children.slice(0, 2).forEach((m) => { const pos = (m as THREE.Mesh).geometry.attributes.position;
      for (let i = 0; i < pos.count; i++) { v.fromBufferAttribute(pos, i).applyMatrix4(m.matrixWorld);
        if (v.x > BORE.x0 && v.x < BORE.x1) worst = Math.max(worst, Math.hypot(v.y - BORE.cy, v.z) - (BORE.r - 0.03)); } });
    return worst > 0 ? `table intersects bore by ${worst.toFixed(3)}` : null;
  };
  const volsClear: Check = () => { for (const vo of vols) { if (!vo.visible) continue; const bb = new THREE.Box3().setFromObject(vo);
    if (bb.min.y < -1e-3) return "volunteer below floor"; if (bb.min.z < 1.85 + 0.05) return "volunteer touching scanner"; } return null; };
  return {
    id: "lab", scene, camera, cam,
    essentials: [{ name: "scanner", obj: sc.housing }, { name: "patient", obj: sc.pat, when: (lt) => lt > b.watched }, { name: "volunteers", obj: vols[3], when: (lt) => lt > b.four + 0.6 && lt < b.dur - 1.2 }, { name: "volunteers L", obj: vols[0], when: (lt) => lt > b.four + 0.6 && lt < b.dur - 1.2 }],
    checks: [insideBore, tableClear, volsClear],
    update(lt) {
      applyCam(camera, cam(lt));
      sc.table.position.set(tableX(lt), TABLE_TOP, 0);
      sc.pat.visible = lt > b.watched;
      vols.forEach((vo, i) => { const u = clamp((lt - b.four - i * 0.12) / 0.25); vo.visible = u > 0 && !(i === 0 && lt > b.watched); vo.scale.setScalar(0.001 + 0.999 * smoother(u)); });
      (sc.disp.material as THREE.MeshBasicMaterial).color.setScalar(lt > b.movies ? 1.6 : 0.25);
    },
  };
}

export interface BrainBeats { blood: number; dur: number }
export function brainShot(b: BrainBeats): S {
  const scene = new THREE.Scene(); const camera = new THREE.PerspectiveCamera(26, 9 / 16, 1, 120);
  studio(scene, 60, 0xfff1dc, false);
  const brain = makeBrain(); brain.mesh.castShadow = false; brain.g.position.set(0, 3.0, 0); scene.add(brain.g);
  const panel = new SlicePanel(brain, 0.62); panel.g.position.set(0, 0.0, 0.8); scene.add(panel.g);
  // connector: slab glow edge line from brain slice level down to the panel
  const slice = (lt: number) => 1.15 - 1.6 * clamp(lt / (b.dur + 0.4));
  const cam = (lt: number): CamPose => ({ pos: path([[-0.6, v3(1.6, 3.4, 30.5)], [b.dur + 0.6, v3(-0.9, 2.9, 28.5)]], lt), look: v3(0, 0.62, 0), fov: 26 });
  return {
    id: "brain", scene, camera, cam,
    essentials: [{ name: "brain", obj: brain.mesh }, { name: "slice panel", obj: panel.frame }],
    checks: [],
    update(lt) {
      applyCam(camera, cam(lt));
      brain.g.rotation.y = -1.25 + lt * 0.1;  // mostly a side (sagittal) view
      const t = lt + 2 + clamp(lt - b.blood + 1, 0, 9) * 0.6;
      brain.update(t, slice(lt), clamp((lt - b.blood + 0.6) / 0.6) * 0.8 + 0.2); panel.update(t, slice(lt));
      panel.g.quaternion.copy(camera.quaternion);
    },
  };
}
