// Decoder: slice tiles (time frames of fMRI) stream from the brain into a decoder block. While it learns,
// each tile travels paired with a scene thumbnail; then new recordings alone go in and three illustrative
// outputs appear: rough video (the reused park, rough), a sound waveform and a meaning card.
import * as THREE from "three";
import { CamPose, applyCam, clamp, path, smoother, v3 } from "../../../engine/util";
import { makeBrain } from "./brain";
import { PARK, makePark } from "./park";
import { C, S, box, canvasTex, glow, mat, studio } from "./kit";

function sliceTexture(brainCells: { x: number; y: number; z: number }[], colorAt: (i: number) => THREE.Color, level: number, cell: number) {
  return canvasTex(20, 24, (g) => {
    g.fillStyle = "#0c0d11"; g.fillRect(0, 0, 20, 24);
    brainCells.forEach((p, i) => { if (Math.abs(p.y - level) > cell * 0.55) return; const c = colorAt(i);
      g.fillStyle = `#${c.getHexString()}`; g.fillRect(Math.round(10 + p.x / cell), Math.round(12 - p.z / cell), 1, 1); });
  });
}
const SCENES: ((g: CanvasRenderingContext2D) => void)[] = [
  (g) => { g.fillStyle = "#9fd6ff"; g.fillRect(0, 0, 24, 18); g.fillStyle = "#6dbf6a"; g.fillRect(0, 10, 24, 8); g.fillStyle = "#3d8fd0"; g.fillRect(2, 12, 8, 3); g.fillStyle = "#9a6a3e"; g.fillRect(14, 10, 7, 2); g.fillStyle = "#ffd23a"; g.fillRect(17, 8, 2, 2); },
  (g) => { g.fillStyle = "#ffcf8a"; g.fillRect(0, 0, 24, 18); g.fillStyle = "#3d8fd0"; g.fillRect(0, 8, 24, 5); g.fillStyle = "#f2d9a0"; g.fillRect(0, 13, 24, 5); g.fillStyle = "#fff4c0"; g.fillRect(17, 2, 4, 4); },
  (g) => { g.fillStyle = "#2b2f45"; g.fillRect(0, 0, 24, 18); for (let i = 0; i < 6; i++) { g.fillStyle = ["#5b6488", "#4b5478"][i % 2]; g.fillRect(i * 4, 6 - (i % 3) * 2, 4, 12 + (i % 3) * 2); g.fillStyle = "#ffd27a"; g.fillRect(i * 4 + 1, 9, 1, 1); } },
  (g) => { g.fillStyle = "#cfe8d0"; g.fillRect(0, 0, 24, 18); for (let i = 0; i < 5; i++) { g.fillStyle = "#3f7a4a"; g.fillRect(i * 5 + 1, 5, 3, 9); g.fillStyle = "#6b4a2e"; g.fillRect(i * 5 + 2, 14, 1, 4); } },
];

export interface DecoderBeats { learned: number; given: number; generated: number; rough: number; audio: number; meaning: number; dur: number }
export function decoderShot(b: DecoderBeats): S {
  const scene = new THREE.Scene(); const camera = new THREE.PerspectiveCamera(28, 9 / 16, 1, 140);
  studio(scene, 60, 0xfff1dc, false);
  const brain = makeBrain(0.18, 9); brain.g.scale.setScalar(0.6); brain.mesh.castShadow = false; brain.g.position.set(0, 7.35, 0); scene.add(brain.g);
  // decoder block
  const DEC_Y = 3.3;
  const dec = new THREE.Group(); dec.position.set(0, DEC_Y, 0); scene.add(dec);
  box(2.8, 1.3, 1.4, mat(C.ivory), 0, 0, 0, dec);
  const slit = box(2.0, 0.12, 0.02, glow(C.teal, 1.4), 0, 0.15, 0.71, dec);
  const lamps = [-0.8, -0.4, 0, 0.4, 0.8].map((x) => box(0.16, 0.16, 0.02, glow(C.cyan, 1.0), x, -0.3, 0.71, dec));
  box(0.9, 0.08, 0.9, mat(C.ivory2), 0, 0.69, 0, dec); // intake
  // slice tiles: precomputed textures from the brain at a few levels/times
  const tmp = new THREE.Color();
  const texs = [0.9, 0.5, 0.2, -0.1, 0.65, 0.35].map((lv, k) => sliceTexture(brain.cells, (i) => brain.colorOf(i, 3 + k * 1.7, tmp).clone(), lv, brain.cell));
  const sceneTex = SCENES.map((d) => canvasTex(24, 18, d));
  const N = 10, SP = 0.75; // tiles in flight, seconds between tiles
  const tiles = Array.from({ length: N }, (_, i) => { const m = new THREE.Mesh(new THREE.PlaneGeometry(0.56, 0.67), new THREE.MeshBasicMaterial({ map: texs[i % texs.length] })); scene.add(m); return m; });
  const thumbs = Array.from({ length: N }, (_, i) => { const m = new THREE.Mesh(new THREE.PlaneGeometry(0.72, 0.54), new THREE.MeshBasicMaterial({ map: sceneTex[i % sceneTex.length] })); scene.add(m); return m; });
  const links = Array.from({ length: N }, () => { const l = new THREE.Line(new THREE.BufferGeometry().setFromPoints([v3(), v3()]), new THREE.LineBasicMaterial({ color: new THREE.Color(C.amber).multiplyScalar(1.4) })); scene.add(l); return l; });
  // tile path: from under the brain, down into the decoder intake (u 0..1)
  const tilePos = (u: number, side: number) => { const y = 6.45 - u * (6.45 - (DEC_Y + 0.75)); const x = side * 0.55 * (1 - smoother(clamp((u - 0.7) / 0.3))); return v3(x, y, 0.2); };
  // outputs
  const out = new THREE.Group(); out.position.set(0, 0, 0); scene.add(out);
  const screen = new THREE.Group(); screen.position.set(0, 1.55, 0.2); screen.rotation.x = 0.75; out.add(screen);
  const plate = box(2.5, 0.12, 2.0, mat(0x15171c), 0, 0, 0, screen);
  const park = makePark(true, 11); park.g.scale.setScalar(0.28); park.g.position.set(0, 0.06 + PARK.baseH * 0.28, 0); screen.add(park.g);
  const wave = new THREE.InstancedMesh(new THREE.BoxGeometry(0.06, 1, 0.08), glow(C.amber, 1.3), 28); wave.frustumCulled = false; out.add(wave);
  const WAVE_Y = 0.55;
  const card = box(2.6, 0.95, 0.08, mat(0x15171c), 0, -0.45, 0.2, out);
  const cardEdge = new THREE.LineSegments(new THREE.EdgesGeometry(new THREE.BoxGeometry(2.64, 0.99, 0.1)), new THREE.LineBasicMaterial({ color: new THREE.Color(C.violet).multiplyScalar(1.5) })); card.add(cardEdge);
  const dropZ = 0.2;
  const cam = (lt: number): CamPose => ({
    pos: path([[-0.6, v3(1.4, 7.0, 25.6)], [b.generated - 0.2, v3(1.2, 6.8, 25.2)], [b.generated + 1.1, v3(0.8, 2.7, 23.6)], [b.dur + 0.6, v3(0.4, 2.5, 22.8)]], lt),
    look: path([[-0.6, v3(0, 4.5, 0)], [b.generated - 0.2, v3(0, 4.46, 0)], [b.generated + 1.1, v3(0, 0.9, 0)], [b.dur + 0.6, v3(0, 0.9, 0)]], lt), fov: 28 });
  const m4 = new THREE.Matrix4();
  return {
    id: "decoder", scene, camera, cam,
    essentials: [
      { name: "brain", obj: brain.mesh, when: (lt) => lt < b.generated - 0.2 },
      { name: "decoder", obj: dec.children[0] },
      { name: "video output", obj: screen, when: (lt) => lt > b.generated + 1.1 },
      { name: "sound", obj: wave, when: (lt) => lt > b.audio + 0.4 },
      { name: "meaning card", obj: card, when: (lt) => lt > b.generated + 1.1 },
    ],
    checks: [() => { const bb = new THREE.Box3().setFromObject(park.parts.base); const pb = new THREE.Box3().setFromObject(plate); return park.g.visible && bb.min.y < pb.min.y - 2e-3 ? "video diorama sinks through plate" : null; }],
    update(lt) {
      applyCam(camera, cam(lt));
      brain.g.rotation.y = 0.4 + lt * 0.15; brain.update(lt + 4);
      const learning = lt < b.given;
      let intake = 0;
      tiles.forEach((m, i) => {
        // continuous stream: tile i enters at time i*SP (repeating every N*SP); travel takes 2.2 s
        const age = (((lt - i * SP) % (N * SP)) + N * SP) % (N * SP); const u = age / 2.2;
        const on = u <= 1 && lt > -0.5 && lt - age < b.rough - 1.2;  // stream stops once the outputs take over
        m.visible = on; thumbs[i].visible = on && learning && lt - age < b.given - 0.3; links[i].visible = thumbs[i].visible;
        if (!on) return;
        const p = tilePos(u, thumbs[i].visible ? -1 : 0); m.position.copy(p); m.quaternion.copy(camera.quaternion);
        const s = 1 - 0.6 * smoother(clamp((u - 0.85) / 0.15)); m.scale.setScalar(s);
        if (thumbs[i].visible) { const q = tilePos(u, 1); thumbs[i].position.copy(q); thumbs[i].quaternion.copy(camera.quaternion); thumbs[i].scale.setScalar(s);
          links[i].geometry.setFromPoints([p.clone().add(v3(0.3 * s, 0, 0)), q.clone().add(v3(-0.38 * s, 0, 0))]); }
        intake = Math.max(intake, clamp(1 - Math.abs(u - 0.95) / 0.08));
      });
      (slit.material as THREE.MeshBasicMaterial).color.set(C.teal).multiplyScalar(1.1 + intake * 1.2);
      lamps.forEach((l, i) => (l.material as THREE.MeshBasicMaterial).color.set(C.cyan).multiplyScalar(0.5 + 1.2 * (0.5 + 0.5 * Math.sin(lt * 5 + i * 1.3))));
      // outputs
      const vu = clamp((lt - b.rough + 0.3) / 0.9);
      out.visible = lt > b.generated - 0.3;
      const ps = smoother(clamp((lt - b.rough + 0.45) / 0.4)); screen.scale.setScalar(Math.max(0.001, ps)); screen.visible = ps > 0.002; park.g.visible = vu > 0; park.update(lt * 0.9 + 20, vu * 1.2, -1);
      const au = clamp((lt - b.audio + 0.15) / 0.5);
      for (let i = 0; i < 28; i++) {
        const h = au * (0.12 + 0.75 * Math.abs(Math.sin(i * 0.7 + lt * 6) * Math.sin(i * 0.23 + lt * 2.3)));
        m4.compose(v3(-1.215 + i * 0.09, WAVE_Y, dropZ), new THREE.Quaternion(), v3(1, Math.max(0.001, h), 1)); wave.setMatrixAt(i, m4);
      }
      wave.instanceMatrix.needsUpdate = true;
      const cu = smoother(clamp((lt - b.meaning + 0.2) / 0.35)); card.scale.set(Math.max(0.001, cu), Math.max(0.001, cu), 1);
    },
  };
}
