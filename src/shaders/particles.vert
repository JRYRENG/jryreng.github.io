uniform sampler2D tDisp;
uniform sampler2D tCol;
uniform float uPixelRatio;
uniform float uSize;
uniform float uGain;       // brightness normalised by particle count
uniform vec4 uFocus;      // hovered object: dims far particles slightly
uniform vec3 uBH;         // black hole centre (world)
uniform float uLens;      // 0..1 lensing strength
uniform vec4 uProj[8];     // project positions, w = influence (0 hides)
uniform vec3 uProjCol[8];  // project primary colours (linear)
attribute vec2 ref;
varying vec3 vColor;
varying float vAlpha;

void main() {
  vec3 p = basePos(ref) + texture2D(tDisp, ref).xyz;
  vec4 col = texture2D(tCol, ref);
  vec4 A = texture2D(tAxis, ref);
  vec4 G = texture2D(tGal, ref);
  vec4 mv = modelViewMatrix * vec4(p, 1.0);

  // gravitational-lensing-inspired bend: particles seen behind the hole are pushed out around it
  vec4 bh = viewMatrix * vec4(uBH, 1.0);
  vec2 rel = mv.xy / -mv.z - bh.xy / -bh.z;
  float behind = smoothstep(0.0, 1.0, bh.z - mv.z);
  float rr = length(rel);
  float rE = 0.045 * uLens;
  mv.xy += (rel / max(rr, 1e-4)) * (rE * rE / max(rr, 0.01)) * behind * -mv.z;

  gl_Position = projectionMatrix * mv;

  float twinkle = 0.82 + 0.18 * sin(uTime * (1.5 + A.w * 3.0) + A.w * 60.0);
  float core = mix(smoothstep(0.3, 0.0, length(p)) * 0.8, 0.0, uMix);     // the origin's bright heart
  float focusDim = 1.0 - 0.3 * uFocus.w * smoothstep(1.5, 4.0, length(p - uFocus.xyz));
  float armBoost = G.w > 0.5 && G.w < 1.5 || G.w > 3.5 ? 1.35 : 1.0;
  // local project influence: a soft hue field that travels with each project
  vec3 tint = col.rgb;
  for (int i = 0; i < 8; i++) {
    vec3 dp = p - uProj[i].xyz;
    float w = uProj[i].w * uMix * 0.55 * exp(-dot(dp, dp) / 3.2);
    tint = mix(tint, uProjCol[i] * (0.6 + 0.6 * dot(col.rgb, vec3(0.333))), w);
  }
  vColor = tint * (col.a * twinkle * focusDim * mix(1.0, armBoost, uMix) + core) * uGain * mix(1.0, 1.5, uMix);
  float halo = G.w > 2.5 && G.w < 3.5 ? uMix : 1.0;                       // field stars appear with the galaxy
  vAlpha = halo * smoothstep(0.2, 1.2, -mv.z);                              // fade right in front of the lens
  float sz = uSize * (0.6 + col.a) * (0.7 + A.w * 0.6);
  gl_PointSize = clamp(sz * uPixelRatio * 6.8 / pow(-mv.z, 0.55), 1.0, 12.0 * uPixelRatio);   // gentle falloff keeps distant arms visible
}
