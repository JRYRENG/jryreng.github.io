// One persistent particle system for the whole site: sphere -> expansion -> galaxy.
// Per-particle static data lives in float textures; a GPGPU ping-pong pass integrates a spring-damper
// displacement (+ velocity) around the analytic base position, so disturbances decay and nothing snaps.
import * as THREE from "three";
import { GPUComputationRenderer, type Variable } from "three/examples/jsm/misc/GPUComputationRenderer.js";
import common from "../shaders/common.glsl?raw";
import simVel from "../shaders/simVelocity.glsl?raw";
import simDisp from "../shaders/simDisplacement.glsl?raw";
import vert from "../shaders/particles.vert?raw";
import frag from "../shaders/particles.frag?raw";
import { generateParticles, PATTERN_SPEED, type ColorAnchor } from "./layout.ts";

const MAX_PROJ = 8;   // must match particles.vert

const dataTex = (arr: Float32Array, size: number) => {
  const t = new THREE.DataTexture(arr, size, size, THREE.RGBAFormat, THREE.FloatType);
  t.minFilter = t.magFilter = THREE.NearestFilter;
  t.needsUpdate = true;
  return t;
};

export class ParticleSystem {
  readonly points: THREE.Points;
  readonly count: number;
  /** uniforms shared by the base-position code in both the sim and the renderer */
  readonly shared = {
    uTime: { value: 0 }, uMix: { value: 0 }, uContract: { value: 0 }, uSwallow: { value: 0 }, uPattern: { value: PATTERN_SPEED },
  };
  readonly mouse = {
    uRayO: { value: new THREE.Vector3() }, uRayD: { value: new THREE.Vector3(0, 0, -1) }, uMouseOn: { value: 0 },
    uMouseSpeed: { value: 0 }, uMouseVel: { value: new THREE.Vector3() }, uPush: { value: 0.9 }, uRadius: { value: 0.45 }, uFocus: { value: new THREE.Vector4() },
  };
  readonly render: {
    uBH: { value: THREE.Vector3 }; uLens: { value: number }; uPixelRatio: { value: number }; uSize: { value: number }; uGain: { value: number };
    /** live project positions (w = influence) and colours: stars near a project take on its hue as it moves */
    uProj: { value: THREE.Vector4[] }; uProjCol: { value: THREE.Color[] };
  };
  private gpu?: GPUComputationRenderer;
  private vVel?: Variable;
  private vDisp?: Variable;
  private textures: THREE.Texture[] = [];
  private zero?: THREE.DataTexture;

  constructor(renderer: THREE.WebGLRenderer, requested: number, anchors: ColorAnchor[] = []) {
    const data = generateParticles(requested, 7, anchors);
    this.count = data.count;
    const S = data.size;
    const tSphere = dataTex(data.sphere, S), tAxis = dataTex(data.axis, S), tGal = dataTex(data.galaxy, S), tCol = dataTex(data.color, S);
    this.textures.push(tSphere, tAxis, tGal, tCol);
    const statics = { tSphere: { value: tSphere }, tAxis: { value: tAxis }, tGal: { value: tGal } };

    // ---- GPGPU displacement simulation (falls back to a static zero field if float targets are missing) ----
    const dispUniform: { value: THREE.Texture | null } = { value: null };
    try {
      const gpu = new GPUComputationRenderer(S, S, renderer);
      if (!renderer.extensions.has("EXT_color_buffer_float")) gpu.setDataType(THREE.HalfFloatType);
      const v0 = gpu.createTexture(), d0 = gpu.createTexture();
      this.vVel = gpu.addVariable("tVel", common + simVel, v0);
      this.vDisp = gpu.addVariable("tDisp", common + simDisp, d0);
      gpu.setVariableDependencies(this.vVel, [this.vVel, this.vDisp]);
      gpu.setVariableDependencies(this.vDisp, [this.vVel, this.vDisp]);
      const dt = { value: 1 / 60 };
      Object.assign(this.vVel.material.uniforms, statics, this.shared, this.mouse, { uDt: dt });
      Object.assign(this.vDisp.material.uniforms, statics, this.shared, { uDt: dt });
      const err = gpu.init();
      if (err) throw new Error(err);
      this.gpu = gpu;
    } catch (e) {
      console.warn("Particle physics disabled (no float render targets):", e);
      this.zero = dataTex(new Float32Array(4), 1);
      dispUniform.value = this.zero;
    }

    // ---- renderer ----
    const geo = new THREE.BufferGeometry();
    const ref = new Float32Array(this.count * 2);
    for (let i = 0; i < this.count; i++) { ref[i * 2] = ((i % S) + 0.5) / S; ref[i * 2 + 1] = (Math.floor(i / S) + 0.5) / S; }
    geo.setAttribute("ref", new THREE.BufferAttribute(ref, 2));
    geo.setAttribute("position", new THREE.BufferAttribute(new Float32Array(this.count * 3), 3));
    geo.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 60);   // positions come from textures; never cull
    this.render = { uBH: { value: new THREE.Vector3() }, uLens: { value: 0 }, uPixelRatio: { value: 1 }, uSize: { value: 1 }, uGain: { value: 1.0 * Math.sqrt(6000 / this.count) },
      uProj: { value: Array.from({ length: MAX_PROJ }, () => new THREE.Vector4()) },
      uProjCol: { value: Array.from({ length: MAX_PROJ }, (_, i) => new THREE.Color(anchors[i]?.colors[0] ?? "#000000")) },
    };
    const mat = new THREE.ShaderMaterial({
      uniforms: { ...statics, ...this.shared, ...this.render, uFocus: this.mouse.uFocus, tCol: { value: tCol }, tDisp: dispUniform },
      vertexShader: common + vert,
      fragmentShader: frag,
      transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
    });
    this.points = new THREE.Points(geo, mat);
    this.points.frustumCulled = false;
    this.dispUniform = dispUniform;
  }
  private dispUniform: { value: THREE.Texture | null };

  step(dt: number) {
    if (!this.gpu || !this.vVel || !this.vDisp) return;
    // two half steps keep the spring stable at low frame rates
    const h = Math.min(dt, 1 / 20) / 2;
    this.vVel.material.uniforms.uDt.value = h;
    this.vDisp.material.uniforms.uDt.value = h;
    this.gpu.compute();
    this.gpu.compute();
    this.dispUniform.value = this.gpu.getCurrentRenderTarget(this.vDisp).texture;
  }

  dispose() {
    this.gpu?.dispose();
    this.textures.forEach(t => t.dispose());
    this.zero?.dispose();
    this.points.geometry.dispose();
    (this.points.material as THREE.Material).dispose();
  }
}
