// Stems, from the Master: split a song (a file, or a tab recorded live) into vocals, drums, bass and
// other with Spleeter running in this browser, or bring in stems you already have. The original is kept
// as a muted reference track. Nothing is uploaded: the model file and the audio stay on this machine.
import type { PanelCtx } from "./panels.ts";
import type { App } from "../app.ts";
import { h, section, note, btn, toast, toggle } from "./dom.ts";
import { SpleeterLocal, partFromName, simdSupported, type StemResult } from "../audio/sep/separator.ts";
import { addStemTracks, TabRecorder } from "../io/stems.ts";

export const spleeter = new SpleeterLocal();
const rec = new TabRecorder();
let restoring: Promise<boolean> | null = null;
let job: { abort: AbortController; frac: number; text: string } | null = null;
let pending: { chs: Float32Array[]; rate: number; source: string } | null = null; // recorded or chosen, not split yet
let keepOriginal = true, highToOther = true;

function pickFiles(accept: string, multiple: boolean): Promise<File[]> {
  return new Promise(res => { const i = h("input", { type: "file", accept, multiple }); i.onchange = () => res([...(i.files ?? [])]); i.click(); });
}
async function decode(app: App, f: File) {
  if (f.size > 512 * 1024 * 1024) throw new Error("that file is larger than 512 MB");
  const ctx = app.ctx ?? new OfflineAudioContext(2, 1, 44100);
  const b = await ctx.decodeAudioData(await f.arrayBuffer()).catch(() => { throw new Error(`the browser cannot decode ${f.name}`); });
  return { chs: Array.from({ length: Math.min(2, b.numberOfChannels) }, (_, c) => b.getChannelData(c)), rate: b.sampleRate };
}

/** Split audio with the local model (when loaded), else keep it waiting for the model. */
async function split(ctx: PanelCtx, chs: Float32Array[], rate: number, source: string) {
  const { app } = ctx;
  const why = spleeter.unavailable();
  if (why) { pending = { chs, rate, source }; toast(`${source} is ready to split. ${why}`, 5200); ctx.rerender(); return; }
  if (job) { toast("A separation is already running"); return; }
  const abort = new AbortController(); job = { abort, frac: 0, text: "starting" }; ctx.rerender();
  const t0 = performance.now();
  try {
    const stems = await spleeter.separate(chs, rate, { signal: abort.signal, highToOther, onProgress: (f, t) => { if (job) { job.frac = f; job.text = t; } } });
    const secs = (performance.now() - t0) / 1000, dur = chs[0].length / rate;
    await addStemTracks(app, stems, { source, by: spleeter.name, original: keepOriginal ? stems.input ?? { chs: chs.length > 1 ? chs : [chs[0], chs[0]], rate } : null });
    pending = null;
    toast(`${source}: 4 stems in ${secs.toFixed(0)} s (${(dur / secs).toFixed(1)}× real time)${keepOriginal ? ", the original kept muted for A/B" : ""}. Press Play.`, 6000);
  } catch (e) {
    if ((e as Error).name === "AbortError") { pending = { chs, rate, source }; toast("Separation cancelled: nothing was added"); }
    else toast(`Separation failed: ${(e as Error).message}`, 6000);
  } finally { job = null; ctx.rerender(); }
}

export function stemsSection(ctx: PanelCtx): (Node | null)[] {
  const { app } = ctx, out: (Node | null)[] = [];
  out.push(section("Stems", "split a song into vocals, drums, bass, other"));
  if (!spleeter.loaded && !restoring) restoring = spleeter.restore().then(ok => { if (ok) ctx.rerender(); return ok; }).catch(() => false);

  // the separator and its model
  const simd = simdSupported();
  out.push(h("div", { class: "stems-model" },
    h("p", { class: "note" }, spleeter.loaded
      ? `Separator: Spleeter 4 stems (Deezer, MIT licence) running in this browser, from ${spleeter.modelName}.`
      : simd ? "Separator: Spleeter 4 stems runs in this browser once you load its model file (146 MB). Download 4stems.tar.gz from the Spleeter releases on GitHub (deezer/spleeter, v1.4.0) and choose it here: it is read and cached on this machine, and CloudSynth makes no request for it and sends no audio anywhere."
        : "This browser lacks WebAssembly SIMD, so the separator cannot run here. Import stems you already have instead."),
    h("div", { class: "btnrow" },
      simd ? btn(spleeter.loaded ? "Replace model" : "Load model file…", async () => {
        const files = await pickFiles(".gz,.tgz,.tar,.index,application/gzip,application/x-tar,*", true); if (!files.length) return;
        toast("Reading the model…", 2000);
        try {
          await spleeter.load(files); toast(`Model loaded: ${spleeter.modelName}`);
          void spleeter.cached.then(ok => toast(ok ? "Model cached in this browser: it will be ready next time" : "This browser would not keep the model (storage limit): it works now, and needs loading again next visit", 5000));
        } catch (e) { toast((e as Error).message, 6000); }
        ctx.rerender();
      }, "", "The Spleeter 4stems checkpoint (4stems.tar.gz), from your disk") : null,
      spleeter.loaded ? btn("Forget model", async () => { await spleeter.forget(); toast("Model removed from this browser"); ctx.rerender(); }) : null)));

  // sources: a file, or a tab recorded live
  const busy = !!job;
  out.push(h("div", { class: "btnrow" },
    btn("Split an audio file…", async () => {
      const [f] = await pickFiles("audio/*", false); if (!f) return;
      try { const d = await decode(app, f); await split(ctx, d.chs, d.rate, f.name); } catch (e) { toast((e as Error).message, 5000); }
    }, busy ? "off" : "", "Decoded here; nothing is uploaded"),
    rec.recording
      ? btn("Stop and split", async () => { const r = await rec.stop(); ctx.rerender(); if (r.chs[0].length < r.rate * 0.5) { toast("Nothing was recorded"); return; } await split(ctx, r.chs, r.rate, `${r.label} (recorded)`); }, "rec on", "Stops sharing and separates what was recorded")
      : btn("Record a tab", async () => {
        try {
          rec.onEnded = async () => { const r = await rec.stop(); ctx.rerender(); if (r.chs[0].length >= r.rate * 0.5) await split(ctx, r.chs, r.rate, `${r.label} (recorded)`); };
          await rec.start(app); toast("Recording the shared tab. Play the song there, then Stop and split.", 5000); ctx.rerender();
        } catch (e) { if ((e as Error).name !== "NotAllowedError") toast((e as Error).message, 6000); else toast("Sharing was cancelled"); }
      }, busy ? "off" : "", "Chrome or Edge: pick a tab and tick 'Share tab audio'. Recorded in memory, up to 15 minutes")));
  if (rec.recording) {
    const status = h("p", { class: "note stems-rec" }, "");
    ctx.ticks.push(() => { status.textContent = `● recording ${rec.label}: ${Math.floor(rec.seconds / 60)}:${String(Math.floor(rec.seconds % 60)).padStart(2, "0")} · peak ${rec.peak > 0 ? (20 * Math.log10(rec.peak)).toFixed(1) : "−∞"} dBFS`; rec.peak = 0; });
    out.push(status);
  }
  if (job) {
    const bar = h("progress", { max: 1, value: job.frac, class: "stems-progress" }), txt = h("span", {}, job.text);
    ctx.ticks.push(() => { if (job) { bar.value = job.frac; txt.textContent = job.text; } });
    out.push(h("div", { class: "row stems-job" }, bar, txt, btn("Cancel", () => job?.abort.abort())));
  }
  if (pending && !job) out.push(h("div", { class: "row" }, note(`${pending.source} (${(pending.chs[0].length / pending.rate).toFixed(0)} s) is waiting to be split.`),
    spleeter.loaded ? btn("Split it now", () => { const p = pending!; void split(ctx, p.chs, p.rate, p.source); }) : null,
    btn("Add it unsplit", async () => { const p = pending!; pending = null; await addStemTracks(app, [{ part: "original", chs: p.chs.length > 1 ? p.chs : [p.chs[0], p.chs[0]], rate: p.rate }], { source: p.source, by: "imported" }); toast("Added as one track"); ctx.rerender(); })));
  out.push(toggle("Keep the original as a muted reference track (A/B)", keepOriginal, v => { keepOriginal = v; }));
  out.push(toggle("Give the band above 11 kHz to Other (the model leaves it empty; on, the stems sum back to the mix)", highToOther, v => { highToOther = v; }, "adv"));

  // the honest fallback: stems made elsewhere
  out.push(h("div", { class: "btnrow" }, btn("Import stems you have…", async () => {
    const files = await pickFiles("audio/*", true); if (!files.length) return;
    try {
      const stems: StemResult[] = [];
      for (const f of files) { const d = await decode(app, f); stems.push({ part: partFromName(f.name), chs: d.chs.length > 1 ? d.chs : [d.chs[0], d.chs[0]], rate: d.rate }); }
      await addStemTracks(app, stems, { source: files.length === 1 ? files[0].name : "Imported stems", by: "imported" });
      toast(`${stems.length} stem${stems.length === 1 ? "" : "s"} added as tracks (named from the files)`);
    } catch (e) { toast((e as Error).message, 5000); }
    ctx.rerender();
  }, "", "Any number of files; vocals, drums, bass and other are recognised from their names")));
  const n = app.project.instruments.filter(i => i.stem).length;
  out.push(note(n ? `${n} stem track${n === 1 ? "" : "s"}: they start at bar 1, play at their own speed (no time-stretch) and go to the Imported bus.` : "Stems become tracks that start at bar 1 and play with the transport, at their own speed (no time-stretch), through the Imported bus."));
  return out;
}
