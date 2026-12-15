// A separation worker: holds one or more stems' U-Nets (about 39 MB of weights each, in WebAssembly
// memory) and evaluates them on spectrogram chunks sent by the page. No network, no DOM.
import { UNet, type StemWeights } from "./unet.ts";

type In = { type: "init"; stems: { index: number; w: StemWeights }[]; wasm: Uint8Array } | { type: "run"; id: number; stem: number; mag: Float32Array };
const nets = new Map<number, UNet>();
const scope = self as unknown as { onmessage: ((e: MessageEvent<In>) => void) | null; postMessage(m: unknown, t?: Transferable[]): void };
scope.onmessage = e => {
  const d = e.data;
  try {
    if (d.type === "init") { for (const s of d.stems) nets.set(s.index, new UNet(s.w, d.wasm)); scope.postMessage({ type: "ready" }); return; }
    const net = nets.get(d.stem); if (!net) throw new Error(`stem ${d.stem} is not loaded in this worker`);
    const out = net.run(d.mag);
    scope.postMessage({ type: "done", id: d.id, out }, [out.buffer]);
  } catch (err) { scope.postMessage({ type: "error", id: (d as { id?: number }).id ?? -1, message: String((err as Error)?.message ?? err) }); }
};
