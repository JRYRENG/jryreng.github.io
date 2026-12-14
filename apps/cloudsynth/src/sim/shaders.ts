// GLSL for the reduced atmospheric model. Field layout (all RGBA16F, x periodic):
//   D: rho_high, rho_mid, rho_fore, q (moisture)
//   S: T (temperature anomaly), Q (charge), E (audio energy), rain rate
//   V: u.x, u.y (dynamic wind, cells/s), p, p_prev (pressure-wave field)
import { GLSL_COMMON } from "../render/gl.ts";

const HEAD = `#version 300 es
precision highp float;
in vec2 vUv;
uniform vec2 uSize;  // cells
uniform vec2 uTexel;
${GLSL_COMMON}
// periodic-x offset in "height units" (y spans 0..1, x spans 0..aspect)
vec2 dwrap(vec2 a, vec2 b){ vec2 d = a-b; d.x -= floor(d.x+.5); return d*vec2(uSize.x/uSize.y, 1.); }
`;

export const INIT_FS = HEAD + `
uniform float uSeed, uHumidity;
layout(location=0) out vec4 oD; layout(location=1) out vec4 oS;
void main(){
  vec2 P = vUv; float y = P.y;
  vec2 o = vec2(uSeed*3.17, uSeed*1.31);
  // seamless in x: crossfade the noise with its copy one period away
  float a = fbm3(vec3(P*vec2(5.,3.)+o, 0.)), b = fbm3(vec3((P-vec2(1.,0.))*vec2(5.,3.)+o, 0.));
  float n = mix(a, b, P.x);
  float a2 = fbm3(vec3(P*vec2(9.,2.)+o.yx, 3.)), b2 = fbm3(vec3((P-vec2(1.,0.))*vec2(9.,2.)+o.yx, 3.));
  float n2 = mix(a2, b2, P.x);
  float mid = smoothstep(.52,.72,n) * smoothstep(.1,.35,y) * (1.-smoothstep(.75,.95,y)) * .8;
  float fore = smoothstep(.6,.78,n2) * (1.-smoothstep(.2,.5,y)) * .6;
  float high = smoothstep(.5,.7,n2) * smoothstep(.55,.8,y) * .45;
  float q = uHumidity*(.75-.35*y);
  oD = vec4(high, mid, fore, q);
  oS = vec4(0.);
}`;

export const STEP_FS = HEAD + `
uniform sampler2D uD, uS, uV;
uniform float uDt, uTime;
uniform vec4 uWind;   // base wind x,y (cells/s), turbulence (cells/s), evolution rate
uniform vec4 uP1;     // diffusion, condensation, evaporation, rainRate
uniform vec4 uP2;     // rhoCrit, buoyancy, drag, pressureCoupling
uniform vec4 uP3;     // charge rate, humidity, solar heating (already x sun), ambient temperature
uniform vec4 uP4;     // rain bias, sound->cloud condensation, seed, unused
uniform vec4 uP5;     // persistence 0..1, cloud lifetime (s), lock 0/1, unused
uniform vec4 uClouds[16]; uniform vec4 uCloudMeta[16]; uniform int uNClouds;
uniform vec4 uVort[8]; uniform int uNVort;
uniform vec4 uImp[24]; uniform vec4 uImpE[24]; uniform int uNImp;
uniform vec4 uBrushA, uBrushB;
uniform vec4 uDis[4]; uniform int uNDis;
layout(location=0) out vec4 oD; layout(location=1) out vec4 oS; layout(location=2) out vec4 oV;

float psi(vec2 p){
  vec3 q = vec3(p*vec2(3.2,2.4) + uP4.z*7.1, uTime*uWind.w);
  float a = fbm3(q), b = fbm3(q - vec3(3.2,0.,0.));     // copy one period to the left
  return mix(a, b, p.x);                               // seamless across the x wrap
}
vec2 curl(vec2 p){
  vec2 e = 1.5*uTexel;
  float dy = (psi(p+vec2(0.,e.y)) - psi(p-vec2(0.,e.y))) / (2.*e.y);
  float dx = (psi(p+vec2(e.x,0.)) - psi(p-vec2(e.x,0.))) / (2.*e.x);
  return vec2(dy, -dx) * 0.12;                         // u = (dpsi/dy, -dpsi/dx): divergence-free
}
vec4 lap4(sampler2D t, vec2 p, vec4 c){
  return texture(t,p+vec2(uTexel.x,0.)) + texture(t,p-vec2(uTexel.x,0.)) + texture(t,p+vec2(0.,uTexel.y)) + texture(t,p-vec2(0.,uTexel.y)) - 4.*c;
}

void main(){
  vec2 P = vUv; float y = P.y; float dt = uDt;
  vec4 V0 = texture(uV, P);
  // --- velocity: procedural weather wind + dynamic part - k_p grad p ---
  vec2 uProc = uWind.xy*(.8+.3*y) + uWind.z*curl(P);
  for (int i=0;i<8;i++){ if (i>=uNVort) break;
    vec2 d = dwrap(P, uVort[i].xy); float r = length(d), R = uVort[i].z;
    uProc += uVort[i].w * exp(-r*r/(R*R)) * vec2(-d.y, d.x)/max(r, 1e-3) * min(1., r/(.35*R)) * 18.;
  }
  float pxp = texture(uV,P+vec2(uTexel.x,0.)).z, pxm = texture(uV,P-vec2(uTexel.x,0.)).z;
  float pyp = texture(uV,P+vec2(0.,uTexel.y)).z, pym = texture(uV,P-vec2(0.,uTexel.y)).z;
  vec2 gradp = .5*vec2(pxp-pxm, pyp-pym);
  vec2 uEff = uProc + V0.xy - uP2.w*gradp;

  // --- semi-Lagrangian advection, per-layer wind speed ---
  vec2 bt = uEff*dt*uTexel;
  vec4 Dm = texture(uD, P - bt);
  float rh = texture(uD, P - bt*1.35).x;
  float rf = texture(uD, P - bt*.8).z;
  vec4 S = texture(uS, P - bt);
  vec2 ud = texture(uV, P - bt).xy;
  vec4 Dc = texture(uD, P);
  vec4 L = lap4(uD, P, Dc);
  vec3 rho = vec3(rh, Dm.y, rf) + uP1.x*dt*L.xyz;
  float q = Dm.w + .5*uP1.x*dt*L.w;
  float T = S.x + .6*dt*lap4(uS,P,texture(uS,P)).x;
  float Q = S.y, E = S.z, rain = S.w;

  // --- condensation / evaporation: S = k_c max(0, q - q_sat(T)) ---
  float qsat = .62*exp(.35*T - 1.25*y);
  float cond = uP1.y*max(0., q - qsat) + uP4.y*E*max(0., q - .7*qsat);
  vec3 wL = vec3(.25*smoothstep(.35,.8,y), .55, .3*(1.-smoothstep(.2,.6,y)));
  rho += cond*dt*wL; q -= cond*dt*dot(wL, vec3(1.));
  float deficit = max(0., qsat - q);
  // persistence: dense cloud cores resist evaporation, thin edges do not, so clouds erode from the
  // outside in instead of fading as a whole; a locked sky does not evaporate or rain itself out at all
  float pers = uP5.x, lock = uP5.z, cl = rho.x + rho.y + rho.z;
  float core = smoothstep(.22, .7, cl), cloudy = smoothstep(.1, .4, cl);
  vec3 ev = uP1.z*deficit*rho*(1. - pers*.85*core)*(1. - lock);
  rho -= ev*dt; q += .5*dt*(ev.x+ev.y+ev.z);
  // moisture supply from below, patchy like thermals over warm ground: slowly drifting cells of moist
  // air make scattered cumulus instead of a uniform deck (humidity raises both the level and coverage)
  float cells = fbm3(vec3(P*vec2(5.,3.) + vec2(uTime*.012, 0.), uTime*.015 + uP4.z));
  float supply = uP3.y*(.82 - .3*y)*(.62 + .95*smoothstep(.38, .7, cells));
  // moisture relaxes to the ambient supply; inside cloud it relaxes over the configured lifetime, so the
  // moisture a painted cloud brings with it keeps it alive for that long
  float kq = mix(.22, 3./max(5., uP5.y), cloudy*max(pers, lock));
  q += kq*(supply - q)*dt*(1. - lock*cloudy);

  // --- precipitation: R = k_r max(0, rho - rho_crit) ---
  float colRho = .65*rho.y + .45*rho.z;
  float R = uP1.w*max(0., colRho - uP2.x + uP4.x*.55) + uP4.x*.25*smoothstep(.15,.5,colRho);
  float keep = (1. - .6*pers*core)*(1. - lock);
  rho.y -= .6*R*dt*keep; rho.z -= .4*R*dt*keep; q -= .2*R*dt*keep;
  rain = mix(rain, R, 1.-exp(-dt*2.5));

  // --- temperature, buoyancy, drag ---
  float shade = clamp(rho.y+rho.z, 0., 1.);
  T += uP3.z*(1.-smoothstep(0.,.45,y))*(1.-.8*shade)*dt + 1.2*cond*dt - .6*R*dt;
  T += (uP3.w - T)*.12*dt;
  ud.y += uP2.y*(T - uP3.w)*dt*2.5 - .9*R*dt;
  ud.y *= exp(-(.8 + 3.*smoothstep(.75, 1., y))*dt);   // vertical motion is short-lived, capped near the top
  ud += -uP2.w*gradp*dt*1.5;
  ud *= exp(-uP2.z*dt);

  // --- audio energy and charge ---
  E *= exp(-1.1*dt);
  Q += uP3.x*(rho.y+rho.z)*max(0., uEff.y)*.04*dt + .25*uP3.x*R*dt;
  Q *= exp(-.04*dt);

  // --- editable cloud objects relax the field toward their shape ---
  for (int i=0;i<16;i++){ if (i>=uNClouds) break;
    vec4 c = uClouds[i], m = uCloudMeta[i];
    vec2 d = dwrap(P, c.xy) / c.zw;
    float kind = m.z;
    if (kind < .5 && d.y < 0.) d.y *= 1.9;                     // cumulus: flat base
    float ang = atan(d.y, d.x);
    float wob = (vnoise(vec2(ang*2.2 + c.x*40., m.w)) - .5)*(kind < .5 ? .55 : .25);
    float r = length(d) + wob;
    float shape = 1. - smoothstep(.55, 1., r);
    if (kind > 1.5) shape *= .35 + .65*vnoise(d*vec2(2.,14.) + c.xy*30.);   // cirrus streaks
    float target = m.x*shape;
    int layer = int(m.y+.5);
    float k = 1.4*dt;
    if (layer==0) rho.x += max(0., target - rho.x)*k;
    else if (layer==1) rho.y += max(0., target - rho.y)*k;
    else rho.z += max(0., target - rho.z)*k;
    q += .15*shape*dt;
  }

  // --- sound -> environment impulses: energy and condensation ---
  for (int i=0;i<24;i++){ if (i>=uNImp) break;
    vec2 d = dwrap(P, uImp[i].xy); float g = exp(-dot(d,d)/(uImp[i].z*uImp[i].z));
    E += uImpE[i].x*g;
    rho.y += uImpE[i].y*g*.25;
    T += uImpE[i].z*g;
  }

  // --- brush ---
  if (uBrushA.w != 0.) {
    vec2 d = dwrap(P, uBrushA.xy); float g = exp(-dot(d,d)/(uBrushA.z*uBrushA.z));
    float mode = uBrushB.x, amt = uBrushA.w*g;
    int layer = int(uBrushB.y+.5);
    vec3 lm = layer==0 ? vec3(1,0,0) : layer==1 ? vec3(0,1,0) : layer==2 ? vec3(0,0,1) : vec3(.5,1,.7);
    if (mode < .5) { rho += lm*amt*dt*2.6*(1.2-rho); q += amt*dt*(.4 + .9*pers); }
    else if (mode < 1.5) { rho *= 1. - clamp(amt*dt*5., 0., 1.); q *= 1. - clamp(amt*dt*2., 0., 1.); }
    else if (mode < 2.5) { ud += uBrushB.zw*amt; }
    else if (mode < 3.5) { T += amt*dt*5.; }
    else { q += amt*dt*1.5; }
  }
  for (int i=0;i<4;i++){ if (i>=uNDis) break;
    vec2 d = dwrap(P, uDis[i].xy); float g = exp(-dot(d,d)/(uDis[i].z*uDis[i].z));
    Q *= 1. - g*uDis[i].w; E += g*uDis[i].w*.8;
  }

  // never let a non-finite value persist in the fields (it would spread through advection and diffusion)
  if (any(isnan(rho)) || any(isinf(rho))) rho = vec3(0.);
  if (isnan(q) || isinf(q)) q = .3;
  if (isnan(T) || isinf(T)) T = 0.;
  if (isnan(Q) || isinf(Q) || isnan(E) || isinf(E) || isnan(rain) || isinf(rain)) { Q = 0.; E = 0.; rain = 0.; }
  if (any(isnan(ud)) || any(isinf(ud))) ud = vec2(0.);
  float sp = length(ud); if (sp > 28.) ud *= 28./sp;
  oD = vec4(clamp(rho, 0., 1.6), clamp(q, 0., 1.5));
  oS = vec4(clamp(T, -6., 6.), clamp(Q, 0., 1.5), clamp(E, 0., 4.), clamp(rain, 0., 2.));
  oV = vec4(ud, V0.zw);
}`;

/** Damped wave equation  p_tt + 2 gamma p_t = c^2 lap p + S_audio, leapfrog, sub-stepped for CFL. */
export const WAVE_FS = HEAD + `
uniform sampler2D uV;
uniform float uDt, uC, uGamma;
uniform vec4 uImp[24]; uniform int uNImp;
out vec4 oV;
void main(){
  vec2 P = vUv; vec4 V = texture(uV, P);
  float p = V.z, pp = V.w;
  float lap = texture(uV,P+vec2(uTexel.x,0.)).z + texture(uV,P-vec2(uTexel.x,0.)).z
            + texture(uV,P+vec2(0.,uTexel.y)).z + texture(uV,P-vec2(0.,uTexel.y)).z - 4.*p;
  float g = uGamma*uDt, cd = uC*uDt;
  // p_tt + 2γ p_t + κ p = c²∇²p + S. The small κ (the atmosphere relaxing back to ambient pressure)
  // removes the undamped uniform mode, so a stream of positive note impulses cannot accumulate.
  const float kappa = 4.;
  float pn = (2.*p - (1.-g)*pp + cd*cd*lap - kappa*uDt*uDt*p)/(1.+g);
  for (int i=0;i<24;i++){ if (i>=uNImp) break;
    vec2 d = dwrap(P, uImp[i].xy); pn += uImp[i].w*exp(-dot(d,d)/(uImp[i].z*uImp[i].z));
  }
  if (isnan(pn) || isinf(pn)) pn = 0.;
  oV = vec4(V.xy, clamp(pn, -4., 4.), isnan(p) ? 0. : p);
}`;

/** Box-reduce the three fields into a small grid for CPU readback (environment summary, objects, audio). */
export const REDUCE_FS = HEAD + `
uniform sampler2D uD, uS, uV;
uniform vec2 uOut;
layout(location=0) out vec4 oD; layout(location=1) out vec4 oS; layout(location=2) out vec4 oV;
void main(){
  vec2 cell = 1./uOut; vec4 d=vec4(0), s=vec4(0), v=vec4(0); float p2 = 0.;
  for (int j=0;j<3;j++) for (int i=0;i<3;i++){
    vec2 p = vUv + (vec2(i,j)-1.)*cell/3.;
    d += texture(uD,p); s += texture(uS,p); vec4 vv = texture(uV,p); v += vv; p2 += vv.z*vv.z;
  }
  oD = d/9.; oS = s/9.; oV = vec4(v.xy/9., v.z/9., p2/9.);
}`;
