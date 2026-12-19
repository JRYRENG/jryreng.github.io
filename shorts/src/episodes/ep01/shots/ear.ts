// Shot 2a: flight down a papercraft ear canal; sound rings race ahead and drum on the eardrum.
// Shot 2b: side-on diorama of the middle ear: eardrum -> hammer -> anvil -> stirrup -> cochlea.
import * as THREE from "three";
import { Shot } from "../../../engine/pixel";
import { Motes, stdMat } from "../../../engine/kit";
import { TEX } from "../../../engine/textures";
import { CamPose, applyCam, clamp, inv, lerp, path, rng, smooth, smoother, v3, win } from "../../../engine/util";

const centre = (z: number) => v3(0.35 * Math.sin(z * 0.28), 0.18 * Math.sin(z * 0.2 + 1), z);

export function canalShot(dur: number): Shot & { cam: (lt: number) => CamPose } {
  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x1a0710);
  scene.fog = new THREE.FogExp2(0x2a0a16, 0.11);
  const camera = new THREE.PerspectiveCamera(70, 9 / 16, 0.03, 40);
  const DRUM_Z = -8.2;

  // tunnel: flesh tube bent along the centre line
  const tube = new THREE.CylinderGeometry(0.8, 0.8, 11, 28, 60, true);
  tube.rotateX(Math.PI / 2); tube.translate(0, 0, -3.3);
  const pos = tube.attributes.position as THREE.BufferAttribute;
  const r = rng(5);
  for (let i = 0; i < pos.count; i++) {
    const z = pos.getZ(i); const c = centre(z);
    const k = 1 + (r() - 0.5) * 0.12;
    pos.setXYZ(i, c.x + pos.getX(i) * k, c.y + pos.getY(i) * k, z);
  }
  tube.computeVertexNormals();
  const fleshTex = TEX.flesh(); fleshTex.repeat.set(6, 14);
  scene.add(new THREE.Mesh(tube, new THREE.MeshStandardMaterial({ map: fleshTex, side: THREE.BackSide, roughness: 0.7, flatShading: true })));

  // papercraft ribs: torn rings in alternating tones
  const ribCols = [0xd96c78, 0xe98b8b, 0xc45363, 0xf0a59a];
  for (let i = 0; i < 14; i++) {
    const z = 0.8 - i * 0.62; const c = centre(z);
    const s = new THREE.Shape(); const N = 40; const rr = rng(40 + i);
    for (let k = 0; k <= N; k++) { const a = (k / N) * Math.PI * 2; const R = 0.95; k ? s.lineTo(Math.cos(a) * R, Math.sin(a) * R) : s.moveTo(R, 0); }
    const hole = new THREE.Path();
    for (let k = 0; k <= N; k++) { const a = -(k / N) * Math.PI * 2; const R = 0.66 + (rr() - 0.5) * 0.06 + 0.03 * Math.sin(a * 5 + i); k ? hole.lineTo(Math.cos(a) * R, Math.sin(a) * R) : hole.moveTo(R, 0); }
    s.holes.push(hole);
    const m = new THREE.Mesh(new THREE.ExtrudeGeometry(s, { depth: 0.03, bevelEnabled: false }), stdMat(ribCols[i % 4], { roughness: 1 }));
    m.position.copy(c); scene.add(m);
  }

  // eardrum: pearly membrane, vibrates in its fundamental mode
  const drumGeo = new THREE.CircleGeometry(0.78, 40, 0, Math.PI * 2);
  const drumBase = (drumGeo.attributes.position as THREE.BufferAttribute).clone();
  const drum = new THREE.Mesh(drumGeo, new THREE.MeshStandardMaterial({ color: 0xf6d3cf, emissive: 0x2a0a14, roughness: 0.6, flatShading: true }));
  const dc = centre(DRUM_Z); drum.position.copy(dc); scene.add(drum);
  // the hammer's handle shows through the drum as a pale streak (umbo)
  const umbo = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.5, 0.01), stdMat(0xfff0d8)); umbo.position.set(dc.x + 0.05, dc.y + 0.15, DRUM_Z + 0.02); umbo.rotation.z = -0.3; scene.add(umbo);

  scene.add(new THREE.AmbientLight(0x502030, 0.8));
  const camLight = new THREE.PointLight(0xffd0b0, 4, 4, 1.5); scene.add(camLight);
  const backGlow = new THREE.PointLight(0xffb0a0, 2, 4, 1.4); backGlow.position.set(dc.x, dc.y, DRUM_Z + 1.2); scene.add(backGlow);

  // sound rings travelling toward the drum
  const ringCols = [0xffe0a0, 0xffb38a, 0xa8f0ff, 0xc9a8ff];
  const rings = Array.from({ length: 8 }, (_, i) => {
    const m = new THREE.Mesh(new THREE.TorusGeometry(0.5, 0.022, 4, 36), new THREE.MeshBasicMaterial({ color: new THREE.Color(ringCols[i % 4]).multiplyScalar(1.6) }));
    scene.add(m); return m;
  });
  const motes = new Motes(scene, 90, new THREE.Box3(v3(-0.6, -0.6, -8), v3(0.6, 0.6, 1)), 0xffd6c0, 0.012, 1.2, 9);

  const cam = (lt: number): CamPose => {
    const u = smoother(clamp(lt / (dur + 0.3)));
    const z = lerp(1.2, DRUM_Z + 2.1, 1 - Math.pow(1 - u, 1.6));
    const p = centre(z);
    return { pos: p, look: centre(z - 2.2).add(v3(0, -0.02, 0)), fov: 70, roll: Math.sin(lt * 0.8) * 0.05 };
  };

  const ringT = (i: number, lt: number) => ((lt * 0.55 + i / rings.length) % 1);
  return {
    id: "canal", scene, camera, cam,
    update(lt) {
      const p = cam(lt); applyCam(camera, p);
      camLight.position.copy(p.pos);
      let hit = 0;
      rings.forEach((m, i) => {
        const u = ringT(i, lt);
        const z = lerp(p.pos.z - 0.4, DRUM_Z, u);
        m.position.copy(centre(z)); m.lookAt(centre(z - 1));
        m.scale.setScalar(lerp(0.7, 1.35, u));
        m.visible = u < 0.98;
        if (u > 0.9) hit = Math.max(hit, 1 - (u - 0.9) / 0.1);
      });
      // drum: fundamental mode + rings' kicks
      const a = 0.05 + 0.1 * hit;
      const g = drum.geometry.attributes.position as THREE.BufferAttribute;
      for (let i = 0; i < g.count; i++) {
        const x = drumBase.getX(i), y = drumBase.getY(i); const rr = Math.hypot(x, y) / 0.78;
        g.setZ(i, -0.25 * (1 - rr * rr) + a * Math.cos(rr * Math.PI / 2) * Math.sin(lt * 22));
      }
      g.needsUpdate = true; drum.geometry.computeVertexNormals();
      backGlow.intensity = 1.5 + 1.5 * hit;
      motes.update(lt, v3(0, 0, -0.6));
    },
  };
}

// ----------------------------------------------------------------------------- middle ear

function boneMesh(geos: THREE.BufferGeometry[], tex: THREE.Texture) {
  const g = new THREE.Group();
  for (const geo of geos) {
    const m = new THREE.Mesh(geo, new THREE.MeshStandardMaterial({ map: tex, roughness: 0.8, flatShading: true, emissive: 0xffb060, emissiveIntensity: 0 }));
    m.castShadow = true; m.receiveShadow = true; g.add(m);
  }
  return g;
}
const setGlow = (g: THREE.Group, k: number) => g.traverse((o) => { const m = (o as THREE.Mesh).material as THREE.MeshStandardMaterial; if (m && "emissiveIntensity" in m) m.emissiveIntensity = k; });

/** Conical spiral of the cochlea, 2.6 turns from base (s=0) to apex (s=1). */
export class CochleaCurve extends THREE.Curve<THREE.Vector3> {
  constructor(public R = 0.75, public H = 0.55, public turns = 2.6) { super(); }
  getPoint(s: number, target = new THREE.Vector3()) {
    const th = s * this.turns * Math.PI * 2;
    const r = this.R * (1 - 0.72 * s);
    return target.set(r * Math.cos(th), r * Math.sin(th), this.H * s);
  }
}

export function middleEarShot(dur: number, cochleaWordT: number): Shot & { cam: (lt: number) => CamPose } {
  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x24101c);
  scene.fog = new THREE.FogExp2(0x24101c, 0.06);
  const camera = new THREE.PerspectiveCamera(40, 9 / 16, 0.05, 50);
  const bone = TEX.bone(); bone.repeat.set(2, 2);

  // paper-cut cavity walls behind the diorama
  const wallCols = [0x5a2236, 0x6e2c40, 0x86384c, 0x9c4a58];
  wallCols.forEach((c, i) => {
    const s = new THREE.Shape(); const rr = rng(70 + i);
    s.moveTo(-6, -6); s.lineTo(6, -6);
    for (let k = 40; k >= 0; k--) { const x = -6 + (k / 40) * 12; s.lineTo(x, 1.6 - i * 0.55 + Math.sin(x * 1.3 + i * 2) * 0.35 + rr() * 0.1); }
    const m = new THREE.Mesh(new THREE.ExtrudeGeometry(s, { depth: 0.03, bevelEnabled: false }), stdMat(c, { roughness: 1 }));
    m.position.set(0.3, 0.2 + i * 0.05, -1.8 + i * 0.35); m.receiveShadow = true; scene.add(m);
  });

  // all parts are placed in world space so the chain actually connects
  const rod = (a: THREE.Vector3, b: THREE.Vector3, r: number) => {
    const d = b.clone().sub(a); const g = new THREE.CapsuleGeometry(r, d.length(), 2, 6);
    g.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(v3(0, 1, 0), d.clone().normalize()));
    const m = a.clone().add(b).multiplyScalar(0.5); g.translate(m.x, m.y, m.z); return g;
  };
  const ball = (c: THREE.Vector3, r: number) => new THREE.IcosahedronGeometry(r, 1).translate(c.x, c.y, c.z);
  const pivotGroup = (g: THREE.Group, pivot: THREE.Vector3) => {
    const outer = new THREE.Group(); outer.position.copy(pivot); g.position.copy(pivot.clone().negate()); outer.add(g); scene.add(outer); return outer;
  };
  const D = v3(-0.66, 1.2, 0), U = v3(-0.58, 1.2, 0.04), H = v3(-0.34, 1.6, 0), I = v3(-0.1, 1.58, 0);
  const L = v3(0.02, 1.18, 0.02), O = v3(0.2, 0.86, 0.02);

  const drum = new THREE.Mesh(new THREE.ConeGeometry(0.42, 0.12, 28, 1, true), new THREE.MeshStandardMaterial({ color: 0xf2c6c2, side: THREE.DoubleSide, roughness: 0.5, flatShading: true, emissive: 0x401020 }));
  drum.rotation.z = Math.PI / 2; drum.castShadow = true;
  const drumPivot = new THREE.Group(); drumPivot.position.copy(D); drumPivot.rotation.y = -0.9; drumPivot.add(drum); scene.add(drumPivot);

  const malleus = pivotGroup(boneMesh([ball(H, 0.12), rod(H, U, 0.042), rod(H, v3(-0.24, 1.76, 0), 0.035)], bone), H);
  const incus = pivotGroup(boneMesh([ball(I, 0.11), rod(I, L, 0.036), rod(I, v3(0.1, 1.7, -0.02), 0.04), ball(L, 0.04)], bone), I);
  const dir = O.clone().sub(L).normalize(); const side = v3(-dir.y, dir.x, 0).multiplyScalar(0.07);
  const foot = O.clone();
  const stapesInner = boneMesh([rod(L, foot.clone().add(side), 0.022), rod(L, foot.clone().sub(side), 0.022),
    new THREE.BoxGeometry(0.2, 0.05, 0.1).applyQuaternion(new THREE.Quaternion().setFromUnitVectors(v3(1, 0, 0), side.clone().normalize())).translate(foot.x, foot.y, foot.z)], bone);
  const stapes = new THREE.Group(); stapes.add(stapesInner); scene.add(stapes);

  // cochlea: its base (s = 0) sits right under the stirrup's footplate
  const curve = new CochleaCurve(0.56, 0.4, 2.6);
  const coch = new THREE.Group(); coch.position.set(0.2, 0.2, -0.1); coch.rotation.set(-0.25, 0.2, Math.PI / 2 - 0.15); scene.add(coch);
  const shellMat = new THREE.MeshStandardMaterial({ map: bone, roughness: 0.8, flatShading: true, transparent: true, opacity: 1 });
  const shellGeo = new THREE.TubeGeometry(curve, 160, 0.12, 10, false);
  const sp = shellGeo.attributes.position as THREE.BufferAttribute; const tmp = new THREE.Vector3();
  for (let i = 0; i < sp.count; i++) {
    const seg = Math.floor(i / 11) / 160; const c = curve.getPoint(seg, tmp.clone());
    const p = v3(sp.getX(i), sp.getY(i), sp.getZ(i)); const d = p.sub(c).multiplyScalar(1 - 0.55 * seg);
    sp.setXYZ(i, c.x + d.x, c.y + d.y, c.z + d.z);
  }
  shellGeo.computeVertexNormals();
  const shell = new THREE.Mesh(shellGeo, shellMat); shell.castShadow = true; coch.add(shell);
  const fluid = new THREE.Mesh(new THREE.TubeGeometry(curve, 160, 0.045, 6, false), new THREE.MeshBasicMaterial({ color: 0x46c8ff }));
  coch.add(fluid);
  // semicircular canals (balance organ) above the cochlea, for recognisability
  for (let i = 0; i < 3; i++) {
    const m = new THREE.Mesh(new THREE.TorusGeometry(0.17, 0.035, 5, 20), new THREE.MeshStandardMaterial({ map: bone, flatShading: true }));
    m.position.set(0.46 + i * 0.07, 1.25 + (i % 2) * 0.08, -0.25 - i * 0.1); m.rotation.set(i * 1.2, i * 0.9 + 0.4, 0); m.castShadow = true; scene.add(m);
  }

  scene.add(new THREE.HemisphereLight(0xffd6c0, 0x301020, 0.7));
  const key = new THREE.DirectionalLight(0xffe4c0, 2.2); key.position.set(-1.5, 3.5, 3); key.castShadow = true;
  key.shadow.mapSize.set(512, 512); Object.assign(key.shadow.camera, { left: -3, right: 3, top: 3, bottom: -3 }); scene.add(key);
  const rim = new THREE.DirectionalLight(0x7fd8ff, 1.4); rim.position.set(2, 1, -3); scene.add(rim);
  const fluidLight = new THREE.PointLight(0x46c8ff, 0, 2.5, 1.5); fluidLight.position.set(0.2, 0.2, 0.6); scene.add(fluidLight);
  const motes = new Motes(scene, 70, new THREE.Box3(v3(-2.5, -1.5, -1), v3(2, 1.8, 1.2)), 0xffd8b0, 0.012, 1.1, 33);

  const cw = cochleaWordT;
  const cam = (lt: number): CamPose => ({
    pos: path([[0, v3(-0.45, 1.42, 2.1)], [cw - 0.7, v3(-0.05, 1.15, 2.5)], [cw + 0.8, v3(0.25, 0.5, 2.75)], [dur + 0.3, v3(0.26, 0.45, 2.5)]], lt),
    look: path([[0, v3(-0.4, 1.38, 0)], [cw - 0.7, v3(-0.05, 1.1, 0)], [cw + 0.8, v3(0.2, 0.35, 0)], [dur + 0.3, v3(0.2, 0.32, 0)]], lt),
    fov: 40, roll: 0.03,
  });

  return {
    id: "middle", scene, camera, cam,
    update(lt) {
      applyCam(camera, cam(lt));
      const w = 2 * Math.PI * 2.4;
      const amp = 0.06 + 0.03 * Math.sin(lt * 1.3);
      const osc = (d: number) => Math.sin(w * (lt - d));
      drum.rotation.x = 0.08 * osc(0);
      malleus.rotation.z = amp * osc(0.04);
      incus.rotation.z = amp * 0.9 * osc(0.08);
      stapes.position.copy(dir).multiplyScalar(0.025 * osc(0.12));
      // a pulse of light travels down the chain, once per cycle
      const pulse = (d: number) => Math.max(0, Math.sin(w * (lt - d))) ** 6 * 0.9;
      setGlow(malleus, pulse(0.04)); setGlow(incus, pulse(0.1)); setGlow(stapes, pulse(0.16));
      // the cochlea wakes up on its name
      const on = smooth(inv(cw - 0.2, cw + 0.8, lt));
      shellMat.opacity = lerp(1, 0.72, on);
      (fluid.material as THREE.MeshBasicMaterial).color.setRGB(0.15 + 0.15 * on, 0.55 + 0.35 * on, 0.85 + 0.45 * on);
      fluidLight.intensity = 1.6 * on + pulse(0.2);
      motes.update(lt);
    },
  };
}
