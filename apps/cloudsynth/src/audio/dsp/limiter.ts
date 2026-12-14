// Master lookahead limiter: sliding-minimum gain over the lookahead window, box-smoothed so the
// gain moves before the peak arrives (no clicks), slow release, and a final soft clip at the ceiling.
export class Limiter {
  fs: number; L: number; ceil: number;
  private dl: Float32Array; private dr: Float32Array; private w = 0;
  private dqI: Int32Array; private dqV: Float32Array; private head = 0; private tail = 0; private idx = 0;
  private box: Float32Array; private boxSum: number; private bw = 0;
  private g = 1; private relCoef: number;
  reduction = 0; // dB, for the meter
  constructor(fs: number, lookaheadMs = 4, ceilingDb = -0.8, releaseMs = 180) {
    this.fs = fs; this.L = Math.max(8, Math.round((lookaheadMs / 1000) * fs)); this.ceil = Math.pow(10, ceilingDb / 20);
    this.dl = new Float32Array(this.L * 2); this.dr = new Float32Array(this.L * 2);
    this.dqI = new Int32Array(this.L * 4); this.dqV = new Float32Array(this.L * 4);
    this.box = new Float32Array(this.L).fill(1); this.boxSum = this.L;
    this.relCoef = Math.exp(-1 / ((releaseMs / 1000) * fs));
  }
  process(L: Float32Array, R: Float32Array, n: number) {
    const Ln = this.L, cap = this.dqI.length, D = this.dl.length;
    let minG = 1;
    for (let i = 0; i < n; i++) {
      const xl = L[i], xr = R[i];
      const pk = Math.max(Math.abs(xl), Math.abs(xr));
      const needed = pk > this.ceil ? this.ceil / pk : 1;
      // sliding minimum over the last L+1 "needed" values (monotonic deque)
      const id = this.idx++;
      while (this.tail !== this.head && this.dqV[(this.tail - 1 + cap) % cap] >= needed) this.tail = (this.tail - 1 + cap) % cap;
      this.dqI[this.tail] = id; this.dqV[this.tail] = needed; this.tail = (this.tail + 1) % cap;
      while (this.dqI[this.head] <= id - Ln) this.head = (this.head + 1) % cap;
      const wmin = this.dqV[this.head];
      // box-smooth the windowed minimum
      this.boxSum += wmin - this.box[this.bw]; this.box[this.bw] = wmin; this.bw = (this.bw + 1) % Ln;
      const target = this.boxSum / Ln;
      this.g = target < this.g ? target : target + (this.g - target) * this.relCoef;
      // delay the audio by L so the gain is already down when the peak arrives
      this.dl[this.w] = xl; this.dr[this.w] = xr;
      const rd = (this.w - Ln + D) % D; this.w = (this.w + 1) % D;
      const yl = this.dl[rd] * this.g, yr = this.dr[rd] * this.g;
      // safety: anything that still exceeds the ceiling is soft-clipped into it
      L[i] = Math.abs(yl) > this.ceil ? Math.sign(yl) * this.ceil * Math.tanh(Math.abs(yl) / this.ceil) : yl;
      R[i] = Math.abs(yr) > this.ceil ? Math.sign(yr) * this.ceil * Math.tanh(Math.abs(yr) / this.ceil) : yr;
      if (this.g < minG) minG = this.g;
    }
    this.reduction = 20 * Math.log10(minG);
  }
}
