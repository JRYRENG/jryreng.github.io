// Group-chat phone: opening (bubbles, "we'll start Sunday", thumbs-up pile-on) and the share ending.
import * as THREE from "three";
import { CamPose, applyCam, clamp, path, smoother, v3 } from "../../../engine/util";
import { C, S, lights, phone, pop } from "./kit";

function stage(scene: THREE.Scene) {
  scene.background = new THREE.Color(C.night);
  lights(scene, 0xffe2b8, 1.4);
  // a dim duvet-ish surface the phone lies above
  const bg = new THREE.Mesh(new THREE.PlaneGeometry(60, 60), new THREE.MeshStandardMaterial({ color: 0x2a2440, roughness: 1 }));
  bg.position.z = -2.5; bg.receiveShadow = true; scene.add(bg);
}
const baseCam = (lt: number, drift: number): CamPose => ({ pos: v3(0.9 - drift * lt * 0.05, -0.6 + drift * lt * 0.03, 15.4 - lt * 0.12), look: v3(0, -0.35, 0), fov: 28 });

export interface ChatBeats { group: number; sunday: number; dur: number }
export function chatShot(b: ChatBeats): S {
  const scene = new THREE.Scene(); const camera = new THREE.PerspectiveCamera(28, 9 / 16, 1, 120); stage(scene);
  const P = phone(); scene.add(P.g); P.plane.visible = false;
  const cam = (lt: number) => baseCam(lt, 1);
  const bubbleTimes = [-1, -1, -1];
  return {
    id: "chat", scene, camera, cam,
    essentials: [{ name: "message", obj: P.main, when: (lt) => lt > b.sunday + 0.3 }, ...P.thumbs.map((t, i) => ({ name: "thumb" + i, obj: t, when: (lt: number) => lt > b.sunday + 0.9 + i * 0.22 }))],
    checks: [],
    update(lt) {
      applyCam(camera, cam(lt));
      P.bubbles.forEach((m, i) => { m.scale.setScalar(Math.max(1e-4, pop(lt, bubbleTimes[i]))); });
      P.main.scale.setScalar(Math.max(1e-4, pop(lt, b.sunday - 0.12)));
      P.thumbs.forEach((t, i) => t.scale.setScalar(Math.max(1e-4, pop(lt, b.sunday + 0.75 + i * 0.22, 0.22))));
      // a buzz when the message lands
      const z = Math.max(0, 1 - Math.abs(lt - b.sunday) / 0.25);
      P.g.rotation.z = Math.sin(lt * 70) * 0.012 * z; P.g.rotation.y = -0.12; P.g.rotation.x = -0.05;
    },
  };
}

export interface SendBeats { send: number; chat: number; dur: number }
export function sendShot(b: SendBeats): S {
  const scene = new THREE.Scene(); const camera = new THREE.PerspectiveCamera(28, 9 / 16, 1, 120); stage(scene);
  const P = phone(); scene.add(P.g); P.main.visible = false; P.thumbs.forEach((t) => (t.visible = false));
  // ends on exactly the chat shot's first pose so the loop dissolve lines up
  const cam = (lt: number): CamPose => { const e = baseCam(0, 1); const s = path([[0, v3(0.4, -1.2, 17.2)], [b.dur, e.pos]], lt); return { pos: s, look: v3(0, -0.35, 0), fov: 28 }; };
  return {
    id: "send", scene, camera, cam,
    essentials: [{ name: "plane", obj: P.plane, when: (lt) => lt > b.send + 0.75 && lt < b.send + 1.55 }],
    checks: [],
    update(lt) {
      applyCam(camera, cam(lt));
      P.g.rotation.set(-0.05, -0.12, 0);
      // paper plane swoops up from the send bar into the chat, then the phone buzzes
      const u = clamp((lt - (b.send + 0.3)) / 1.3);
      P.plane.visible = u > 0 && u < 1;
      const a = smoother(u);
      P.plane.position.set(-0.9 + a * 1.6 + Math.sin(a * Math.PI) * 0.6, -1.5 + a * 2.6, 0.7);
      P.plane.rotation.set(0, 0, 0.9 - a * 0.5);
      P.plane.scale.setScalar(1.4 - a * 0.6);
      const z = Math.max(0, 1 - Math.abs(lt - (b.send + 1.6)) / 0.3);
      P.g.rotation.z = Math.sin(lt * 70) * 0.012 * z;
      P.bubbles.forEach((m) => m.scale.setScalar(1));
    },
  };
}
