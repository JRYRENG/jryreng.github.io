// Renderer GLSL. Colours are linear light; the post pass tone-maps and encodes sRGB once.
import { GLSL_COMMON } from "./gl.ts";

/** Tileable procedural noise baked once into an RGBA8 texture: R fbm, G billow (inverted Worley), B fine fbm, A streaks. */
export const NOISE_FS = `#version 300 es
precision highp float;
in vec2 vUv; out vec4 o;
float h(vec2 p){ vec3 p3 = fract(vec3(p.xyx)*.1031); p3 += dot(p3, p3.yzx+33.33); return fract((p3.x+p3.y)*p3.z); }
float pn(vec2 p, float per){ vec2 i=floor(p), f=fract(p); vec2 u=f*f*(3.-2.*f);
  return mix(mix(h(mod(i,per)),h(mod(i+vec2(1,0),per)),u.x), mix(h(mod(i+vec2(0,1),per)),h(mod(i+vec2(1,1),per)),u.x), u.y); }
float pfbm(vec2 p, float per){ float a=.5,s=0.; for(int i=0;i<5;i++){ s+=a*pn(p,per); p*=2.; per*=2.; a*=.5; } return s; }
float worley(vec2 p, float per){ vec2 i=floor(p), f=fract(p); float d=1.;
  for(int y=-1;y<=1;y++) for(int x=-1;x<=1;x++){ vec2 g=vec2(x,y); vec2 c=mod(i+g,per); vec2 o=vec2(h(c), h(c+17.3)); d=min(d, length(g+o-f)); } return d; }
void main(){
  vec2 p = vUv;
  float r = pfbm(p*8., 8.);
  float w = 1. - worley(p*6., 6.)*.8 - worley(p*12., 12.)*.35;
  float b = pfbm(p*16.+3.1, 16.);
  float a = pfbm(vec2(p.x*4., p.y*32.), 4.);
  o = vec4(r, clamp(w,0.,1.), b, a);
}`;

export const SCENE_FS = `#version 300 es
precision highp float;
in vec2 vUv; out vec4 o;
uniform sampler2D uDa, uDb, uSa, uSb, uV, uNoise;
uniform float uAlpha, uTime, uAspect, uCamX, uHorizon, uFieldAspect;
uniform vec3 uZenith, uHorizonCol, uSunCol, uGlow, uLit, uMid, uShadow, uAurora;
uniform vec4 uSun;    // x, y (sky coords), intensity, size
uniform vec4 uMoon;   // x, y, illumination phase (0..1), intensity
uniform vec4 uWeather;// fog, aurora, stars, rain
uniform vec4 uLook;   // extinction sigma, painterly 0..1, quality (0..2), lightning flash
uniform vec4 uBolt;   // last bolt x, y (sky), strength, unused
uniform vec2 uPx;     // viewport pixels
${GLSL_COMMON}
const vec3 PAR = vec3(.55,.8,1.);

vec2 field(int L, vec2 s){
  if (L == 0) {             // high deck: an overhead plane seen in perspective, converging on the horizon
    float dist = 1./(s.y + .22);
    return vec2(.5 + (s.x - .5)*uAspect*.42*dist + uCamX*PAR.x, clamp(1.12 - .2*dist, .02, .99));
  }
  return vec2(s.x*uAspect + uCamX*PAR[L], s.y);
}
float rhoAt(int L, vec2 f){ vec4 a = texture(uDa, f), b = texture(uDb, f); return mix(a[L], b[L], uAlpha); }

vec3 sky(vec2 s){
  float y = max(s.y, 0.);
  vec3 c = mix(uHorizonCol, uZenith, pow(y, .55));
  vec2 ds = (s - uSun.xy)*vec2(uAspect*uFieldAspect, 1.);
  float d = length(ds);
  c += uGlow*uSun.z*(.55*exp(-d*d*5.) + .35*exp(-d*2.2))*(1.-.4*y);   // Mie-like glow
  float sr = .022 + .02*uSun.w;
  c += uSunCol*uSun.z*8.*smoothstep(sr, sr*.7, d);
  // moon with phase: lit side is the disk minus an offset disk
  vec2 dm = (s - uMoon.xy)*vec2(uAspect*uFieldAspect, 1.); float mr = .03;
  float disk = smoothstep(mr, mr*.85, length(dm));
  // shadow disk slides off as the phase waxes (lit on the right), back on as it wanes
  float off = 4.*mr*min(uMoon.z, 1.-uMoon.z);
  float shadow = smoothstep(mr*1.02, mr*.82, length(dm - vec2((uMoon.z < .5 ? -off : off), 0.)));
  float lit = disk*(1.-shadow);
  c += vec3(.95,.93,.86)*uMoon.w*(lit*2.2 + disk*.06) + vec3(.5,.55,.8)*uMoon.w*.25*exp(-length(dm)*14.);
  // stars
  float night = uWeather.z;
  if (night > .01) {
    vec2 g = s*vec2(uAspect*uFieldAspect*170., 170.); vec2 id = floor(g), f = fract(g)-.5;
    float hsh = hash12(id); vec2 off = (hash22(id)-.5)*.6;
    float st = smoothstep(.06, 0., length(f-off)) * step(.93, hsh);
    float tw = .6 + .4*sin(uTime*(1.5+hsh*4.) + hsh*40.);
    c += vec3(.9,.92,1.)*st*tw*night*(.4+1.6*fract(hsh*13.))*smoothstep(.05,.25,y);
  }
  // aurora curtains
  if (uWeather.y > .01) {
    float x = s.x*uAspect*3.;
    float yc = .62 + .08*sin(x*1.7 + uTime*.11) + .05*vnoise(vec2(x*2., uTime*.05));
    float band = exp(-pow((y - yc)/.06, 2.))*.9 + .7*smoothstep(yc-.03, yc+.08, y)*smoothstep(yc+.42, yc+.05, y);
    float fold = x*9. + 1.5*sin(x*2.3 + uTime*.07) + vnoise(vec2(x*1.3, uTime*.04))*3.;
    float rays = pow(vnoise(vec2(fold*6., y*.8 - uTime*.05)), 3.)*2.2 + .25*vnoise(vec2(fold*1.5, uTime*.1));
    vec3 ac = mix(uAurora, vec3(.62,.45,.95), smoothstep(yc, yc+.3, y));
    c += ac*band*rays*uWeather.y*.55*smoothstep(.1,.3,y);
  }
  return c;
}

vec4 cloud(int L, vec2 s, vec2 sunDir, float sunI){
  vec2 f0 = field(L, s);
  // domain warp: organic, wind-torn edges instead of the grid's bilinear blobs
  vec2 wq = texture(uNoise, f0*vec2(uFieldAspect,1.)*(L==0 ? vec2(.8,2.) : vec2(1.6)) + vec2(uTime*.003, 0.)).rb - .5;
  vec2 f = f0 + wq*(L==0 ? vec2(.04, .006) : vec2(.022, .03));
  float rho = rhoAt(L, f);
  if (rho < .012) return vec4(0.);
  vec2 nuv = f*vec2(uFieldAspect, 1.)*(L==0 ? vec2(1.4, 4.) : vec2(2.6, 2.6)) + vec2(uTime*.004*(float(L)+1.), 0.);
  vec4 n1 = texture(uNoise, nuv), n2 = texture(uNoise, nuv*2.7 + .37), n3 = texture(uNoise, nuv*6.1 + .71);
  float detail = L==0 ? (n1.a*.6 + n2.r*.25 + n3.b*.15) : (n1.g*.45 + n2.g*.3 + n1.r*.1 + n3.g*.15);
  float d = rho*1.4 - (1. - detail)*.62*(1. - smoothstep(.9, 1.6, rho));
  float a = smoothstep(.05, .3, d);
  if (a < .003) return vec4(0.);
  vec2 e = vec2(3./192., 3./108.);
  float gx = rhoAt(L, f+vec2(e.x,0.)) - rhoAt(L, f-vec2(e.x,0.));
  float gy = rhoAt(L, f+vec2(0.,e.y)) - rhoAt(L, f-vec2(0.,e.y));
  vec3 N = normalize(vec3(-gx*2.6 + (n2.g-n1.g)*.9, -gy*2.6 + (n3.g-.5)*.9, .5));
  vec3 Ld = normalize(vec3(sunDir, .35));
  // Beer–Lambert: I = I0 exp(-sigma * sum(rho) * ds) along a march toward the light
  float od = 0.; int steps = uLook.z > 1.5 ? 6 : uLook.z > .5 ? 4 : 3; float stp = .3/float(steps);
  for (int i=1;i<=6;i++){ if (i>steps) break; od += rhoAt(L, f + sunDir*stp*float(i)*vec2(1./uFieldAspect, 1.)); }
  float Tr = exp(-uLook.x*od*stp*2.6);
  // ambient occlusion from the surrounding density: deep interiors and bases go dark
  float rb = .25*(rhoAt(L, f+vec2(.03,0.)) + rhoAt(L, f-vec2(.03,0.)) + rhoAt(L, f+vec2(0.,.05)) + rhoAt(L, f-vec2(0.,.05)));
  float ao = exp(-rb*1.1) * (.7 + .3*smoothstep(-.4, .4, N.y));
  float powder = 1. - exp(-3.*d);
  float lam = max(dot(N, Ld), 0.);
  float light = Tr*(.25 + .85*lam)*mix(.75, 1., powder) + .3*ao*(.5+.5*N.y);
  light = clamp(light, 0., 1.25);
  float bands = floor(light*5. + n2.b*.9)/5.;
  light = mix(light, bands, uLook.y*.5);
  vec3 col = mix(uShadow*(.55+.45*ao), uMid, smoothstep(.1, .6, light));
  col = mix(col, uLit, smoothstep(.55, 1.05, light));
  col *= .5 + .6*sunI;
  col *= mix(1., .55, smoothstep(.9, 1.6, rho));               // heavy storm cloud darkens
  col += uZenith*.1*(1.-light);
  float prox = exp(-dot((s-uSun.xy)*vec2(2.,1.), (s-uSun.xy)*vec2(2.,1.))*16.);
  col += uSunCol*prox*(1.-smoothstep(.08, .6, d))*sunI*2.4;    // silver lining
  vec4 Sa = texture(uSa, f), Sb = texture(uSb, f); vec4 S = mix(Sa, Sb, uAlpha);
  float edge = 1. - smoothstep(.12, .7, d);
  col += uGlow*S.z*(.2 + edge)*1.1;                            // music lights the edges
  vec2 bd = (s - uBolt.xy)*vec2(uAspect, 1.);
  col += vec3(.75,.7,1.)*uLook.w*uBolt.z*exp(-dot(bd,bd)*6.)*(1.5 + 2.*d);
  float haze = L==0 ? .35 : L==1 ? .12 : 0.;
  col = mix(col, mix(uHorizonCol, uZenith, s.y), haze*(1.-s.y*.5));
  return vec4(col, a*(L==0 ? .85 : .97));
}

void main(){
  vec2 uv = vUv;
  vec2 s = vec2(uv.x, (uv.y - uHorizon)/(1. - uHorizon));
  s.y = max(s.y, 0.);
  // gentle pressure-wave refraction of the whole view (the field itself is displaced in the simulation)
  float p = texture(uV, vec2(s.x*uAspect + uCamX*.8, s.y)).z;
  s += vec2(p*.0025, p*.0015);
  vec3 c = sky(s);
  vec2 sunDir = normalize((uSun.xy - s)*vec2(uAspect*uFieldAspect, 1.) + 1e-4);
  float sunI = uSun.z > uMoon.w ? uSun.z : uMoon.w*.6;
  if (uSun.z < uMoon.w*.6) sunDir = normalize((uMoon.xy - s)*vec2(uAspect*uFieldAspect,1.) + 1e-4);
  float fog = uWeather.x;
  for (int L=0; L<3; L++){
    vec4 cl = cloud(L, s, sunDir, sunI);
    c = mix(c, cl.rgb, cl.a);
    if (L == 1) {            // rain shafts below raining clouds, slanted by the wind
      float r = 0.;
      for (int k=1;k<=5;k++){ vec2 q = s + vec2(-.012*float(k), .055*float(k)); vec4 A = texture(uSa, field(2,q)), B = texture(uSb, field(2,q)); r += mix(A.w,B.w,uAlpha); }
      float streak = .6 + .4*texture(uNoise, vec2(s.x*uAspect*6. + s.y*.6, s.y*.4 + uTime*.8)).a;
      c = mix(c, mix(uShadow, uHorizonCol, .5), clamp(r*.09*streak, 0., .55));
    }
    c = mix(c, mix(uHorizonCol, vec3(.82,.84,.9)*(.3+.7*max(uSun.z,.2)), .5), fog*(.15 + .55*(1.-s.y))*(L==2 ? 1. : .5));
  }
  o = vec4(c, 1.);
}`;

export const LINES_VS = `#version 300 es
in vec2 aPos; in vec4 aCol; in float aAcross;
out vec4 vCol; out float vAcross;
void main(){ vCol = aCol; vAcross = aAcross; gl_Position = vec4(aPos, 0., 1.); }`;
export const LINES_FS = `#version 300 es
precision highp float;
in vec4 vCol; in float vAcross; out vec4 o;
void main(){ float f = 1. - vAcross*vAcross; o = vec4(vCol.rgb, vCol.a*f*f); }`;

export const BRIGHT_FS = `#version 300 es
precision highp float;
in vec2 vUv; out vec4 o; uniform sampler2D uTex; uniform float uThresh;
void main(){ vec3 c = texture(uTex, vUv).rgb; float l = max(c.r, max(c.g, c.b)); o = vec4(c*smoothstep(uThresh, uThresh*2.5, l), 1.); }`;

export const BLUR_FS = `#version 300 es
precision highp float;
in vec2 vUv; out vec4 o; uniform sampler2D uTex; uniform vec2 uDir;
void main(){
  vec3 c = texture(uTex, vUv).rgb*.227;
  c += (texture(uTex, vUv+uDir*1.385).rgb + texture(uTex, vUv-uDir*1.385).rgb)*.316;
  c += (texture(uTex, vUv+uDir*3.231).rgb + texture(uTex, vUv-uDir*3.231).rgb)*.07;
  o = vec4(c, 1.);
}`;

export const POST_FS = `#version 300 es
precision highp float;
in vec2 vUv; out vec4 o;
uniform sampler2D uScene, uBloom, uNoise;
uniform vec4 uPane;   // pane rect in the scene texture (x, y, w, h)
uniform float uHorizon, uTime, uMode, uExposure, uBloomAmt, uGrain, uAspect, uSunX, uSunI, uPainterly, uSeed;
uniform vec3 uWater, uHorizonCol, uZenith, uSunCol;
uniform vec2 uPx;
${GLSL_COMMON}
vec3 scene(vec2 uv){ return texture(uScene, uPane.xy + clamp(uv, vec2(.0005), vec2(.9995))*uPane.zw).rgb; }
vec3 kuwahara(vec2 uv){
  vec2 px = 1./uPx; vec3 m[4]; vec3 s[4];
  for (int k=0;k<4;k++){ m[k]=vec3(0.); s[k]=vec3(0.); }
  for (int j=0;j<=3;j++) for (int i=0;i<=3;i++){
    vec3 a = scene(uv + vec2(-i,-j)*px), b = scene(uv + vec2(i,-j)*px), c = scene(uv + vec2(-i,j)*px), d = scene(uv + vec2(i,j)*px);
    m[0]+=a; s[0]+=a*a; m[1]+=b; s[1]+=b*b; m[2]+=c; s[2]+=c*c; m[3]+=d; s[3]+=d*d;
  }
  float best = 1e9; vec3 res = vec3(0.);
  for (int k=0;k<4;k++){ vec3 mu = m[k]/16.; vec3 v = abs(s[k]/16. - mu*mu); float sv = v.r+v.g+v.b; if (sv < best){ best = sv; res = mu; } }
  return res;
}
void main(){
  vec2 uv = vUv; vec3 c;
  float hz = uHorizon;
  // horizon silhouette (hills), shared by both ground modes
  float hx = uv.x*uAspect + uSeed;
  // rolling far shore: a few incommensurate sines (smooth crests, no value-noise plateaus) plus fine texture
  float ridge = .5 + .25*sin(hx*1.9) + .17*sin(hx*4.7 + 1.3) + .08*sin(hx*11.3 + 2.1) + .05*(vnoise(vec2(hx*38., 2.)) - .5);
  float hill = (uMode > .5) ? (.012 + .06*ridge*ridge) * (uMode > 1.5 ? 1.2 : .55) : 0.;
  if (uv.y >= hz + hill || uMode < .5) {
    c = uPainterly > .5 ? kuwahara(uv) : scene(uv);
  } else if (uv.y >= hz) {
    float t = (uv.y - hz)/max(hill, 1e-3);
    vec3 far = mix(uZenith, uHorizonCol, .45)*.42;
    c = mix(far*.7, far, t) ;
  } else if (uMode < 1.5) {
    // sea: mirror the sky with wind ripples, darker and tinted, plus the sun's glitter path
    float depth = (hz - uv.y)/hz;
    float rip = vnoise(vec2(uv.x*uAspect*60./(1.+depth*3.), uv.y*700./(.3+depth) + uTime*.9));
    rip = mix(rip, vnoise(vec2(uv.x*uAspect*140./(1.+depth*3.), uv.y*1500./(.3+depth) - uTime*1.3)), .4);
    vec2 ruv = vec2(uv.x + (rip-.5)*.006*(.3+depth), hz + (hz - uv.y)*1.25 + (rip-.5)*.012*depth);
    vec3 refl = scene(ruv);
    float fres = .35 + .45*(1.-depth);
    c = mix(uWater*.6, refl, fres) * (.85 - .25*depth);
    float g = exp(-pow((uv.x - uSunX)*uAspect*3.5/(1.+depth*2.), 2.))*smoothstep(.55, .85, rip)*uSunI;
    c += uSunCol*g*1.4*(1.-depth*.5);
  } else {
    float depth = (hz - uv.y)/hz;
    c = mix(mix(uHorizonCol, uZenith, .3)*.18, uWater*.15, depth);
  }
  c += texture(uBloom, uPane.xy + uv*uPane.zw).rgb*uBloomAmt;
  c *= uExposure;
  // neutral filmic tone map, then sRGB
  c = c*(2.51*c + .03)/(c*(2.43*c + .59) + .14);
  vec2 q = uv - .5; c *= 1. - dot(q,q)*.35;
  c = pow(clamp(c, 0., 1.), vec3(1./2.2));
  c += (hash12(uv*uPx + fract(uTime)*91.) - .5)*uGrain;
  o = vec4(c, 1.);
}`;
