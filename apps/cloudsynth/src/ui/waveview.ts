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
import { WAVES, type Project, type WaveWeights } from "../state/project.ts";
import {
  CYCLE, blendCycle, harmonics, additive, smoothCycle, normalizeCycle, pointsOf, cycleFromPoints, tableFrame,
  cycleFromWavetableFile, trigger, svfResponse, adsrCurve, lfoCurve,
} from "../audio/dsp/views.ts";

type Tool = "draw" | "points" | "harmonics";
export type LabLayer = "raw" | "processed" | "spectrum" | "modulation" | "envelope" | "filter";
export const labLayers = new Set<LabLayer>(["raw", "processed", "spectrum", "filter"]);

const PRESETS: [string, string][] = [["sine", "Sine"], ["triangle", "Triangle"], ["square", "Square"], ["saw", "Saw"], ["harmonic", "Soft table"], ["vocal", "Vocal table"], ["glass", "Glass table"]];
const ACCENT = "rgba(255,244,236,", LAV = "rgba(196,181,229,";

export class WaveView {
  app: App; root: HTMLDivElement; canvas: HTMLCanvasElement; title: HTMLDivElement; bar: HTMLDivElement; labBar: HTMLDivElement;
  tool: Tool = "draw"; showRaw = true;
  private work: number[] | null = null; private dragging = false; private lastIdx = -1; private lastCommit = 0; private dragPoint = -1; private dragSample: "start" | "end" | null = null;
  private td = new Float32Array(2048); private tdRaw = new Float32Array(2048); private fd = new Float32Array(1024);
  private sig = "";

  constructor(app: App) {
    this.app = app;
    this.canvas = h("canvas", { class: "wv-canvas", "aria-label": "Waveform of the selected instrument: draw to change its sound" });
    this.title = h("div", { class: "wv-title" });
    this.bar = h("div", { class: "wv-bar", role: "toolbar", "aria-label": "Waveform editor" });
    this.labBar = h("div", { class: "wv-bar wv-lab", role: "toolbar", "aria-label": "Laboratory overlays" });
    this.root = h("div", { id: "waveview", class: "waveview" }, this.title, this.canvas, this.bar, this.labBar);
    document.body.append(this.root);
    this.bind();
    app.on(w => { if (w === "mode" || w === "select-instrument" || w === "overlay" || w === "project" || w === "edit") this.refreshBar(); });
    const loop = () => { requestAnimationFrame(loop); this.frame(); };
    requestAnimationFrame(loop);
    this.refreshBar();
  }

  get P() { return this.app.project; }
  get ov() { return this.P.view.overlay; }
  visible() { const m = this.app.mode; return (m === "compose" || m === "lab") && this.ov.show && !!this.app.ins(); }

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
    const harm = this.app.mode === "compose" && this.tool === "harmonics" && this.ov.view === "osc";
    return { r, w: r.width, h: r.height, pad: 18, periods: 2, harm };
  }
  private bind() {
    const cv = this.canvas;
    cv.addEventListener("pointerdown", e => {
      if (this.app.mode !== "compose") return;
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
      if (this.work) { this.commit(this.work, this.tool === "harmonics" ? "Harmonics" : this.tool === "points" ? "Move point" : "Draw waveform", true); this.work = null; }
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
      const { amp, ph } = harmonics(this.work, H); amp[k] = Math.max(0, Math.min(1, (g.h - g.pad - y) / (g.h - g.pad * 2)));
      this.work = additive(amp, ph);
    }
    this.commit(this.work, this.tool === "harmonics" ? "Harmonics" : this.tool === "points" ? "Move point" : "Draw waveform");
  }
  // sample trim handles
  private sampleDown(e: PointerEvent) {
    const s = this.app.ins()?.synth.sample; if (!s?.assetId) return;
    const g = this.geo(), u = (e.clientX - g.r.left) / g.w;
    this.dragSample = Math.abs(u - s.start) < Math.abs(u - s.end) ? "start" : "end"; this.sampleMove(e.clientX - g.r.left, g.w);
  }
  private sampleMove(x: number, w: number) {
    const which = this.dragSample; if (!which) return; const u = Math.max(0, Math.min(1, x / w)), id = this.app.instrument;
    this.app.store.update("Trim sample", p => { const s = p.instruments.find(i => i.id === id)!.synth.sample; if (which === "start") s.start = Math.min(u, s.end - 0.01); else s.end = Math.max(u, s.start + 0.01); });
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
    const ins = this.app.ins(), ov = this.ov, compose = this.app.mode === "compose";
    this.root.classList.toggle("on", this.visible());
    this.root.style.setProperty("--wv-size", String(ov.size)); this.root.style.setProperty("--wv-alpha", String(ov.opacity));
    const sig = `${this.app.mode}|${ins?.id}|${ov.view}|${this.tool}|${ins?.kind}|${ins?.synth.sample.assetId}|${ins?.synth.sample.loop}|${ins?.synth.sample.slices}|${[...labLayers].join()}|${this.showRaw}`;
    if (sig === this.sig) return; this.sig = sig;
    const b = (label: string, on: () => void, pressed?: boolean, title?: string, data?: string) => h("button", { type: "button", class: "wv-btn", "aria-pressed": pressed === undefined ? undefined : String(pressed), title, "data-wv": data ?? label.toLowerCase(), onclick: () => { on(); this.sig = ""; this.refreshBar(); } }, label);
    const setView = (v: Project["view"]["overlay"]["view"]) => this.app.store.update("Waveform view", p => { p.view.overlay.view = v; }, false);
    const range = (label: string, val: number, min: number, max: number, on: (v: number) => void) => h("label", { class: "wv-range" }, label, h("input", { type: "range", min, max, step: 0.01, value: val, "aria-label": label, oninput: (e: Event) => on(+(e.target as HTMLInputElement).value) }));
    this.bar.replaceChildren(); this.labBar.replaceChildren();
    if (!ins) return;
    if (compose) {
      const synth = ins.kind !== "granular";
      this.bar.append(h("div", { class: "wv-group" },
        synth ? b("Wave", () => setView("osc"), ov.view === "osc", "The oscillator cycle", "view-osc") : null,
        b("Sample", () => setView("sample"), ov.view === "sample", "The sample: trim, loop, slices", "view-sample"),
        b("Scope", () => setView("out"), ov.view === "out", "Live output after the filter and effects, with the raw oscillator", "view-out")));
      if (ov.view === "osc" && synth) {
        this.bar.append(h("div", { class: "wv-group" },
          b("Draw", () => { this.tool = "draw"; }, this.tool === "draw", "Freehand drawing", "tool-draw"), b("Points", () => { this.tool = "points"; }, this.tool === "points", "Drag control points", "tool-points"), b("Harmonics", () => { this.tool = "harmonics"; }, this.tool === "harmonics", "Set each harmonic's level", "tool-harmonics")),
          h("div", { class: "wv-group" },
            b("Smooth", () => this.act(c => smoothCycle(c, 2), "Smooth wave")), b("Normalize", () => this.act(normalizeCycle, "Normalize wave")),
            h("select", { class: "wv-sel", "aria-label": "Wave presets", onchange: (e: Event) => { const v = (e.target as HTMLSelectElement).value; if (v) this.preset(v); (e.target as HTMLSelectElement).value = ""; } }, h("option", { value: "" }, "Presets…"), ...PRESETS.map(([v, l]) => h("option", { value: v }, l))),
            b("Import", () => void this.importTable(), undefined, "Import a wavetable WAV (first frame)", "import"),
            b("Undo", () => this.app.store.undo(), undefined, "Undo (Ctrl+Z)"), b("Redo", () => this.app.store.redo(), undefined, "Redo (Ctrl+Shift+Z)")));
      }
      if (ov.view === "sample") {
        const smp = ins.synth.sample, id = ins.id;
        this.bar.append(h("div", { class: "wv-group" }, b("Upload sample", () => void this.uploadSample(), undefined, "Use an audio file as this instrument's sound", "upload"),
          synth && smp.assetId ? b("Loop", () => this.app.store.update("Sample loop", p => { const s = p.instruments.find(i => i.id === id)!.synth.sample; s.loop = !s.loop; }), smp.loop) : null,
          synth && smp.assetId ? h("select", { class: "wv-sel", "aria-label": "Slices", onchange: (e: Event) => { const n = +(e.target as HTMLSelectElement).value; this.app.store.update("Sample slices", p => { p.instruments.find(i => i.id === id)!.synth.sample.slices = n; }); } }, ...[0, 4, 8, 16].map(n => h("option", { value: n, selected: n === smp.slices }, n ? `${n} slices` : "No slices"))) : null,
          synth && smp.assetId ? range("Mix", smp.mix, 0, 1, v => this.app.store.update("Sample mix", p => { p.instruments.find(i => i.id === id)!.synth.sample.mix = v; })) : null));
      }
      if (ov.view === "out") this.bar.append(h("div", { class: "wv-group" }, b("Raw", () => { this.showRaw = !this.showRaw; }, this.showRaw, "Show the raw oscillator beside the processed output", "raw")));
      this.bar.append(h("div", { class: "wv-group wv-view" },
        range("Weather", ins.envInfluence, 0, 1, v => this.app.store.update("Weather influence", p => { p.instruments.find(i => i.id === ins.id)!.envInfluence = v; })),
        range("Size", ov.size, 0.3, 1, v => { this.app.store.update("Overlay size", p => { p.view.overlay.size = v; }, false); }),
        range("Opacity", ov.opacity, 0.15, 1, v => { this.app.store.update("Overlay opacity", p => { p.view.overlay.opacity = v; }, false); }),
        b("Hide", () => { this.app.store.update("Waveform overlay", p => { p.view.overlay.show = false; }, false); this.app.emit("overlay"); }, undefined, "Hide the waveform layer (show it again from Notes or Laboratory)", "hide")));
    } else {
      const L: [LabLayer, string][] = [["raw", "Raw"], ["processed", "Processed"], ["spectrum", "Spectrum"], ["filter", "Filter response"], ["envelope", "Envelopes"], ["modulation", "Modulation"]];
      this.labBar.append(h("div", { class: "wv-group" }, ...L.map(([k, l]) => b(l, () => { if (labLayers.has(k)) labLayers.delete(k); else labLayers.add(k); }, labLayers.has(k), undefined, `lab-${k}`))),
        h("div", { class: "wv-group wv-view" },
          range("Size", ov.size, 0.3, 1, v => { this.app.store.update("Overlay size", p => { p.view.overlay.size = v; }, false); }),
          range("Opacity", ov.opacity, 0.15, 1, v => { this.app.store.update("Overlay opacity", p => { p.view.overlay.opacity = v; }, false); }),
          b("Hide", () => { this.app.store.update("Waveform overlay", p => { p.view.overlay.show = false; }, false); this.app.emit("overlay"); }, undefined, undefined, "hide")));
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
    if (this.app.mode === "lab") { this.title.textContent = `${ins.name} / laboratory`; this.drawLab(x, g); return; }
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
    if (s.slices > 1) { x.strokeStyle = `${LAV}0.5)`; x.setLineDash([3, 4]); for (let k = 1; k < s.slices; k++) { const px = sx + ((ex - sx) * k) / s.slices; x.beginPath(); x.moveTo(px, g.pad); x.lineTo(px, g.h - g.pad); x.stroke(); } x.setLineDash([]); }
    x.fillStyle = "rgba(255,255,255,.55)"; x.font = "11px system-ui"; x.fillText(`${s.loop ? "loop" : "one-shot"} · ${(smp.chs[0].length / smp.rate).toFixed(2)} s · drag the edges to trim`, g.pad, g.h - 4);
  }

  /** Live signals from the channel's analysers: processed output (bright) and the raw oscillator (lavender). */
  private drawScope(x: CanvasRenderingContext2D, g: { w: number; h: number; pad: number }, label: boolean) {
    const taps = this.app.graph?.taps(this.app.instrument);
    if (!taps) { x.fillStyle = "rgba(255,255,255,.6)"; x.font = "13px system-ui"; x.fillText("Start the sound and play a note to see the live signal", g.pad, g.h / 2); return; }
    const draw = (a: AnalyserNode, buf: Float32Array<ArrayBuffer>, color: string, wdt: number) => {
      a.getFloatTimeDomainData(buf); const t0 = trigger(buf), span = 1024;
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
