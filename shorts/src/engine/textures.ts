// Procedural pixel textures (tiny, nearest-filtered so each texel reads as a crisp pixel).
import * as THREE from "three";
import { rng } from "./util";

type Painter = (x: number, y: number, r: () => number) => [number, number, number];

export function pixelTex(size: number, paint: Painter, seed = 1, repeat: [number, number] = [1, 1]) {
  const data = new Uint8Array(size * size * 4);
  const r = rng(seed);
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const [R, G, B] = paint(x, y, r);
    const i = (y * size + x) * 4;
    data[i] = R; data[i + 1] = G; data[i + 2] = B; data[i + 3] = 255;
  }
  const t = new THREE.DataTexture(data, size, size, THREE.RGBAFormat);
  t.magFilter = THREE.NearestFilter; t.minFilter = THREE.NearestFilter;
  t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(repeat[0], repeat[1]);
  t.colorSpace = THREE.SRGBColorSpace; t.needsUpdate = true;
  return t;
}

const hex = (h: number): [number, number, number] => [(h >> 16) & 255, (h >> 8) & 255, h & 255];
const pick = (r: () => number, ...cols: number[]) => hex(cols[Math.floor(r() * cols.length) % cols.length]);

export const TEX = {
  flesh: () => pixelTex(32, (x, y, r) => {
    const v = r();
    if (v < 0.06) return hex(0xb4505e);
    if (v < 0.2) return hex(0xd77a7f);
    if ((x + y * 3) % 11 === 0) return hex(0xf2b2a6);
    return pick(r, 0xe8958c, 0xe58c86, 0xea9d92);
  }, 3),
  bone: () => pixelTex(32, (x, y, r) => {
    const v = r();
    if (v < 0.05) return hex(0xb9a77e);
    if ((x * 7 + y * 3) % 17 === 0) return hex(0xd8c79c);
    return pick(r, 0xf1e5c4, 0xece0bd, 0xf5ebcf);
  }, 5),
  paper: () => pixelTex(64, (x, y, r) => {
    const v = r();
    if (v < 0.04) return hex(0xd9cbb0);
    if ((x * 13 + y * 7) % 29 === 0) return hex(0xfff8e8);
    return pick(r, 0xf2e6cf, 0xefe2c8, 0xf4e9d4);
  }, 7),
  fibre: () => pixelTex(32, (x, y, r) => {
    // fibres run along x; alternating light/dark stripes
    const stripe = y % 4;
    if (stripe === 0) return hex(0xbfae8f);
    if (r() < 0.05) return hex(0xfff6e2);
    return pick(r, 0xf1e4c8, 0xeadcbd);
  }, 11),
  night: () => pixelTex(64, (x, y, r) => {
    const v = r();
    if (v < 0.01) return hex(0x6a62b8);
    return pick(r, 0x15123a, 0x171442, 0x14113a, 0x1a1648);
  }, 13),
  cell: () => pixelTex(16, (x, y, r) => {
    if (r() < 0.12) return hex(0xbfa6e6);
    return pick(r, 0xd9c8f2, 0xe0d2f5, 0xd4c1ef);
  }, 17),
};
