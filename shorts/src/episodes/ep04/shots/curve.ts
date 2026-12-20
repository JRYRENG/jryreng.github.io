// "A day later you'd have to redo two-thirds of the work" -> papercraft Ebbinghaus, 1885 -> a brain stuck on its 1885 update.
import * as THREE from "three";
import { CamPose, applyCam, clamp, easeOut, lerp, path, rng, smoother, v3 } from "../../../engine/util";
import { C, S, box, glow, lights, mat, pop } from "./kit";

/** Papercraft Ebbinghaus: flat card pieces (coat, head, beard, glasses, pocket watch), pops up from flat. */
function ebbinghaus() {
  const g = new THREE.Group(); const hinge = new THREE.Group(); g.add(hinge);
  const P = (w: number, h: number, c: number, x: number, y: number, z = 0) => box(w, h, 0.04, mat(c, { roughness: 1 }), x, y, z, hinge);
  P(0.9, 1.25, 0x2e2a3a, 0, 0.75);            // coat
  P(0.32, 0.9, 0x2e2a3a, -0.2, 0.0); P(0.32, 0.9, 0x2e2a3a, 0.2, 0.0); // legs
  P(0.18, 0.5, C.paper, 0, 1.15, 0.03);        // shirt front
  P(0.56, 0.6, C.skin1, 0, 1.68, 0.02);        // head
  P(0.6, 0.44, 0x6b4a32, 0, 1.38, 0.05);       // big beard
  P(0.6, 0.16, 0x4a3324, 0, 2.0, 0.04);        // hair
  P(0.16, 0.12, 0x111111, -0.13, 1.72, 0.06); P(0.16, 0.12, 0x111111, 0.13, 1.72, 0.06); P(0.12, 0.03, 0x111111, 0, 1.73, 0.06); // glasses
  const arm = new THREE.Group(); arm.position.set(0.42, 1.25, 0.04); hinge.add(arm);
  box(0.18, 0.62, 0.04, mat(0x2e2a3a, { roughness: 1 }), 0, -0.28, 0, arm);
  const watch = box(0.26, 0.26, 0.05, mat(0xd9b24a, { metalness: 0.3, roughness: 0.5 }), 0, -0.62, 0.04, arm);
  box(0.04, 0.12, 0.02, mat(0x111111), 0, -0.6, 0.08, arm);
  box(1.3, 0.04, 0.7, mat(C.paper, { roughness: 1 }), 0, -0.47, 0.1, g); // card base
  hinge.position.y = -0.45;
  for (const c of hinge.children) c.position.y += 0.45;
  return { g, hinge, arm, watch };
}

/** A chunky pink brain (two lobes) with sleepy eyes. */
function cuteBrain(cell = 0.15) {
  const g = new THREE.Group(); const pts: THREE.Vector3[] = []; const shade: number[] = [];
  for (let x = -1.0; x <= 1.0; x += cell) for (let y = -0.6; y <= 0.7; y += cell) for (let z = -0.5; z <= 0.5; z += cell) {
    const hx = Math.abs(x) - 0.05; if (hx < 0) continue;
    if (((hx - 0.48) / 0.5) ** 2 + ((y - 0.05) / 0.62) ** 2 + (z / 0.5) ** 2 > 1) continue;
    pts.push(v3(x, y, z)); shade.push(Math.sin(x * 11 + y * 5) * Math.sin(y * 9 - z * 6) * 0.5 + 0.5);
  }
  const mesh = new THREE.InstancedMesh(new THREE.BoxGeometry(cell * 0.94, cell * 0.94, cell * 0.94), mat(0xffffff, { roughness: 0.75 }), pts.length);
  mesh.castShadow = true; const m = new THREE.Matrix4(); const c1 = new THREE.Color(0xf29bb0), c2 = new THREE.Color(0xc76d86), c = new THREE.Color();
  pts.forEach((p, i) => { m.makeTranslation(p.x, p.y, p.z); mesh.setMatrixAt(i, m); mesh.setColorAt(i, c.copy(c2).lerp(c1, shade[i])); }); g.add(mesh);
  const eyeL = box(0.2, 0.06, 0.05, mat(C.ink), -0.42, 0.02, 0.52, g), eyeR = box(0.2, 0.06, 0.05, mat(C.ink), 0.42, 0.02, 0.52, g);
  // progress bar stuck near the start
  const bar = new THREE.Group(); bar.position.set(0, -0.95, 0.2); g.add(bar);
  box(1.9, 0.26, 0.08, mat(0x1c1f2e), 0, 0, 0, bar);
  const fill = box(0.12, 0.18, 0.1, glow(C.amber, 1.3), -0.88, 0, 0.02, bar);
  return { g, mesh, eyes: [eyeL, eyeR], bar, fill };
}

export interface CurveBeats { later: number; redo: number; work: number; known: number; since: number; brain: number; updated: number; dur: number }
export function curveShot(b: CurveBeats): S {
  const scene = new THREE.Scene(); const camera = new THREE.PerspectiveCamera(28, 9 / 16, 1, 120);
  scene.background = new THREE.Color(0x232442);
  lights(scene, 0xfff1dc, 1.8, 14);
  // notebook-page floor with ruled lines
  const page = box(14, 0.1, 9, mat(C.paper, { roughness: 1 }), 0, -0.05, 0, scene);
  for (let i = -8; i <= 8; i++) box(14, 0.012, 0.03, mat(0x9fb8e8), 0, 0.006, i * 0.5, scene);
  box(0.03, 0.012, 9, mat(0xff8a8a), -4.5, 0.007, 0, scene);
  void page;
  // the "work": 12 blocks, 4 wide x 3 high
  const S0 = 0.46, n = 12, WX = -0.45;
  const blocks = new THREE.InstancedMesh(new THREE.BoxGeometry(S0, S0, S0), new THREE.MeshBasicMaterial({ color: 0xffffff }), n); blocks.castShadow = true; blocks.frustumCulled = false; scene.add(blocks);
  const home = (i: number) => v3(WX + ((i % 4) - 1.5) * (S0 + 0.02), S0 / 2 + Math.floor(i / 4) * (S0 + 0.01), 0);
  const r = rng(4); const col = Array.from({ length: n }, () => new THREE.Color([C.cyan, C.teal, C.amber][Math.floor(r() * 3)]).multiplyScalar(0.95));
  // 8 of 12 ( = two-thirds) turn red and tumble off; the 4 left are bottom-row
  const lost = [4, 5, 6, 7, 8, 9, 10, 11];
  const fallTo = (k: number) => v3(WX - 0.9 + (k % 4) * 0.55 + (k > 3 ? 0.27 : 0), S0 / 2, 0.55 + Math.floor(k / 4) * 0.5);
  // day passing: sun -> moon -> sun arc behind
  const sun = box(0.42, 0.42, 0.1, glow(0xffd166, 1.5), 0, 0, -2.5, scene);
  const E = ebbinghaus(); E.g.position.set(1.4, 0.47, 0.2); scene.add(E.g);
  const Br = cuteBrain(); Br.g.position.set(-0.3, 3.35, -0.2); Br.g.scale.setScalar(0.85); scene.add(Br.g);
  const cam = (lt: number): CamPose => ({
    pos: path([[-0.5, v3(0.0, 5.0, 20.5)], [b.known, v3(0.4, 4.8, 20.0)], [b.brain, v3(0.4, 5.2, 20.6)], [b.dur + 0.5, v3(0.4, 5.4, 20.0)]], lt),
    look: path([[0, v3(0.3, 0.9, 0)], [b.known, v3(0.45, 1.0, 0)], [b.brain + 0.2, v3(0.45, 1.25, 0)], [b.dur, v3(0.45, 1.3, 0)]], lt), fov: 28 });
  const m = new THREE.Matrix4(), q = new THREE.Quaternion(), e = new THREE.Euler(), c = new THREE.Color();
  return {
    id: "curve", scene, camera, cam,
    essentials: [{ name: "blocks", obj: blocks }, { name: "ebbinghaus", obj: E.g, when: (lt) => lt > b.since }, { name: "brain", obj: Br.g, when: (lt) => lt > b.brain + 0.3 }],
    checks: [],
    update(lt) {
      applyCam(camera, cam(lt));
      // build the wall quickly at the top of the shot
      for (let i = 0; i < n; i++) {
        const ap = clamp((lt + 0.25 - i * 0.04) / 0.3);
        let p = home(i); let rot = 0; let red = 0;
        const k = lost.indexOf(i);
        if (k >= 0) {
          const t0 = b.redo + k * 0.07; red = clamp((lt - (b.redo - 0.25)) / 0.25);
          const u = clamp((lt - (b.work - 0.1) - k * 0.06) / 0.55);
          if (u > 0) { const a = easeOut(u); const end = fallTo(k); const h = home(i); p = h.clone().lerp(end, a); p.y = lerp(h.y, end.y, a * a) + Math.sin(a * Math.PI) * 0.45; rot = a * (k % 2 ? 1.2 : -1.4); }
          void t0;
        }
        p.y += (1 - ap) * 1.2;
        e.set(rot * 0.5, rot, rot * 0.3); q.setFromEuler(e);
        m.compose(p, q, v3(1, 1, 1).multiplyScalar(Math.max(1e-4, ap))); blocks.setMatrixAt(i, m);
        c.copy(col[i]).lerp(new THREE.Color(C.red).multiplyScalar(0.9), red);
        blocks.setColorAt(i, c);
      }
      blocks.instanceMatrix.needsUpdate = true; blocks.instanceColor!.needsUpdate = true;
      // sun arc during "a day later"
      const d = clamp((lt - b.later + 0.3) / 1.4); sun.visible = d > 0 && d < 1;
      sun.position.set(lerp(-2.4, 2.4, d), 3.1 + Math.sin(d * Math.PI) * 0.6, -2.5);
      (sun.material as THREE.MeshBasicMaterial).color.set(d < 0.5 ? 0xbfd1ff : 0xffd166).multiplyScalar(1.4);
      // Ebbinghaus pops up like a pop-up book, then checks his watch
      const up = smoother(clamp((lt - b.known + 0.1) / 0.45)); E.hinge.rotation.x = -(1 - up) * Math.PI / 2;
      E.g.scale.setScalar(Math.max(1e-4, pop(lt, b.known - 0.2, 0.3)));
      E.arm.rotation.z = 0.5 + Math.sin(Math.max(0, lt - b.since) * 3) * 0.12 * up;
      // the brain drifts in, eyes half-closed, progress bar stuck
      const bs = pop(lt, b.brain - 0.15, 0.35); Br.g.scale.setScalar(Math.max(1e-4, bs * 0.85)); Br.g.rotation.y = Math.sin(lt * 1.3) * 0.18;
      Br.g.position.y = 3.35 + Math.sin(lt * 2) * 0.05;
      const blink = (Math.sin(lt * 1.7) > 0.96 ? 0.2 : 1); Br.eyes.forEach((x) => x.scale.y = blink);
      const p = clamp((lt - b.brain) / 0.6) * 0.06 + (lt > b.updated ? Math.sin(lt * 20) * 0.004 : 0);
      Br.fill.scale.x = Math.max(0.05, p * 14); Br.fill.position.x = -0.92 + 0.06 * Br.fill.scale.x;
      (Br.fill.material as THREE.MeshBasicMaterial).color.set(C.amber).multiplyScalar(lt > b.updated && Math.sin(lt * 8) > 0 ? 0.6 : 1.3);
    },
  };
}
