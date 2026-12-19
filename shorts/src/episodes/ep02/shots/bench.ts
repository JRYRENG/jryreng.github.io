// Bench shots: the hook close-up on a muscle walker in its dish, the four ETH demonstrations
// (walk / swim / jump / grab) in a row of culture wells, and the closing wide shot.
import * as THREE from "three";
import { Shot } from "../../../engine/pixel";
import { CamPose, applyCam, path, pathN, v3 } from "../../../engine/util";
import { gripper, jumper, labBench, popTag, pxAt, swimmer, tag, twitch, walker, well } from "./common";

type S = Shot & { cam: (lt: number) => CamPose };

/** Hook: macro shot of a living-muscle walker pacing its dish, electrodes pulsing. */
export function dishShot(id: string, dur: number, opts: { wide?: boolean; placard?: boolean } = {}): S {
  const scene = new THREE.Scene(); const camera = new THREE.PerspectiveCamera(40, 9 / 16, 0.05, 80);
  const motes = labBench(scene);
  const w = well(scene, 0, 0, 1.6); const r = walker(0.62, 0.6); w.g.add(r.g);
  const lamp = new THREE.PointLight(0xff9db0, 3, 6, 1.5); lamp.position.set(0, 1.2, 0.5); scene.add(lamp);
  let placard: THREE.Mesh | null = null;
  if (opts.placard) { placard = tag("JRYRENG", pxAt(8), "dark", 11); placard.position.set(0.9, 0.16, 2.1); scene.add(placard); }
  const cam = (lt: number): CamPose => opts.wide
    ? { pos: path([[-0.5, v3(2.6, 2.6, 4.6)], [dur + 1, v3(3.6, 4.6, 7.6)]], lt), look: path([[-0.5, v3(0, 0.25, 0)], [dur + 1, v3(0, 0.6, 0.3)]], lt), fov: 40, roll: -0.03 }
    : { pos: path([[-1, v3(2.3, 1.7, 3.6)], [dur + 1, v3(1.5, 1.8, 3.4)]], lt), look: v3(0, 0.25, 0), fov: 40, roll: pathN([[-1, 0.05], [dur + 1, 0.0]], lt) };
  return {
    id, scene, camera, cam,
    update(lt) {
      applyCam(camera, cam(lt)); r.update(lt + 0.3); const c = twitch(lt + 0.3);
      w.pulse(c); lamp.intensity = 2.2 + 2.5 * c;
      if (placard) placard.quaternion.copy(camera.quaternion);
      motes.update(lt, v3(0.05, 0.08, 0));
    },
  };
}

export interface RobotsBeats { cite: number; muscle: number; walk: number; swim: number; jump: number; grab: number; dur: number }
/** The four demonstrations, wells receding along -z so the row stacks vertically in portrait. */
export function robotsShot(b: RobotsBeats): S {
  const scene = new THREE.Scene(); const camera = new THREE.PerspectiveCamera(40, 9 / 16, 0.05, 90);
  const motes = labBench(scene, 30, 12);
  const Z = (i: number) => -i * 4.2;
  const bots = [walker(0.62, 0.55), swimmer(0.75), jumper(), gripper()];
  const wells = bots.map((r, i) => { const w = well(scene, 0, Z(i)); w.g.add(r.g); return w; });
  const px = pxAt(4.6);
  const labels = ["walk", "swim", "jump", "grab"].map((t, i) => { const m = tag(t, px); m.position.set(-1.25, 1.15, Z(i) + 0.9); scene.add(m); return m; });
  const times = [b.walk, b.swim, b.jump, b.grab];
  const cite = tag("ETH Zurich - Nature Communications 2026", pxAt(13), "dark", 11); cite.position.set(0, 3.4, -9.5); scene.add(cite);
  const demo = tag("real lab demos", pxAt(13), "paper", 11); demo.position.set(0, 2.85, -9.5); scene.add(demo);
  const mouse = tag("lab-grown mouse muscle", pxAt(3.2), "paper", 11); mouse.position.set(0.35, 1.2, 0.6); scene.add(mouse);
  const scale = tag("~1.5 cm", pxAt(3.2), "paper", 11); scale.position.set(0.9, 0.7, 1.2); scene.add(scale);
  // camera: wide down the row -> on the walker's muscle -> sweep well to well on each word
  const wellCam = (i: number): [THREE.Vector3, THREE.Vector3] => [v3(2.0, 2.4, Z(i) + 3.3), v3(0, 0.25, Z(i))];
  const keysP: [number, THREE.Vector3][] = [[-0.6, v3(5.2, 9.6, 8.5)], [b.muscle - 0.5, v3(4.6, 8.6, 7.2)], [b.muscle + 0.3, v3(1.4, 1.7, 2.4)], [b.walk - 0.05, wellCam(0)[0]]];
  const keysL: [number, THREE.Vector3][] = [[-0.6, v3(0, 0, -7.0)], [b.muscle - 0.5, v3(0, 0, -6.8)], [b.muscle + 0.3, v3(0, 0.3, 0)], [b.walk - 0.05, wellCam(0)[1]]];
  [b.swim, b.jump, b.grab].forEach((t, j) => { keysP.push([t - 0.05, wellCam(j + 1)[0]]); keysL.push([t - 0.05, wellCam(j + 1)[1]]); });
  keysP.push([b.dur + 0.6, v3(1.4, 1.9, Z(3) + 2.6)]); keysL.push([b.dur + 0.6, v3(0, 0.4, Z(3))]);
  const cam = (lt: number): CamPose => ({ pos: path(keysP, lt), look: path(keysL, lt), fov: 40, roll: -0.02 });
  return {
    id: "robots", scene, camera, cam,
    update(lt) {
      applyCam(camera, cam(lt));
      bots.forEach((r, i) => { r.update(lt + i * 0.27); wells[i].pulse(twitch(lt + i * 0.27)); });
      labels.forEach((m, i) => popTag(m, camera, lt, times[i] - 0.1));
      popTag(cite, camera, lt, b.cite, b.muscle - 0.3); popTag(demo, camera, lt, b.cite + 0.25, b.muscle - 0.3);
      popTag(mouse, camera, lt, b.muscle + 0.15, b.walk - 0.1); popTag(scale, camera, lt, b.muscle + 0.35, b.walk - 0.1);
      motes.update(lt, v3(0.05, 0.08, 0));
    },
  };
}
