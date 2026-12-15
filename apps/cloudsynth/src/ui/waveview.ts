// The translucent waveform layer over the sky. In Compose it edits the selected instrument's sound:
// the oscillator cycle (freehand, control points, harmonics, smoothing, normalising, presets, imported
// wavetables), the sample (trim, loop, slices) and a live scope of the processed output beside the raw
// oscillator. In Laboratory the same layer shows real signal views: raw and processed signal, harmonic
// spectrum, the filter's actual frequency response, the envelopes and the modulation curves.
// It never covers the sky with an opaque panel: the atmosphere stays alive behind it.
import type { App } from "../app.ts";
import { h, toast, pickFile } from "./dom.ts";
import { importSample } from "../io/actions.ts";
import { morphWeights } from "../mod/matrix.ts";
import { WAVES, setSampleMode, type Project, type WaveWeights } from "../state/project.ts";
import { extractCycle, renderRegion } from "../audio/dsp/sampletools.ts";
import { encodeWav } from "../io/wav.ts";
import { download } from "../io/persistence.ts";
import { noteName } from "../music/theory.ts";
const noteLabel = (n: number) => noteName(n);
import {
  CYCLE, blendCycle, harmonics, additive, smoothCycle, normalizeCycle, pointsOf, cycleFromPoints, tableFrame,
  cycleFromWavetableFile, trigger, svfResponse, adsrCurve, lfoCurve, fmSidebands, delayTaps, energyDecay,
} from "../audio/dsp/views.ts";

type Tool = "draw" | "points" | "harmonics";
export type LabLayer = "raw" | "processed" | "spectrum" | "modulation" | "envelope" | "filter" | "fm" | "delay" | "reverb" | "grains";
export const labLayers = new Set<LabLayer>(["raw", "processed", "spectrum", "filter"]);

const PRESETS: [string, string][] = [["sine", "Sine"], ["triangle", "Triangle"], ["square", "Square"], ["saw", "Saw"], ["harmonic", "Soft table"], ["vocal", "Vocal table"], ["glass", "Glass table"]];
const ACCENT = "rgba(255,244,236,", LAV = "rgba(196,181,229,";

export class WaveView {
  app: App; root: HTMLDivElement; canvas: HTMLCanvasElement; title: HTMLDivElement; bar: HTMLDivElement; labBar: HTMLDivElement;
  tool: Tool = "draw"; showRaw = true;
  /** harmonics tool edits amplitudes, or phases */
  harmPhase = false;
  /** a held copy of the live scope */
  private frozen: Float32Array | null = null;
  private edCache: { ir: AudioBuffer; ed: number[] } | null = null;
  private work: number[] | null = null; private dragging = false; private lastIdx = -1; private lastCommit = 0; private dragPoint = -1; private dragSample: "start" | "end" | "loopStart" | "loopEnd" | null = null;
  private td = new Float32Array(2048); private tdRaw = new Float32Array(2048); private fd = new Float32Array(1024);
  private sig = "";

  constructor(app: App) {
    this.app = app;
    this.canvas = h("canvas", { class: "wv-canvas", "aria-label": "Waveform of the selected instrument: draw to change its sound" });
    this.title = h("div", { class: "wv-title" });
    this.bar = h("div", { class: "wv-bar", role: "toolbar", "aria-label": "Waveform editor" });
    this.labBar = h("div", { class: "wv-bar wv-lab", role: "toolbar", "aria-label": "Laboratory overlays" });
    this.root = h("div", { id: "waveview", class: "waveview" }, this.title, this.canvas, this.bar, this.labBar);
    this.bind();
    app.on(w => { if (w === "mode" || w === "select-instrument" || w === "overlay" || w === "project" || w === "edit") this.refreshBar(); });
    const loop = () => { requestAnimationFrame(loop); this.frame(); };
    requestAnimationFrame(loop);
    this.refreshBar();
  }

  get P() { return this.app.project; }
  /** a stem has no oscillator: its views are the recording and the scope */
  get ov() { const o = this.P.view.overlay, ins = this.app.ins(); return ins?.stem && o.view === "osc" ? { ...o, view: "sample" as const } : o; }
  /** the editor is the workspace's large panel while an instrument is focused (every mode but Cinema) */
  visible() { const P = this.P, f = P.view.focus; return this.app.mode !== "cinema" && !document.body.classList.contains("clean") && P.view.overlay.show && !this.app.workspace?.rollShown && f !== "master" && f !== "ambience" && !!this.app.ins(); }
  /** editing happens in Compose; elsewhere the large panel is analysis and the sky keeps the pointer */
  private editing() { return this.app.mode === "compose"; }

  // ---------- current oscillator cycle (what the engine plays) ----------
  /** The cycle the engine is playing now for the selected synth: the blend of its waves at this hour. */
  currentCycle(): number[] {
    const ins = this.app.ins(); if (!ins) return new Array(CYCLE).fill(0);
    const s = ins.synth, sky = this.P.skies.find(k => k.id === ins.skyId)!;
    const w = this.app.liveParams && ins.id === this.app.instrument ? this.app.liveParams.weights : s.morph.follow ? morphWeights(s.morph.anchors, sky.timeOfDay + s.morph.shift) : s.morph.manual;
    return blendCycle(w, s.pulseWidth, s.wavetable.table, s.wavetable.custom, s.wavetable.position);
  }
  private isCustom() { const s = this.app.ins()?.synth; return !!s && s.wavetable.table === "custom" && s.wavetable.custom.length === CYCLE && !s.morph.follow && s.morph.manual[5] >= 0.999 && s.morph.manual.slice(0, 5).every(v => v < 1e-3); }

  /** Write a cycle into the instrument: it becomes a custom band-limited wavetable the engine crossfades to. */
  commit(cycle: number[], label = "Draw waveform", force = false) {
    const id = this.app.instrument, now = performance.now();
    if (!force && now - this.lastCommit < 45) return; this.lastCommit = now;
    const clean = cycle.map(v => (Number.isFinite(v) ? Math.max(-1.5, Math.min(1.5, v)) : 0));
    this.app.store.update(label, p => {
      const s = p.instruments.find(i => i.id === id)?.synth; if (!s) return;
      s.wavetable.table = "custom"; s.wavetable.custom = clean;
      s.morph.follow = false; s.morph.manual = [0, 0, 0, 0, 0, 1] as WaveWeights;
    });
  }

  // ---------- interaction ----------
  private geo() {
    const r = this.canvas.getBoundingClientRect();
    const harm = this.editing() && this.tool === "harmonics" && this.ov.view === "osc";
    return { r, w: r.width, h: r.height, pad: 18, periods: 2, harm };
  }
  private bind() {
    const cv = this.canvas;
    cv.addEventListener("pointerdown", e => {
      if (!this.editing()) return;
      e.stopPropagation();
      const ins = this.app.ins(); if (!ins) return;
      cv.setPointerCapture(e.pointerId); this.dragging = true; this.lastIdx = -1;
      if (this.ov.view === "sample") { this.sampleDown(e); return; }
      if (this.ov.view !== "osc" || ins.kind === "granular") return;
      this.work = this.isCustom() ? ins.synth.wavetable.custom.slice() : this.currentCycle();
      if (!this.isCustom()) toast(`${ins.name} now plays your drawn wave (the time-of-day morph is off for it)`);
      if (this.tool === "points") { const g = this.geo(), pts = pointsOf(this.work), x = e.clientX - g.r.left, per = (g.w - g.pad * 2) / g.periods; let best = -1, bd = 1e9; pts.forEach((v, i) => { for (let k = 0; k < g.periods; k++) { const px = g.pad + k * per + (i / pts.length) * per, py = this.yOf(v, g); const d = Math.hypot(px - x, py - (e.clientY - g.r.top)); if (d < bd) { bd = d; best = i; } } }); this.dragPoint = bd < 28 ? best : -1; }
      this.move(e);
    });
    cv.addEventListener("pointermove", e => { if (this.dragging) this.move(e); });
    const up = () => {
      if (!this.dragging) return; this.dragging = false; this.dragSample = null;
      if (this.work) { this.commit(this.work, this.tool === "harmonics" ? (this.harmPhase ? "Harmonic phase" : "Harmonics") : this.tool === "points" ? "Move point" : "Draw waveform", true); this.work = null; }
      this.dragPoint = -1;
    };
    cv.addEventListener("pointerup", up); cv.addEventListener("pointercancel", up);
  }
  private yOf(v: number, g: { h: number; pad: number }) { return g.pad + (0.5 - v * 0.42) * (g.h - g.pad * 2); }
  private vOf(y: number, g: { h: number; pad: number }) { return Math.max(-1.2, Math.min(1.2, (0.5 - (y - g.pad) / (g.h - g.pad * 2)) / 0.42)); }
  private move(e: PointerEvent) {
    const g = this.geo(), x = e.clientX - g.r.left, y = e.clientY - g.r.top;
    if (this.ov.view === "sample") { this.sampleMove(x, g.w); return; }
    if (!this.work) return;
    if (this.tool === "draw") {
      const per = (g.w - g.pad * 2) / g.periods, ph = ((x - g.pad) / per) % 1, i = Math.max(0, Math.min(CYCLE - 1, Math.floor((ph < 0 ? ph + 1 : ph) * CYCLE))), v = this.vOf(y, g);
      const a = this.lastIdx < 0 || Math.abs(this.lastIdx - i) > CYCLE / 2 ? i : this.lastIdx;
      const lo = Math.min(a, i), hi = Math.max(a, i), va = this.lastIdx < 0 ? v : this.work[a];
      for (let k = lo; k <= hi; k++) this.work[k] = hi === lo ? v : va + (v - va) * ((k - a) / (i - a || 1));
      this.lastIdx = i;
    } else if (this.tool === "points" && this.dragPoint >= 0) {
      const pts = pointsOf(this.work); pts[this.dragPoint] = this.vOf(y, g); this.work = cycleFromPoints(pts);
    } else if (this.tool === "harmonics") {
      const H = 32, bw = (g.w - g.pad * 2) / H, k = Math.max(0, Math.min(H - 1, Math.floor((x - g.pad) / bw)));
      const { amp, ph } = harmonics(this.work, H), u = Math.max(0, Math.min(1, (g.h - g.pad - y) / (g.h - g.pad * 2)));
      if (this.harmPhase) ph[k] = (u * 2 - 1) * Math.PI; else amp[k] = u;
      this.work = additive(amp, ph);
    }
    this.commit(this.work, this.tool === "harmonics" ? (this.harmPhase ? "Harmonic phase" : "Harmonics") : this.tool === "points" ? "Move point" : "Draw waveform");
  }
  // sample trim handles
  private sampleDown(e: PointerEvent) {
    const s = this.app.ins()?.synth.sample; if (!s?.assetId) return;
    const g = this.geo(), u = (e.clientX - g.r.left) / g.w;
    const cands: ["start" | "end" | "loopStart" | "loopEnd", number][] = [["start", s.start], ["end", s.end]];
    if (s.mode === "loop") cands.push(["loopStart", Math.max(s.start, s.loopStart)], ["loopEnd", Math.min(s.end, s.loopEnd)]);
    this.dragSample = cands.reduce((a, c) => (Math.abs(u - c[1]) < Math.abs(u - a[1]) ? c : a))[0]; this.sampleMove(e.clientX - g.r.left, g.w);
  }
  private sampleMove(x: number, w: number) {
    const which = this.dragSample; if (!which) return; const u = Math.max(0, Math.min(1, x / w)), id = this.app.instrument;
    this.app.store.update(which.startsWith("loop") ? "Loop points" : "Trim sample", p => {
      const s = p.instruments.find(i => i.id === id)!.synth.sample;
      if (which === "start") s.start = Math.min(u, s.end - 0.01); else if (which === "end") s.end = Math.max(u, s.start + 0.01);
      else if (which === "loopStart") s.loopStart = Math.max(s.start, Math.min(u, s.loopEnd - 0.005)); else s.loopEnd = Math.min(s.end, Math.max(u, s.loopStart + 0.005));
    });
  }
  /** One band-limited cycle from the sample becomes this instrument's oscillator (the sample stays). */
  extractCycle() {
    const ins = this.app.ins(), s = ins?.synth.sample, smp = s?.assetId ? this.app.samples.get(s.assetId) : null;
    if (!ins || !s || !smp) { toast("Start the sound so the sample is loaded, then try again"); return; }
    const len = smp.chs[0].length, r = extractCycle(smp.chs[0], smp.rate, s.start * len, s.end * len);
    if (!r) { toast("No steady pitch found in that region: trim it to a sustained, pitched part"); return; }
    this.commit(r.cycle, "Extract cycle", true);
    this.app.store.update("Sample view", p => { p.view.overlay.view = "osc"; }, false); this.refreshBar();
    toast(`Extracted one cycle at about ${Math.round(r.hz)} Hz (periodicity ${(r.confidence * 100).toFixed(0)}%), rebuilt from 48 harmonics`);
  }
  /** The edited region as a WAV (the stored original is unchanged). */
  exportSample() {
    const ins = this.app.ins(), s = ins?.synth.sample, smp = s?.assetId ? this.app.samples.get(s.assetId) : null;
    if (!ins || !s || !smp) { toast("Start the sound so the sample is loaded, then try again"); return; }
    const chs = renderRegion(smp.chs, smp.rate, { start: s.start, end: s.end, reverse: s.reverse, fadeIn: s.fadeIn, fadeOut: s.fadeOut, gainDb: s.gain });
    const name = (this.P.samples.find(a => a.id === s.assetId)?.name ?? "sample").replace(/\.[a-z0-9]+$/i, "");
    download(`${name} (edited).wav`, encodeWav(chs, smp.rate, 24) as BlobPart, "audio/wav");
    toast(`Exported ${(chs[0].length / smp.rate).toFixed(2)} s at ${smp.rate} Hz`);
  }

  // ---------- actions ----------
  private act(fn: (c: number[]) => number[], label: string) { const ins = this.app.ins(); if (!ins || ins.kind === "granular") return; this.commit(fn(this.isCustom() ? ins.synth.wavetable.custom.slice() : this.currentCycle()), label, true); }
  preset(id: string) {
    const ins = this.app.ins(); if (!ins) return;
    const n = CYCLE, basic: Record<string, (t: number) => number> = { sine: t => Math.sin(2 * Math.PI * t), triangle: t => (t < 0.5 ? 4 * t - 1 : 3 - 4 * t), square: t => (t < 0.5 ? 1 : -1), saw: t => 2 * t - 1 };
    const c = basic[id] ? Array.from({ length: n }, (_, i) => basic[id](i / n)) : normalizeCycle(tableFrame(id, [], ins.synth.wavetable.position));
    this.commit(id === "square" || id === "saw" ? smoothCycle(c, 1) : c, `Wave: ${id}`, true);
  }
  async importTable() {
    const f = await pickFile("audio/wav,audio/x-wav,.wav"); if (!f) return;
    try {
      const ctx = this.app.ctx ?? new OfflineAudioContext(1, 1, 48000);
      const buf = await ctx.decodeAudioData(await f.arrayBuffer());
      this.commit(cycleFromWavetableFile(buf.getChannelData(0)), "Import wavetable", true);
      toast(`${f.name}: first frame imported as a band-limited wavetable`);
    } catch { toast("That file could not be read as a wavetable (use a WAV)"); }
  }
  async uploadSample() {
    const ins = this.app.ins(); if (!ins) return;
    const f = await pickFile("audio/*"); if (!f) return;
    try { const r = await importSample(this.app, f, ins.id, ins.kind === "granular" ? "granular" : "synth"); this.app.syncSamples(); this.app.store.update("Sample view", p => { p.view.overlay.view = "sample"; }, false); this.refreshBar(); toast(r); }
    catch (e) { toast(`Could not use that sample: ${(e as Error).message}`); }
  }

  refreshBar() {
    const ins = this.app.ins(), ov = this.ov, compose = this.editing();
    this.root.classList.toggle("on", this.visible());
    this.canvas.style.pointerEvents = compose ? "" : "none";   // analysis views let the sky take the pointer
    const sig = `${this.app.mode}|${this.P.view.focus}|${ins?.id}|${ov.view}|${this.tool}|${ins?.kind}|${JSON.stringify(ins?.synth.sample)}|${[...labLayers].join()}|${this.showRaw}|${this.harmPhase}|${!!this.frozen}`;
    if (sig === this.sig) return; this.sig = sig;
    const b = (label: string, on: () => void, pressed?: boolean, title?: string, data?: string) => h("button", { type: "button", class: "wv-btn", "aria-pressed": pressed === undefined ? undefined : String(pressed), title, "data-wv": data ?? label.toLowerCase(), onclick: () => { on(); this.sig = ""; this.refreshBar(); } }, label);
    const setView = (v: Project["view"]["overlay"]["view"]) => this.app.store.update("Waveform view", p => { p.view.overlay.view = v; }, false);
    const range = (label: string, val: number, min: number, max: number, on: (v: number) => void, step = 0.01, title?: string) => h("label", { class: "wv-range", title }, label, h("input", { type: "range", min, max, step, value: val, "aria-label": label.replace(/ [−+×\d.].*$/, ""), onchange: (e: Event) => on(+(e.target as HTMLInputElement).value) }));
    this.bar.replaceChildren(); this.labBar.replaceChildren();
    if (!ins) return;
    if (compose && ins.stem) {
      const smp = ins.synth.sample, id = ins.id;
      const upd = (label: string, fn: (s: Project["instruments"][number]["synth"]["sample"]) => void) => this.app.store.update(label, p => fn(p.instruments.find(i => i.id === id)!.synth.sample));
      this.bar.append(h("div", { class: "wv-group" },
          b("Stem", () => setView("sample"), ov.view === "sample", "The recording: trim, fades, gain, reverse", "view-sample"),
          b("Scope", () => setView("out"), ov.view === "out", "Live output of this stem", "view-out")),
        h("span", { class: "wv-note" }, `${ins.stem.part === "original" ? "Original mix" : ins.stem.part} from ${ins.stem.source} · ${ins.stem.by} · plays from bar 1 at its own speed (no time-stretch)`));
      if (ov.view === "sample" && smp.assetId) this.bar.append(
        h("div", { class: "wv-group" }, b("Export WAV", () => this.exportSample(), undefined, "This stem (with its trim, fades, gain) as a WAV", "export-sample"), b("Reverse", () => upd("Reverse stem", x => { x.reverse = !x.reverse; }), smp.reverse, undefined, "reverse")),
        h("div", { class: "wv-group" },
          range(`Gain ${smp.gain > 0 ? "+" : ""}${smp.gain.toFixed(0)} dB`, smp.gain, -24, 12, v => upd("Stem gain", x => { x.gain = Math.round(v); }), 1),
          range(`Fade in ${Math.round(smp.fadeIn * 1000)} ms`, Math.sqrt(smp.fadeIn), 0, 2.2, v => upd("Stem fade in", x => { x.fadeIn = +(v * v).toFixed(3); }), 0.01),
          range(`Fade out ${Math.round(smp.fadeOut * 1000)} ms`, Math.sqrt(smp.fadeOut), 0, 2.2, v => upd("Stem fade out", x => { x.fadeOut = +(v * v).toFixed(3); }), 0.01)),
        h("div", { class: "wv-group" }, b("Undo", () => this.app.store.undo(), undefined, "Every edit is undoable; the recording never changes"), b("Redo", () => this.app.store.redo())));
      if (ov.view === "out") this.bar.append(h("div", { class: "wv-group" }, b("Freeze", () => { this.frozen = this.frozen ? null : this.td.slice(); }, !!this.frozen, "Hold the trace", "scope-freeze")));
      this.bar.append(h("div", { class: "wv-group wv-view" }, b("Hide", () => { this.app.store.update("Collapse workspace", p => { p.view.overlay.show = false; }, false); this.app.emit("overlay"); }, undefined, "Collapse the workspace", "hide")));
    } else if (compose) {
      const synth = ins.kind !== "granular";
      this.bar.append(h("div", { class: "wv-group" },
        synth ? b("Wave", () => setView("osc"), ov.view === "osc", "The oscillator cycle", "view-osc") : null,
        b("Sample", () => setView("sample"), ov.view === "sample", "The sample: trim, loop, slices", "view-sample"),
        b("Scope", () => setView("out"), ov.view === "out", "Live output after the filter and effects, with the raw oscillator", "view-out")));
      if (ov.view === "osc" && synth) {
        this.bar.append(h("div", { class: "wv-group" },
          b("Draw", () => { this.tool = "draw"; }, this.tool === "draw", "Freehand drawing", "tool-draw"), b("Points", () => { this.tool = "points"; }, this.tool === "points", "Drag control points", "tool-points"), b("Harmonics", () => { this.tool = "harmonics"; }, this.tool === "harmonics", "Set each harmonic's level", "tool-harmonics"),
          this.tool === "harmonics" ? b(this.harmPhase ? "Editing phase" : "Editing level", () => { this.harmPhase = !this.harmPhase; }, this.harmPhase, "Switch between each harmonic's level and its phase (−π…π)", "harm-phase") : null),
          h("div", { class: "wv-group" },
            b("Smooth", () => this.act(c => smoothCycle(c, 2), "Smooth wave")), b("Normalize", () => this.act(normalizeCycle, "Normalize wave")),
            h("select", { class: "wv-sel", "aria-label": "Wave presets", onchange: (e: Event) => { const v = (e.target as HTMLSelectElement).value; if (v) this.preset(v); (e.target as HTMLSelectElement).value = ""; } }, h("option", { value: "" }, "Presets…"), ...PRESETS.map(([v, l]) => h("option", { value: v }, l))),
            b("Import", () => void this.importTable(), undefined, "Import a wavetable WAV (first frame)", "import"),
            b("Undo", () => this.app.store.undo(), undefined, "Undo (Ctrl+Z)"), b("Redo", () => this.app.store.redo(), undefined, "Redo (Ctrl+Shift+Z)")));
      }
      if (ov.view === "sample") {
        const smp = ins.synth.sample, id = ins.id, has = synth && !!smp.assetId;
        const S = (p: Project) => p.instruments.find(i => i.id === id)!.synth.sample;
        const upd = (label: string, fn: (s: Project["instruments"][number]["synth"]["sample"]) => void) => this.app.store.update(label, p => fn(S(p)));
        this.bar.append(h("div", { class: "wv-group" }, b("Upload sample", () => void this.uploadSample(), undefined, "Use an audio file as this instrument's sound", "upload"),
          has ? b("Export WAV", () => this.exportSample(), undefined, "The edited region (trim, reverse, fades, gain) as a WAV; the original stays untouched", "export-sample") : null,
          has ? b("Extract cycle", () => this.extractCycle(), undefined, "Take one band-limited cycle from the sample as this instrument's oscillator", "extract") : null));
        if (has || ins.kind === "granular") this.bar.append(h("div", { class: "wv-group", role: "radiogroup", "aria-label": "Sample mode" },
          ...(["oneshot", "pitched", "loop", "sliced"] as const).map(m => b({ oneshot: "One-shot", pitched: "Pitched", loop: "Loop", sliced: "Sliced" }[m], () => { if (ins.kind === "granular") this.app.store.update("Sample mode", p => { const i = p.instruments.find(x => x.id === id)!; i.kind = "synth"; i.synth.sample.assetId = i.synth.sample.assetId ?? i.granular.assetId; setSampleMode(i.synth.sample, m); }); else upd("Sample mode", s => setSampleMode(s, m)); }, synth && smp.mode === m, undefined, `mode-${m}`)),
          b("Granular", () => this.app.store.update("Sample mode: granular", p => { const i = p.instruments.find(x => x.id === id)!; if (i.synth.sample.assetId) i.granular.assetId = i.synth.sample.assetId; i.kind = "granular"; }), ins.kind === "granular", "Play the same sample as a grain cloud", "mode-granular")));
        if (has) {
          this.bar.append(h("div", { class: "wv-group" },
            smp.mode === "sliced" ? h("select", { class: "wv-sel", "aria-label": "Slices", onchange: (e: Event) => { const n = +(e.target as HTMLSelectElement).value; upd("Sample slices", s => { s.slices = n; }); } }, ...[4, 8, 12, 16, 24, 32].map(n => h("option", { value: n, selected: n === smp.slices }, `${n} slices from ${noteLabel(smp.root)}`))) : null,
            b("Reverse", () => upd("Reverse sample", s => { s.reverse = !s.reverse; }), smp.reverse, undefined, "reverse"),
            h("select", { class: "wv-sel", "aria-label": "Root note", title: "The key that plays the sample at its own pitch (and the first slice)", onchange: (e: Event) => upd("Sample root", s => { s.root = +(e.target as HTMLSelectElement).value; }) }, ...Array.from({ length: 61 }, (_, k) => 36 + k).map(n => h("option", { value: n, selected: n === smp.root }, `root ${noteLabel(n)}`))),
            h("select", { class: "wv-sel", "aria-label": "Voices", title: "Most notes held at once", onchange: (e: Event) => upd("Sample voices", s => { s.poly = +(e.target as HTMLSelectElement).value; }) }, ...[1, 2, 4, 8, 16].map(n => h("option", { value: n, selected: n === smp.poly }, `${n} voice${n > 1 ? "s" : ""}`)))),
            h("div", { class: "wv-group" },
              range(`Transpose ${smp.transpose > 0 ? "+" : ""}${smp.transpose}`, smp.transpose, -24, 24, v => upd("Sample transpose", s => { s.transpose = Math.round(v); }), 1),
              range(`Rate ×${smp.rate.toFixed(2)}`, Math.log2(smp.rate), -2, 2, v => upd("Sample rate", s => { s.rate = +Math.pow(2, v).toFixed(3); }), 0.01, "Rate changes pitch and length together (there is no time-stretch)"),
              range(`Gain ${smp.gain > 0 ? "+" : ""}${smp.gain.toFixed(0)} dB`, smp.gain, -24, 12, v => upd("Sample gain", s => { s.gain = Math.round(v); }), 1),
              range(`Fade in ${Math.round(smp.fadeIn * 1000)} ms`, Math.sqrt(smp.fadeIn), 0, 1.4, v => upd("Sample fade in", s => { s.fadeIn = +(v * v).toFixed(3); }), 0.01),
              range(`Fade out ${Math.round(smp.fadeOut * 1000)} ms`, Math.sqrt(smp.fadeOut), 0, 1.4, v => upd("Sample fade out", s => { s.fadeOut = +(v * v).toFixed(3); }), 0.01),
              range("Mix", smp.mix, 0, 1, v => upd("Sample mix", s => { s.mix = v; }))),
            h("div", { class: "wv-group" }, b("Undo", () => this.app.store.undo(), undefined, "Every sample edit is undoable; the original file never changes"), b("Redo", () => this.app.store.redo())));
        }
      }
      if (ov.view === "out") this.bar.append(h("div", { class: "wv-group" }, b("Raw", () => { this.showRaw = !this.showRaw; }, this.showRaw, "Show the raw oscillator beside the processed output", "raw"),
        b("Freeze", () => { this.frozen = this.frozen ? null : this.td.slice(); }, !!this.frozen, "Hold the processed trace", "scope-freeze")));
      this.bar.append(h("div", { class: "wv-group wv-view" },
        range("Weather", ins.envInfluence, 0, 1, v => this.app.store.update("Weather influence", p => { p.instruments.find(i => i.id === ins.id)!.envInfluence = v; })),
        b("Hide", () => { this.app.store.update("Collapse workspace", p => { p.view.overlay.show = false; }, false); this.app.emit("overlay"); }, undefined, "Collapse the workspace (expand it again from its header)", "hide")));
    } else {
      const L: [LabLayer, string][] = [["raw", "Raw"], ["processed", "Processed"], ["spectrum", "Spectrum"], ["filter", "Filter response"], ["envelope", "Envelopes"], ["modulation", "Modulation"],
        ...(ins.kind === "granular" ? [["grains", "Grain positions"]] as [LabLayer, string][] : [["fm", "FM sidebands"]] as [LabLayer, string][]), ["delay", "Delay taps"], ["reverb", "Reverb decay"]];
      if (ins.stem) L.splice(0, L.length, ["processed", "Processed"], ["spectrum", "Spectrum"]);
      this.labBar.append(h("div", { class: "wv-group" }, ...L.map(([k, l]) => b(l, () => { if (labLayers.has(k)) labLayers.delete(k); else labLayers.add(k); }, labLayers.has(k), undefined, `lab-${k}`))),
        h("div", { class: "wv-group wv-view" },
          b("Hide", () => { this.app.store.update("Collapse workspace", p => { p.view.overlay.show = false; }, false); this.app.emit("overlay"); }, undefined, undefined, "hide")));
    }
  }

  // ---------- drawing ----------
  private frame() {
    const vis = this.visible(); this.root.classList.toggle("on", vis); if (!vis) return;
    this.refreshBar();
    const cv = this.canvas, r = cv.getBoundingClientRect(); if (!r.width) return;
    const dpr = Math.min(2, devicePixelRatio || 1);
    if (cv.width !== Math.round(r.width * dpr) || cv.height !== Math.round(r.height * dpr)) { cv.width = Math.round(r.width * dpr); cv.height = Math.round(r.height * dpr); }
    const x = cv.getContext("2d")!; x.setTransform(dpr, 0, 0, dpr, 0, 0); x.clearRect(0, 0, r.width, r.height);
    const ins = this.app.ins()!;
    const g = { w: r.width, h: r.height, pad: 18 };
    // restrained guide lines
    x.strokeStyle = "rgba(255,255,255,.10)"; x.lineWidth = 1;
    for (let k = 0; k <= 4; k++) { const y = g.pad + (k / 4) * (g.h - g.pad * 2); x.beginPath(); x.moveTo(g.pad, y); x.lineTo(g.w - g.pad, y); x.stroke(); }
    if (!this.editing()) { this.title.textContent = `${ins.name} / laboratory`; this.drawLab(x, g); return; }
    const v = ins.kind === "granular" && this.ov.view === "osc" ? "sample" : this.ov.view;
    this.title.textContent = `${ins.name} / ${v === "osc" ? (this.tool === "harmonics" ? "harmonics" : "waveform") : v === "sample" ? "sample" : "live scope"}`;
    if (v === "osc") this.drawOsc(x, g);
    else if (v === "sample") this.drawSample(x, g);
    else this.drawScope(x, g, true);
  }

  private wave(x: CanvasRenderingContext2D, pts: ArrayLike<number>, g: { w: number; h: number; pad: number }, periods: number, color: string, width: number, glow = true) {
    const n = pts.length, per = (g.w - g.pad * 2) / periods;
    const path = () => { x.beginPath(); for (let k = 0; k < periods; k++) for (let i = 0; i <= n; i++) { const px = g.pad + k * per + (i / n) * per, py = this.yOf(pts[i % n], g); if (!k && !i) x.moveTo(px, py); else x.lineTo(px, py); } };
    x.lineJoin = "round"; x.lineCap = "round";
    if (glow) { path(); x.strokeStyle = `${color}0.18)`; x.lineWidth = width * 5; x.stroke(); }
    path(); x.strokeStyle = `${color}0.95)`; x.lineWidth = width; x.stroke();
  }

  private drawOsc(x: CanvasRenderingContext2D, g: { w: number; h: number; pad: number }) {
    const cyc = this.work ?? (this.isCustom() ? this.app.ins()!.synth.wavetable.custom : this.currentCycle());
    if (this.tool === "harmonics") {
      const { amp } = harmonics(cyc, 32), H = 32, bw = (g.w - g.pad * 2) / H, mx = Math.max(1e-6, ...amp);
      for (let k = 0; k < H; k++) { const a = amp[k] / mx, hgt = a * (g.h - g.pad * 2); x.fillStyle = `${LAV}${0.25 + 0.5 * a})`; x.fillRect(g.pad + k * bw + 2, g.h - g.pad - hgt, bw - 4, hgt); }
      if (this.harmPhase) { const { ph } = harmonics(cyc, 32); for (let k = 0; k < H; k++) { const py = g.h - g.pad - ((ph[k] / Math.PI + 1) / 2) * (g.h - g.pad * 2); x.beginPath(); x.arc(g.pad + k * bw + bw / 2, py, 3.5, 0, Math.PI * 2); x.fillStyle = `${ACCENT}0.95)`; x.fill(); } }
      x.fillStyle = "rgba(255,255,255,.45)"; x.font = "10px system-ui"; for (const k of [0, 1, 3, 7, 15, 31]) x.fillText(String(k + 1), g.pad + k * bw + 3, g.h - 4);
      this.wave(x, cyc, g, 2, ACCENT, 1.2, false);
      return;
    }
    this.wave(x, cyc, g, 2, ACCENT, 2.6);
    if (this.tool === "points") {
      const pts = pointsOf(cyc), per = (g.w - g.pad * 2) / 2;
      for (let k = 0; k < 2; k++) pts.forEach((v, i) => { const px = g.pad + k * per + (i / pts.length) * per, py = this.yOf(v, g); x.beginPath(); x.arc(px, py, i === this.dragPoint ? 7 : 5.5, 0, Math.PI * 2); x.fillStyle = "rgba(235,230,250,.95)"; x.fill(); x.strokeStyle = `${LAV}0.9)`; x.lineWidth = 1.5; x.stroke(); });
    }
    if (!this.isCustom() && !this.work) { x.fillStyle = "rgba(255,255,255,.55)"; x.font = "11px system-ui"; x.fillText(`now: ${describeWeights(this.app.liveParams?.weights ?? this.app.ins()!.synth.morph.manual)} · draw to make it your own`, g.pad, g.h - 6); }
  }

  private drawSample(x: CanvasRenderingContext2D, g: { w: number; h: number; pad: number }) {
    const ins = this.app.ins()!, id = ins.kind === "granular" ? ins.granular.assetId : ins.synth.sample.assetId, smp = id ? this.app.samples.get(id) : null;
    if (!smp) { x.fillStyle = "rgba(255,255,255,.6)"; x.font = "13px system-ui"; x.fillText(id ? "Start the sound to load this sample" : "No sample yet: Upload sample to use any audio file as this sound", g.pad, g.h / 2); return; }
    const d = smp.chs[0], n = d.length, W = g.w - g.pad * 2, mid = g.h / 2, amp = (g.h - g.pad * 2) * 0.45;
    x.fillStyle = `${ACCENT}0.75)`;
    for (let px = 0; px < W; px++) { const a = Math.floor((px / W) * n), b = Math.floor(((px + 1) / W) * n); let lo = 0, hi = 0; for (let i = a; i < b; i += Math.max(1, ((b - a) / 64) | 0)) { const v = d[i]; if (v < lo) lo = v; if (v > hi) hi = v; } x.fillRect(g.pad + px, mid - hi * amp, 1, Math.max(1, (hi - lo) * amp)); }
    if (ins.kind === "granular") return;
    const s = ins.synth.sample, sx = g.pad + s.start * W, ex = g.pad + s.end * W;
    x.fillStyle = "rgba(10,12,30,.35)"; x.fillRect(g.pad, g.pad, sx - g.pad, g.h - g.pad * 2); x.fillRect(ex, g.pad, g.pad + W - ex, g.h - g.pad * 2);
    x.fillStyle = `${LAV}0.95)`; x.fillRect(sx - 1, g.pad, 2, g.h - g.pad * 2); x.fillRect(ex - 1, g.pad, 2, g.h - g.pad * 2);
    if (s.mode === "sliced" && s.slices > 1) { x.strokeStyle = `${LAV}0.5)`; x.setLineDash([3, 4]); for (let k = 1; k < s.slices; k++) { const px = sx + ((ex - sx) * k) / s.slices; x.beginPath(); x.moveTo(px, g.pad); x.lineTo(px, g.h - g.pad); x.stroke(); } x.setLineDash([]); }
    if (s.mode === "loop") { const la = g.pad + Math.max(s.start, s.loopStart) * W, lb = g.pad + Math.min(s.end, s.loopEnd) * W; x.fillStyle = "rgba(255,224,170,.10)"; x.fillRect(la, g.pad, lb - la, g.h - g.pad * 2); x.fillStyle = "rgba(255,224,170,.9)"; x.fillRect(la - 1, g.pad, 2, 10); x.fillRect(lb - 1, g.pad, 2, 10); x.fillRect(la - 1, g.h - g.pad - 10, 2, 10); x.fillRect(lb - 1, g.h - g.pad - 10, 2, 10); }
    // fades, drawn as ramps over the region (in the direction of play)
    const secW = W / (smp.chs[0].length / smp.rate), fi = Math.min(ex - sx, s.fadeIn * secW), fo = Math.min(ex - sx, s.fadeOut * secW);
    x.strokeStyle = "rgba(255,255,255,.5)"; x.lineWidth = 1; x.beginPath();
    if (fi > 1) { const a0 = s.reverse ? ex : sx; x.moveTo(a0, g.h - g.pad); x.lineTo(s.reverse ? ex - fi : sx + fi, g.pad); }
    if (fo > 1 && s.mode !== "loop") { const b0 = s.reverse ? sx : ex; x.moveTo(b0, g.h - g.pad); x.lineTo(s.reverse ? sx + fo : ex - fo, g.pad); }
    x.stroke();
    const modeLabel = { pitched: "pitched", oneshot: "one-shot", loop: "loop (drag the gold marks)", sliced: `${s.slices} slices from ${noteLabel(s.root)}` }[s.mode];
    x.fillStyle = "rgba(255,255,255,.55)"; x.font = "11px system-ui"; x.fillText(`${modeLabel}${s.reverse ? " · reversed" : ""} · ${(smp.chs[0].length / smp.rate).toFixed(2)} s, ${smp.rate} Hz · drag the edges to trim · edits never change the file`, g.pad, g.h - 4);
  }

  /** Live signals from the channel's analysers: processed output (bright) and the raw oscillator (lavender). */
  private drawScope(x: CanvasRenderingContext2D, g: { w: number; h: number; pad: number }, label: boolean) {
    const taps = this.app.graph?.taps(this.app.instrument);
    if (!taps) { x.fillStyle = "rgba(255,255,255,.6)"; x.font = "13px system-ui"; x.fillText("Start the sound and play a note to see the live signal", g.pad, g.h / 2); return; }
    const draw = (a: AnalyserNode, buf: Float32Array<ArrayBuffer>, color: string, wdt: number) => {
      if (buf === this.td && this.frozen && this.app.mode !== "lab") buf.set(this.frozen); else a.getFloatTimeDomainData(buf); const t0 = trigger(buf), span = 1024;
      let pk = 1e-4; for (let i = t0; i < t0 + span && i < buf.length; i++) pk = Math.max(pk, Math.abs(buf[i]));
      const k = Math.min(30, 0.9 / pk), seg = buf.subarray(t0, t0 + span);
      x.beginPath(); for (let i = 0; i < seg.length; i++) { const px = g.pad + (i / span) * (g.w - g.pad * 2), py = this.yOf(seg[i] * k, g); if (i) x.lineTo(px, py); else x.moveTo(px, py); }
      x.strokeStyle = color; x.lineWidth = wdt; x.stroke();
      return pk;
    };
    const lab = this.app.mode === "lab";
    let pr = 0, pp = 0;
    if (taps.raw && (lab ? labLayers.has("raw") : this.showRaw)) pr = draw(taps.raw, this.tdRaw, `${LAV}0.85)`, 1.4);
    if (!lab || labLayers.has("processed")) pp = draw(taps.out, this.td, `${ACCENT}0.95)`, 2);
    if (label) { x.fillStyle = "rgba(255,255,255,.55)"; x.font = "11px system-ui"; x.fillText(`processed peak ${(20 * Math.log10(pp + 1e-9)).toFixed(0)} dBFS${taps.raw && this.showRaw ? ` · raw ${(20 * Math.log10(pr + 1e-9)).toFixed(0)} dBFS (each scaled to fit)` : ""}`, g.pad, g.h - 4); }
  }

  private drawLab(x: CanvasRenderingContext2D, g: { w: number; h: number; pad: number }) {
    const ins = this.app.ins()!, ep = this.app.liveParams, fs = this.app.ctx?.sampleRate ?? 48000;
    const top = { w: g.w, h: g.h * 0.5, pad: g.pad }, bot = { y: g.h * 0.5, h: g.h * 0.5 };
    if (labLayers.has("raw") || labLayers.has("processed")) this.drawScope(x, top, false);
    // spectrum of the processed output (log frequency 30 Hz .. 16 kHz) with the filter's real response
    const fx = (f: number) => g.pad + (Math.log(f / 30) / Math.log(16000 / 30)) * (g.w - g.pad * 2);
    const fy = (db: number) => bot.y + 8 + (1 - (db + 90) / 90) * (bot.h - 26);
    x.fillStyle = "rgba(255,255,255,.4)"; x.font = "10px system-ui"; for (const f of [50, 100, 500, 1000, 5000, 10000]) x.fillText(f >= 1000 ? `${f / 1000}k` : String(f), fx(f) - 6, g.h - 4);
    const taps = this.app.graph?.taps(this.app.instrument);
    if (labLayers.has("spectrum") && taps) {
      taps.out.getFloatFrequencyData(this.fd); const binHz = fs / 2 / this.fd.length;
      x.beginPath(); let started = false;
      for (let i = 1; i < this.fd.length; i++) { const f = i * binHz; if (f < 30 || f > 16000) continue; const db = Math.max(-90, Math.min(0, this.fd[i])); const px = fx(f), py = fy(db); if (!started) { x.moveTo(px, py); started = true; } else x.lineTo(px, py); }
      x.lineTo(fx(16000), fy(-90)); x.lineTo(fx(30), fy(-90)); x.closePath(); x.fillStyle = `${LAV}0.22)`; x.fill(); x.strokeStyle = `${LAV}0.8)`; x.lineWidth = 1.2; x.stroke();
    }
    if (labLayers.has("filter") && ep && ins.kind !== "granular") {
      const fr: number[] = []; for (let i = 0; i <= 160; i++) fr.push(30 * Math.pow(16000 / 30, i / 160));
      const mag = svfResponse(ep.cutoff, ep.resonance, ep.filterType | 0, fs, fr);
      x.beginPath(); fr.forEach((f, i) => { const db = 20 * Math.log10(mag[i] + 1e-9), py = bot.y + 8 + (1 - (Math.max(-48, Math.min(18, db)) + 48) / 66) * (bot.h - 26); if (i) x.lineTo(fx(f), py); else x.moveTo(fx(f), py); });
      x.setLineDash([6, 4]); x.strokeStyle = `${ACCENT}0.9)`; x.lineWidth = 1.6; x.stroke(); x.setLineDash([]);
      x.fillStyle = `${ACCENT}0.8)`; x.fillText(`filter ${["low-pass", "band-pass", "high-pass", "notch"][ep.filterType | 0]} ${Math.round(ep.cutoff)} Hz (live, after the sky)`, fx(Math.min(12000, Math.max(40, ep.cutoff))) + 4, bot.y + 18);
    }
    // envelopes and modulation: two small insets side by side in the top right of the signal pane
    const iw = Math.min(210, (g.w - g.pad * 2) * 0.27), ih = Math.max(46, top.h - g.pad - 8);
    const insets = [labLayers.has("envelope"), labLayers.has("modulation")].filter(Boolean).length;
    let ix = g.w - g.pad - insets * iw - (insets - 1) * 8;
    if (labLayers.has("envelope") && ep && ins.kind !== "granular") {
      const hold = Math.max(0.3, ep.ampA + ep.ampD), total = hold + Math.min(4, ep.ampR * 1.6) + 0.1;
      const amp = adsrCurve(ep.ampA, ep.ampD, ep.ampS, ep.ampR, hold, total, 200), fil = adsrCurve(ep.fA, ep.fD, ep.fS, ep.fR, hold, total, 200);
      this.inset(x, ix, g.pad, iw, ih, [[amp, `${ACCENT}0.95)`], [fil, `${LAV}0.85)`]], 0, 1, `amp + filter env · ${total.toFixed(1)} s`);
      ix += iw + 8;
    }
    // module curves: theory is labelled "theory"; measured data says what it was measured from
    const mods: [number[][], string[], number, number, string, ("bars" | "line")?][] = [];
    if (labLayers.has("fm") && ep && ins.kind !== "granular") {
      const sb = fmSidebands(ep.fmIndex, ep.fmRatio, 6).filter(x => x.rel > 0);
      mods.push([[sb.map(x => x.amp)], [`${ACCENT}0.9)`], 0, 1, `FM sidebands (theory) · index ${ep.fmIndex.toFixed(1)}, ratio ${ep.fmRatio}`, "bars"]);
    }
    if (labLayers.has("delay")) {
      const g = this.app.graph, taps = delayTaps(g?.delayTime ?? 0.5, g ? g.fb.gain.value : 0.38, ins.mix.delay, 10);
      mods.push([[taps.map(t => t.g)], [`${LAV}0.9)`], 0, Math.max(0.05, ins.mix.delay), `delay taps (theory) · ${Math.round((g?.delayTime ?? 0.5) * 1000)} ms L/R, send ${Math.round(ins.mix.delay * 100)}%`, "bars"]);
    }
    if (labLayers.has("reverb") && this.app.graph?.reverb.buffer) {
      const ir = this.app.graph.reverb.buffer;
      if (this.edCache?.ir !== ir) this.edCache = { ir, ed: energyDecay(ir.getChannelData(0), 120) };
      const ed = this.edCache.ed, t60 = ed.findIndex(v => v < -60);
      mods.push([[ed.map(v => Math.max(-80, v))], ["rgba(183,217,234,0.9)"], -80, 0, `reverb energy decay (measured from its impulse) · ${t60 > 0 ? `RT60 ${(t60 / 119 * ir.duration).toFixed(1)} s` : `${ir.duration.toFixed(1)} s`}`]);
    }
    if (labLayers.has("grains") && ins.kind === "granular") {
      const ch = this.app.graph?.channels.get(ins.id), now = this.app.ctx?.currentTime ?? 0, rec = (ch?.recent ?? []).filter(g => now - g.t < 3);
      const hist = new Array(40).fill(0); for (const g of rec) hist[Math.min(39, Math.floor(g.pos * 40))]++;
      mods.push([[hist], [`${ACCENT}0.9)`], 0, Math.max(1, ...hist), `grain positions in the sample (last 3 s, ${rec.length} grains, as played)`, "bars"]);
    }
    if (mods.length) {
      const mw = Math.min(260, (g.w - g.pad * 2) / mods.length - 8), mh = Math.max(50, bot.h * 0.55), my = bot.y + 6;
      mods.forEach(([series, colors, lo, hi, label, kind], i) => {
        const mx = g.w - g.pad - (mods.length - i) * (mw + 8) + 8;
        if (kind === "bars") {
          x.fillStyle = "rgba(8,10,28,.22)"; x.fillRect(mx, my, mw, mh);
          const v = series[0], bw = mw / v.length;
          v.forEach((a, k) => { const hgt = Math.max(0, Math.min(1, (a - lo) / (hi - lo))) * (mh - 16); x.fillStyle = colors[0]; x.fillRect(mx + k * bw + 1, my + mh - hgt, Math.max(1, bw - 2), hgt); });
          x.fillStyle = "rgba(8,10,28,.45)"; x.fillRect(mx, my, mw, 15); x.fillStyle = "rgba(255,255,255,.75)"; x.font = "10px system-ui"; x.fillText(label, mx + 4, my + 11, mw - 8);
        } else this.inset(x, mx, my, mw, mh, series.map((s, k) => [s, colors[k]] as [number[], string]), lo, hi, label);
      });
    }
    if (labLayers.has("modulation") && ep && ins.kind !== "granular") {
      const l1 = lfoCurve(ep.lfo1[0], ep.lfo1[1], 4), l2 = lfoCurve(ep.lfo2[0], ep.lfo2[1], 4);
      const hist = this.app.paramHist.map(p => Math.log2(p.cutoff / 40) / Math.log2(18000 / 40) * 2 - 1);
      this.inset(x, ix, g.pad, iw, ih, [[l1, `${ACCENT}0.9)`], [l2, `${LAV}0.85)`], [hist, "rgba(183,217,234,0.9)"]], -1, 1, `LFOs ${ep.lfo1[1].toFixed(1)}/${ep.lfo2[1].toFixed(1)} Hz · sky cutoff`);
    }
  }
  private inset(x: CanvasRenderingContext2D, ix: number, iy: number, w: number, hgt: number, series: [number[], string][], lo: number, hi: number, label: string) {
    x.fillStyle = "rgba(8,10,28,.22)"; x.fillRect(ix, iy, w, hgt);
    for (const [s, c] of series) { if (!s.length) continue; x.beginPath(); s.forEach((v, i) => { const px = ix + (i / Math.max(1, s.length - 1)) * w, py = iy + hgt - ((v - lo) / (hi - lo)) * hgt; if (i) x.lineTo(px, py); else x.moveTo(px, py); }); x.strokeStyle = c; x.lineWidth = 1.4; x.stroke(); }
    x.fillStyle = "rgba(8,10,28,.45)"; x.fillRect(ix, iy, w, 15); x.fillStyle = "rgba(255,255,255,.75)"; x.font = "10px system-ui"; x.fillText(label, ix + 4, iy + 11, w - 8);
  }
}

function describeWeights(w: number[]) {
  const names = ["sine", "triangle", "square", "saw", "supersaw", "wavetable"];
  return w.map((v, i) => [v, names[i]] as [number, string]).filter(([v]) => v > 0.08).sort((a, b) => b[0] - a[0]).map(([v, n]) => `${n} ${Math.round(v * 100)}%`).join(" + ") || "silence";
}
void WAVES;
