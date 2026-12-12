// Spring-damper displacement around the moving base position.
// F = F_mouse + F_focus + F_noise - k*disp - c*vel   (the orbit itself lives in basePos)
uniform vec3 uRayO;        // mouse ray origin / direction (world)
uniform vec3 uRayD;
uniform float uMouseOn;    // 0..1
uniform float uMouseSpeed; // smoothed screen speed, 0..~3
uniform float uPush;       // + repels, - attracts
uniform float uRadius;
uniform vec3 uMouseVel;    // world-space velocity of the pointer (clamped), for the trailing wake
uniform vec4 uFocus;       // xyz hovered object, w strength
uniform float uDt;

void main() {
  vec2 uv = gl_FragCoord.xy / resolution.xy;
  vec3 disp = texture2D(tDisp, uv).xyz;
  vec3 vel = texture2D(tVel, uv).xyz;
  vec3 p = basePos(uv) + disp;

  vec3 F = vec3(0.0);
  // mouse: distance from the particle to the mouse ray, gaussian falloff
  vec3 w = p - uRayO;
  vec3 d = w - uRayD * dot(w, uRayD);
  float dist = length(d);
  float fall = exp(-dist * dist / (uRadius * uRadius)) * uMouseOn;
  vec3 dir = dist > 1e-4 ? d / dist : vec3(0.0);
  F += dir * fall * uPush * (0.5 + uMouseSpeed);
  F += cross(uRayD, dir) * fall * 1.2 * uMouseSpeed;          // small vortex while moving
  F += uMouseVel * fall * 0.45;                                 // wake: particles are dragged along the stroke

  // hovered project or black hole: gentle swirl and pull
  vec3 fd = uFocus.xyz - p;
  float fl = length(fd);
  float ff = uFocus.w * exp(-fl * fl / 2.5);
  F += (fd / max(fl, 0.05)) * ff * 0.6 + cross(vec3(0.0, 1.0, 0.0), fd) * ff * 0.5;

  float seed = texture2D(tAxis, uv).w;
  F += 0.04 * vec3(sin(uTime * 1.3 + seed * 40.0), sin(uTime * 1.1 + seed * 30.0), sin(uTime * 1.7 + seed * 20.0));

  float fl2 = length(F);
  if (fl2 > 6.0) F *= 6.0 / fl2;                                // bounded: a fast flick never tears the structure
  float k = 6.0, c = 4.0;                                       // damping ratio ~0.8: smooth return, barely any overshoot
  vec3 acc = F - k * disp - c * vel;
  vel += acc * uDt;
  gl_FragColor = vec4(vel, 1.0);
}
