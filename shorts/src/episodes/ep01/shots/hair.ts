// Shot 5: microscopic zoom onto the organ of Corti. Rows of hair cells ride the moving membrane;
// their stereocilia bundles bend against the tectorial membrane, tip links pull, little gates
// pop open, potassium ions rush in, the cell charges up and a spike races down the nerve fibre.
import * as THREE from "three";
import { Shot } from "../../../engine/pixel";
import { Motes, glowMat, stdMat } from "../../../engine/kit";
import { TEX } from "../../../engine/textures";
import { CamPose, applyCam, clamp, inv, lerp, path, pathN, rng, smooth, v3 } from "../../../engine/util";

const NX = 7;
const ROWS = [ { z: 0.95, inner: true }, { z: -0.15, inner: false }, { z: -0.5, inner: false }, { z: -0.85, inner: false } ];
const xs = Array.from({ length: NX }, (_, i) => -1.5 + (i * 3) / (NX - 1));

export interface HairBeats { tip: number; gates: number; signal: number; dur: number }

export function hairShot(b: HairBeats): Shot & { cam: (lt: number) => CamPose } {
  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x150b26);
  scene.fog = new THREE.FogExp2(0x150b26, 0.16);
  const camera = new THREE.PerspectiveCamera(42, 9 / 16, 0.01, 40);
  const world = new THREE.Group(); scene.add(world);           // moves with the membrane

  const fibre = TEX.fibre(); fibre.repeat.set(4, 3);
  const base = new THREE.Mesh(new THREE.BoxGeometry(4.6, 0.16, 3.4), new THREE.MeshStandardMaterial({ map: fibre, flatShading: true, roughness: 0.7 }));
  base.position.y = -0.08; base.receiveShadow = true; world.add(base);

  // pillar cells: a papercraft arch (tunnel of Corti) between inner and outer rows
  for (const x of xs) for (const sd of [-1, 1]) {
    const p = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.75, 0.08), stdMat(0xc9b6e8));
    p.position.set(x, 0.33, 0.42 + sd * 0.18); p.rotation.x = sd * 0.42; p.castShadow = true; world.add(p);
  }

  const cellTex = TEX.cell();
  type Cell = { body: THREE.Mesh; mat: THREE.MeshStandardMaterial; bundle: THREE.Group; gates: THREE.Mesh[]; links: THREE.Mesh[]; top: THREE.Vector3; inner: boolean; x: number; z: number };
  const cells: Cell[] = [];
  for (const row of ROWS) for (const x of xs) {
    const h = row.inner ? 0.85 : 0.95;
    const geo = row.inner
      ? new THREE.LatheGeometry([0, 0.16, 0.24, 0.25, 0.2, 0.15, 0].map((r, i) => new THREE.Vector2(r, (i / 6) * h)), 8)
      : new THREE.CylinderGeometry(0.13, 0.13, h, 8).translate(0, h / 2, 0);
    const mat = new THREE.MeshStandardMaterial({ map: cellTex, color: row.inner ? 0xffffff : 0xe8dcff, flatShading: true, emissive: new THREE.Color(0xffc23d), emissiveIntensity: 0 });
    const body = new THREE.Mesh(geo, mat); body.position.set(x, 0, row.z); body.castShadow = true; world.add(body);
    const top = v3(x, h, row.z);
    // stereocilia: three rows in a staircase, tallest toward the outside (-z)
    const bundle = new THREE.Group(); bundle.position.copy(top); world.add(bundle);
    const gates: THREE.Mesh[] = []; const links: THREE.Mesh[] = [];
    const heights = [0.13, 0.21, 0.31]; const nPer = row.inner ? 6 : 5;
    for (let r = 0; r < 3; r++) for (let k = 0; k < nPer; k++) {
      const off = (k - (nPer - 1) / 2) * 0.045;
      const zx = row.inner ? off : off;  const zz = 0.06 - r * 0.05 - (row.inner ? 0 : Math.abs(off) * 0.8);
      const c = new THREE.Mesh(new THREE.BoxGeometry(0.022, heights[r], 0.022).translate(0, heights[r] / 2, 0), stdMat(0xf6efff, { emissive: 0x6040a0, emissiveIntensity: 0.25 }));
      c.position.set(zx, 0, zz); c.castShadow = true; bundle.add(c);
      if (r < 2) {
        // tip link from this tip up to the next taller row, gate at its lower end
        const link = new THREE.Mesh(new THREE.BoxGeometry(0.006, 0.07, 0.006), glowMat(0xffe7a0, 1.2));
        link.position.set(zx, heights[r] + 0.03, zz - 0.025); link.rotation.x = 0.6; bundle.add(link); links.push(link);
        const gate = new THREE.Mesh(new THREE.BoxGeometry(0.018, 0.006, 0.018), glowMat(0xffe14d, 0.9));
        gate.position.set(zx, heights[r] + 0.004, zz); bundle.add(gate); gates.push(gate);
      }
    }
    cells.push({ body, mat, bundle, gates, links, top, inner: row.inner, x, z: row.z });
  }
  // tectorial membrane: translucent shelf touching the tallest outer stereocilia
  const tect = new THREE.Mesh(new THREE.BoxGeometry(4.4, 0.07, 1.6), new THREE.MeshStandardMaterial({ color: 0xb48cff, transparent: true, opacity: 0.3, roughness: 0.4, depthWrite: false }));
  tect.position.set(0, 1.27, -0.45); scene.add(tect);

  // nerve fibres from each inner hair cell down into the dark
  const fibres = xs.map((x, i) => {
    const pts = [v3(x, 0.05, 0.95), v3(x * 0.9, -0.4, 1.05), v3(x * 0.6, -1.2, 1.3), v3(x * 0.3, -2.4, 1.6), v3(0.1, -4, 2)];
    const curve = new THREE.CatmullRomCurve3(pts);
    const tube = new THREE.Mesh(new THREE.TubeGeometry(curve, 40, 0.025, 5), stdMat(0x7a5cc2, { emissive: 0x3a2475 }));
    world.add(tube);
    const spike = new THREE.Mesh(new THREE.IcosahedronGeometry(0.07, 0), glowMat(0x9dfff0, 3)); world.add(spike);
    return { curve, spike, delay: i * 0.07 };
  });

  // potassium ions: yellow sparks that fall into open channels
  const ionN = 420; const ions = new THREE.InstancedMesh(new THREE.BoxGeometry(0.018, 0.018, 0.018), glowMat(0xffd84a, 1.6), ionN);
  ions.frustumCulled = false; world.add(ions);
  const rs = rng(4); const ionSeeds = Array.from({ length: ionN }, () => [rs(), rs(), rs(), Math.floor(rs() * cells.length)]);

  scene.add(new THREE.HemisphereLight(0xc8b0ff, 0x200a30, 0.8));
  const key = new THREE.DirectionalLight(0xfff0d8, 2.0); key.position.set(-2, 4, 3); key.castShadow = true;
  key.shadow.mapSize.set(1024, 1024); Object.assign(key.shadow.camera, { left: -3, right: 3, top: 3, bottom: -3 }); scene.add(key);
  const cellLight = new THREE.PointLight(0xffc23d, 0, 2.5, 1.5); world.add(cellLight);
  const motes = new Motes(scene, 140, new THREE.Box3(v3(-2.5, 0, -2), v3(2.5, 2.5, 2.5)), 0xd8c0ff, 0.012, 1.2, 55);

  const hero = cells[Math.floor(NX / 2)]; // centre inner hair cell
  const ht = hero.top;
  const cam = (lt: number): CamPose => ({
    pos: path([[0, v3(2.6, 2.6, 3.6)], [b.tip - 0.1, v3(1.6, 1.8, 2.7)], [b.tip + 1.0, v3(0.38, ht.y + 0.08, ht.z + 0.85)],
      [b.gates + 0.9, v3(0.3, ht.y + 0.09, ht.z + 0.74)], [b.signal + 0.15, v3(0.9, 1.0, 2.9)], [b.signal + 0.9, v3(1.5, -0.7, 3.3)], [b.dur + 0.3, v3(1.3, -1.7, 3.6)]], lt),
    look: path([[0, v3(0, 0.6, 0)], [b.tip - 0.1, v3(0, 0.75, 0.4)], [b.tip + 1.0, v3(0, ht.y + 0.18, ht.z - 0.1)],
      [b.gates + 0.9, v3(0, ht.y + 0.17, ht.z - 0.1)], [b.signal + 0.15, v3(0, 0.4, 0.9)], [b.signal + 0.9, v3(0.1, -1.2, 1.3)], [b.dur + 0.3, v3(0.1, -2.7, 1.6)]], lt),
    fov: pathN([[0, 42], [b.tip + 1.0, 38]], lt),
    roll: pathN([[0, 0.05], [b.tip + 1.0, -0.03], [b.signal + 0.5, 0.06]], lt),
  });

  const m4 = new THREE.Matrix4(); const qI = new THREE.Quaternion();
  return {
    id: "hair", scene, camera, cam,
    update(lt) {
      applyCam(camera, cam(lt));
      // membrane motion (slowed down to see it): up-swing shears bundles toward the tall edge
      const w = 2 * Math.PI * 1.25;
      const d = Math.sin(w * lt);
      world.position.y = 0.09 * d;
      world.rotation.x = 0.025 * d;
      const gateK = smooth(inv(b.gates - 0.5, b.gates, lt)); // gates only shown popping from this beat on
      let heroCharge = 0;
      cells.forEach((c, ci) => {
        const local = Math.sin(w * lt - c.x * 0.6);
        const deflect = 0.32 * local;                           // radians
        c.bundle.rotation.x = -deflect;
        const open = clamp((local - 0.25) / 0.5) * Math.max(gateK, 0.35);
        c.gates.forEach((g) => { g.rotation.z = open * 1.2; g.scale.setScalar(1 + open * 0.4); });
        c.links.forEach((l) => { l.scale.y = 1 + Math.max(0, local) * 0.6; });
        const charge = clamp(open * 1.1);
        c.mat.emissiveIntensity = 0.1 + 0.8 * charge;
        if (c === hero) heroCharge = charge;
      });
      cellLight.position.copy(ht).add(v3(0, -0.2, 0.25)); cellLight.intensity = 3 * heroCharge;
      // ions stream down into open channels
      for (let i = 0; i < ionN; i++) {
        const [a, bb, ph, ci] = ionSeeds[i]; const c = cells[ci];
        const local = Math.sin(w * lt - c.x * 0.6);
        const open = clamp((local - 0.25) / 0.5) * Math.max(gateK, 0.35);
        const u = (lt * 1.6 + ph) % 1;
        const p = v3(c.top.x + (a - 0.5) * 0.25 * (1 - u), c.top.y + 0.55 - u * 0.6, c.top.z + (bb - 0.5) * 0.25 * (1 - u));
        const sc = open > 0.05 ? 1 : 0;
        m4.compose(p, qI, v3(sc, sc, sc)); ions.setMatrixAt(i, m4);
      }
      ions.instanceMatrix.needsUpdate = true;
      // spikes race down the fibres, one per up-swing, after the signal beat they brighten
      const sig = 0.4 + 0.6 * smooth(inv(b.signal - 0.4, b.signal + 0.2, lt));
      fibres.forEach((f) => {
        const cyc = (lt * 1.25 - f.delay - 0.15 + 10) % 1;
        f.spike.position.copy(f.curve.getPoint(clamp(cyc * 1.1)));
        f.spike.scale.setScalar(sig * (cyc < 0.9 ? 1 : 0));
      });
      motes.update(lt, v3(0, -0.05, 0));
    },
  };
}
