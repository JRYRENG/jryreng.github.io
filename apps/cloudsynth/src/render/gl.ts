// Minimal WebGL 2 helpers: programs, float targets, MRT ping-pong, a full-screen triangle.
export type GL = WebGL2RenderingContext;

export const VERT_FS = `#version 300 es
in vec2 aPos; out vec2 vUv;
void main(){ vUv = aPos*0.5+0.5; gl_Position = vec4(aPos,0.,1.); }`;

export class Program {
  prog: WebGLProgram; private loc = new Map<string, WebGLUniformLocation | null>();
  private gl: GL; name: string;
  constructor(gl: GL, vs: string, fs: string, name = "program") {
    this.gl = gl; this.name = name;
    const sh = (type: number, src: string) => {
      const s = gl.createShader(type)!; gl.shaderSource(s, src); gl.compileShader(s);
      if (!gl.getShaderParameter(s, gl.COMPILE_STATUS) && !gl.isContextLost()) {
        const log = gl.getShaderInfoLog(s) ?? "";
        const lines = src.split("\n").map((l, i) => `${i + 1}: ${l}`);
        const m = /0:(\d+)/.exec(log); const ln = m ? +m[1] : 0;
        throw new Error(`${name} shader: ${log}\n${lines.slice(Math.max(0, ln - 3), ln + 2).join("\n")}`);
      }
      return s;
    };
    const p = gl.createProgram()!;
    gl.attachShader(p, sh(gl.VERTEX_SHADER, vs)); gl.attachShader(p, sh(gl.FRAGMENT_SHADER, fs));
    gl.bindAttribLocation(p, 0, "aPos");
    gl.linkProgram(p);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS) && !gl.isContextLost()) throw new Error(`${name} link: ${gl.getProgramInfoLog(p)}`);
    this.prog = p;
  }
  use() { this.gl.useProgram(this.prog); return this; }
  u(name: string) { if (!this.loc.has(name)) this.loc.set(name, this.gl.getUniformLocation(this.prog, name)); return this.loc.get(name)!; }
  f(name: string, ...v: number[]) {
    const l = this.u(name); if (!l) return this; const gl = this.gl;
    if (v.length === 1) gl.uniform1f(l, v[0]); else if (v.length === 2) gl.uniform2f(l, v[0], v[1]); else if (v.length === 3) gl.uniform3f(l, v[0], v[1], v[2]); else gl.uniform4f(l, v[0], v[1], v[2], v[3]);
    return this;
  }
  fv(name: string, arr: Float32Array, size: 1 | 2 | 3 | 4) {
    const l = this.u(name); if (!l) return this; const gl = this.gl;
    if (size === 1) gl.uniform1fv(l, arr); else if (size === 2) gl.uniform2fv(l, arr); else if (size === 3) gl.uniform3fv(l, arr); else gl.uniform4fv(l, arr);
    return this;
  }
  i(name: string, v: number) { const l = this.u(name); if (l) this.gl.uniform1i(l, v); return this; }
  tex(name: string, unit: number, t: WebGLTexture) { const gl = this.gl; gl.activeTexture(gl.TEXTURE0 + unit); gl.bindTexture(gl.TEXTURE_2D, t); return this.i(name, unit); }
}

export function makeTexture(gl: GL, w: number, h: number, opts: { float?: boolean; linear?: boolean; wrapX?: "repeat" | "clamp"; data?: ArrayBufferView | null } = {}) {
  const t = gl.createTexture()!;
  gl.bindTexture(gl.TEXTURE_2D, t);
  if (opts.float) gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA16F, w, h, 0, gl.RGBA, gl.HALF_FLOAT, (opts.data as Uint16Array) ?? null);
  else gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, (opts.data as Uint8Array) ?? null);
  const f = opts.linear === false ? gl.NEAREST : gl.LINEAR;
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, f);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, f);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, opts.wrapX === "repeat" ? gl.REPEAT : gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  return t;
}

export class Target {
  fbo: WebGLFramebuffer; tex: WebGLTexture[];
  private gl: GL; w: number; h: number;
  constructor(gl: GL, w: number, h: number, count = 1, opts: { float?: boolean; linear?: boolean; wrapX?: "repeat" | "clamp" } = { float: true }) {
    this.gl = gl; this.w = w; this.h = h;
    this.fbo = gl.createFramebuffer()!;
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.fbo);
    this.tex = [];
    for (let i = 0; i < count; i++) {
      const t = makeTexture(gl, w, h, opts);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0 + i, gl.TEXTURE_2D, t, 0);
      this.tex.push(t);
    }
    gl.drawBuffers(this.tex.map((_, i) => gl.COLOR_ATTACHMENT0 + i));
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  }
  bind() { const gl = this.gl; gl.bindFramebuffer(gl.FRAMEBUFFER, this.fbo); gl.viewport(0, 0, this.w, this.h); }
  dispose() { const gl = this.gl; gl.deleteFramebuffer(this.fbo); this.tex.forEach(t => gl.deleteTexture(t)); }
}

export class Quad {
  vao: WebGLVertexArrayObject;
  private gl: GL;
  constructor(gl: GL) {
    this.gl = gl;
    this.vao = gl.createVertexArray()!; gl.bindVertexArray(this.vao);
    const b = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, b);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    gl.bindVertexArray(null);
  }
  draw() { const gl = this.gl; gl.bindVertexArray(this.vao); gl.drawArrays(gl.TRIANGLES, 0, 3); }
}

/** Shared GLSL: hashes, tileable value noise, fbm, palette helpers. */
export const GLSL_COMMON = `
float hash12(vec2 p){ vec3 p3 = fract(vec3(p.xyx)*.1031); p3 += dot(p3, p3.yzx+33.33); return fract((p3.x+p3.y)*p3.z); }
vec2 hash22(vec2 p){ vec3 p3 = fract(vec3(p.xyx)*vec3(.1031,.1030,.0973)); p3 += dot(p3, p3.yzx+33.33); return fract((p3.xx+p3.yz)*p3.zy); }
float vnoise(vec2 p){ vec2 i=floor(p), f=fract(p); vec2 u=f*f*(3.-2.*f);
  return mix(mix(hash12(i),hash12(i+vec2(1,0)),u.x), mix(hash12(i+vec2(0,1)),hash12(i+vec2(1,1)),u.x), u.y); }
float vnoise3(vec3 p){ float z=floor(p.z), f=fract(p.z); f=f*f*(3.-2.*f);
  return mix(vnoise(p.xy+z*17.13), vnoise(p.xy+(z+1.)*17.13), f); }
float fbm3(vec3 p){ float a=.5, s=0.; for(int i=0;i<4;i++){ s+=a*vnoise3(p); p=p*2.03+vec3(1.7,9.2,.31); a*=.5; } return s; }
`;
