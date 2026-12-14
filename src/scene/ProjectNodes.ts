// Project icons: the filled SVG masters in src/design/icons/ turned into flat Three.js shapes (one mesh per
// SVG shape, so each part can move), always facing the camera, with a soft matte shadow, an orbiting particle
// halo and a reveal/hover state. Each icon acts out its project's idea (see IconMotion in the registry).
import * as THREE from "three";
import { SVGLoader } from "three/examples/jsm/loaders/SVGLoader.js";
import type { IconMotion } from "../config/projects.ts";
import type { Placed } from "../simulation/layout.ts";
import { rng } from "../simulation/layout.ts";

const ICONS = import.meta.glob("../design/icons/*.svg", { query: "?raw", import: "default", eager: true }) as Record<string, string>;
/** World size of an icon, scaled by box and filled area together so different silhouettes read as equal. */
const ICON_SIZE = 1.5;

interface Part {
  mesh: THREE.Mesh;
  shadow: THREE.Mesh;
  home: THREE.Vector2;       // part centre in icon units (SVG units, y up, icon centred)
  fill: string;
  i: number;
  base?: Float32Array;       // original vertices, for morphing
}

const haloVert = `
uniform float uTime; uniform float uHover; uniform float uPixelRatio; attribute vec3 aOrb; varying float vA;
void main() {
  float a = aOrb.x + uTime * aOrb.z * (1.0 + uHover * 1.5);
  float r = aOrb.y * (1.0 - 0.18 * uHover);
  vec4 mv = modelViewMatrix * vec4(r * cos(a), r * sin(a) * 0.45, r * sin(a) * 0.9, 1.0);
  vA = 0.5 + 0.5 * sin(aOrb.x * 7.0 + uTime);
  gl_Position = projectionMatrix * mv;
  gl_PointSize = (1.6 + uHover * 1.2) * uPixelRatio * 6.0 / -mv.z;
}`;
const haloFrag = `
uniform vec3 uColor; uniform float uReveal; varying float vA;
void main() { vec2 c = gl_PointCoord - 0.5; float d = dot(c, c) * 4.0; if (d > 1.0) discard; gl_FragColor = vec4(uColor * exp(-d * 3.0) * vA * uReveal * 0.7, 1.0); }`;

export interface Node {
  placed: Placed;
  group: THREE.Group;
  pos: THREE.Vector3;
  hover: number;           // eased 0..1
  hoverTarget: number;
  u: { uReveal: { value: number }; uHover: { value: number }; uTime: { value: number } };
  icon: THREE.Group;       // billboarded; holds the parts
  parts: Part[];
  motion: IconMotion;
}

const smooth = (x: number) => { x = Math.min(1, Math.max(0, x)); return x * x * (3 - 2 * x); };

function buildIcon(name: string) {
  const svg = ICONS[`../design/icons/${name}.svg`];
  if (!svg) throw new Error(`Missing icon src/design/icons/${name}.svg`);
  const data = new SVGLoader().parse(svg);
  const shapes = data.paths.map(p => ({ shapes: SVGLoader.createShapes(p), style: p.userData!.style as { fill?: string; fillOpacity?: number; opacity?: number }, color: p.color }));
  // centre and normalise the whole icon
  const box = new THREE.Box2();
  for (const s of shapes) for (const sh of s.shapes) for (const v of sh.getPoints(8)) box.expandByPoint(v);
  const c = box.getCenter(new THREE.Vector2()), size = box.getSize(new THREE.Vector2());
  let ink = 0;
  for (const s of shapes) for (const sh of s.shapes) ink += Math.abs(THREE.ShapeUtils.area(sh.getPoints(8)));
  const k = ICON_SIZE / Math.pow(size.x * size.y * ink * 2.2, 0.25);   // between "same box" and "same ink"
  const icon = new THREE.Group();
  icon.scale.set(k, -k, k);                       // SVG y points down
  const parts: Part[] = [];
  shapes.forEach((s, i) => {
    const geo = new THREE.ShapeGeometry(s.shapes, 10);
    geo.translate(-c.x, -c.y, 0);
    geo.computeBoundingBox();
    const pc = geo.boundingBox!.getCenter(new THREE.Vector3());
    geo.translate(-pc.x, -pc.y, 0);               // each part rotates/scales about its own centre
    const opacity = (s.style.fillOpacity ?? 1) * (s.style.opacity ?? 1);
    const mesh = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ color: s.color, transparent: true, opacity, depthWrite: false, side: THREE.DoubleSide }));
    mesh.userData.opacity = opacity;
    // soft matte depth: a dark copy just below and behind, so the silhouette also holds over bright stars
    const shadow = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ color: 0x030407, transparent: true, opacity: 0.45 * opacity, depthWrite: false, side: THREE.DoubleSide }));
    mesh.renderOrder = 7; shadow.renderOrder = 6;
    icon.add(shadow, mesh);
    parts.push({ mesh, shadow, home: new THREE.Vector2(pc.x, pc.y), fill: (s.style.fill ?? "").toUpperCase(), i });
  });
  return { icon, parts };
}

export class ProjectNodes {
  readonly root = new THREE.Group();
  readonly nodes: Node[] = [];
  private haloU = { uPixelRatio: { value: 1 } };
  private clock = 0;

  constructor(placed: Placed[]) {
    for (const pl of placed) {
      const { icon, parts } = buildIcon(pl.project.icon);
      const u = { uReveal: { value: 0 }, uHover: { value: 0 }, uTime: { value: 0 } };
      if (pl.project.motion === "morph") for (const p of parts) p.base = (p.mesh.geometry.attributes.position.array as Float32Array).slice();
      // halo of small particles orbiting the icon
      const R = rng(pl.project.id.length * 97), n = 70, orb = new Float32Array(n * 3);
      for (let i = 0; i < n; i++) orb.set([R() * Math.PI * 2, 0.95 + R() * 0.6, (0.2 + R() * 0.5) * (R() < 0.5 ? 1 : -1)], i * 3);
      const hg = new THREE.BufferGeometry();
      hg.setAttribute("aOrb", new THREE.BufferAttribute(orb, 3));
      hg.setAttribute("position", new THREE.BufferAttribute(new Float32Array(n * 3), 3));
      const halo = new THREE.Points(hg, new THREE.ShaderMaterial({
        uniforms: { ...u, ...this.haloU, uColor: { value: new THREE.Color(pl.project.palette.highlight) } }, vertexShader: haloVert, fragmentShader: haloFrag,
        transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
      }));
      halo.frustumCulled = false;
      halo.renderOrder = 8;
      const group = new THREE.Group();
      group.add(icon, halo);
      this.root.add(group);
      this.nodes.push({ placed: pl, group, pos: new THREE.Vector3(), hover: 0, hoverTarget: 0, u, icon, parts, motion: pl.project.motion });
    }
  }

  /** world position of a placed project at time t */
  static positionAt(pl: Placed, t: number, out = new THREE.Vector3()) {
    const a = pl.angle + pl.speed * t;
    return out.set(pl.radius * Math.cos(a), pl.y + 0.08 * Math.sin(t * 0.6 + pl.angle), pl.radius * Math.sin(a));
  }

  /** t: orbital (simulation) time; dt: real seconds. Icon motion runs on real time so it keeps going while orbits slow. */
  update(t: number, dt: number, camera: THREE.Camera, reveal: number, pixelRatio: number, reduced: boolean) {
    this.haloU.uPixelRatio.value = pixelRatio;
    this.clock += dt;
    const w = this.clock, amp = reduced ? 0.25 : 1;
    this.nodes.forEach((n, i) => {
      ProjectNodes.positionAt(n.placed, t, n.pos);
      n.group.position.copy(n.pos);
      n.icon.quaternion.copy(camera.quaternion);             // billboard: the silhouette never turns edge-on
      n.hover += (n.hoverTarget - n.hover) * Math.min(1, dt * 7);
      n.u.uHover.value = n.hover;
      n.u.uTime.value = t;
      const rv = THREE.MathUtils.clamp(reveal * 1.6 - i * 0.18, 0, 1);
      n.u.uReveal.value = rv;
      n.group.scale.setScalar((1 + 0.18 * n.hover) * (0.6 + 0.4 * Math.min(1, reveal * 2)));
      n.group.visible = reveal > 0.001;
      n.parts.forEach((p, j) => {
        const a = smooth(rv * 1.5 - (j / n.parts.length) * 0.5);   // parts appear one after another
        p.mesh.position.set(p.home.x, p.home.y, 0);
        p.mesh.rotation.z = 0;
        p.mesh.scale.setScalar(Math.max(1e-3, 0.6 + 0.4 * a));
        (p.mesh.material as THREE.MeshBasicMaterial).opacity = p.mesh.userData.opacity * a;
        (p.shadow.material as THREE.MeshBasicMaterial).opacity = 0.45 * p.mesh.userData.opacity * a;
      });
      MOTION[n.motion](n, w, amp * (1 - 0.6 * n.hover));
      for (const p of n.parts) {                                // shadow follows its part, offset down-right
        p.shadow.position.set(p.mesh.position.x + 1.2, p.mesh.position.y + 1.8, -0.5);
        p.shadow.rotation.z = p.mesh.rotation.z;
        p.shadow.scale.copy(p.mesh.scale);
      }
    });
  }
}

// ---- per-project motion, in SVG units (y down), driven by real time w ----
const MOTION: Record<IconMotion, (n: Node, w: number, amp: number) => void> = {
  still() {},

  /** CloudSynth: the cloud billows and drifts, the sun rises and sinks behind it, the bars below pulse like sound (or rain). */
  billow(n, w, amp) {
    const [sun, body, shade, ...bars] = n.parts;
    const drift = 3 * Math.sin(w * 0.35) * amp, breathe = 0.035 * Math.sin(w * 0.9) * amp;
    for (const p of [body, shade]) if (p) { p.mesh.position.x += drift; p.mesh.scale.x *= 1 + breathe; p.mesh.scale.y *= 1 - breathe * 0.6; }
    if (sun) sun.mesh.position.y += 6 * Math.sin(w * 0.25) * amp;
    bars.forEach((b, j) => { const k = 0.5 + 0.5 * Math.sin(w * 2.2 + j * 1.9); b.mesh.scale.y *= 1 - 0.35 * k * amp; b.mesh.position.y -= 4 * k * amp; });
  },

  /** Triviature: the question mark floats and tilts; the sparkle twinkles. */
  float(n, w, amp) {
    const [hook, dot, sparkle] = n.parts;
    const y = 4 * Math.sin(w * 1.1) * amp, rot = 0.07 * Math.sin(w * 0.7) * amp;
    for (const p of [hook, dot]) if (p) { p.mesh.position.y += y; p.mesh.rotation.z = rot; }
    if (dot) dot.mesh.position.y += 1.5 * Math.sin(w * 1.1 - 0.6) * amp;
    if (sparkle) {
      const tw = Math.pow(Math.max(0, Math.sin(w * 2.1)), 4);
      sparkle.mesh.scale.multiplyScalar(1 + 0.4 * tw * amp);
      sparkle.mesh.rotation.z = w * 0.5 * amp;
    }
  },

  /** Slime: slow fluid morph, rounded stretching and contraction. */
  morph(n, w, amp) {
    const s = Math.sin(w * 0.8) * 0.06 * amp;
    n.parts.forEach((p, j) => {
      if (!p.base) return;
      const pos = p.mesh.geometry.attributes.position as THREE.BufferAttribute, arr = pos.array as Float32Array, b = p.base;
      const ox = p.home.x, oy = p.home.y;                    // wave in icon space so the parts move together
      for (let v = 0; v < arr.length; v += 3) {
        const x = b[v] + ox, y = b[v + 1] + oy, a = Math.atan2(y, x), r = Math.hypot(x, y);
        const d = amp * (r / 40) * (2.2 * Math.sin(a * 3 + w * 0.9) + 1.3 * Math.sin(a * 5 - w * 0.7 + j));
        arr[v] = b[v] + Math.cos(a) * d;
        arr[v + 1] = b[v + 1] + Math.sin(a) * d;
      }
      pos.needsUpdate = true;
      p.mesh.scale.x *= 1 + s;
      p.mesh.scale.y *= 1 - s;
    });
  },

  /** FreeRange: cells breathe, the small colonies detach and rejoin, one cell divides and moves. */
  cells(n, w, amp) {
    const main = n.parts.filter(p => p.fill === "#E8BACB" || p.fill === "#F3D5DF");
    const colonies = n.parts.filter(p => !main.includes(p));
    const detach = smooth((Math.sin(w * 0.45) + 0.2) / 1.2) * amp;
    for (const p of colonies) {
      const dx = p.home.x - 0, dy = p.home.y - 0, l = Math.hypot(dx, dy) || 1;
      p.mesh.position.x += (dx / l) * 6 * detach;
      p.mesh.position.y += (dy / l) * 6 * detach;
      p.mesh.rotation.z = 0.15 * detach * (p.fill === "#C4B5E5" ? 1 : -1);
    }
    n.parts.forEach((p, j) => p.mesh.scale.multiplyScalar(1 + 0.05 * Math.sin(w * 1.6 + j * 1.7) * amp));
    // division: every 3 s a different main cell splits off a little and settles back
    const k = Math.floor(w / 3) % Math.max(1, main.length), ph = (w % 3) / 3;
    const cell = main[k];
    if (cell) {
      const pulse = Math.sin(Math.PI * smooth(ph / 0.7)) * amp;
      cell.mesh.scale.x *= 1 - 0.3 * pulse;
      cell.mesh.position.x += 4 * pulse * (k % 2 ? 1 : -1);
      cell.mesh.position.y -= 3 * pulse;
    }
  },
};
