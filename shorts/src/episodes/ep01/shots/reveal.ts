// Shot 6: pull back from the nerve to the whole cochlea, re-coiled and glowing with its
// tonotopic rainbow, standing on a papercraft museum plinth next to a pea for scale.
import * as THREE from "three";
import { Shot } from "../../../engine/pixel";
import { Motes, paperLayer, stdMat, glowMat } from "../../../engine/kit";
import { TEX } from "../../../engine/textures";
import { CamPose, applyCam, clamp, easeOut, freqColor, inv, lerp, path, smooth, v3 } from "../../../engine/util";
import { CochleaCurve } from "./ear";

export interface RevealBeats { pea: number; sorted: number; dur: number }

function label(text: string) {
  const c = document.createElement("canvas"); c.width = 64; c.height = 12;
  const g = c.getContext("2d")!; g.fillStyle = "#e9dcc0"; g.fillRect(0, 0, 64, 12);
  g.font = "700 9px PixelifySans"; g.fillStyle = "#3a2a4a"; g.textAlign = "center"; g.textBaseline = "middle"; g.fillText(text, 32, 6.5);
  const t = new THREE.CanvasTexture(c); t.magFilter = t.minFilter = THREE.NearestFilter; t.colorSpace = THREE.SRGBColorSpace; return t;
}

export function revealShot(b: RevealBeats): Shot & { cam: (lt: number) => CamPose } {
  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x120c2a);
  scene.fog = new THREE.FogExp2(0x120c2a, 0.07);
  const camera = new THREE.PerspectiveCamera(40, 9 / 16, 0.02, 60);

  // backdrop paper layers
  [0x231a4e, 0x2d2262, 0x392b78].forEach((c, i) => {
    const p = paperLayer(14, 3 + i * 0.5, c, 900 + i * 7, 4 + i, 0.4); p.position.set(0, -1.2 + i * 0.3, -3 - i * 1.6); scene.add(p);
  });
  // plinth
  const paper = TEX.paper(); paper.repeat.set(2, 1);
  const plinth = new THREE.Mesh(new THREE.BoxGeometry(2.2, 0.9, 1.4), new THREE.MeshStandardMaterial({ map: paper, roughness: 1, flatShading: true }));
  plinth.position.set(0, -0.45, 0); plinth.castShadow = true; plinth.receiveShadow = true; scene.add(plinth);
  const tag = new THREE.Mesh(new THREE.PlaneGeometry(0.42, 0.08), new THREE.MeshBasicMaterial({ map: label("JRYRENG") }));
  tag.position.set(0.0, -0.62, 0.705); scene.add(tag);

  // cochlea (bone shell, see-through) with a rainbow ribbon inside: base = treble, apex = bass
  const curve = new CochleaCurve(0.42, 0.32, 2.6);
  const coch = new THREE.Group(); coch.position.set(-0.18, 0.55, 0); coch.rotation.set(-0.45, 0.2, 0.2); scene.add(coch);
  const shell = new THREE.Mesh(new THREE.TubeGeometry(curve, 160, 0.075, 8), new THREE.MeshStandardMaterial({ map: TEX.bone(), transparent: true, opacity: 0.28, flatShading: true, depthWrite: false }));
  coch.add(shell);
  const SEG = 90;
  const glowSegs = Array.from({ length: SEG }, (_, i) => {
    const s = (i + 0.5) / SEG; const p = curve.getPoint(s);
    const f = 20 * Math.pow(1000, 1 - s); // 20 kHz at the base -> 20 Hz at the apex
    const m = new THREE.Mesh(new THREE.BoxGeometry(0.075, 0.075, 0.075), new THREE.MeshBasicMaterial({ color: freqColor(f, 0.6) }));
    m.position.copy(p); coch.add(m); return { m, s, col: freqColor(f, 0.6) };
  });
  const cochLight = new THREE.PointLight(0xffd8a0, 2, 3, 1.4); cochLight.position.set(-0.2, 0.6, 0.6); scene.add(cochLight);
  // stand (the bony core the spiral winds around) and nerve fibres leaving the centre
  const stem = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.12, 0.45, 6), stdMat(0xe8dcc0)); stem.position.set(-0.18, 0.22, -0.05); scene.add(stem);

  // the pea, for scale
  const peaTex = (() => { const t = TEX.cell(); return t; })();
  const pea = new THREE.Mesh(new THREE.IcosahedronGeometry(0.26, 1), new THREE.MeshStandardMaterial({ color: 0x7ccf4a, map: peaTex, flatShading: true, roughness: 0.6 }));
  pea.castShadow = true; pea.position.set(0.3, 0.27, 0.35); scene.add(pea);

  scene.add(new THREE.HemisphereLight(0xb8a8ff, 0x1a1030, 0.8));
  const key = new THREE.DirectionalLight(0xffe2b8, 2.2); key.position.set(-2, 3.5, 3); key.castShadow = true;
  key.shadow.mapSize.set(1024, 1024); Object.assign(key.shadow.camera, { left: -3, right: 3, top: 3, bottom: -3 }); scene.add(key);
  const rim = new THREE.DirectionalLight(0x8fd0ff, 1.2); rim.position.set(2.5, 1.5, -2); scene.add(rim);
  const motes = new Motes(scene, 120, new THREE.Box3(v3(-2.5, -1, -3), v3(2.5, 3, 2)), 0xffe0a0, 0.015, 1.3, 66);

  const cam = (lt: number): CamPose => ({
    pos: path([[0, v3(-0.12, 0.45, 1.5)], [b.pea - 0.3, v3(0.05, 0.75, 3.1)], [b.dur + 0.5, v3(0.06, 0.85, 3.6)]], lt),
    look: path([[0, v3(-0.18, 0.5, 0)], [b.pea - 0.3, v3(0.05, 0.32, 0)], [b.dur + 0.5, v3(0.05, 0.28, 0)]], lt),
    fov: 40, roll: -0.02,
  });

  return {
    id: "reveal", scene, camera, cam,
    update(lt) {
      applyCam(camera, cam(lt));
      coch.rotation.y = 0.25 + lt * 0.08;
      // the pea pops onto the plinth on its word
      const pp = clamp((lt - b.pea) / 0.45);
      const bounce = pp <= 0 ? 0 : 1 + Math.sin(pp * Math.PI * 2.5) * (1 - pp) * 0.35;
      pea.scale.setScalar(Math.max(0.0001, easeOut(pp) * bounce));
      pea.position.y = 0.27 + (1 - easeOut(pp)) * 0.5;
      // "sorted": light sweeps from base to apex, each note in its place
      const sweep = inv(b.sorted - 0.2, b.sorted + 1.2, lt);
      glowSegs.forEach(({ m, s, col }) => {
        const near = Math.exp(-(((s - sweep * 1.1) / 0.07) ** 2));
        const k = 0.9 + 2.2 * near + 0.3 * Math.sin(lt * 4 + s * 20);
        (m.material as THREE.MeshBasicMaterial).color.copy(col).multiplyScalar(k);
        m.scale.setScalar(1 + near * 0.8);
      });
      motes.update(lt, v3(0, 0.06, 0));
    },
  };
}
