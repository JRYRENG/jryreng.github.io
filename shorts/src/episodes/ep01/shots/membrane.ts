// Shot 3: the cochlea uncoils into a long ribbon (the basilar membrane) stretching away into a
// miniature landscape. Shot 4: we fly along it while real tonotopy plays out: treble peaks
// near the narrow, stiff base; bass peaks near the wide, floppy apex; a chord lands in 4 places.
import * as THREE from "three";
import { Shot } from "../../../engine/pixel";
import { Motes, paperLayer, stdMat } from "../../../engine/kit";
import { TEX } from "../../../engine/textures";
import { CamPose, applyCam, clamp, freqColor, greenwoodPlace, inv, lerp, path, pathN, rng, smooth, smoother, v3 } from "../../../engine/util";
import { Tone, excitation, membrane } from "../wave";

const L = 26;                         // unrolled length (world units)
const width = (s: number) => lerp(0.22, 1.25, Math.pow(s, 0.9)); // narrow base -> wide apex (about 5x)
const N = 300;

function landscape(scene: THREE.Scene, seed: number) {
  scene.background = new THREE.Color(0x0b1026);
  scene.fog = new THREE.FogExp2(0x0b1026, 0.045);
  const floor = new THREE.Mesh(new THREE.PlaneGeometry(40, 60), new THREE.MeshStandardMaterial({ map: (() => { const t = TEX.night(); t.repeat.set(10, 14); return t; })(), roughness: 1 }));
  floor.rotation.x = -Math.PI / 2; floor.position.set(0, -0.9, -14); floor.receiveShadow = true; scene.add(floor);
  // paper-cut bony ridges on both sides, layered into the distance
  const cols = [0x2c2a5e, 0x37346f, 0x433f82, 0x524c96];
  for (let i = 0; i < 9; i++) for (const sd of [-1, 1]) {
    const p = paperLayer(7, 1.4 + (i % 3) * 0.4, cols[i % 4], seed + i * 3 + (sd > 0 ? 40 : 0), 3, 0.35);
    p.position.set(sd * (2.6 + (i % 2) * 0.5 + i * 0.12), -0.95, -i * 3.2 + 1);
    p.rotation.y = sd * (Math.PI / 2 - 0.25);
    scene.add(p);
  }
  const sky = new THREE.Mesh(new THREE.PlaneGeometry(60, 30), new THREE.MeshBasicMaterial({ map: (() => { const t = TEX.night(); t.repeat.set(8, 4); return t; })() }));
  sky.position.set(0, 6, -40); scene.add(sky);
}

/** The ribbon: a continuous fibre-textured strip (so travelling waves read clearly) plus low bony
 *  shelf blocks along both edges. Rebuilt every frame from place/disp/tint functions. */
const M = 7;
class Ribbon {
  mesh: THREE.Mesh; geo: THREE.BufferGeometry; pos: Float32Array; col: Float32Array;
  edges: THREE.InstancedMesh; m = new THREE.Matrix4(); q = new THREE.Quaternion();
  constructor(scene: THREE.Scene) {
    this.geo = new THREE.BufferGeometry();
    this.pos = new Float32Array(N * M * 3); this.col = new Float32Array(N * M * 3);
    const uv = new Float32Array(N * M * 2); const idx: number[] = [];
    for (let i = 0; i < N; i++) for (let j = 0; j < M; j++) {
      const k = i * M + j; uv[k * 2] = j / (M - 1); uv[k * 2 + 1] = i * 0.35;
      if (i < N - 1 && j < M - 1) { const a = k, b = k + 1, c = k + M, d = k + M + 1; idx.push(a, c, b, b, c, d); }
    }
    this.geo.setAttribute("position", new THREE.BufferAttribute(this.pos, 3));
    this.geo.setAttribute("color", new THREE.BufferAttribute(this.col, 3));
    this.geo.setAttribute("uv", new THREE.BufferAttribute(uv, 2));
    this.geo.setIndex(idx);
    const tex = TEX.fibre(); tex.rotation = Math.PI / 2;
    this.mesh = new THREE.Mesh(this.geo, new THREE.MeshStandardMaterial({ map: tex, vertexColors: true, roughness: 0.55, side: THREE.DoubleSide, flatShading: true }));
    this.mesh.castShadow = true; this.mesh.receiveShadow = true; this.mesh.frustumCulled = false;
    this.edges = new THREE.InstancedMesh(new THREE.BoxGeometry(0.14, 0.07, (L / N) * 1.05), new THREE.MeshStandardMaterial({ map: TEX.bone(), roughness: 0.9, flatShading: true }), N * 2);
    this.edges.castShadow = true; this.edges.receiveShadow = true; this.edges.frustumCulled = false;
    scene.add(this.mesh, this.edges);
  }
  update(place: (s: number) => { p: THREE.Vector3; dir: THREE.Vector3 }, disp: (s: number) => number, tint: (s: number) => THREE.Color, scale = 1) {
    const up = v3(0, 1, 0);
    for (let i = 0; i < N; i++) {
      const s = i / (N - 1); const { p, dir } = place(s);
      const side = v3().crossVectors(up, dir).normalize();
      const w = width(s) * scale; const d = disp(s) * scale; const c = tint(s);
      for (let j = 0; j < M; j++) {
        const v = j / (M - 1);
        const prof = Math.sin(v * Math.PI);               // fixed edges, biggest motion mid-width
        const k = (i * M + j) * 3;
        const x = p.x + side.x * (v - 0.5) * w, y = p.y + side.y * (v - 0.5) * w + d * prof, z = p.z + side.z * (v - 0.5) * w;
        this.pos[k] = x; this.pos[k + 1] = y; this.pos[k + 2] = z;
        this.col[k] = c.r; this.col[k + 1] = c.g; this.col[k + 2] = c.b;
      }
      this.q.setFromRotationMatrix(new THREE.Matrix4().makeBasis(side, up, dir.clone().negate()));
      for (const sd of [-1, 1]) {
        const e = p.clone().add(side.clone().multiplyScalar(sd * (w / 2 + 0.07 * scale))).add(v3(0, -0.01, 0));
        this.m.compose(e, this.q, v3(scale, scale, scale));
        this.edges.setMatrixAt(i * 2 + (sd > 0 ? 1 : 0), this.m);
      }
    }
    this.geo.attributes.position.needsUpdate = true; this.geo.attributes.color.needsUpdate = true;
    this.geo.computeVertexNormals();
    this.edges.instanceMatrix.needsUpdate = true;
  }
}

// ----------------------------------------------------------------------------------- unroll

export function unrollShot(dur: number): Shot & { cam: (lt: number) => CamPose } {
  const scene = new THREE.Scene(); landscape(scene, 300);
  const camera = new THREE.PerspectiveCamera(46, 9 / 16, 0.05, 80);
  const ribbon = new Ribbon(scene);
  scene.add(new THREE.HemisphereLight(0x8fa8ff, 0x1a1030, 0.9));
  const key = new THREE.DirectionalLight(0xffd8a8, 2.0); key.position.set(4, 6, 2); key.castShadow = true;
  key.shadow.mapSize.set(1024, 1024); Object.assign(key.shadow.camera, { left: -8, right: 8, top: 8, bottom: -8, far: 40 }); scene.add(key);
  const glow = new THREE.PointLight(0x46c8ff, 2, 6, 1.4); scene.add(glow);
  // translucent duct rings that ride along the ribbon
  const ringN = 26;
  const rings = new THREE.InstancedMesh(new THREE.TorusGeometry(1, 0.018, 3, 24), new THREE.MeshBasicMaterial({ color: new THREE.Color(0x46c8ff).multiplyScalar(0.9), transparent: true, opacity: 0.55 }), ringN);
  rings.frustumCulled = false; rings.visible = false;
  const motes = new Motes(scene, 120, new THREE.Box3(v3(-3, -0.5, -20), v3(3, 3, 3)), 0x7fd8ff, 0.02, 1.3, 77);

  // spiral (scaled up cochlea) standing upright, base on the right, centred above the ribbon start
  const SC = v3(0, 1.4, 0), R = 1.5, TURNS = 2.6;
  const spiral = (s: number) => {
    const th = s * TURNS * Math.PI * 2; const r = R * (1 - 0.72 * s);
    return v3(SC.x + r * Math.cos(th), SC.y + r * Math.sin(th), SC.z + 0.5 * s);
  };
  const straight = (s: number) => v3(0, 0, 1.2 - s * L);
  const u = (lt: number) => smoother(inv(0.35, dur - 0.2, lt));
  const blendAt = (s: number, k: number) => smooth(clamp((k * 1.35 - s) / 0.35));
  const placeAt = (s: number, k: number) => {
    const b = blendAt(s, k);
    const a = spiral(s), c = straight(s);
    // lift unrolling parts in a little arc so it reads as peeling off
    const p = a.clone().lerp(c, b); p.y += Math.sin(b * Math.PI) * 0.6;
    return p;
  };

  const cam = (lt: number): CamPose => ({
    pos: path([[0, v3(0.3, 1.5, 5.2)], [dur * 0.55, v3(1.6, 2.6, 5.0)], [dur + 0.4, v3(1.2, 2.2, 3.2)]], lt),
    look: path([[0, v3(0, 1.35, 0)], [dur * 0.55, v3(0, 0.6, -4)], [dur + 0.4, v3(0, 0.1, -8)]], lt),
    fov: 46,
  });

  return {
    id: "unroll", scene, camera, cam,
    update(lt) {
      applyCam(camera, cam(lt));
      const k = u(lt);
      ribbon.update((s) => {
        const p = placeAt(s, k); const p2 = placeAt(Math.min(1, s + 0.004), k);
        const dir = p2.clone().sub(p); if (dir.lengthSq() < 1e-8) dir.set(0, 0, -1);
        return { p, dir: dir.normalize() };
      }, (s) => 0.04 * Math.sin(lt * 5 - s * 30) * (1 - blendAt(s, k) * 0.5), (s) => new THREE.Color(1, 1, 1).lerp(freqColor(lerp(12000, 80, s), 0.7), 0.35), 0.55 + 0.45 * k);
      for (let i = 0; i < ringN; i++) {
        const s = (i + 0.5) / ringN; const p = placeAt(s, k); const p2 = placeAt(Math.min(1, s + 0.01), k);
        const m = new THREE.Matrix4(); const q = new THREE.Quaternion().setFromUnitVectors(v3(0, 0, 1), p2.sub(p).normalize());
        const rr = (0.25 + 0.5 * width(s)) * (0.55 + 0.45 * k);
        m.compose(p.clone().add(v3(0, 0.15, 0)), q, v3(rr, rr * 0.75, rr)); rings.setMatrixAt(i, m);
      }
      rings.instanceMatrix.needsUpdate = true;
      (rings.material as THREE.MeshBasicMaterial).opacity = 0.4 * (1 - 0.9 * k);
      glow.position.copy(placeAt(0.5, k)).add(v3(0, 1, 0));
      motes.update(lt, v3(0, 0.03, 0.2));
    },
  };
}

// ---------------------------------------------------------------------------------- membrane

export interface MembraneBeats { treble: number; bass: number; place: number; dur: number }

export function membraneShot(b: MembraneBeats): Shot & { cam: (lt: number) => CamPose; tonesAt: (lt: number) => Tone[] } {
  const scene = new THREE.Scene(); landscape(scene, 500);
  const camera = new THREE.PerspectiveCamera(48, 9 / 16, 0.05, 90);
  const ribbon = new Ribbon(scene);
  // fluid ceiling (Reissner's membrane) hinted as a faint translucent sheet
  const ceil = new THREE.Mesh(new THREE.PlaneGeometry(3, L), new THREE.MeshBasicMaterial({ color: 0x3aa8e0, transparent: true, opacity: 0.08, side: THREE.DoubleSide }));
  
  scene.add(new THREE.HemisphereLight(0x8fa8ff, 0x1a1030, 0.85));
  const key = new THREE.DirectionalLight(0xffd8a8, 2.2); key.position.set(5, 4, 1); key.castShadow = true;
  key.shadow.mapSize.set(1024, 1024); Object.assign(key.shadow.camera, { left: -14, right: 14, top: 14, bottom: -14, far: 50 });
  key.target.position.set(0, 0, -12); scene.add(key, key.target);

  const CHORD = [110, 440, 1760, 5000];
  const TREBLE = 6000, BASS = 120;
  const tonesAt = (lt: number): Tone[] => {
    const tr = smooth(inv(0.1, 0.6, lt)) * (1 - smooth(inv(b.bass + 0.2, b.bass + 0.9, lt)));
    const ba = smooth(inv(b.bass - 0.1, b.bass + 0.5, lt)) * (1 - smooth(inv(b.place, b.place + 0.6, lt)));
    const ch = smooth(inv(b.place - 0.1, b.place + 0.5, lt));
    return [{ f: TREBLE, amp: 0.22 * tr }, { f: BASS, amp: 0.42 * ba }, ...CHORD.map((f, i) => ({ f, amp: [0.36, 0.28, 0.22, 0.17][i] * ch }))];
  };
  const allFreqs = [TREBLE, BASS, ...CHORD];
  const lights = allFreqs.map((f) => { const l = new THREE.PointLight(freqColor(f), 0, 5, 1.4); l.position.set(0, 0.8, 1.2 - greenwoodPlace(f) * L); scene.add(l); return l; });
  // light columns where each chord note lands
  const beams = CHORD.map((f) => {
    const m = new THREE.Mesh(new THREE.CylinderGeometry(0.04, 0.22, 4, 8, 1, true), new THREE.MeshBasicMaterial({ color: freqColor(f, 0.6).multiplyScalar(1.4), transparent: true, opacity: 0, side: THREE.DoubleSide, depthWrite: false, blending: THREE.AdditiveBlending }));
    m.position.set(0, 2.1, 1.2 - greenwoodPlace(f) * L); scene.add(m); return m;
  });
  const motes = new Motes(scene, 220, new THREE.Box3(v3(-2.5, -0.3, -26), v3(2.5, 2.2, 2)), 0x8fdcff, 0.018, 1.2, 91);
  const pS = (s: number) => v3(0, 0, 1.2 - s * L);

  const sT = greenwoodPlace(TREBLE), sB = greenwoodPlace(BASS);
  const cam = (lt: number): CamPose => ({
    pos: path([
      [0, v3(1.3, 1.25, 1.2 - (sT - 0.16) * L)], [b.bass - 0.2, v3(1.05, 1.0, 1.2 - (sT - 0.09) * L)],
      [b.bass + 1.4, v3(2.3, 1.9, 1.2 - (sB - 0.22) * L)], [b.place - 0.2, v3(2.0, 1.7, 1.2 - (sB - 0.17) * L)],
      [b.place + 1.5, v3(3.2, 6.5, 4.0)], [b.dur + 0.4, v3(3.0, 7.0, 4.6)]], lt),
    look: path([
      [0, pS(sT + 0.04)], [b.bass - 0.2, pS(sT + 0.05)],
      [b.bass + 1.4, pS(sB)], [b.place - 0.2, pS(sB + 0.02)],
      [b.place + 1.5, v3(0, 0, -10)], [b.dur + 0.4, v3(0, 0, -10.5)]], lt),
    fov: pathN([[0, 48], [b.place - 0.2, 48], [b.place + 1.5, 52]], lt),
    roll: pathN([[0, -0.05], [b.bass + 1.4, 0.04], [b.place + 1.5, 0]], lt),
  });

  const cream = new THREE.Color(1, 0.97, 0.9);
  return {
    id: "membrane", scene, camera, cam, tonesAt,
    update(lt) {
      applyCam(camera, cam(lt));
      const tones = tonesAt(lt);
      ribbon.update((s) => ({ p: pS(s), dir: v3(0, 0, -1) }), (s) => membrane(s, lt, tones), (s) => {
        // colour each fibre by the tone that is moving it most
        let best = 0, col = cream;
        for (const t of tones) {
          const e = excitation(s, [t]);
          if (e > best) { best = e; col = freqColor(t.f, 0.6); }
        }
        return cream.clone().lerp(col.clone().multiplyScalar(1.6), clamp(best * 2.8));
      });
      tones.forEach((t, i) => { lights[i].intensity = t.amp * 9; });
      beams.forEach((m, i) => { (m.material as THREE.MeshBasicMaterial).opacity = 0.5 * smooth(inv(b.place + 0.1 + i * 0.12, b.place + 0.6 + i * 0.12, lt)); });
      motes.update(lt, v3(0, 0.04, -0.1));
    },
  };
}
