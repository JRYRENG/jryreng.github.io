// Hook: the original illustrated scene -> smash cut -> the same scene rebuilt from rough blocks -> a teal
// scan sweeps it (brain-activity data). Also exports the side-by-side "gist" comparison shot.
import * as THREE from "three";
import { CamPose, applyCam, clamp, path, v3 } from "../../../engine/util";
import { makePark } from "./park";
import { C, S, box, mat, studio } from "./kit";

export function pedestal(scene: THREE.Scene | THREE.Group, x = 0, y = 0, z = 0, w = 8.6, d = 5.6, h = 0.5) {
  return box(w, h, d, mat(C.graphite2), x, y + h / 2, z, scene);
}

export interface HookBeats { cut: number; scan0: number; scan1: number; dur: number }
export function hookShot(b: HookBeats): S {
  const scene = new THREE.Scene(); const camera = new THREE.PerspectiveCamera(24, 9 / 16, 1, 140);
  studio(scene, 70);
  pedestal(scene);
  const orig = makePark(false), rough = makePark(true);
  for (const p of [orig, rough]) { p.g.position.y = 0.9; scene.add(p.g); }
  const cam = (lt: number): CamPose => ({
    pos: path([[-1, v3(-1.5, 21.5, 46)], [b.dur + 1, v3(1.0, 19.0, 41)]], lt), look: v3(0, 1.3, 0), fov: 24 });
  return {
    id: "hook", scene, camera, cam,
    essentials: [{ name: "park diorama", obj: orig.g, when: (lt) => lt < b.cut }, { name: "rough diorama", obj: rough.parts.base, when: (lt) => lt >= b.cut + 0.9 }],
    checks: [...orig.checks.map((c) => (lt: number) => (lt < b.cut ? c(lt) : null)), ...rough.checks.map((c) => (lt: number) => (lt >= b.cut + 0.8 ? c(lt) : null))],
    update(lt) {
      applyCam(camera, cam(lt));
      const isRough = lt >= b.cut;
      orig.g.visible = !isRough; rough.g.visible = isRough;
      const t = lt + 0.6;  // same scene clock for both versions -> matching action across the cut
      if (isRough) rough.update(t, (lt - b.cut) * 1.15, clamp((lt - b.scan0) / (b.scan1 - b.scan0), -1, 2));
      else orig.update(t);
    },
  };
}

/** Gist comparison: original (top) vs rough reconstruction (bottom), same scene clock. */
export interface GistBeats { exact: number; gist: number; dur: number }
export function gistShot(b: GistBeats): S {
  const scene = new THREE.Scene(); const camera = new THREE.PerspectiveCamera(24, 9 / 16, 1, 160);
  studio(scene, 80);
  const orig = makePark(false), rough = makePark(true);
  const top = new THREE.Group(), bot = new THREE.Group(); scene.add(top, bot);
  // stacked in depth so the portrait frame shows one above the other
  top.position.set(0, 0, -6.4); bot.position.set(0, 0, 0.4);
  pedestal(top); pedestal(bot); orig.g.position.y = 0.9; rough.g.position.y = 0.9; top.add(orig.g); bot.add(rough.g);
  // misalignment marks: amber brackets around the details that came out wrong, teal frames on the shared layout
  const mk = (c: number) => new THREE.LineBasicMaterial({ color: new THREE.Color(c).multiplyScalar(1.6), transparent: true, opacity: 0 });
  const bracket = (w: number, h: number, m: THREE.LineBasicMaterial) => {
    const g = new THREE.Group(); const a = 0.25;
    for (const [sx, sy] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
      const pts = [v3(sx * w / 2, sy * h / 2 - sy * a, 0), v3(sx * w / 2, sy * h / 2, 0), v3(sx * w / 2 - sx * a, sy * h / 2, 0)];
      g.add(new THREE.Line(new THREE.BufferGeometry().setFromPoints(pts), m));
    }
    return g;
  };
  const amber = mk(C.amber), teal = mk(C.teal);
  const markBall = bracket(0.9, 0.9, amber), markFig = bracket(1.0, 1.6, amber), markPondR = bracket(3.2, 1.0, teal), markPondO = bracket(3.2, 1.0, teal);
  bot.add(markBall, markFig, markPondR); top.add(markPondO);
  const markBenchR = bracket(3.0, 1.2, teal), markBenchO = bracket(3.0, 1.2, teal); bot.add(markBenchR); top.add(markBenchO);
  const cam = (lt: number): CamPose => ({ pos: path([[-1, v3(0, 33, 40)], [b.dur + 1, v3(0, 32, 38.5)]], lt), look: v3(0, -0.3, -3.0), fov: 22 });
  const face = (o: THREE.Object3D) => o.quaternion.copy(camera.quaternion);
  return {
    id: "gist", scene, camera, cam,
    essentials: [{ name: "original diorama", obj: orig.parts.base }, { name: "rough diorama", obj: rough.parts.base }],
    checks: [...orig.checks, ...rough.checks],
    update(lt) {
      applyCam(camera, cam(lt));
      const t = lt + 30;  // the scene mid-way: ball resting on the bench, figure walking
      orig.update(t); rough.update(t, 9, -1);
      const ap = clamp((lt - b.exact) / 0.3), tp = clamp((lt - b.gist + 0.1) / 0.3);
      amber.opacity = ap; teal.opacity = tp;
      const pp = (o: THREE.Object3D, p: THREE.Vector3) => { o.position.copy(p); face(o); };
      pp(markBall, rough.ball.position.clone().add(v3(0, 0.9, 0))); pp(markFig, rough.person.position.clone().add(v3(0, 1.45, 0)));
      pp(markPondR, v3(-1.65, 1.2, -0.85)); pp(markPondO, v3(-2.0, 1.2, -1.0)); pp(markBenchR, v3(1.65, 1.6, -1.05)); pp(markBenchO, v3(1.9, 1.6, -1.15));
    },
  };
}
