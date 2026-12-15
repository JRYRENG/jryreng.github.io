// Stem separation pieces that run without the model: the checkpoint reader, the SIMD matrix kernel,
// the U-Net against a direct (non-matrix) reference, the STFT/mask/ISTFT pipeline and the stem player.
// The full model was checked against the released TensorFlow graph separately (docs/cloudsynth-stems.md).
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";
import { untar, readCheckpoint, unsnappy } from "../../apps/cloudsynth/src/audio/sep/ckpt.ts";
import { UNet, T, F, type StemWeights } from "../../apps/cloudsynth/src/audio/sep/unet.ts";
import { separate, FFT, resample, SEP_RATE } from "../../apps/cloudsynth/src/audio/sep/spleeter.ts";
import { GEMM_WASM } from "../../apps/cloudsynth/src/audio/sep/gemm-wasm.ts";
import { partFromName } from "../../apps/cloudsynth/src/audio/sep/separator.ts";
import { StemCore } from "../../apps/cloudsynth/src/audio/dsp/stem.ts";
import { newProject, stemInstrument, serialize, deserialize } from "../../apps/cloudsynth/src/state/project.ts";

const fx = new URL("../fixtures/tf-ckpt/", import.meta.url);
const wasm = Uint8Array.from(atob(GEMM_WASM), c => c.charCodeAt(0));
let seed = 12345; const rnd = () => ((seed = (seed * 1103515245 + 12345) >>> 0) / 4294967296) * 2 - 1;

test("checkpoint: a TensorFlow bundle (index table + data) reads back exact float tensors; int64 skipped", () => {
  const ck = readCheckpoint(new Uint8Array(readFileSync(new URL("model.index", fx))), new Uint8Array(readFileSync(new URL("model.data-00000-of-00001", fx))));
  assert.deepEqual([...ck.keys()].sort(), ["batch_normalization_3/gamma", "conv2d/kernel"]);
  const k = ck.get("conv2d/kernel")!; assert.deepEqual(k.shape, [2, 3, 2, 2]);
  assert.deepEqual([...k.data], Array.from({ length: 24 }, (_, i) => i * 0.5 - 3));
  assert.deepEqual([...ck.get("batch_normalization_3/gamma")!.data], [1.5, -2.25, Math.fround(1e-3)]);
  assert.throws(() => readCheckpoint(new Uint8Array(64), new Uint8Array(4)), /not a TensorFlow checkpoint/);
});

test("checkpoint: the release archive is untarred (gzip + ustar, nested folder)", () => {
  const files = untar(new Uint8Array(gunzipSync(readFileSync(new URL("model.tar.gz", fx)))));
  assert.ok(files.has("4stems/model.index") && files.has("4stems/model.data-00000-of-00001"));
  assert.equal(files.get("4stems/model.index")!.length, 220);
});

test("checkpoint: snappy blocks decompress (literals and back-references)", () => {
  // "abcabcabcabcX": literal "abc", copy len 9 offset 3, literal "X"
  const src = Uint8Array.from([13, (3 - 1) << 2, 97, 98, 99, ((9 - 1) << 2) | 2, 3, 0, 0 << 2, 88]);
  assert.equal(new TextDecoder().decode(unsnappy(src)), "abcabcabcabcX");
});

test("separator: stems are recognised from file names", () => {
  assert.deepEqual(["Song - Vocals.wav", "song_drums.flac", "BASS.mp3", "instrumental.wav", "guitar.wav"].map(partFromName), ["vocals", "drums", "bass", "other", "guitar"]);
});

// ---------- the U-Net: the SIMD matrix version against a direct convolution reference ----------
function directRun(w: StemWeights, x: Float32Array) {
  const down = (h: Float32Array, H: number, W: number, c: StemWeights["enc"][0]) => {
    const { k, b, cin: C, cout: O } = c, Ho = H >> 1, Wo = W >> 1, out = new Float32Array(Ho * Wo * O);
    for (let oy = 0; oy < Ho; oy++) for (let ox = 0; ox < Wo; ox++) for (let co = 0; co < O; co++) {
      let s = b[co];
      for (let ky = 0; ky < 5; ky++) for (let kx = 0; kx < 5; kx++) { const iy = 2 * oy + ky - 1, ix = 2 * ox + kx - 1; if (iy < 0 || iy >= H || ix < 0 || ix >= W) continue; for (let ci = 0; ci < C; ci++) s += h[(iy * W + ix) * C + ci] * k[((ky * 5 + kx) * C + ci) * O + co]; }
      out[(oy * Wo + ox) * O + co] = s;
    }
    return out;
  };
  const up = (h: Float32Array, H: number, W: number, c: StemWeights["dec"][0]) => {
    const { k, b, cin: C, cout: O } = c, Ho = H * 2, Wo = W * 2, out = new Float32Array(Ho * Wo * O);
    for (let i = 0; i < Ho * Wo; i++) for (let co = 0; co < O; co++) out[i * O + co] = b[co];
    for (let iy = 0; iy < H; iy++) for (let ix = 0; ix < W; ix++) for (let ky = 0; ky < 5; ky++) for (let kx = 0; kx < 5; kx++) {
      const oy = 2 * iy + ky - 1, ox = 2 * ix + kx - 1; if (oy < 0 || oy >= Ho || ox < 0 || ox >= Wo) continue;
      for (let ci = 0; ci < C; ci++) for (let co = 0; co < O; co++) out[(oy * Wo + ox) * O + co] += h[(iy * W + ix) * C + ci] * k[((ky * 5 + kx) * C + ci) * O + co];
    }
    return out;
  };
  const en = (v: Float32Array, n: { scale: Float32Array; shift: Float32Array }, C: number, eluFirst: boolean) => v.map((x, i) => { const c = i % C; if (eluFirst) { x = x > 0 ? x : Math.expm1(x); return x * n.scale[c] + n.shift[c]; } x = x * n.scale[c] + n.shift[c]; return x > 0 ? x : Math.expm1(x); });
  const cat = (a: Float32Array, ca: number, b: Float32Array, cb: number) => { const n = a.length / ca, o = new Float32Array(n * (ca + cb)); for (let i = 0; i < n; i++) { o.set(a.subarray(i * ca, (i + 1) * ca), i * (ca + cb)); o.set(b.subarray(i * cb, (i + 1) * cb), i * (ca + cb) + ca); } return o; };
  const skips: Float32Array[] = []; let h = x, H = T, W = F;
  for (let j = 0; j < 6; j++) { const c = down(h, H, W, w.enc[j]); H >>= 1; W >>= 1; skips.push(c); if (j < 5) h = en(c, w.bn[j], w.enc[j].cout, false); }
  let d = skips[5];
  for (let j = 0; j < 6; j++) { const u = en(up(d, H, W, w.dec[j]), w.bn[6 + j], w.dec[j].cout, true); H <<= 1; W <<= 1; d = j < 5 ? cat(skips[4 - j], w.enc[4 - j].cout, u, w.dec[j].cout) : u; }
  const out = new Float32Array(T * F * 2), { k, b } = w.last;
  for (let y = 0; y < T; y++) for (let xx = 0; xx < F; xx++) {
    let s0 = b[0], s1 = b[1];
    for (let ky = 0; ky < 4; ky++) for (let kx = 0; kx < 4; kx++) { const iy = y + 2 * ky - 3, ix = xx + 2 * kx - 3; if (iy < 0 || iy >= T || ix < 0 || ix >= F) continue; s0 += d[iy * F + ix] * k[(ky * 4 + kx) * 2]; s1 += d[iy * F + ix] * k[(ky * 4 + kx) * 2 + 1]; }
    out[(y * F + xx) * 2] = x[(y * F + xx) * 2] / (1 + Math.exp(-s0)); out[(y * F + xx) * 2 + 1] = x[(y * F + xx) * 2 + 1] / (1 + Math.exp(-s1));
  }
  return out;
}

test("unet: the WebAssembly SIMD matrix path equals a direct convolution reference (same wiring as the TF graph)", () => {
  // a narrow net with the real layout (6 strided convolutions, 6 transposed with skips, dilated mask)
  const E = [8, 8, 8, 8, 8, 8], D = [8, 8, 8, 8, 8, 1];
  const arr = (n: number, s: number) => Float32Array.from({ length: n }, () => rnd() * s);
  const enc = E.map((o, j) => ({ cin: j ? E[j - 1] : 2, cout: o, k: arr(25 * (j ? E[j - 1] : 2) * o, 0.25), b: arr(o, 0.1) }));
  const dec = D.map((o, j) => { const cin = j ? E[5 - j] + D[j - 1] : E[5]; return { cin, cout: o, k: arr(25 * cin * o, 0.2), b: arr(o, 0.1) }; });
  const bn = [...E.slice(0, 6), ...D].map(c => ({ scale: Float32Array.from({ length: c }, () => 0.6 + 0.4 * Math.abs(rnd())), shift: arr(c, 0.1) }));
  const w: StemWeights = { enc, dec, bn, last: { cin: 1, cout: 2, k: arr(32, 0.5), b: arr(2, 0.1) } };
  const x = Float32Array.from({ length: T * F * 2 }, () => Math.abs(rnd()) * 2);
  const a = new UNet(w, wasm).run(x), b = directRun(w, x);
  let e = 0, m = 0; for (let i = 0; i < a.length; i++) { e = Math.max(e, Math.abs(a[i] - b[i])); m = Math.max(m, Math.abs(b[i])); }
  assert.ok(m > 0.1 && e / m < 1e-4, `max error ${e} of ${m}`);
});

// ---------- the pipeline ----------
test("stft: the FFT agrees with a direct DFT", () => {
  const n = 64, f = new FFT(n), re = Float64Array.from({ length: n }, () => rnd()), im = new Float64Array(n), x = re.slice();
  f.run(re, im, false);
  for (const k of [0, 1, 5, 31, 32, 63]) { let a = 0, b = 0; for (let t = 0; t < n; t++) { a += x[t] * Math.cos((-2 * Math.PI * k * t) / n); b += x[t] * Math.sin((-2 * Math.PI * k * t) / n); } assert.ok(Math.abs(a - re[k]) < 1e-9 && Math.abs(b - im[k]) < 1e-9); }
});

test("separate: ratio masks partition the mix, so the stems sum back to it (high band to Other); masks follow the estimates", async () => {
  const n = Math.round(SEP_RATE * 2.2), L = new Float32Array(n), R = new Float32Array(n);
  for (let i = 0; i < n; i++) { const t = i / SEP_RATE; L[i] = 0.4 * Math.sin(2 * Math.PI * 110 * t) + 0.2 * Math.sin(2 * Math.PI * 3000 * t) + 0.05 * rnd(); R[i] = 0.3 * Math.sin(2 * Math.PI * 110 * t) - 0.25 * Math.sin(2 * Math.PI * 3000 * t); }
  // fake nets: stem 0 claims bins below 1 kHz (bin 93), stem 1 the rest, stems 2 and 3 nothing
  const nets = async (mag: Float32Array) => [0, 1, 2, 3].map(s => mag.map((v, i) => { const bin = (i >> 1) % F; return s === 0 ? (bin < 93 ? v : 0) : s === 1 ? (bin < 93 ? 0 : v) : 0; }));
  let calls = 0;
  const out = await separate(L, R, nets, 4, { highToOther: true, onProgress: () => { calls++; } });
  assert.equal(calls, Math.ceil(Math.ceil((n + 3072) / 1024) / T));
  let e = 0, m = 0;
  for (let i = 0; i < n; i++) for (const [c, X] of [[0, L], [1, R]] as const) { const s = out[0][c][i] + out[1][c][i] + out[2][c][i] + out[3][c][i]; e = Math.max(e, Math.abs(s - X[i])); m = Math.max(m, Math.abs(X[i])); }
  assert.ok(e < 1e-4 * m, `sum error ${e}`);
  // stem 0 holds the 110 Hz tone: compare its energy at 110 Hz and 3 kHz by correlation
  const corr = (x: Float32Array, f: number) => { let a = 0, b = 0; for (let i = 4096; i < n - 4096; i++) { a += x[i] * Math.sin(2 * Math.PI * f * i / SEP_RATE); b += x[i] * Math.cos(2 * Math.PI * f * i / SEP_RATE); } return Math.hypot(a, b) / (n - 8192); };
  assert.ok(corr(out[0][0], 110) > 0.19 && corr(out[0][0], 3000) < 0.005, `${corr(out[0][0], 110)} ${corr(out[0][0], 3000)}`);
  assert.ok(corr(out[1][0], 3000) > 0.09 && corr(out[1][0], 110) < 0.005);
});

test("separate: cancelling stops between chunks with an AbortError", async () => {
  const n = SEP_RATE * 30, x = new Float32Array(n).fill(0.1), ac = new AbortController();
  await assert.rejects(separate(x, x, async mag => { ac.abort(); return [mag, mag, mag, mag]; }, 4, { signal: ac.signal }), (e: Error) => e.name === "AbortError");
});

test("resample: a sine keeps its frequency and level across rates", () => {
  const x = Float32Array.from({ length: 48000 }, (_, i) => Math.sin(2 * Math.PI * 1000 * i / 48000));
  const y = resample(x, 48000, 44100); assert.equal(y.length, 44100);
  let e = 0; for (let i = 200; i < y.length - 200; i++) e = Math.max(e, Math.abs(y[i] - Math.sin(2 * Math.PI * 1000 * i / 44100)));
  assert.ok(e < 0.01, `error ${e}`);
});

// ---------- the stem player ----------
test("stem player: follows seeks, ignores in-step ones, jumps on a loop wrap, applies trim/gain/fades, stops", () => {
  const sr = 1000, core = new StemCore(sr), ramp = Float32Array.from({ length: 4000 }, (_, i) => i / 4000);
  core.setBuffer([ramp, ramp]);
  core.push({ t: "stem", time: 0, s: { start: 0, end: 1, gain: 0, fadeIn: 0, fadeOut: 0, reverse: false } });
  core.push({ t: "seek", time: 0, pos: 1 }); // start 1 s in
  const L = new Float32Array(1000), R = new Float32Array(1000);
  core.process(L, R, null, 1000, 0);
  assert.ok(Math.abs(L[999] - 1999 / 4000) < 1e-6, `${L[999]}`); // continuous after the declick
  core.push({ t: "seek", time: 1.0005, pos: 2.0004 }); // in step (within 2 ms): no jump
  core.process(L, R, null, 10, 1); assert.ok(Math.abs(L[9] - 2009 / 4000) < 1e-6);
  core.push({ t: "seek", time: 1.011, pos: 0 }); // loop wrap: back to the start
  core.process(L, R, null, 200, 1.010); assert.ok(L[199] < 0.06 && L[199] > 0.04, `${L[199]}`);
  core.push({ t: "stem", time: 1.21, s: { start: 0.5, end: 1, gain: -6.0206, fadeIn: 0, fadeOut: 0, reverse: true } });
  core.process(L, R, null, 10, 1.210); // pos ~ 200 samples into a reversed second half at half gain
  assert.ok(Math.abs(L[9] - 0.5 * (3999 - 209) / 4000) < 2e-3, `${L[9]}`);
  core.push({ t: "allOff", time: 1.22 }); core.process(L, R, null, 400, 1.22);
  assert.equal(core.playing, false); assert.equal(L[399], 0);
});

test("stems: a stem track is a transport-synced recording on the imported bus, muted when it is the reference; it round-trips", () => {
  const p = newProject();
  const v = stemInstrument(p.view.sky, "Vocals", { part: "vocals", source: "song.wav", by: "Spleeter" }, "smp1");
  const o = stemInstrument(p.view.sky, "Original", { part: "original", source: "song.wav", by: "Spleeter", reference: true }, "smp2");
  assert.equal(v.source, "arrangement"); assert.equal(v.envInfluence, 0); assert.equal(v.mix.reverb + v.mix.delay + v.mix.chorus, 0);
  assert.equal(v.mix.mute, false); assert.equal(o.mix.mute, true); assert.equal(v.synth.sample.assetId, "smp1");
  p.instruments.push(v, o);
  const q = deserialize(serialize(p));
  assert.deepEqual(q.instruments.slice(-2).map(i => i.stem), [v.stem, o.stem]);
});
