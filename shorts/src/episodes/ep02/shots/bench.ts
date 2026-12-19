// Bench shots: the hook close-up on a muscle walker in its dish, the four ETH demonstrations
// (walk / swim / jump / grab) in a row of culture wells, and the closing wide shot.
import * as THREE from "three";
import { Shot } from "../../../engine/pixel";
import { CamPose, applyCam, clamp, lerp, path, pathN, v3 } from "../../../engine/util";
const lerpV3 = (a: THREE.Vector3, b: THREE.Vector3, t: number) => a.clone().lerp(b, t * t * (3 - 2 * t));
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
      if (placard) popTag(placard, camera, lt, -5);
      motes.update(lt, v3(0.05, 0.08, 0));
    },
  };
}

export interface RobotsBeats { cite: number; muscle: number; walk: number; swim: number; jump: number; grab: number; dur: number }
/** The four demonstrations, wells receding along -z so the row stacks vertically in portrait. */
export function robotsShot(b: RobotsBeats): S {
  const scene = new THREE.Scene(); const camera = new THREE.PerspectiveCamera(40, 9 / 16, 0.05, 90);
  const motes = labBench(scene, 30, 12);
  const Z = (i: number) => -i * 3.2;
  const bots = [walker(0.62, 0.55), swimmer(0.75), jumper(), gripper()];
  const wells = bots.map((r, i) => { const w = well(scene, 0, Z(i)); w.g.add(r.g); return w; });
  const px = pxAt(4.6);
  const labels = ["walk", "swim", "jump", "grab"].map((t, i) => { const m = tag(t, px); m.position.set(-1.0, 0.75, Z(i) + 1.2); scene.add(m); return m; });
  const times = [b.walk, b.swim, b.jump, b.grab];
  const cite = tag("ETH Zurich - Nature Communications 2026", pxAt(13), "dark", 11); cite.position.set(0, 3.4, -9.5); scene.add(cite);
  const demo = tag("real lab demos", pxAt(13), "paper", 11); demo.position.set(0, 2.85, -9.5); scene.add(demo);
  const mouse = tag("lab-grown mouse muscle", pxAt(3.2), "paper", 11); mouse.position.set(0.35, 1.2, 0.6); scene.add(mouse);
  const scale = tag("~1.5 cm", pxAt(3.2), "paper", 11); scale.position.set(0.9, 0.7, 1.2); scene.add(scale);
  // camera: wide down the row -> on the walker's muscle -> sweep well to well on each word
  const wellCam = (i: number): [THREE.Vector3, THREE.Vector3] => [v3(2.0, 2.4, Z(i) + 3.3), v3(0, 0.25, Z(i))];
  // wide down the row -> ease onto the walker's muscle -> ONE slow continuous glide past all four wells
  const g0 = b.muscle + 1.3, g1 = b.dur + 0.6;
  const glide = (lt: number) => { const u = clamp((lt - g0) / (g1 - g0)); return u * u * (3 - 2 * u); };
  const camWide = (lt: number): CamPose => ({
    pos: path([[-0.6, v3(4.6, 8.4, 6.8)], [b.muscle - 0.3, v3(4.0, 7.2, 5.6)], [g0, wellCam(0)[0]]], lt),
    look: path([[-0.6, v3(0, 0, -5.0)], [b.muscle - 0.3, v3(0, 0, -4.6)], [g0, wellCam(0)[1]]], lt), fov: 40, roll: -0.02 });
  const cam = (lt: number): CamPose => {
    if (lt <= g0) return camWide(lt);
    const z = lerp(0, Z(3) + 1.3, glide(lt));
    return { pos: lerpV3(v3(2.0, 2.4, 3.3), v3(2.3, 3.4, 4.3), clamp((lt - g0) / 0.8)).add(v3(0, 0, z)), look: v3(0, 0.15, z - lerp(0, 1.3, clamp((lt - g0) / 0.8))), fov: 40, roll: -0.02 };
  };
  const hi = wells.map((w) => { const r = new THREE.Mesh(new THREE.TorusGeometry(1.42, 0.05, 4, 32), new THREE.MeshBasicMaterial({ color: new THREE.Color(0xffd27a).multiplyScalar(1.8), transparent: true, opacity: 0 })); r.rotation.x = Math.PI / 2; r.position.y = 0.45; w.g.add(r); return r; });
  return {
    id: "robots", scene, camera, cam,
    update(lt) {
      applyCam(camera, cam(lt));
      bots.forEach((r, i) => { r.update(lt + i * 0.27); wells[i].pulse(twitch(lt + i * 0.27)); });
      labels.forEach((m, i) => popTag(m, camera, lt, times[i] - 0.1));
      hi.forEach((r, i) => ((r.material as THREE.MeshBasicMaterial).opacity = clamp((lt - times[i] + 0.1) / 0.25) * (0.55 + 0.25 * Math.sin(lt * 4))));
      popTag(cite, camera, lt, b.cite, b.muscle - 0.3); popTag(demo, camera, lt, b.cite + 0.25, b.muscle - 0.3);
      popTag(mouse, camera, lt, b.muscle + 0.15, b.walk - 0.1); popTag(scale, camera, lt, b.muscle + 0.35, b.walk - 0.1);
      motes.update(lt, v3(0.05, 0.08, 0));
    },
  };
}
