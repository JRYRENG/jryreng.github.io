// ep03 set kit: palette, graphite lab room, lights, simple voxel builders and the audited Shot type.
import * as THREE from "three";
import { Shot } from "../../../engine/pixel";
import { CamPose } from "../../../engine/util";

export const C = {
  graphite: 0x23252c, graphite2: 0x2d3038, floor: 0x30333b, ivory: 0xe9e4d6, ivory2: 0xcfc9b8,
  teal: 0x2fd3c8, cyan: 0x63e6ff, amber: 0xffb347, violet: 0x8f7fd6, ink: 0x0f1116, grass: 0x6dbf6a, water: 0x3d8fd0,
};
export const HEX = { teal: "#2fd3c8", cyan: "#63e6ff", amber: "#ffb347", violet: "#a99cf0", ivory: "#e9e4d6" };

/** A check run by the frame audit: returns null when fine, else a description of the violation. */
export type Check = (lt: number) => string | null;
/** Something that must stay fully on screen (and out of the text bands) while `when(lt)` is true. */
export interface Essential { name: string; obj: THREE.Object3D; when?: (lt: number) => boolean; bleed?: boolean; bandsOk?: boolean }
export type S = Shot & { cam: (lt: number) => CamPose; essentials: Essential[]; checks: Check[] };

export const mat = (c: number, o: Partial<THREE.MeshStandardMaterialParameters> = {}) =>
  new THREE.MeshStandardMaterial({ color: c, roughness: 0.85, metalness: 0, flatShading: true, ...o });
export const glow = (c: number, k = 1.6, o: Partial<THREE.MeshBasicMaterialParameters> = {}) =>
  new THREE.MeshBasicMaterial({ color: new THREE.Color(c).multiplyScalar(k), ...o });
export function box(w: number, h: number, d: number, m: THREE.Material, x = 0, y = 0, z = 0, parent?: THREE.Object3D) {
  const b = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), m); b.position.set(x, y, z);
  b.castShadow = true; b.receiveShadow = true; parent?.add(b); return b;
}

/** Graphite studio: floor + back wall + soft key/fill/rim lights. */
export function studio(scene: THREE.Scene, size = 40, key = 0xfff1dc, floorOn = true) {
  scene.background = new THREE.Color(C.graphite);
  scene.fog = new THREE.Fog(C.graphite, size * 0.9, size * 2.2);
  const floor = new THREE.Mesh(new THREE.PlaneGeometry(size * 3, size * 3), mat(C.floor));
  floor.rotation.x = -Math.PI / 2; floor.receiveShadow = true; if (floorOn) scene.add(floor);
  // faint floor grid (lab tiles)
  const grid = new THREE.GridHelper(size * 3, size * 3 / 2, 0x3a3e48, 0x353842); (grid.material as THREE.Material).depthWrite = false;
  grid.position.y = 0.002; if (floorOn) scene.add(grid);
  scene.add(new THREE.HemisphereLight(0xdfe8ff, 0x1a1b20, 0.9));
  const k = new THREE.DirectionalLight(key, 2.2); k.position.set(6, 12, 8); k.castShadow = true;
  k.shadow.mapSize.set(1024, 1024); const sc = k.shadow.camera as THREE.OrthographicCamera;
  sc.left = -size / 2; sc.right = size / 2; sc.top = size / 2; sc.bottom = -size / 2; sc.far = 60; scene.add(k);
  const rim = new THREE.DirectionalLight(0x9fd8ff, 0.8); rim.position.set(-8, 6, -10); scene.add(rim);
}

/** Draw small pixel text onto a canvas texture (for in-world screens; never used for readable copy). */
export function canvasTex(w: number, h: number, draw: (g: CanvasRenderingContext2D) => void) {
  const c = document.createElement("canvas"); c.width = w; c.height = h;
  const g = c.getContext("2d")!; g.imageSmoothingEnabled = false; draw(g);
  const t = new THREE.CanvasTexture(c); t.magFilter = THREE.NearestFilter; t.minFilter = THREE.NearestFilter;
  t.colorSpace = THREE.SRGBColorSpace; return t;
}
