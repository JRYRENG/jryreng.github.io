// Per-track insert effects, run inside the instrument worklet after the voices are summed:
// tape (asymmetric saturation, head bump and soft top, wow and flutter), a six-stage stereo phaser and a
// stereo flanger. Every effect is continuous at zero: no bypass switch, so turning one on never clicks,
// and at zero each one is exactly transparent (tests check this).

export interface InsertParams {
  tape: number;       // 0..1 saturation
  wow: number;        // 0..1 wow (slow) and flutter (fast) pitch drift
  phMix: number; phRate: number; phDepth: number; phFb: number;   // phaser: mix 0..1, Hz, 0..1, 0..0.9
  flMix: number; flRate: number; flDepth: number; flFb: number;   // flanger: mix 0..1, Hz, 0..1, -0.9..0.9
}
export const NO_INSERTS: InsertParams = { tape: 0, wow: 0, phMix: 0, phRate: 0.25, phDepth: 0.6, phFb: 0.3, flMix: 0, flRate: 0.15, flDepth: 0.5, flFb: 0.4 };

const STAGES = 6, DL = 4096; // delay lines: 85 ms at 48 kHz, more than wow (max 6 ms) or the flanger (max 7 ms) needs

export class Inserts {
  fs: number;
  // smoothed values (targets come from params)
  s: InsertParams = { ...NO_INSERTS };
  private ph = [0, 0.25]; private apL = new Float64Array(STAGES * 2); private apR = new Float64Array(STAGES * 2); private fbL = 0; private fbR = 0;
  private flPh = [0, 0.25]; private flBufL = new Float32Array(DL); private flBufR = new Float32Array(DL); private flW = 0; private flFbL = 0; private flFbR = 0;
  private wowPh = 0; private flutPh = 0; private wBufL = new Float32Array(DL); private wBufR = new Float32Array(DL); private wW = 0;
  private tlL = 0; private tlR = 0;
  constructor(fs: number) { this.fs = fs; }

  active(p: InsertParams) { const s = this.s; return p.tape + p.wow + p.phMix + p.flMix + s.tape + s.wow + s.phMix + s.flMix > 1e-5; }

  /** Process L/R in place over [off, off + n). Parameters glide over about 20 ms. */
  process(L: Float32Array, R: Float32Array, off: number, n: number, p: InsertParams) {
    if (!this.active(p)) return;
    const fs = this.fs, s = this.s, a = 1 - Math.exp(-n / (0.02 * fs));
    for (const k of Object.keys(p) as (keyof InsertParams)[]) s[k] += (p[k] - s[k]) * a;
    // phaser coefficients for this block (the sweep is slow, 1/block is plenty)
    const phInc = s.phRate / fs * n, flInc = s.flRate / fs, wowInc = 0.55 / fs, flutInc = 6.3 / fs;
    const coef = (lfo: number) => { const f = 180 * Math.pow(2, (0.5 + 0.5 * lfo) * 4.2 * s.phDepth + 0.6), t = Math.tan(Math.PI * Math.min(f, fs * 0.45) / fs); return (t - 1) / (t + 1); };
    const cL = coef(Math.sin(2 * Math.PI * this.ph[0])), cR = coef(Math.sin(2 * Math.PI * this.ph[1]));
    this.ph[0] = (this.ph[0] + phInc) % 1; this.ph[1] = (this.ph[1] + phInc) % 1;
    const tapeDrive = 1 + s.tape * 5, tapeNorm = 1 / Math.tanh(tapeDrive * 0.9), tapeTop = 0.08 + 0.75 * (1 - s.tape * 0.55); // 1-pole LP coefficient: softer top with more tape
    for (let i = off; i < off + n; i++) {
      let l = L[i], r = R[i];
      // ---- tape: asymmetric saturation (a touch of even harmonics), soft top, then wow/flutter ----
      if (s.tape > 1e-4) {
        const sat = (x: number) => Math.tanh((x + 0.12 * s.tape * x * x) * tapeDrive * 0.9) * tapeNorm / tapeDrive * (1 + s.tape * 0.6);
        const yl = sat(l), yr = sat(r);
        this.tlL += (yl - this.tlL) * tapeTop; this.tlR += (yr - this.tlR) * tapeTop;
        // mix by the amount so tape = 0 is exactly dry
        l = l + (this.tlL - l) * Math.min(1, s.tape * 4); r = r + (this.tlR - r) * Math.min(1, s.tape * 4);
      }
      this.wBufL[this.wW] = l; this.wBufR[this.wW] = r;
      if (s.wow > 1e-5) {
        const d = s.wow * fs * (0.0022 + 0.0016 * Math.sin(2 * Math.PI * this.wowPh) + 0.00022 * Math.sin(2 * Math.PI * this.flutPh));
        l = readFrac(this.wBufL, this.wW, d); r = readFrac(this.wBufR, this.wW, d);
      }
      this.wW = (this.wW + 1) % DL; this.wowPh = (this.wowPh + wowInc) % 1; this.flutPh = (this.flutPh + flutInc) % 1;
      // ---- phaser: six first-order allpasses with feedback; mix 1 = the classic 50/50 notch sum ----
      if (s.phMix > 1e-5) {
        let xl = l + this.fbL * s.phFb, xr = r + this.fbR * s.phFb;
        for (let k = 0; k < STAGES; k++) {
          const yl = cL * xl + this.apL[k * 2] - cL * this.apL[k * 2 + 1]; this.apL[k * 2] = xl; this.apL[k * 2 + 1] = yl; xl = yl;
          const yr = cR * xr + this.apR[k * 2] - cR * this.apR[k * 2 + 1]; this.apR[k * 2] = xr; this.apR[k * 2 + 1] = yr; xr = yr;
        }
        this.fbL = xl; this.fbR = xr;
        l = l * (1 - 0.5 * s.phMix) + xl * 0.5 * s.phMix; r = r * (1 - 0.5 * s.phMix) + xr * 0.5 * s.phMix;
      }
      // ---- flanger: 0.3..7 ms modulated delay with feedback, quadrature LFOs for width ----
      this.flBufL[this.flW] = l + this.flFbL * s.flFb; this.flBufR[this.flW] = r + this.flFbR * s.flFb;
      if (s.flMix > 1e-5) {
        const dl = fs * (0.0003 + 0.0067 * s.flDepth * (0.5 + 0.5 * Math.sin(2 * Math.PI * this.flPh[0])));
        const dr = fs * (0.0003 + 0.0067 * s.flDepth * (0.5 + 0.5 * Math.sin(2 * Math.PI * this.flPh[1])));
        const wl = readFrac(this.flBufL, this.flW, dl), wr = readFrac(this.flBufR, this.flW, dr);
        this.flFbL = wl; this.flFbR = wr;
        const g = 1 / (1 + 0.7 * s.flMix);
        l = (l + wl * 0.7 * s.flMix) * g; r = (r + wr * 0.7 * s.flMix) * g;
      }
      this.flW = (this.flW + 1) % DL; this.flPh[0] = (this.flPh[0] + flInc) % 1; this.flPh[1] = (this.flPh[1] + flInc) % 1;
      // denormal guard on the recursive states
      if (Math.abs(this.fbL) < 1e-20) this.fbL = 0; if (Math.abs(this.fbR) < 1e-20) this.fbR = 0;
      L[i] = l; R[i] = r;
    }
  }
}

/** Linear-interpolated read `d` samples behind the write head `w` (the sample at w was just written). */
function readFrac(buf: Float32Array, w: number, d: number) {
  const pos = w - d, i0 = Math.floor(pos), f = pos - i0, n = buf.length;
  const a = buf[((i0 % n) + n) % n], b = buf[(((i0 + 1) % n) + n) % n];
  return a + (b - a) * f;
}
