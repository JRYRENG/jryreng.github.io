// The universe: renderer, camera, phases (origin -> expanding -> galaxy / focus / about), picking and quality.
// The DOM interface lives in ui/; this file only reports hovers/clicks and obeys commands from the router.
import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { EffectComposer } from "three/examples/jsm/postprocessing/EffectComposer.js";
import { RenderPass } from "three/examples/jsm/postprocessing/RenderPass.js";
import { OutputPass } from "three/examples/jsm/postprocessing/OutputPass.js";
import { ParticleSystem } from "../simulation/particleSystem.ts";
import { BlackHole } from "./BlackHole.ts";
import { ProjectNodes } from "./ProjectNodes.ts";
import { placeProjects } from "../simulation/layout.ts";
import { projects } from "../config/projects.ts";
import { QUALITY, initialAutoLevel, type QualityLevel, type QualitySetting } from "../config/quality.ts";

export type Phase = "origin" | "expanding" | "galaxy" | "collapsing" | "focus" | "about";
export type Target = { kind: "origin" } | { kind: "blackhole" } | { kind: "project"; id: string };
export interface Tag { id: string; x: number; y: number; visible: boolean; hover: number }
export interface WorldEvents {
  hover(t: Target | null, x: number, y: number): void;
  tags(tags: Tag[]): void;
  phase(p: Phase): void;
  select(t: Target): void;
  quality(level: QualityLevel, setting: QualitySetting): void;
}

// ---- tiny tween runner (timeline with delays; finishAll() makes "skip" exact) ----
type Tw = { t: number; delay: number; dur: number; fn: (e: number) => void; ease: (x: number) => number; done?: () => void };
const ease = {
  lin: (x: number) => x,
  inOut: (x: number) => (x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2),
  in: (x: number) => x * x * x,
  out: (x: number) => 1 - Math.pow(1 - x, 3),
};
class Tweens {
  list: Tw[] = [];
  add(delay: number, dur: number, fn: (e: number) => void, e = ease.inOut, done?: () => void) { this.list.push({ t: 0, delay, dur: Math.max(dur, 1e-4), fn, ease: e, done }); }
  update(dt: number) {
    for (const w of [...this.list]) {
      w.t += dt;
      const x = (w.t - w.delay) / w.dur;
      if (x < 0) continue;
      w.fn(w.ease(Math.min(1, x)));
      if (x >= 1) { this.list.splice(this.list.indexOf(w), 1); w.done?.(); }
    }
  }
  finishAll() { while (this.list.length) { const w = this.list.shift()!; w.fn(1); w.done?.(); } }
  clear() { this.list = []; }
  get busy() { return this.list.length > 0; }
}

const ORIGIN = new THREE.Vector3();

export class World {
  readonly renderer: THREE.WebGLRenderer;
  readonly camera = new THREE.PerspectiveCamera(52, 1, 0.05, 400);
  readonly scene = new THREE.Scene();
  readonly controls: OrbitControls;
  phase: Phase = "origin";
  private particles!: ParticleSystem;
  private composer?: EffectComposer;
  private bh = new BlackHole();
  private nodes: ProjectNodes;
  private tw = new Tweens();
  private time = 0;
  private rate = 1;
  private rateTarget = 1;
  private reveal = 0;
  private glowBoost = 0;
  private last = performance.now();
  private ndc = new THREE.Vector2(9, 9);
  private ndcPrev = new THREE.Vector2(9, 9);
  private mouseOn = false;
  private mouseSpeed = 0;
  private hover: Target | null = null;
  private hoverAmt = { origin: 0, bh: 0 };
  private focusW = 0;
  private focusPos = new THREE.Vector3();
  private focused?: string;
  private panelShift = 0;        // 0..1: frame the focused project clear of the info panel
  private downAt?: { x: number; y: number };
  private ray = new THREE.Raycaster();
  private level: QualityLevel;
  private perf = { t: 0, frames: 0, sum: 0 };
  private coarse = matchMedia("(pointer: coarse)").matches;
  readonly reduced = matchMedia("(prefers-reduced-motion: reduce)").matches;

  constructor(private canvas: HTMLCanvasElement, private on: WorldEvents, public setting: QualitySetting) {
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: false, powerPreference: "high-performance" });
    if (!this.renderer.capabilities.isWebGL2) throw new Error("WebGL2 not available");
    this.renderer.setClearColor(0x030407, 1);
    // Light adds up in linear space (half-float buffer), then one pass tone maps and encodes to sRGB, so
    // overlapping pastel stars brighten softly instead of clipping to white.
    this.renderer.toneMapping = THREE.NeutralToneMapping;
    const ext = this.renderer.extensions;
    if (ext.has("EXT_color_buffer_half_float") || ext.has("EXT_color_buffer_float")) {
      this.composer = new EffectComposer(this.renderer);
      this.composer.addPass(new RenderPass(this.scene, this.camera));
      this.composer.addPass(new OutputPass());
    }
    // shortcut: without a half-float target the scene renders straight to the canvas and looks a little darker

    this.level = setting === "auto" ? initialAutoLevel() : setting;
    this.controls = new OrbitControls(this.camera, canvas);
    Object.assign(this.controls, {
      enableDamping: true, dampingFactor: 0.06, enablePan: false, minDistance: 2.2, maxDistance: 34,
      minPolarAngle: 0.06, maxPolarAngle: Math.PI * 0.62, rotateSpeed: 0.55, zoomSpeed: 0.7, enabled: false,
    });
    this.controls.addEventListener("start", () => { if (this.phase === "focus") this.focused = undefined; });
    this.nodes = new ProjectNodes(placeProjects(projects));
    this.scene.add(this.bh.group, this.nodes.root);
    this.build();
    this.camera.position.copy(this.originView());
    this.resize();
    addEventListener("resize", () => this.resize());
    document.addEventListener("visibilitychange", () => {
      this.renderer.setAnimationLoop(document.hidden ? null : () => this.frame());
      this.last = performance.now();
    });
    // tap vs drag vs pinch: a selection needs one pointer that barely moved; any second finger cancels it
    const down = new Set<number>();
    canvas.addEventListener("pointermove", e => this.pointer(e));
    canvas.addEventListener("pointerdown", e => {
      down.add(e.pointerId);
      this.downAt = down.size === 1 ? { x: e.clientX, y: e.clientY } : undefined;
      this.pointer(e);
    });
    canvas.addEventListener("pointerleave", () => { this.mouseOn = false; });
    canvas.addEventListener("pointercancel", e => { down.delete(e.pointerId); this.downAt = undefined; this.mouseOn = false; });
    canvas.addEventListener("pointerup", e => {
      down.delete(e.pointerId);
      const d = this.downAt; this.downAt = undefined;
      this.pointer(e); this.pick();       // pick now: a quick click can land between frames
      const slop = e.pointerType === "touch" ? 12 : 7;
      if (d && Math.hypot(e.clientX - d.x, e.clientY - d.y) < slop && this.hover) this.on.select(this.hover);
      if (e.pointerType === "touch") setTimeout(() => { if (!down.size) this.mouseOn = false; }, 400);
    });
    // GPU resets (tab switching on phones, driver updates): pause, then rebuild the GPU particle state
    canvas.addEventListener("webglcontextlost", e => { e.preventDefault(); this.renderer.setAnimationLoop(null); });
    canvas.addEventListener("webglcontextrestored", () => {
      this.build();
      this.last = performance.now();
      this.renderer.setAnimationLoop(() => this.frame());
    });
    this.renderer.setAnimationLoop(() => this.frame());
    this.on.quality(this.level, this.setting);
  }

  // ---------------- particles / quality ----------------
  private build() {
    const old = this.particles;
    this.particles = new ParticleSystem(this.renderer, QUALITY[this.level].particles, this.nodes.nodes.map(n => ({
      x: n.placed.radius * Math.cos(n.placed.angle), z: n.placed.radius * Math.sin(n.placed.angle),
      colors: [n.placed.project.palette.primary, n.placed.project.palette.highlight, n.placed.project.palette.secondary],
    })));
    if (old) {
      for (const k of Object.keys(old.shared) as (keyof ParticleSystem["shared"])[]) this.particles.shared[k].value = old.shared[k].value;
      this.scene.remove(old.points);
      old.dispose();
    }
    this.particles.points.renderOrder = 1;
    this.scene.add(this.particles.points);
    this.dprScale = 1;
    this.applyDpr();
    this.particles.render.uSize.value = this.level === "low" ? 1.5 : this.level === "medium" ? 1.1 : 0.85;
    this.perf = { t: -1.5, frames: 0, sum: 0 };
  }

  /** resolution follows the quality level, scaled down (auto mode) when frames are slow */
  private dprScale = 1;
  private applyDpr() {
    const pr = Math.min(devicePixelRatio, QUALITY[this.level].dpr) * this.dprScale;
    this.renderer.setPixelRatio(pr);
    this.composer?.setPixelRatio(pr);
    this.particles.render.uPixelRatio.value = pr;
  }

  setQuality(setting: QualitySetting) {
    this.setting = setting;
    const lv = setting === "auto" ? initialAutoLevel() : setting;
    if (lv !== this.level) { this.level = lv; this.build(); }
    this.on.quality(this.level, this.setting);
  }

  get particleCount() { return this.particles.count; }

  // ---------------- views ----------------
  private originView() { const a = this.camera.aspect; return new THREE.Vector3(0, 0, a < 0.8 ? 7.4 : 5.4); }
  private galaxyView() {
    const a = this.camera.aspect, d = a < 0.8 ? 27 : a < 1.2 ? 20 : 15.5;
    return new THREE.Vector3(-0.18, 0.47, 0.86).normalize().multiplyScalar(d);
  }

  private fly(to: THREE.Vector3, target: THREE.Vector3, dur: number, delay = 0, e = ease.inOut, done?: () => void) {
    let from: THREE.Vector3, tFrom: THREE.Vector3;
    this.controls.enabled = false;
    this.tw.add(delay, this.reduced ? Math.min(dur, 0.35) : dur, k => {
      if (!from) { from = this.camera.position.clone(); tFrom = this.controls.target.clone(); }
      this.camera.position.lerpVectors(from, to, k);
      this.controls.target.lerpVectors(tFrom, target, k);
    }, e, () => { this.controls.enabled = this.phase === "galaxy" || this.phase === "focus"; done?.(); });
  }

  private setPhase(p: Phase) {
    this.phase = p;
    this.controls.enabled = p === "galaxy" || p === "focus";
    this.on.phase(p);
  }

  /** Origin -> galaxy: contraction, release, curling outward trajectories, flattening disk, black hole forms. */
  expand() {
    if (this.phase !== "origin") return;
    const k = this.reduced ? 0.35 : 1, s = this.particles.shared;
    this.setPhase("expanding");
    this.tw.add(0, 0.7 * k, e => { s.uContract.value = Math.max(s.uContract.value, e); this.glowBoost = 1.6 * e; }, ease.in);
    this.tw.add(0.7 * k, 0.6 * k, e => { s.uContract.value = 1 - e; }, ease.out);
    this.tw.add(0.7 * k, 3.6 * k, e => { s.uMix.value = e; }, ease.lin);
    this.tw.add(0.7 * k, 2.2 * k, e => { this.glowBoost = 1.6 * (1 - e); }, ease.out);
    this.tw.add(1.7 * k, 2.4 * k, e => { this.bh.setFormed(e); this.particles.render.uLens.value = e; });
    this.tw.add(3.2 * k, 1.6 * k, e => { this.reveal = e; }, ease.out);
    this.fly(this.galaxyView(), new THREE.Vector3(), 3.6 * k, 0.75 * k, ease.inOut, () => this.setPhase("galaxy"));
  }

  skip() { if (this.phase === "expanding" || this.phase === "collapsing") this.tw.finishAll(); }

  /** Galaxy -> origin (replay): the disk folds back into the sphere. */
  collapse() {
    if (this.phase === "origin" || this.phase === "collapsing") return;
    this.tw.clear();
    const k = this.reduced ? 0.35 : 1, s = this.particles.shared;
    this.setPhase("collapsing");
    this.shiftTo(0);
    this.focused = undefined;
    this.rateTarget = 1;
    const r0 = this.reveal, b0 = this.bh.formed, m0 = s.uMix.value, sw0 = s.uSwallow.value;
    this.tw.add(0, 0.6 * k, e => { this.reveal = r0 * (1 - e); s.uSwallow.value = sw0 * (1 - e); });
    this.tw.add(0, 1.4 * k, e => { this.bh.setFormed(b0 * (1 - e)); this.particles.render.uLens.value = b0 * (1 - e); });
    this.tw.add(0.2 * k, 2.6 * k, e => { s.uMix.value = m0 * (1 - e); });
    this.fly(this.originView(), new THREE.Vector3(), 2.6 * k, 0.2 * k, ease.inOut, () => this.setPhase("origin"));
  }

  /** Jump straight to the galaxy (direct URLs, reduced motion skip). */
  instantGalaxy() {
    this.tw.clear();
    const s = this.particles.shared;
    s.uMix.value = 1; s.uContract.value = 0; s.uSwallow.value = 0;
    this.bh.setFormed(1); this.particles.render.uLens.value = 1; this.reveal = 1; this.glowBoost = 0;
    this.camera.position.copy(this.galaxyView());
    this.controls.target.set(0, 0, 0);
    this.panelShift = 0; this.applyShift();
    this.setPhase("galaxy");
  }

  private ensureGalaxy() { if (this.phase === "origin" || this.phase === "expanding" || this.phase === "collapsing") this.instantGalaxy(); }

  focusProject(id: string) {
    const n = this.nodes.nodes.find(n => n.placed.project.id === id);
    if (!n) return;
    this.ensureGalaxy();
    this.leaveAbout();
    this.setPhase("focus");
    this.focused = id;
    this.rateTarget = 0.12;                       // orbital motion slows while you investigate
    const p = n.pos.clone();
    const dir = this.camera.position.clone().sub(p).normalize();
    dir.y = Math.max(dir.y, 0.28);
    const cam = p.clone().add(dir.normalize().multiplyScalar(this.camera.aspect < 0.8 ? 8.2 : 6.4));
    this.fly(cam, p, 1.6, 0, ease.inOut);
    this.shiftTo(1);
  }

  private shiftTo(v: number) {
    const v0 = this.panelShift;
    this.tw.add(0, 0.9, e => { this.panelShift = v0 + (v - v0) * e; this.applyShift(); });
  }
  private applyShift() {
    const w = innerWidth, h = innerHeight, k = this.panelShift;
    if (k < 1e-3) { this.camera.clearViewOffset(); return; }
    // phones: panel is a bottom sheet, so lift the subject; wide screens: panel on the right, so move it left
    if (w <= 700) this.camera.setViewOffset(w, h, 0, h * 0.24 * k, w, h);
    else this.camera.setViewOffset(w, h, w * 0.16 * k, 0, w, h);
  }

  backToGalaxy() {
    this.ensureGalaxy();
    this.leaveAbout();
    this.focused = undefined;
    this.rateTarget = this.reduced ? 0.35 : 1;
    this.setPhase("galaxy");
    this.shiftTo(0);
    this.fly(this.galaxyView(), new THREE.Vector3(), 1.5);
  }

  resetCamera() { if (this.phase === "galaxy" || this.phase === "focus") this.backToGalaxy(); }

  /** Galaxy -> black hole -> about page. `done` fires once the camera has fallen in. */
  openAbout(done: () => void) {
    this.ensureGalaxy();
    this.focused = undefined;
    this.setPhase("about");
    this.shiftTo(0);
    this.rateTarget = 0.35;
    const s = this.particles.shared, s0 = s.uSwallow.value;
    this.tw.add(0, 1.6, e => { s.uSwallow.value = s0 + (1 - s0) * e; }, ease.in);
    this.fly(new THREE.Vector3(0.0, 1.05, 2.4), new THREE.Vector3(), this.reduced ? 0.3 : 1.5, 0, ease.in, done);
  }

  private leaveAbout() {
    const s = this.particles.shared;
    if (s.uSwallow.value > 0) { const s0 = s.uSwallow.value; this.tw.add(0, 1.4, e => { s.uSwallow.value = s0 * (1 - e); }, ease.out); }
  }

  // ---------------- input / picking ----------------
  private pointer(e: PointerEvent) {
    const r = this.canvas.getBoundingClientRect();
    this.ndc.set(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
    this.mouseOn = true;
  }

  private sv = new THREE.Vector3();
  private mp = new THREE.Vector3();
  private mpPrev = new THREE.Vector3();
  private mv = new THREE.Vector3();
  private mpOk = false;
  private screen(p: THREE.Vector3) {
    const v = this.sv.copy(p).project(this.camera);
    return { x: (v.x * 0.5 + 0.5) * innerWidth, y: (-v.y * 0.5 + 0.5) * innerHeight, z: v.z, depth: this.camera.position.distanceTo(p) };
  }

  /** screen-space hit test with generous radii (bigger on touch) */
  private pick() {
    let best: Target | null = null, bestD = Infinity, bx = 0, by = 0;
    if (!this.mouseOn) { this.setHover(null, 0, 0); return; }
    const mx = (this.ndc.x * 0.5 + 0.5) * innerWidth, my = (-this.ndc.y * 0.5 + 0.5) * innerHeight;
    const focalPx = innerHeight / 2 / Math.tan(THREE.MathUtils.degToRad(this.camera.fov / 2));
    const minPx = this.coarse ? 34 : 22;
    const test = (t: Target, p: THREE.Vector3, rWorld: number) => {
      const s = this.screen(p);
      if (s.z > 1) return;
      const rad = Math.max(minPx, (rWorld * focalPx) / s.depth), d = Math.hypot(s.x - mx, s.y - my);
      if (d < rad && d / rad < bestD) { bestD = d / rad; best = t; bx = s.x; by = s.y; }
    };
    if (this.phase === "origin") test({ kind: "origin" }, ORIGIN, 0.42);
    if ((this.phase === "galaxy" || this.phase === "focus") && this.reveal > 0.5) {
      test({ kind: "blackhole" }, ORIGIN, 0.75);
      for (const n of this.nodes.nodes) test({ kind: "project", id: n.placed.project.id }, n.pos, 0.75);
    }
    this.setHover(best, bx, by);
  }

  private setHover(t: Target | null, x: number, y: number) {
    const same = JSON.stringify(t) === JSON.stringify(this.hover);
    this.hover = t;
    this.canvas.style.cursor = t ? "pointer" : this.controls.enabled ? "grab" : "default";
    this.on.hover(t, x, y);
    if (!same) for (const n of this.nodes.nodes) n.hoverTarget = t?.kind === "project" && t.id === n.placed.project.id ? 1 : 0;
  }

  // ---------------- frame ----------------
  private frame() {
    const now = performance.now(), dt = Math.min(0.1, (now - this.last) / 1000);
    this.last = now;
    this.tw.update(dt);
    this.rate += (this.rateTarget - this.rate) * Math.min(1, dt * 2.5);
    this.time += dt * this.rate * (this.reduced ? 0.4 : 1);
    const P = this.particles, s = P.shared;
    s.uTime.value = this.time;

    // camera
    if (this.phase === "origin") {
      const base = this.originView(), m = this.mouseOn ? this.ndc : new THREE.Vector2();
      const want = base.add(new THREE.Vector3(m.x * 0.45, m.y * 0.3, 0));
      this.camera.position.lerp(want, Math.min(1, dt * 2.2));
      this.camera.lookAt(0, 0, 0);
    } else {
      if (this.focused && !this.tw.busy) {     // follow the selected project along its (slowed) orbit
        const n = this.nodes.nodes.find(n => n.placed.project.id === this.focused)!;
        const delta = n.pos.clone().sub(this.controls.target);
        this.controls.target.add(delta);
        this.camera.position.add(delta);
      }
      this.controls.update();
    }

    this.pick();

    // mouse force field
    const speed = this.ndc.distanceTo(this.ndcPrev) / Math.max(dt, 1e-3);
    this.ndcPrev.copy(this.ndc);
    this.mouseSpeed += (Math.min(3, speed * 0.6) - this.mouseSpeed) * Math.min(1, dt * 6);
    this.ray.setFromCamera(this.ndc, this.camera);
    const galaxyish = s.uMix.value > 0.5;
    // pointer velocity in world space, measured on a plane at the orbit target's distance
    const dist = this.camera.position.distanceTo(this.controls.target) || 5;
    this.ray.ray.at(dist, this.mp);
    if (this.mouseOn && this.mpOk) P.mouse.uMouseVel.value.lerp(this.mv.subVectors(this.mp, this.mpPrev).divideScalar(Math.max(dt, 1e-3)).clampLength(0, this.reduced ? 1.5 : 6), Math.min(1, dt * 8));
    else P.mouse.uMouseVel.value.multiplyScalar(Math.max(0, 1 - dt * 6));
    this.mpPrev.copy(this.mp); this.mpOk = this.mouseOn;
    P.mouse.uRayO.value.copy(this.ray.ray.origin);
    P.mouse.uRayD.value.copy(this.ray.ray.direction);
    P.mouse.uMouseOn.value += ((this.mouseOn ? 1 : 0) - P.mouse.uMouseOn.value) * Math.min(1, dt * 5);
    P.mouse.uMouseSpeed.value = this.mouseSpeed * (this.reduced ? 0.3 : 1);
    P.mouse.uRadius.value = galaxyish ? 1.1 : 0.42;
    P.mouse.uPush.value = (galaxyish ? 1.8 : 0.9) * (this.reduced ? 0.4 : 1);

    // hover reactions
    const hv = this.hover;
    this.hoverAmt.origin += ((hv?.kind === "origin" ? 1 : 0) - this.hoverAmt.origin) * Math.min(1, dt * 4);
    this.hoverAmt.bh += ((hv?.kind === "blackhole" ? 1 : 0) - this.hoverAmt.bh) * Math.min(1, dt * 4);
    if (this.phase === "origin") s.uContract.value = 0.35 * this.hoverAmt.origin;        // energy gathering
    let fw = 0;
    if (hv?.kind === "project") { const n = this.nodes.nodes.find(n => n.placed.project.id === hv.id)!; this.focusPos.copy(n.pos); fw = 1; }
    else if (hv?.kind === "blackhole") { this.focusPos.set(0, 0, 0); fw = 0.7; }
    else if (this.focused) { const n = this.nodes.nodes.find(n => n.placed.project.id === this.focused)!; this.focusPos.copy(n.pos); fw = 0.6; }
    this.focusW += (fw - this.focusW) * Math.min(1, dt * 3);
    P.mouse.uFocus.value.set(this.focusPos.x, this.focusPos.y, this.focusPos.z, this.focusW);

    // black hole / origin glow
    const pulse = 1 + 0.08 * Math.sin(this.time * 2.1);
    const formed = this.bh.formed;
    this.bh.u.glow.uIntensity.value = ((1 - formed) * (0.9 + 1.1 * this.hoverAmt.origin) * pulse + this.glowBoost + formed * 0.18 * (1 + this.hoverAmt.bh));
    this.bh.update(this.time, this.camera, this.hoverAmt.bh);
    P.render.uBH.value.set(0, 0, 0);

    this.nodes.update(this.time, dt, this.camera, this.reveal, this.renderer.getPixelRatio(), this.reduced);
    this.nodes.root.visible = this.phase !== "about";
    this.nodes.nodes.forEach((n, i) => P.render.uProj.value[i]?.set(n.pos.x, n.pos.y, n.pos.z, this.reveal));
    P.step(dt);
    if (this.composer) this.composer.render(dt); else this.renderer.render(this.scene, this.camera);

    // project name tags
    if (this.reveal > 0.3) {
      // names sit just under each icon's projected size, so they never cover the silhouette
      const focalPx = innerHeight / 2 / Math.tan(THREE.MathUtils.degToRad(this.camera.fov / 2));
      this.on.tags(this.nodes.nodes.map(n => {
        const sc = this.screen(n.pos), below = (0.78 * n.group.scale.x * focalPx) / sc.depth + 6;
        return { id: n.placed.project.id, x: sc.x, y: sc.y + below, visible: sc.z < 1 && this.phase !== "about" && this.focused !== n.placed.project.id, hover: n.hover };
      }).concat((() => {
        // touch screens have no hover, so the black hole keeps a visible name
        const sc = this.screen(ORIGIN), below = (0.7 * focalPx) / sc.depth + 6;
        return { id: "about", x: sc.x, y: sc.y + below, visible: this.coarse && sc.z < 1 && this.phase === "galaxy", hover: this.hoverAmt.bh };
      })()));
    } else this.on.tags([]);

    this.autoQuality(dt);
  }

  /** Auto mode: 3 s windows. Slower than 40 fps: lower the resolution, then the particle count.
   *  Faster than 56 fps: win resolution back. The gap between the two thresholds stops flip-flopping. */
  private autoQuality(dt: number) {
    if (this.setting !== "auto") return;
    const p = this.perf;
    p.t += dt;
    if (p.t < 0) return;
    p.frames++; p.sum += dt;
    if (p.t < 3) return;
    const avg = p.sum / p.frames;
    this.perf = { t: 0, frames: 0, sum: 0 };
    if (avg > 1 / 40) {
      if (this.dprScale > 0.62) { this.dprScale *= 0.8; this.applyDpr(); }
      else if (this.level !== "low") { this.level = this.level === "high" ? "medium" : "low"; this.build(); this.on.quality(this.level, this.setting); }
    } else if (avg < 1 / 56 && this.dprScale < 1) { this.dprScale = Math.min(1, this.dprScale * 1.15); this.applyDpr(); }
  }

  private resize() {
    const w = innerWidth, h = innerHeight;
    this.camera.aspect = w / h;
    this.applyShift();
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(w, h, false);
    this.composer?.setSize(w, h);
  }

  /** measured average frame time over `ms` (for tests / the HUD) */
  measure(ms = 2000): Promise<number> {
    return new Promise(res => {
      let n = 0; const t0 = performance.now();
      const tick = () => { n++; if (performance.now() - t0 < ms) requestAnimationFrame(tick); else res((performance.now() - t0) / n); };
      requestAnimationFrame(tick);
    });
  }
}

