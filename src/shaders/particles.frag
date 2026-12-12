varying vec3 vColor;
varying float vAlpha;
void main() {
  vec2 c = gl_PointCoord - 0.5;
  float d = dot(c, c) * 4.0;
  if (d > 1.0) discard;
  float a = exp(-d * 5.0) + 0.28 * exp(-d * 1.6) * (1.0 - d);   // crisp core, soft short halo
  gl_FragColor = vec4(vColor * a * vAlpha, 1.0);
}
