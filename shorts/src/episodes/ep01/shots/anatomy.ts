// The map: right after the hook, a papercraft cutaway of the whole ear so the path is clear before the close-ups:
// outer ear -> ear canal -> eardrum -> three tiny bones -> cochlea (+ balance canals) -> nerve -> brain.
// sound flows in, each part lights up and gets a pixel name-tag as the narration names it, then the camera dives into the canal.
import * as THREE from "three";
import { Shot } from "../../../engine/pixel";
import { Motes, glowMat, stdMat } from "../../../engine/kit";
import { TEX } from "../../../engine/textures";
import { CamPose, applyCam, clamp, freqColor, inv, lerp, path, pathN, rng, smooth, v3 } from "../../../engine/util";
import { CochleaCurve } from "./ear";

function tagTexture(text: string) {
  const fontPx = 13; const c = document.createElement("canvas"); const g = c.getContext("2d")!;
  g.font = `700 ${fontPx}px PixelifySans`; const w = Math.ceil(g.measureText(text).width) + 10;
  c.width = w; c.height = fontPx + 8;
  g.fillStyle = "#f4e8cf"; g.fillRect(1, 1, w - 2, c.height - 2);          // paper tag
  g.fillStyle = "#3b2547"; g.fillRect(0, c.height - 2, w, 2);               // cut shadow
  g.font = `700 ${fontPx}px PixelifySans`; g.textBaseline = "middle"; g.fillStyle = "#3b2547";
  g.fillText(text, 5, c.height / 2 + 0.5);
  const img = g.getImageData(0, 0, c.width, c.height);
  for (let i = 3; i < img.data.length; i += 4) img.data[i] = img.data[i] > 100 ? 255 : 0;
  g.putImageData(img, 0, 0);
  const t = new THREE.CanvasTexture(c); t.magFilter = t.minFilter = THREE.NearestFilter; t.colorSpace = THREE.SRGBColorSpace;
  return { t, w: c.width, h: c.height };
}

function flat(shape: THREE.Shape, color: number, z: number, depth = 0.03) {
  const m = new THREE.Mesh(new THREE.ExtrudeGeometry(shape, { depth, bevelEnabled: false }), stdMat(color, { roughness: 1 }));
  m.position.z = z; m.castShadow = true; m.receiveShadow = true; return m;
}
function ellipse(cx: number, cy: number, rx: number, ry: number, wob = 0, seed = 1) {
  const s = new THREE.Shape(); const r = rng(seed); const n = 48;
  for (let i = 0; i <= n; i++) { const a = (i / n) * Math.PI * 2; const k = 1 + (r() - 0.5) * wob;
    const x = cx + Math.cos(a) * rx * k, y = cy + Math.sin(a) * ry * k; i ? s.lineTo(x, y) : s.moveTo(x, y); }
  return s;
}
function tube(points: THREE.Vector3[], r: number, mat: THREE.Material, seg = 40) {
  const curve = new THREE.CatmullRomCurve3(points);
  const m = new THREE.Mesh(new THREE.TubeGeometry(curve, seg, r, 8), mat); m.castShadow = true; return { m, curve };
}

/** Shot-local times (s) at which the narration names each part; dur = shot length. */
export interface AnatomyBeats { pinna: number; canal: number; drum: number; bones: number; coch: number; nerve: number; brain: number; dur: number }

export function anatomyShot(b: AnatomyBeats): Shot & { cam: (lt: number) => CamPose } {
  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x120c2a);
  scene.fog = new THREE.FogExp2(0x120c2a, 0.05);
  const camera = new THREE.PerspectiveCamera(40, 9 / 16, 0.02, 60);
  const bone = TEX.bone(); bone.repeat.set(1.5, 1.5);

  // --- paper layers of the head in cross-section
  const head = new THREE.Shape(); head.moveTo(-0.62, -2.3); head.lineTo(2.2, -2.3); head.lineTo(2.2, 2.3); head.lineTo(-0.35, 2.3);
  head.bezierCurveTo(-0.55, 1.2, -0.75, 0.2, -0.62, -0.95); head.bezierCurveTo(-0.66, -1.7, -0.7, -2.0, -0.62, -2.3);
  scene.add(flat(head, 0xe39a86, -0.35));                                   // skin
  const skull = ellipse(0.55, -0.25, 0.95, 0.85, 0.08, 3); scene.add(flat(skull, 0xeedcb4, -0.3)); // temporal bone
  const cavity = ellipse(0.12, -0.38, 0.32, 0.36, 0.1, 5); scene.add(flat(cavity, 0x7a2236, -0.27)); // middle-ear air space
  const brain = ellipse(0.8, 1.45, 0.62, 0.45, 0.12, 9); const brainM = flat(brain, 0xc98aa8, -0.29); scene.add(brainM);
  for (let i = 0; i < 6; i++) { // brain folds, pixel-papercraft squiggles
    const s = ellipse(0.5 + (i % 3) * 0.28, 1.3 + Math.floor(i / 3) * 0.3, 0.11, 0.06, 0.3, 20 + i);
    scene.add(flat(s, 0xa86a8c, -0.26, 0.01));
  }

  // --- outer ear (pinna): layered paper flaps sticking out of the head
  const pinna = new THREE.Shape(); pinna.moveTo(-0.62, -0.6);
  pinna.bezierCurveTo(-1.05, -0.35, -1.12, -1.35, -0.95, -1.75); pinna.bezierCurveTo(-0.85, -2.0, -0.7, -1.95, -0.64, -1.7);
  pinna.lineTo(-0.62, -0.6);
  scene.add(flat(pinna, 0xeaa592, -0.18, 0.05));
  const concha = new THREE.Shape(); concha.moveTo(-0.64, -0.85); concha.bezierCurveTo(-0.92, -0.9, -0.93, -1.45, -0.7, -1.5); concha.lineTo(-0.64, -0.85);
  scene.add(flat(concha, 0xd07a6c, -0.12, 0.02));
  const pinnaGlow = glowMat(0xffd6a0, 0.0); // rim highlight that lights when sound arrives
  const rimM = tube([v3(-0.66, -0.62, -0.1), v3(-0.98, -0.6, -0.1), v3(-1.06, -1.2, -0.1), v3(-0.92, -1.78, -0.1), v3(-0.68, -1.75, -0.1)], 0.018, pinnaGlow).m; scene.add(rimM);

  // --- ear canal (cut open), eardrum
  const canalPts = [v3(-0.66, -1.18, 0), v3(-0.4, -1.0, 0), v3(-0.15, -0.72, 0), v3(-0.18 + 0.12, -0.55, 0)];
  const flesh = TEX.flesh(); flesh.repeat.set(4, 2);
  const canalMat = new THREE.MeshStandardMaterial({ map: flesh, side: THREE.DoubleSide, flatShading: true, emissive: 0x401018, emissiveIntensity: 0 });
  const canal = tube(canalPts, 0.1, canalMat); scene.add(canal.m);
  const drum = new THREE.Mesh(new THREE.CircleGeometry(0.13, 20), new THREE.MeshStandardMaterial({ color: 0xf4c9c2, side: THREE.DoubleSide, flatShading: true, emissive: 0xff9a80, emissiveIntensity: 0 }));
  const dEnd = canalPts[3]; drum.position.copy(dEnd); drum.lookAt(dEnd.clone().add(v3(1, 0.7, 0))); scene.add(drum);

  // --- three tiny bones (chain from eardrum to cochlea)
  const boneMat = () => new THREE.MeshStandardMaterial({ map: bone, flatShading: true, emissive: 0xffb060, emissiveIntensity: 0 });
  const bones = [
    tube([dEnd.clone().add(v3(0.01, 0.02, 0.03)), v3(0.02, -0.25, 0.03), v3(0.05, -0.12, 0.03)], 0.022, boneMat(), 12),
    tube([v3(0.05, -0.12, 0.03), v3(0.15, -0.1, 0.03), v3(0.2, -0.28, 0.03)], 0.02, boneMat(), 12),
    tube([v3(0.2, -0.28, 0.03), v3(0.27, -0.34, 0.03), v3(0.34, -0.36, 0.03)], 0.017, boneMat(), 12),
  ];
  bones.forEach((x) => scene.add(x.m));
  const heads = [v3(0.04, -0.12, 0.03), v3(0.14, -0.09, 0.03)].map((p) => { const m = new THREE.Mesh(new THREE.IcosahedronGeometry(0.045, 0), boneMat()); m.position.copy(p); scene.add(m); return m; });

  // --- cochlea + balance canals
  const curve = new CochleaCurve(0.2, 0.08, 2.6);
  const coch = new THREE.Group(); coch.position.set(0.58, -0.42, 0.02); scene.add(coch);
  const shellMat = new THREE.MeshStandardMaterial({ map: bone, flatShading: true, emissive: 0x46c8ff, emissiveIntensity: 0 });
  coch.add(new THREE.Mesh(new THREE.TubeGeometry(curve, 120, 0.055, 8), shellMat));
  const SEG = 50;
  const cochGlow = Array.from({ length: SEG }, (_, i) => {
    const s = (i + 0.5) / SEG; const f = 20 * Math.pow(1000, 1 - s);
    const m = new THREE.Mesh(new THREE.BoxGeometry(0.03, 0.03, 0.03), new THREE.MeshBasicMaterial({ color: 0x000000 }));
    m.position.copy(curve.getPoint(s)).add(v3(0, 0, 0.05)); coch.add(m); return { m, s, col: freqColor(f, 0.6) };
  });
  const canals = [0, 1, 2].map((i) => {
    const m = new THREE.Mesh(new THREE.TorusGeometry(0.11, 0.022, 5, 18), new THREE.MeshStandardMaterial({ map: bone, flatShading: true, emissive: 0x9dffb8, emissiveIntensity: 0 }));
    m.position.set(0.5 + i * 0.1, -0.02 + (i % 2) * 0.06, -0.02 - i * 0.04); m.rotation.set(i * 1.1, i * 0.8 + 0.3, 0.2); scene.add(m); return m;
  });

  // --- auditory nerve: a bundle of rainbow fibres from the cochlea to the brain
  const nerveFibres = Array.from({ length: 7 }, (_, i) => {
    const o = (i - 3) * 0.012;
    const f = 100 * Math.pow(100, i / 6);
    const t = tube([v3(0.6 + o, -0.38, 0.06), v3(0.78 + o, -0.15 + o, 0.06), v3(0.86 + o, 0.35, 0.05), v3(0.84 + o, 0.8, 0.04), v3(0.8, 1.15 + o, 0.03)],
      0.009, stdMat(0x7a5cc2, { emissive: freqColor(f, 0.5), emissiveIntensity: 0.15 }), 50);
    scene.add(t.m);
    const spark = new THREE.Mesh(new THREE.BoxGeometry(0.035, 0.035, 0.035), new THREE.MeshBasicMaterial({ color: freqColor(f, 0.6).multiplyScalar(2.2) }));
    scene.add(spark);
    return { ...t, spark, f, off: i * 0.13 };
  });

  // --- incoming sound: rings that travel into the outer ear and down the canal
  const rings = Array.from({ length: 4 }, (_, i) => {
    const m = new THREE.Mesh(new THREE.TorusGeometry(0.12, 0.008, 3, 24), new THREE.MeshBasicMaterial({ color: new THREE.Color(0xfff0c8).multiplyScalar(1.6) }));
    scene.add(m); return m;
  });

  // --- name tags (pop up in the order the sound reaches each part)
  const TAGS: [string, THREE.Vector3, THREE.Vector3, number][] = [
    ["Outer ear", v3(-0.92, -0.38, 0.12), v3(-0.92, -0.62, -0.05), b.pinna],
    ["Ear canal", v3(-0.5, -1.42, 0.12), v3(-0.45, -1.0, 0), b.canal],
    ["Eardrum", v3(-0.3, -0.25, 0.12), v3(-0.07, -0.55, 0), b.drum],
    ["3 tiny bones", v3(0.1, 0.17, 0.12), v3(0.12, -0.12, 0.03), b.bones],
    ["Balance canals", v3(0.18, 0.42, 0.12), v3(0.55, 0.05, 0), b.coch + 0.35],
    ["Cochlea", v3(0.48, -0.85, 0.12), v3(0.58, -0.45, 0.02), b.coch],
    ["Auditory nerve", v3(0.55, 0.62, 0.12), v3(0.9, 0.35, 0.05), b.nerve],
    ["Brain", v3(0.62, 1.62, 0.12), v3(0.62, 1.62, 0), b.brain],
  ];
  const worldPerPx = (2 * 6.1 * Math.tan((40 * Math.PI) / 360)) / 640; // pixel-true at the wide framing
  const tags = TAGS.map(([text, at, target, t0]) => {
    const { t, w, h } = tagTexture(text);
    const m = new THREE.Mesh(new THREE.PlaneGeometry(w * worldPerPx, h * worldPerPx), new THREE.MeshBasicMaterial({ map: t, transparent: true, alphaTest: 0.5 }));
    m.position.copy(at); scene.add(m);
    const lineGeo = new THREE.BufferGeometry().setFromPoints([at.clone().add(v3(0, at.y < target.y ? 0.03 : -0.03, -0.01)), target]);
    const line = new THREE.Line(lineGeo, new THREE.LineBasicMaterial({ color: 0xf4e8cf })); scene.add(line);
    return { m, line, t0 };
  });

  scene.add(new THREE.HemisphereLight(0xffe0d0, 0x301030, 0.9));
  const key = new THREE.DirectionalLight(0xffe8c8, 2.0); key.position.set(-1.5, 2.5, 3); key.castShadow = true;
  key.shadow.mapSize.set(1024, 1024); Object.assign(key.shadow.camera, { left: -3, right: 3, top: 3, bottom: -3 }); scene.add(key);
  const rim = new THREE.DirectionalLight(0x8fd0ff, 0.8); rim.position.set(2, 1, -2); scene.add(rim);
  const motes = new Motes(scene, 90, new THREE.Box3(v3(-1.5, -2.2, -0.5), v3(2, 2.2, 1.5)), 0xffe0a0, 0.01, 1.2, 101);

  // camera: start tight on the cochlea (matching the plinth shot), pull back to the whole ear
  const push = Math.max(b.brain + 0.8, b.dur - 0.85);
  const cam = (lt: number): CamPose => ({
    // settle onto the whole ear, hold while it is named, then dive into the ear canal
    pos: path([[-0.6, v3(-0.3, -0.5, 7.4)], [b.coch, v3(-0.12, -0.32, 6.3)], [push, v3(-0.08, -0.3, 6.05)], [b.dur + 0.35, v3(-1.1, -1.3, 0.9)]], lt),
    look: path([[-0.6, v3(-0.15, -0.4, 0)], [b.coch, v3(-0.08, -0.3, 0)], [push, v3(-0.08, -0.3, 0)], [b.dur + 0.35, v3(-0.5, -1.02, 0)]], lt),
    fov: 40, roll: pathN([[-0.6, -0.03], [b.coch, 0], [push, 0], [b.dur + 0.35, 0.12]], lt),
  });

  const wave = (lt: number, t0: number, len = 0.5) => clamp((lt - t0) / len);
  return {
    id: "anatomy", scene, camera, cam,
    update(lt) {
      applyCam(camera, cam(lt));
      // sound path timing (seconds into the shot)
      const T = b;
      const cyc = (x: number) => 0.5 + 0.5 * Math.sin(x);
      pinnaGlow.color.setRGB(1, 0.84, 0.63).multiplyScalar(1.4 * smooth(wave(lt, T.pinna)) * (0.6 + 0.4 * cyc(lt * 8)));
      canalMat.emissiveIntensity = 0.6 * smooth(wave(lt, T.canal));
      (drum.material as THREE.MeshStandardMaterial).emissiveIntensity = 0.6 * smooth(wave(lt, T.drum)) * (0.5 + 0.5 * cyc(lt * 22));
      drum.scale.setScalar(1 + 0.06 * Math.sin(lt * 22) * smooth(wave(lt, T.drum)));
      bones.forEach((x, i) => ((x.m.material as THREE.MeshStandardMaterial).emissiveIntensity = 0.9 * smooth(wave(lt, T.bones + i * 0.12)) * (0.5 + 0.5 * cyc(lt * 15 - i))));
      heads.forEach((h, i) => ((h.material as THREE.MeshStandardMaterial).emissiveIntensity = 0.9 * smooth(wave(lt, T.bones + i * 0.1)) * (0.5 + 0.5 * cyc(lt * 15 - i))));
      const ck = smooth(wave(lt, T.coch, 0.8));
      shellMat.emissiveIntensity = 0.25 * ck;
      cochGlow.forEach(({ m, s, col }) => {
        const swept = smooth(clamp((lt - T.coch) / 0.8 - s));
        m.visible = swept > 0.03;
        (m.material as THREE.MeshBasicMaterial).color.copy(col).multiplyScalar(2.0 * swept * (0.75 + 0.25 * Math.sin(lt * 5 + s * 12)));
      });
      canals.forEach((c, i) => ((c.material as THREE.MeshStandardMaterial).emissiveIntensity = 0.2 * smooth(wave(lt, T.coch + 0.2 + i * 0.1))));
      nerveFibres.forEach((nf) => {
        const on = smooth(wave(lt, T.nerve));
        const u = ((lt - T.nerve) * 0.9 + nf.off) % 1;
        nf.spark.position.copy(nf.curve.getPoint(clamp(u)));
        nf.spark.visible = lt > T.nerve;
        ((nf.m.material as THREE.MeshStandardMaterial).emissiveIntensity = 0.15 + 0.7 * on);
      });
      (brainM.material as THREE.MeshStandardMaterial).emissive.setRGB(0.5, 0.25, 0.4).multiplyScalar(0.6 * smooth(wave(lt, T.brain, 0.8)) * (0.7 + 0.3 * cyc(lt * 3)));
      rings.forEach((r, i) => {
        const u = ((lt * 0.7 + i / rings.length) % 1);
        const p = u < 0.4 ? v3(lerp(-1.6, -0.75, u / 0.4), lerp(-1.25, -1.18, u / 0.4), 0.05) : canal.curve.getPoint(clamp((u - 0.4) / 0.6));
        r.position.copy(p); r.rotation.y = Math.PI / 2; r.scale.setScalar(u < 0.4 ? lerp(2.2, 1, u / 0.4) : lerp(0.85, 0.5, (u - 0.4) / 0.6));
        r.visible = lt > 0.3;
      });
      tags.forEach(({ m, line, t0 }) => {
        const k = clamp((lt - t0) / 0.25) * (1 - clamp((lt - push - 0.05) / 0.35));
        m.visible = line.visible = k > 0;
        m.scale.setScalar(Math.max(0.001, k < 1 ? 0.6 + 0.4 * k + Math.sin(k * Math.PI) * 0.15 : 1));
        m.quaternion.copy(camera.quaternion);
      });
      motes.update(lt);
    },
  };
}
