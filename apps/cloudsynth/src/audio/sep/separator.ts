// Stem separation behind one small interface, so the method can be swapped: a local Spleeter (4 stems,
// in workers, nothing leaves the browser) and manual stems (the user's own files). A separator never
// sends audio anywhere; the model file is loaded by the user from disk and cached in this browser.
import { untar, readCheckpoint } from "./ckpt.ts";
import { stemWeights, STEMS, type StemWeights } from "./unet.ts";
import { separate, resample, SEP_RATE } from "./spleeter.ts";
import { GEMM_WASM } from "./gemm-wasm.ts";

export interface StemResult { part: string; chs: Float32Array[]; rate: number }
/** stems plus the exact input they were separated from (resampled), so a reference lines up sample for sample */
export type Separation = StemResult[] & { input?: StemResult };
export interface Separator {
  id: string; name: string;
  /** null when ready, else why not (shown to the user) */
  unavailable(): string | null;
  separate(chs: Float32Array[], rate: number, o: { onProgress?: (f: number, note: string) => void; signal?: AbortSignal; highToOther?: boolean }): Promise<Separation>;
}

const wasmBytes = () => Uint8Array.from(atob(GEMM_WASM), c => c.charCodeAt(0));
/** WebAssembly SIMD (the kernel needs it): Chrome 91+, Firefox 89+, Safari 16.4+ */
export const simdSupported = () => { try { return typeof WebAssembly === "object" && WebAssembly.validate(wasmBytes() as BufferSource); } catch { return false; } };

// ---------------- the model file: load, validate, cache ----------------
const DB = "cloudsynth-models", STORE = "files", KEY = "spleeter-4stems";
function idb<T>(mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest): Promise<T> {
  return new Promise((res, rej) => {
    const o = indexedDB.open(DB, 1);
    o.onupgradeneeded = () => o.result.createObjectStore(STORE);
    o.onerror = () => rej(o.error);
    o.onsuccess = () => { const t = o.result.transaction(STORE, mode), r = fn(t.objectStore(STORE)); r.onsuccess = () => res(r.result as T); r.onerror = () => rej(r.error); t.oncomplete = () => o.result.close(); };
  });
}

/** model.index + model.data from the release archive (or the two files themselves). */
export async function readModelFiles(files: File[]): Promise<{ index: Uint8Array; data: Uint8Array; name: string }> {
  let index: Uint8Array | undefined, data: Uint8Array | undefined; let name = files.map(f => f.name).join(", ");
  for (const f of files) {
    if (/\.(tar\.gz|tgz|tar)$/i.test(f.name)) {
      let u = new Uint8Array(await f.arrayBuffer());
      if (u[0] === 0x1f && u[1] === 0x8b) u = new Uint8Array(await new Response(new Blob([u as BlobPart]).stream().pipeThrough(new DecompressionStream("gzip"))).arrayBuffer());
      for (const [k, v] of untar(u)) { const b = k.split("/").pop()!; if (b === "model.index") index = v; else if (/^model\.data-00000-of-00001$/.test(b)) data = v; }
      name = f.name;
    } else if (/model\.index$/.test(f.name)) index = new Uint8Array(await f.arrayBuffer());
    else if (/model\.data-00000-of-00001$/.test(f.name)) data = new Uint8Array(await f.arrayBuffer());
  }
  if (!index || !data) throw new Error("That is not the Spleeter 4stems model: choose 4stems.tar.gz (or its model.index and model.data-00000-of-00001).");
  return { index, data, name };
}

/** The four stems' weights; throws with a readable message when the files are not the 4-stem model. */
export function weightsFrom(index: Uint8Array, data: Uint8Array): StemWeights[] {
  const ck = readCheckpoint(index, data);
  const w = STEMS.map((_, s) => stemWeights(ck, s));
  // the released architecture: 16..512 filters, a 1-channel decoder output and a 2-channel mask
  const ok = w.every(x => x.enc.map(c => c.cout).join() === "16,32,64,128,256,512" && x.dec.map(c => c.cout).join() === "256,128,64,32,16,1" && x.last.cout === 2 && x.enc[0].cin === 2);
  if (!ok) throw new Error("This checkpoint does not have the Spleeter 4-stem U-Net shapes.");
  return w;
}

export class SpleeterLocal implements Separator {
  id = "spleeter-4stems"; name = "Spleeter 4 stems (in this browser)";
  private weights: StemWeights[] | null = null; private workers: Worker[] = []; private ready: Promise<void> | null = null;
  modelName = ""; cached: Promise<boolean> = Promise.resolve(false);
  get loaded() { return !!this.weights; }
  unavailable() {
    if (!simdSupported()) return "This browser has no WebAssembly SIMD, which the separator needs (Chrome 91+, Firefox 89+, Safari 16.4+).";
    if (!this.weights) return "Load the Spleeter 4stems model file first (it stays in this browser).";
    return null;
  }
  /** from files the user picked; cached in IndexedDB for next time (unless cache is false) */
  async load(files: File[], cache = true) {
    const { index, data, name } = await readModelFiles(files);
    this.setWeights(weightsFrom(index, data), name);
    // cached in the background: the model is usable at once, and a full disk only loses the cache
    // as Blobs: browsers write those to disk directly (typed-array views would clone the whole archive buffer)
    this.cached = cache ? idb("readwrite", s => s.put({ index: new Blob([index as BlobPart]), data: new Blob([data as BlobPart]), name, time: Date.now() }, KEY)).then(() => true, () => false) : Promise.resolve(false);
  }
  /** from this browser's cache; false when there is none */
  async restore() {
    const r = await idb<{ index: Blob; data: Blob; name: string } | undefined>("readonly", s => s.get(KEY)).catch(() => undefined);
    if (!r?.index || !r.data) return false;
    const [index, data] = await Promise.all([r.index, r.data].map(async b => new Uint8Array(await b.arrayBuffer())));
    this.setWeights(weightsFrom(index, data), r.name); this.cached = Promise.resolve(true); return true;
  }
  async forget() { this.dispose(); this.weights = null; this.modelName = ""; await idb("readwrite", s => s.delete(KEY)).catch(() => undefined); }
  private setWeights(w: StemWeights[], name: string) { this.dispose(); this.weights = w; this.modelName = name; }
  dispose() { for (const w of this.workers) w.terminate(); this.workers = []; this.ready = null; }

  /** one worker per stem when there are cores for it, else fewer workers holding several stems */
  private start() {
    if (this.ready) return this.ready;
    const n = Math.max(1, Math.min(4, (navigator.hardwareConcurrency || 4) - 1)), wasm = wasmBytes();
    this.workers = Array.from({ length: n }, () => new Worker(new URL("./worker.ts", import.meta.url), { type: "module" }));
    this.ready = Promise.all(this.workers.map((wk, i) => new Promise<void>((res, rej) => {
      const stems = STEMS.map((_, s) => s).filter(s => s % n === i).map(index => ({ index, w: this.weights![index] }));
      wk.onmessage = e => { if (e.data.type === "ready") res(); else if (e.data.type === "error") rej(new Error(e.data.message)); };
      wk.onerror = e => rej(new Error(e.message || "the separation worker failed to start"));
      // copies (not transfers): the page keeps the weights to restart workers after a cancel
      wk.postMessage({ type: "init", stems, wasm });
    }))).then(() => undefined);
    return this.ready;
  }

  async separate(chs: Float32Array[], rate: number, o: { onProgress?: (f: number, note: string) => void; signal?: AbortSignal; highToOther?: boolean } = {}) {
    const why = this.unavailable(); if (why) throw new Error(why);
    o.onProgress?.(0, "starting the separation workers");
    await this.start();
    const L0 = chs[0], R0 = chs[1] ?? chs[0];
    o.onProgress?.(0, rate === SEP_RATE ? "separating" : `resampling ${rate} Hz to 44.1 kHz`);
    const L = resample(L0, rate, SEP_RATE), R = R0 === L0 ? L : resample(R0, rate, SEP_RATE);
    let seq = 0; const pending = new Map<number, { res: (f: Float32Array) => void; rej: (e: Error) => void }>();
    const n = this.workers.length;
    for (const wk of this.workers) wk.onmessage = e => { const p = pending.get(e.data.id); if (!p) return; pending.delete(e.data.id); if (e.data.type === "done") p.res(e.data.out); else p.rej(new Error(e.data.message)); };
    const run = (stem: number, mag: Float32Array) => new Promise<Float32Array>((res, rej) => { const id = ++seq; pending.set(id, { res, rej }); this.workers[stem % n].postMessage({ type: "run", id, stem, mag }); });
    const onAbort = () => { this.dispose(); for (const p of pending.values()) p.rej(new DOMException("Separation cancelled", "AbortError")); pending.clear(); };
    o.signal?.addEventListener("abort", onAbort, { once: true });
    const t0 = performance.now();
    try {
      const stems = await separate(L, R, mag => Promise.all(STEMS.map((_, s) => run(s, mag))), STEMS.length, {
        highToOther: o.highToOther ?? true, signal: o.signal,
        onProgress: (d, t) => { const el = (performance.now() - t0) / 1000, left = (el / d) * (t - d); o.onProgress?.(d / t, `chunk ${d} of ${t} · about ${Math.ceil(left)} s left`); },
      });
      const res: Separation = stems.map((c, s) => ({ part: STEMS[s], chs: c, rate: SEP_RATE }));
      res.input = { part: "original", chs: [L, R], rate: SEP_RATE };
      return res;
    } finally { o.signal?.removeEventListener("abort", onAbort); }
  }
}

/** Manual stems: no model, the user's own separated files (any number, named by file). */
export function partFromName(name: string) {
  const n = name.toLowerCase();
  for (const [k, re] of [["vocals", /vocal|vox|voice|sing/], ["drums", /drum|perc|beat|kit/], ["bass", /bass|sub/], ["other", /other|inst|music|accomp|rest/]] as const) if (re.test(n)) return k;
  return name.replace(/\.[^.]+$/, "");
}
