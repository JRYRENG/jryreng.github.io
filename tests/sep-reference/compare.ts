// Compares CloudSynth's TypeScript/WebAssembly Spleeter against the TensorFlow graph's own outputs
// (written by tf_reference.py): each U-Net on the graph's input spectrogram, then the whole pipeline
// (STFT, ratio masks, inverse STFT) with the graph's framing.
// Usage: node tests/sep-reference/compare.ts <4stems.tar.gz> <dir written by tf_reference.py>
import { readFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";
import { GEMM_WASM } from "../../apps/cloudsynth/src/audio/sep/gemm-wasm.ts";
import { untar, readCheckpoint } from "../../apps/cloudsynth/src/audio/sep/ckpt.ts";
import { stemWeights, UNet, STEMS } from "../../apps/cloudsynth/src/audio/sep/unet.ts";
import { separate } from "../../apps/cloudsynth/src/audio/sep/spleeter.ts";

const [archive, dir] = process.argv.slice(2);
const files = untar(new Uint8Array(gunzipSync(readFileSync(archive))));
const get = (n: string) => [...files.entries()].find(([k]) => k.endsWith(n))![1];
const ck = readCheckpoint(get("model.index"), get("model.data-00000-of-00001"));
const wasm = Uint8Array.from(atob(GEMM_WASM), c => c.charCodeAt(0));
const nets = STEMS.map((_, s) => new UNet(stemWeights(ck, s), wasm));
const f32 = (n: string) => { const b = readFileSync(`${dir}/${n}`); return new Float32Array(b.buffer, b.byteOffset, b.byteLength / 4); };
const rel = (a: ArrayLike<number>, b: ArrayLike<number>) => { let n = 0, d = 0; for (let i = 0; i < b.length; i++) { n += (a[i] - b[i]) ** 2; d += b[i] ** 2; } return Math.sqrt(n / d); };
const mag = f32("mag0.f32");
for (let s = 0; s < 4; s++) { const t0 = performance.now(), o = nets[s].run(mag); console.log(`${STEMS[s]} U-Net: relative RMS error ${rel(o, f32(`${STEMS[s]}0.f32`)).toExponential(2)} (${(performance.now() - t0).toFixed(0)} ms for 512 frames, one thread)`); }
const w = f32("wave.f32"), N = w.length / 2, L = new Float32Array(N), R = new Float32Array(N);
for (let i = 0; i < N; i++) { L[i] = w[2 * i]; R[i] = w[2 * i + 1]; }
const out = await separate(L, R, async m => nets.map(n => n.run(m)), 4, { pad: false, highToOther: false });
let mixE = 0; for (let j = 0; j < N; j++) mixE += L[j] ** 2 + R[j] ** 2;
STEMS.forEach((s, i) => { const ref = f32(`${s}_wave.f32`); let e = 0; for (let j = 0; j < N; j++) e += (out[i][0][j] - ref[2 * j]) ** 2 + (out[i][1][j] - ref[2 * j + 1]) ** 2; console.log(`${s} waveform: error energy / mix energy ${(e / mixE).toExponential(2)}`); });
