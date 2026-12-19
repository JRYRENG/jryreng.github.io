// Microscopic: a bundle of striated muscle fibres. Each electrical pulse races along the fibres
// and they shorten; glucose/oxygen motes are taken up and spark into mechanical work.
import * as THREE from "three";
import { Shot } from "../../../engine/pixel";
import { CamPose, applyCam, clamp, path, rng, v3 } from "../../../engine/util";
import { muscleTex, popTag, pxAt, tag, twitch } from "./common";

export interface FibreBeats { signals: number; contract: number; nutrients: number; mechanical: number; body: number; dur: number }

export function fibresShot(b: FibreBeats): Shot & { cam: (lt: number) => CamPose } {
  const scene = new THREE.Scene(); scene.background = new THREE.Color(0x1a0d22); scene.fog = new THREE.FogExp2(0x1a0d22, 0.09);
  const camera = new THREE.PerspectiveCamera(42, 9 / 16, 0.05, 60);
  scene.add(new THREE.HemisphereLight(0xffc8d8, 0x200818, 0.8));
  const key = new THREE.DirectionalLight(0xffe2c8, 1.6); key.position.set(-2, 6, 4); scene.add(key);
  const rim = new THREE.DirectionalLight(0x7fd8ff, 1.0); rim.position.set(3, -2, -4); scene.add(rim);

  // hex-packed bundle running along x
  const L = 16; const R0 = 0.42; const fibres: { m: THREE.Mesh; ring: THREE.Mesh; y: number; z: number; ph: number; mat: THREE.MeshStandardMaterial }[] = [];
  const r = rng(9);
  for (let q = -2; q <= 2; q++) for (let s = -2; s <= 2; s++) {
    if (Math.abs(q + s) > 2) continue;
    const y = (q + s * 0.5) * R0 * 2.05, z = s * R0 * 1.78;
    const tex = muscleTex(); tex.repeat.set(2, 14);
    const mat = new THREE.MeshStandardMaterial({ map: tex, roughness: 0.55, flatShading: true, emissive: 0xff3b5c, emissiveIntensity: 0 });
    const m = new THREE.Mesh(new THREE.CylinderGeometry(R0, R0, L, 10, 1), mat); m.rotation.z = Math.PI / 2; m.position.set(0, y, z); scene.add(m);
    const ring = new THREE.Mesh(new THREE.TorusGeometry(R0 * 1.08, 0.05, 4, 16), new THREE.MeshBasicMaterial({ color: new THREE.Color(0x9ef0ff).multiplyScalar(2.2) }));
    ring.rotation.y = Math.PI / 2; ring.position.set(0, y, z); scene.add(ring);
    fibres.push({ m, ring, y, z, ph: r() * 0.08, mat });
  }
  // capillary + nutrient motes (glucose: warm yellow; oxygen: blue) drifting in to the fibres
  const cap = new THREE.Mesh(new THREE.CylinderGeometry(0.12, 0.12, L, 8), new THREE.MeshStandardMaterial({ color: 0xd8344a, flatShading: true, emissive: 0x801020, emissiveIntensity: 0.6 }));
  cap.rotation.z = Math.PI / 2; cap.position.set(0, 2.3, 0.6); scene.add(cap);
  const N = 70; const nut = new THREE.InstancedMesh(new THREE.BoxGeometry(0.07, 0.07, 0.07), new THREE.MeshBasicMaterial({ color: 0xffffff }), N);
  const seeds = Array.from({ length: N }, () => [r() * 10 - 5, r(), r() * 6.28, r() < 0.5 ? 1 : 0]);
  const cY = new THREE.Color(0xffd27a).multiplyScalar(1.8), cB = new THREE.Color(0x7fd8ff).multiplyScalar(1.8);
  seeds.forEach((s, i) => nut.setColorAt(i, s[3] ? cY : cB)); scene.add(nut);
  const SP = 40; const sparks = new THREE.InstancedMesh(new THREE.BoxGeometry(0.06, 0.06, 0.06), new THREE.MeshBasicMaterial({ color: new THREE.Color(0xffa040).multiplyScalar(2.4) }), SP); scene.add(sparks);
  const sp = Array.from({ length: SP }, () => [r() * 8 - 4, r() * 4.4 - 2.2, r() * 6.28]);

  const px = pxAt(6.5);
  const tSig = tag("electrical pulse", px, "dark"); tSig.position.set(-6.6, 2.4, 1.0); scene.add(tSig);
  const tNut = tag("nutrients + oxygen", px); tNut.position.set(-1.6, 2.9, 1.4); scene.add(tNut);
  const tMech = tag("-> movement", px, "warn"); tMech.position.set(-1.6, -2.4, 1.8); scene.add(tMech);
  const m4 = new THREE.Matrix4();
  const cam = (lt: number): CamPose => ({
    // from the cut end of the bundle (round fibre ends) round to the side, then pull back
    pos: path([[-0.5, v3(-12.5, 1.6, 3.4)], [b.contract, v3(-9.5, 1.8, 4.8)], [b.nutrients, v3(-3.5, 2.4, 8.2)], [b.body, v3(-0.5, 1.8, 11.0)], [b.dur + 0.5, v3(0.6, 1.4, 14.0)]], lt),
    look: path([[-0.5, v3(-8, 0, 0)], [b.contract, v3(-6.5, 0.2, 0)], [b.nutrients, v3(-1.5, 0.6, 0)], [b.dur + 0.5, v3(0, 0.3, 0)]], lt), fov: 42, roll: 0.05,
  });
  return {
    id: "fibres", scene, camera, cam,
    update(lt) {
      applyCam(camera, cam(lt));
      const on = lt > b.signals - 0.3;
      fibres.forEach((f) => {
        const t = lt - f.ph; const c = on ? twitch(t) : 0; const u = ((t % 1) + 1) % 1;
        f.m.scale.set(1 + 0.08 * c, 1 - 0.1 * c, 1 + 0.08 * c);  // shorter + fatter (cylinder axis is local y)
        f.mat.emissiveIntensity = 0.7 * c;
        f.ring.visible = on && u < 0.35; f.ring.position.x = -L / 2 * 0.6 + (u / 0.35) * L * 0.6; f.ring.scale.setScalar(1 + 0.08 * c);
      });
      const nOn = clamp((lt - b.nutrients + 0.4) / 0.6);
      seeds.forEach(([x0, ph, a, glu], i) => {
        const u = ((lt * 0.35 + ph) % 1);
        const p = v3(x0 + Math.sin(lt + a) * 0.2, 2.2 - u * 1.4, 0.6 - u * 0.4 + Math.cos(a) * 0.3);
        m4.makeScale(nOn * (1 - u * 0.6) + 1e-3, nOn * (1 - u * 0.6) + 1e-3, nOn + 1e-3).setPosition(p); nut.setMatrixAt(i, m4);
      });
      nut.instanceMatrix.needsUpdate = true;
      const eOn = clamp((lt - b.mechanical + 0.3) / 0.5);
      sp.forEach(([x, y, a], i) => {
        const c = twitch(lt - 0.03); const s = eOn * c * (0.6 + 0.4 * Math.sin(a + lt * 9));
        m4.makeScale(s + 1e-3, s + 1e-3, s + 1e-3).setPosition(x + Math.sin(a) * 0.1 * c, y, 0.95 + 0.3 * c); sparks.setMatrixAt(i, m4);
      });
      sparks.instanceMatrix.needsUpdate = true;
      popTag(tSig, camera, lt, b.signals); popTag(tNut, camera, lt, b.nutrients); popTag(tMech, camera, lt, b.mechanical);
    },
  };
}
