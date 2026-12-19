// In-world captions: pixel-font words that live inside the 3D scene (not a caption box).
// Each phrase is anchored in world space in front of where the camera will be, so the camera
// drifts past it with real parallax; it pixel-dissolves in, bobs gently, and crumbles out.
import * as THREE from "three";
import { CamPose, clamp } from "./util";
import { LOW_H } from "./pixel";

export interface CaptionCue { text: string; start: number; end: number; accent?: string }

const VERT = `varying vec2 vUv; varying vec4 vClip;
void main(){ vUv = uv; vec4 mv = modelViewMatrix * vec4(position, 1.0); gl_Position = projectionMatrix * mv; }`;
const FRAG = `out highp vec4 pc_fragColor;
#define gl_FragColor pc_fragColor
uniform sampler2D map; uniform float inP, outP, glow; varying vec2 vUv;
float bayer4(vec2 p){ ivec2 q = ivec2(mod(p, 4.0));
  int m[16] = int[16](0,8,2,10,12,4,14,6,3,11,1,9,15,7,13,5); return (float(m[q.y*4+q.x]) + 0.5) / 16.0; }
void main(){
  vec4 c = texture2D(map, vUv);
  float th = bayer4(gl_FragCoord.xy);
  // letters build up left->right, and crumble out from the top
  float showIn = clamp(inP * 1.6 - vUv.x * 0.6, 0.0, 1.0);
  float showOut = clamp((1.0 - outP) * 1.6 - (1.0 - vUv.y) * 0.6, 0.0, 1.0);
  if (c.a < 0.5 || showIn < th || showOut < th) discard;
  gl_FragColor = vec4(c.rgb * glow, 1.0);
}`;

function textCanvas(text: string, accent: string) {
  const fontPx = 26;                       // ~26 low-res px tall -> ~78 px in the final frame
  const c = document.createElement("canvas");
  const g = c.getContext("2d")!;
  g.font = `700 ${fontPx}px PixelifySans`;
  const w = Math.ceil(g.measureText(text).width) + 6;
  c.width = w + 4; c.height = fontPx + 12;
  g.font = `700 ${fontPx}px PixelifySans`;
  g.textBaseline = "middle"; g.imageSmoothingEnabled = false;
  // hard 1px ink outline, like a sprite
  g.fillStyle = "#120a1e";
  for (const [dx, dy] of [[-2,0],[2,0],[0,-2],[0,2],[-1,-1],[1,1],[-1,1],[1,-1],[-2,1],[2,1],[0,3],[1,3],[-1,3],[2,2],[-2,2],[-1,-2],[1,-2],[-2,-1],[2,-1]])
    g.fillText(text, 5 + dx, c.height / 2 + dy);
  const grad = g.createLinearGradient(0, 0, 0, c.height);
  grad.addColorStop(0, "#fff8e6"); grad.addColorStop(0.65, "#ffe9c2"); grad.addColorStop(1, accent);
  g.fillStyle = grad;
  g.fillText(text, 5, c.height / 2);
  // binarise alpha so the font stays pixel-crisp
  const img = g.getImageData(0, 0, c.width, c.height);
  for (let i = 3; i < img.data.length; i += 4) img.data[i] = img.data[i] > 110 ? 255 : 0;
  g.putImageData(img, 0, 0);
  return c;
}

export class CaptionTrack {
  items: { cue: CaptionCue; mesh: THREE.Mesh; mat: THREE.ShaderMaterial; base: THREE.Vector3; baseQ: THREE.Quaternion; yOff: number }[] = [];
  camAt: (lt: number) => CamPose; t0: number; fov: number; dist: number; follow: number;

  /** camAt: the shot's camera pose function (local time). t0: shot start (global). */
  constructor(scene: THREE.Scene, cues: CaptionCue[], camAt: (lt: number) => CamPose, t0: number, fov: number, opts: { dist?: number; screenY?: number; follow?: number; onTop?: boolean } = {}) {
    const dist = opts.dist ?? 3.2, screenY = opts.screenY ?? 0.30; // fraction of frame height above centre
    this.camAt = camAt; this.t0 = t0; this.fov = fov; this.dist = dist; this.follow = opts.follow ?? 0.7;
    cues.forEach((cue, ci) => {
      const tex = new THREE.CanvasTexture(textCanvas(cue.text, cue.accent ?? "#ffb86b"));
      tex.magFilter = THREE.NearestFilter; tex.minFilter = THREE.NearestFilter; tex.colorSpace = THREE.SRGBColorSpace;
      const mat = new THREE.ShaderMaterial({ vertexShader: VERT, fragmentShader: FRAG, glslVersion: THREE.GLSL3,
        uniforms: { map: { value: tex }, inP: { value: 0 }, outP: { value: 0 }, glow: { value: 1.25 } }, fog: false });
      // size so that 1 texel ~ 1 screen pixel at the anchor distance
      const worldPerPx = (2 * dist * Math.tan((fov * Math.PI) / 360)) / LOW_H;
      const img = tex.image as HTMLCanvasElement;
      const fit = Math.min(1, 300 / img.width);   // never wider than ~83% of the frame
      const mesh = new THREE.Mesh(new THREE.PlaneGeometry(img.width * worldPerPx * fit, img.height * worldPerPx * fit), mat);
      // anchor at the camera pose in the middle of the cue
      const p = camAt(Math.min(cue.start + 0.3, (cue.start + cue.end) / 2) - t0);
      const cam = new THREE.PerspectiveCamera(fov, 9 / 16, 0.01, 100);
      cam.position.copy(p.pos); cam.lookAt(p.look); cam.updateMatrixWorld();
      const fwd = new THREE.Vector3(0, 0, -1).applyQuaternion(cam.quaternion);
      const up = new THREE.Vector3(0, 1, 0).applyQuaternion(cam.quaternion);
      const halfH = dist * Math.tan((fov * Math.PI) / 360);
      const base = p.pos.clone().add(fwd.multiplyScalar(dist)).add(up.multiplyScalar(halfH * 2 * (screenY + (ci % 2 ? -0.035 : 0))));
      mesh.position.copy(base);
      mesh.quaternion.copy(cam.quaternion);
      mesh.renderOrder = 10;
      if (opts.onTop) { mat.depthTest = false; mat.depthWrite = false; }
      mesh.visible = false;
      scene.add(mesh);
      this.items.push({ cue, mesh, mat, base, baseQ: cam.quaternion.clone(), yOff: screenY + (ci % 2 ? -0.035 : 0) });
    });
  }

  update(t: number) {
    for (const it of this.items) {
      const { start, end } = it.cue;
      const vis = t > start - 0.05 && t < end + 0.12;
      it.mesh.visible = vis;
      if (!vis) continue;
      it.mat.uniforms.inP.value = clamp((t - start) / 0.35);
      it.mat.uniforms.outP.value = clamp((t - end + 0.12) / 0.24);
      // tiny float, like a paper cut-out hanging on a thread
      // mostly ride with the camera (stays readable in frame), partly pinned in the world (parallax)
      const p = this.camAt(t - this.t0);
      const cam = new THREE.PerspectiveCamera(this.fov, 9 / 16, 0.01, 100);
      cam.position.copy(p.pos); cam.lookAt(p.look); if (p.roll) cam.rotateZ(p.roll); cam.updateMatrixWorld();
      const fwd = new THREE.Vector3(0, 0, -1).applyQuaternion(cam.quaternion);
      const up = new THREE.Vector3(0, 1, 0).applyQuaternion(cam.quaternion);
      const halfH = this.dist * Math.tan((this.fov * Math.PI) / 360);
      const follow = p.pos.clone().add(fwd.multiplyScalar(this.dist)).add(up.multiplyScalar(halfH * 2 * it.yOff));
      it.mesh.position.copy(it.base).lerp(follow, this.follow);
      it.mesh.quaternion.copy(it.baseQ).slerp(cam.quaternion, this.follow);
      const bob = Math.sin((t - start) * 2.2) * 0.004 * this.dist + (1 - clamp((t - start) / 0.35)) * -0.012 * this.dist;
      it.mesh.position.add(up.normalize().multiplyScalar(bob));
    }
  }
}
