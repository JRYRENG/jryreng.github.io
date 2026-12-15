// The spatial workspace: a nearly transparent frame over the sky (every mode except Cinema).
// Its upper half is the large panel: the master output (analysis), the ambience, or the selected
// component's editor (the WaveView). Below it, one tile per track in a paged grid, each showing that
// track's real signal (or its shape). Clicking a tile focuses it; the Master tile takes the focused
// component's slot so the master is always one click away.
//
// Pointer events pass through the frame itself to the sky: only the header, the tiles, the controls
// and the editor canvas take them, and none of those reach the sculpting canvas.
// Cinema never shows the workspace and nothing here touches its camera, overlays or capture.
import type { App } from "../app.ts";
import { h, toast } from "./dom.ts";
import type { WaveView } from "./waveview.ts";
import { defaultWorkspace, type Focus, type Instrument, type WorkspaceLayout } from "../state/project.ts";
import { morphWeights } from "../mod/matrix.ts";
import { blendCycle, trigger } from "../audio/dsp/views.ts";
import { measure } from "../audio/levels.ts";

const ACCENT = "rgba(255,244,236,", LAV = "rgba(196,181,229,";
const MIN_W = 300, MIN_H = 240;
const AUD_LABEL = { sky: "Sky only", solo: "Solo + sky", all: "Full mix" } as const;

/** Tiles for the grid: ambience and every instrument; when a component is focused, the Master takes its slot. */
export function tileOrder(focus: Focus, instruments: { id: string }[]): string[] {
  const ids = ["ambience", ...instruments.map(i => i.id)];
  return focus === "master" ? ids : ids.map(id => (id === focus ? "master" : id));
}
/** Columns for the grid from the frame's width in px. */
export const tileColumns = (w: number) => (w < 360 ? 1 : w < 560 ? 2 : 3);
/** Keep a layout inside the viewport and above the minimum size. */
export function clampLayout(l: WorkspaceLayout, vw: number, vh: number): WorkspaceLayout {
  const w = Math.min(1, Math.max(MIN_W / vw, l.w)), hgt = Math.min(1, Math.max(MIN_H / vh, l.h));
  return { ...l, w, h: hgt, x: Math.min(1 - w, Math.max(0, l.x)), y: Math.min(1 - hgt, Math.max(0, l.y)) };
}

export class Workspace {
  app: App; wave: WaveView;
  root: HTMLDivElement; head: HTMLDivElement; stage: HTMLDivElement; tiles: HTMLDivElement; pager: HTMLDivElement;
  private rollHost: HTMLDivElement; private rollBar: HTMLDivElement; private rollCanvas: HTMLCanvasElement | null = null;
  private mStage: HTMLDivElement; private mCanvas: HTMLCanvasElement; private mTitle: HTMLDivElement; private mBar: HTMLDivElement;
  private tileEls = new Map<string, { el: HTMLElement; cv: HTMLCanvasElement; val: HTMLElement; st: HTMLElement }>();
  private buf = new Float32Array(2048); private fd = new Float32Array(1024); private frozen: Float32Array | null = null;
  trig = true;
  private sig = ""; private live: WorkspaceLayout | null = null;

  constructor(app: App, wave: WaveView) {
    this.app = app; this.wave = wave;
    this.head = h("div", { class: "ws-head", title: "Drag to move the workspace" });
    this.mTitle = h("div", { class: "wv-title" }); this.mCanvas = h("canvas", { class: "ws-mcanvas", "aria-label": "Master output: the actual signal after the limiter" });
    this.mBar = h("div", { class: "wv-bar" });
    this.mStage = h("div", { class: "ws-master" }, this.mTitle, this.mCanvas, this.mBar);
    this.rollBar = h("div", { class: "wv-bar" });
    this.rollHost = h("div", { class: "ws-roll" }, this.rollBar);
    this.stage = h("div", { class: "ws-stage" }, this.mStage, wave.root, this.rollHost);
    this.tiles = h("div", { class: "ws-tiles", role: "listbox", "aria-label": "Tracks" });
    this.pager = h("div", { class: "ws-pager" });
    const grip = h("div", { class: "ws-resize", title: "Drag to resize", "aria-label": "Resize the workspace" });
    this.root = h("div", { id: "workspace", class: "ws" }, this.head, this.stage, h("div", { class: "ws-lower" }, this.tiles, this.pager), grip);
    document.body.append(this.root);
    this.dragOn(this.head, (dx, dy, l0) => ({ ...l0, x: l0.x + dx, y: l0.y + dy }));
    this.dragOn(grip, (dx, dy, l0) => ({ ...l0, w: l0.w + dx, h: l0.h + dy }));
    app.on(w => { if (w === "mode" || w === "select-instrument" || w === "audition" || w === "project" || w === "edit" || w === "overlay") this.refresh(); });
    addEventListener("resize", () => this.place());
    const loop = () => { requestAnimationFrame(loop); this.frame(); };
    requestAnimationFrame(loop);
    this.refresh();
  }

  get L() { return this.app.project.view.workspace; }
  /** the piano roll is in the large panel (it replaces the waveform; the tiles stay) */
  get rollShown() { return !!this.rollCanvas?.isConnected && this.L.pane === "roll" && this.visible() && !this.collapsed && this.app.ins(this.app.project.view.focus) !== undefined; }
  /** Put a piano roll canvas into the large panel. Returns false when the workspace cannot host it now. */
  mountRoll(cv: HTMLCanvasElement, title: string) {
    if (!this.visible() || this.collapsed || !this.app.ins(this.app.project.view.focus)) return false;
    this.rollCanvas?.remove(); this.rollCanvas = cv;
    const b = (label: string, on: () => void, data: string, title?: string) => h("button", { type: "button", class: "wv-btn", "data-ws": data, title, onclick: on }, label);
    this.rollBar.replaceChildren(h("span", { class: "wv-title" }, title), h("div", { class: "wv-group" },
      b("Back to the sound", () => this.setPane("signal"), "roll-back", "Show the waveform editor again (the roll returns to the panel)"),
      b("Live", () => { this.setPane("signal"); this.app.store.update("Waveform view", p => { p.view.overlay.view = "out"; }, false); }, "roll-live", "Back, showing the live signal")));
    this.rollHost.append(cv); this.sig = ""; this.refresh();
    return true;
  }
  setPane(pane: WorkspaceLayout["pane"]) {
    if (pane === "signal") { this.rollCanvas?.remove(); this.rollCanvas = null; }
    this.setLayout(l => { l.pane = pane; }); this.sig = ""; this.refresh(); this.app.emit("pane");
  }
  /** shown in every mode except Cinema (and not while the interface is hidden) */
  visible() { return this.app.mode !== "cinema" && !document.body.classList.contains("clean"); }
  get collapsed() { return !this.app.project.view.overlay.show; }

  private setLayout(fn: (l: WorkspaceLayout) => WorkspaceLayout | void, label = "Workspace layout") {
    this.app.store.update(label, p => { const r = fn(p.view.workspace); if (r) p.view.workspace = r; }, false);
  }
  /** position the frame from the layout (or the live drag) */
  place() {
    const l = clampLayout(this.live ?? this.L, innerWidth, innerHeight);
    const s = this.root.style;
    s.left = `${(l.x * 100).toFixed(3)}vw`; s.top = `${(l.y * 100).toFixed(3)}vh`; s.width = `${(l.w * 100).toFixed(3)}vw`;
    s.height = this.collapsed ? "" : `${(l.h * 100).toFixed(3)}vh`;
    this.root.style.setProperty("--wv-alpha", String(this.app.project.view.overlay.opacity));
  }
  private dragOn(el: HTMLElement, fn: (dx: number, dy: number, l0: WorkspaceLayout) => WorkspaceLayout) {
    el.addEventListener("pointerdown", e => {
      if ((e.target as HTMLElement).closest("button,input,select,label") && el === this.head) return;
      e.preventDefault(); e.stopPropagation(); el.setPointerCapture(e.pointerId);
      const x0 = e.clientX, y0 = e.clientY, l0 = { ...this.L };
      const move = (m: PointerEvent) => { this.live = clampLayout(fn((m.clientX - x0) / innerWidth, (m.clientY - y0) / innerHeight, l0), innerWidth, innerHeight); this.place(); };
      const up = () => {
        el.removeEventListener("pointermove", move); el.removeEventListener("pointerup", up); el.removeEventListener("pointercancel", up);
        const l = this.live; this.live = null; if (l) this.setLayout(() => l); this.place();
      };
      el.addEventListener("pointermove", move); el.addEventListener("pointerup", up); el.addEventListener("pointercancel", up);
    });
  }

  // ---------- header, tiles, master stage bar ----------
  refresh() {
    const app = this.app, P = app.project, f = P.view.focus, L = this.L;
    this.root.classList.toggle("on", this.visible());
    this.root.classList.toggle("collapsed", this.collapsed);
    this.root.dataset.focus = f === "master" || f === "ambience" ? f : "track";
    this.place();
    const order = tileOrder(f, P.instruments), cols = tileColumns(this.root.getBoundingClientRect().width || innerWidth * L.w), per = cols * 2;
    const pages = Math.max(1, Math.ceil(order.length / per)), page = Math.min(L.page, pages - 1);
    const ins = app.ins(f);
    const sig = JSON.stringify([f, P.view.audition, app.audition, L, this.collapsed, this.rollShown, app.mode, cols, P.instruments.map(i => [i.id, i.name, i.color, i.mix.mute, i.mix.solo, i.kind, i.locks]), P.buses.ambience.mute, this.trig, !!this.frozen, P.view.overlay.opacity]);
    if (sig === this.sig) return; this.sig = sig;
    const btn = (label: string, on: () => void, pressed?: boolean, title?: string, data?: string) => h("button", { type: "button", class: "wv-btn", "aria-pressed": pressed === undefined ? undefined : String(pressed), title, "data-ws": data ?? label.toLowerCase(), onclick: (e: Event) => { e.stopPropagation(); on(); } }, label);
    const name = f === "master" ? "Master" : f === "ambience" ? "Ambience" : ins?.name ?? "";
    const status: string[] = [];
    if (ins) { if (ins.mix.mute) status.push("muted"); if (ins.mix.solo) status.push("solo"); const lk = (Object.keys(ins.locks) as (keyof typeof ins.locks)[]).filter(k => ins.locks[k]); if (lk.length) status.push(`locked: ${lk.join(", ")}`); }
    if (f === "ambience" && P.buses.ambience.mute) status.push("muted");
    this.head.replaceChildren(
      h("span", { class: "ws-name" }, h("b", {}, name), status.length ? h("small", {}, ` · ${status.join(" · ")}`) : null),
      // the pressed chip is what you hear now; on the Master, Solo + sky is not offered (it plays the mix)
      h("div", { class: "wv-group ws-aud", role: "radiogroup", "aria-label": "What you hear" }, ...(["sky", "solo", "all"] as const).filter(a => !(a === "solo" && f === "master")).map(a =>
        btn(AUD_LABEL[a], () => app.setAudition(a), app.audition === a, a === "solo" ? `Only ${app.ins()?.name ?? "the selected instrument"} over the sky` : a === "all" && f !== "master" ? "Keep the full mix when you select a component" : undefined, `aud-${a}`))),
      h("div", { class: "wv-group" },
        (() => { const b = btn("▶", () => void app.hear(f).then(m => { if (m) toast(m, 4000); }), undefined, "Hear it: " + (f === "ambience" ? "start the sound (the ambience runs whenever sound is on)" : f === "master" ? "play the full mix" : "play a short phrase on this sound (or solo it as the music plays)"), "hear"); b.setAttribute("aria-label", "Hear it"); return b; })(),
        f !== "master" ? btn("Master", () => app.selectMaster(), undefined, "Back to the master output and the global settings", "to-master") : null,
        h("label", { class: "wv-range", title: "Workspace opacity" }, h("span", { "aria-hidden": "true" }, "◐"), h("input", { type: "range", min: 0.15, max: 1, step: 0.01, value: P.view.overlay.opacity, "aria-label": "Workspace opacity", oninput: (e: Event) => this.app.store.update("Workspace opacity", p => { p.view.overlay.opacity = +(e.target as HTMLInputElement).value; }, false) })),
        btn(this.collapsed ? "Expand" : "Collapse", () => { this.app.store.update("Workspace", p => { p.view.overlay.show = !p.view.overlay.show; }, false); this.app.emit("overlay"); }, undefined, undefined, "collapse"),
        btn("Reset", () => this.setLayout(l => ({ ...defaultWorkspace(), tiles: l.tiles, heardOnly: l.heardOnly })), undefined, "Reset the workspace's position and size", "reset")));
    // master/ambience stage bar
    this.mBar.replaceChildren(h("div", { class: "wv-group" },
      btn("Trigger", () => { this.trig = !this.trig; this.sig = ""; this.refresh(); }, this.trig, "Hold the wave steady on a rising zero crossing", "trigger"),
      btn("Freeze", () => { this.frozen = this.frozen ? null : this.buf.slice(); this.sig = ""; this.refresh(); }, !!this.frozen, "Hold the current trace", "freeze")),
      f === "ambience" ? h("div", { class: "wv-group" }, btn(P.buses.ambience.mute ? "Unmute" : "Mute", () => app.setBus("ambience", { mute: !P.buses.ambience.mute }), P.buses.ambience.mute, undefined, "amb-mute"),
        h("label", { class: "wv-range" }, "Level", h("input", { type: "range", min: 0, max: 1.5, step: 0.01, value: P.buses.ambience.gain, "aria-label": "Ambience level", oninput: (e: Event) => app.setBus("ambience", { gain: +(e.target as HTMLInputElement).value }) }))) : "",
      h("div", { class: "wv-group" }, btn(L.heardOnly ? "Tiles: heard only" : "Tiles: pre-audition", () => this.setLayout(l => { l.heardOnly = !l.heardOnly; }), L.heardOnly, "Component tiles show each track's own signal (pre-audition), or only what you actually hear", "heard")));
    // tiles
    this.tiles.style.gridTemplateColumns = `repeat(${cols}, minmax(0, 1fr))`;
    this.tiles.replaceChildren(); this.tileEls.clear();
    for (const id of order.slice(page * per, page * per + per)) {
      const i = P.instruments.find(x => x.id === id);
      const label = id === "master" ? "Master" : id === "ambience" ? "Ambience" : i!.name;
      const mode = L.tiles[id] ?? "live";
      const cv = h("canvas", { class: "ws-tcv" }), val = h("span", { class: "ws-tval" }), st = h("span", { class: "ws-tst" });
      const flags = i ? [i.mix.mute ? "M" : "", i.mix.solo ? "S" : "", Object.values(i.locks).some(Boolean) ? "L" : ""].filter(Boolean).join(" ") : id === "ambience" && P.buses.ambience.mute ? "M" : "";
      const el = h("div", { class: "ws-tile", role: "option", tabindex: 0, "data-tile": id, "aria-selected": "false", title: `${label}: click to focus and hear it`,
        onclick: (e: MouseEvent) => { if (!(e.target as HTMLElement).closest("button")) void app.hear(id).then(m => { if (m) toast(m, 4000); }); },
        onkeydown: (e: KeyboardEvent) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); void app.hear(id).then(m => { if (m) toast(m, 4000); }); } } },
        h("div", { class: "ws-thead" }, i ? h("i", { class: "swatch", style: `background:${i.color}` }) : null, h("b", {}, label), flags ? h("em", {}, flags) : null,
          id !== "master" ? btn(mode === "live" ? "Live" : "Shape", () => this.setLayout(l => { l.tiles = { ...l.tiles, [id]: mode === "live" ? "shape" : "live" }; }), undefined, "Live signal or the sound's shape", `tile-mode-${id}`) : null),
        cv, h("div", { class: "ws-tfoot" }, st, val));
      this.tiles.append(el); this.tileEls.set(id, { el, cv, val, st });
    }
    this.pager.replaceChildren(...(pages > 1 ? [
      btn("‹", () => this.setLayout(l => { l.page = Math.max(0, page - 1); }), undefined, "Previous tiles", "page-prev"),
      h("span", {}, `${page + 1} / ${pages}`),
      btn("›", () => this.setLayout(l => { l.page = Math.min(pages - 1, page + 1); }), undefined, "More tiles", "page-next")] : []));
    this.mStage.style.display = f === "master" || f === "ambience" ? "" : "none";
    this.rollHost.style.display = this.rollShown ? "" : "none";
  }

  // ---------- drawing ----------
  private fit(cv: HTMLCanvasElement) {
    const r = cv.getBoundingClientRect(); if (!r.width || !r.height) return null;
    const dpr = Math.min(2, devicePixelRatio || 1);
    if (cv.width !== Math.round(r.width * dpr) || cv.height !== Math.round(r.height * dpr)) { cv.width = Math.round(r.width * dpr); cv.height = Math.round(r.height * dpr); }
    const x = cv.getContext("2d")!; x.setTransform(dpr, 0, 0, dpr, 0, 0); x.clearRect(0, 0, r.width, r.height);
    return { x, w: r.width, h: r.height };
  }
  private frame() {
    const vis = this.visible(); this.root.classList.toggle("on", vis);
    if (!vis) return;
    this.refresh();
    if (this.collapsed) return;   // hidden scopes are not read
    const f = this.app.project.view.focus;
    if (f === "master" || f === "ambience") this.drawStage(f);
    for (const [id, t] of this.tileEls) this.drawTile(id, t);
  }
  private analyserFor(id: string): AnalyserNode | null {
    const g = this.app.graph; if (!g) return null;
    if (id === "master") return g.masterTap;
    if (id === "ambience") return g.busTaps.ambience;
    const t = g.taps(id); return t ? (this.L.heardOnly ? t.heard : t.out) : null;
  }

  /** the large panel for the master or the ambience: the actual signal on a fixed scale, and its spectrum */
  private drawStage(f: "master" | "ambience") {
    const c = this.fit(this.mCanvas); if (!c) return;
    const { x, w, h: H } = c, pad = 16, an = this.analyserFor(f), fs = this.app.ctx?.sampleRate ?? 48000;
    const sh = H * 0.62;
    // grid with a labelled amplitude scale (fixed: this is the real level, not auto-zoomed)
    x.strokeStyle = "rgba(255,255,255,.09)"; x.lineWidth = 1; x.fillStyle = "rgba(255,255,255,.4)"; x.font = "10px system-ui";
    for (const v of [1, 0.5, 0, -0.5, -1]) { const y = pad + (0.5 - v * 0.5) * (sh - pad * 2); x.beginPath(); x.moveTo(pad + 22, y); x.lineTo(w - pad, y); x.stroke(); x.fillText(v.toFixed(1), pad - 4, y + 3); }
    if (!an) { this.mTitle.textContent = f === "master" ? "Master output" : "Ambience"; x.fillStyle = "rgba(255,255,255,.6)"; x.font = "13px system-ui"; x.fillText("Start the sound to see the real output", pad + 24, sh / 2); return; }
    if (!this.frozen) an.getFloatTimeDomainData(this.buf);
    const src = this.frozen ?? this.buf, span = 1024, t0 = this.trig ? trigger(src) : 0, seg = src.subarray(t0, Math.min(src.length, t0 + span));
    const ms = (span / fs) * 1000;
    x.beginPath(); for (let i = 0; i < seg.length; i++) { const px = pad + 22 + (i / span) * (w - pad * 2 - 22), py = pad + (0.5 - seg[i] * 0.5) * (sh - pad * 2); if (i) x.lineTo(px, py); else x.moveTo(px, py); }
    x.strokeStyle = `${ACCENT}0.18)`; x.lineWidth = 6; x.stroke(); x.strokeStyle = `${ACCENT}0.95)`; x.lineWidth = 1.8; x.stroke();
    // spectrum below (log frequency)
    an.getFloatFrequencyData(this.fd); const binHz = fs / 2 / this.fd.length, top = sh + 4, bh = H - top - 16;
    const fx = (fr: number) => pad + 22 + (Math.log(fr / 30) / Math.log(16000 / 30)) * (w - pad * 2 - 22);
    x.beginPath(); let started = false;
    for (let i = 1; i < this.fd.length; i++) { const fr = i * binHz; if (fr < 30 || fr > 16000) continue; const db = Math.max(-100, Math.min(0, this.fd[i])); const px = fx(fr), py = top + (1 - (db + 100) / 100) * bh; if (!started) { x.moveTo(px, py); started = true; } else x.lineTo(px, py); }
    x.strokeStyle = `${LAV}0.8)`; x.lineWidth = 1.2; x.stroke();
    x.fillStyle = "rgba(255,255,255,.4)"; for (const fr of [50, 200, 1000, 5000]) x.fillText(fr >= 1000 ? `${fr / 1000}k` : String(fr), fx(fr) - 6, H - 3);
    const m = measure(src), db = (v: number) => (v < 1e-5 ? "−∞" : (20 * Math.log10(v)).toFixed(1));
    const g = this.app.graph!;
    const extra = f === "master" ? ` · limiter ${g.meter.reduction > 0.05 ? `−${g.meter.reduction.toFixed(1)} dB` : "idle"}${g.meter.inPeak > 1 ? " · CLIP before limiter" : ""}` : "";
    this.mTitle.textContent = `${f === "master" ? "Master output · post-limiter · analysis" : "Ambience · after its level"} · ${ms.toFixed(0)} ms window · peak ${db(m.peak)} / RMS ${db(m.rms)} dBFS${extra}${this.frozen ? " · frozen" : ""}`;
  }

  private drawTile(id: string, t: { el: HTMLElement; cv: HTMLCanvasElement; val: HTMLElement; st: HTMLElement }) {
    const P = this.app.project, f = P.view.focus;
    t.el.setAttribute("aria-selected", String(id === f));
    const c = this.fit(t.cv); if (!c) return;
    const { x, w, h: H } = c, mode = id === "master" ? "live" : this.L.tiles[id] ?? "live";
    const mid = H / 2;
    x.strokeStyle = "rgba(255,255,255,.07)"; x.beginPath(); x.moveTo(0, mid); x.lineTo(w, mid); x.stroke();
    if (mode === "shape") {
      if (id === "ambience") { this.ambienceShape(x, w, H); t.st.textContent = "texture parameters"; t.val.textContent = ""; return; }
      const ins = P.instruments.find(i => i.id === id); if (!ins) return;
      const shp = this.shapeOf(ins);
      if (!shp) { t.st.textContent = "shape unavailable"; t.val.textContent = ""; return; }
      x.beginPath(); for (let i = 0; i < shp.data.length; i++) { const px = (i / (shp.data.length - 1)) * w, py = mid - shp.data[i] * H * 0.4; if (i) x.lineTo(px, py); else x.moveTo(px, py); }
      x.strokeStyle = `${LAV}0.9)`; x.lineWidth = 1.3; x.stroke(); t.st.textContent = shp.label; t.val.textContent = ""; return;
    }
    const an = this.analyserFor(id);
    if (!an) { t.st.textContent = "no audio"; t.val.textContent = ""; return; }
    an.getFloatTimeDomainData(this.buf);
    const m = measure(this.buf), t0 = trigger(this.buf), span = 1024;
    // fixed scale with 12 dB zoom steps for quiet tracks, shown in the footer
    const zoom = m.peak > 0.25 || m.peak < 1e-5 ? 1 : m.peak > 0.0625 ? 4 : 16;
    x.beginPath(); for (let i = 0; i < span && t0 + i < this.buf.length; i++) { const px = (i / span) * w, py = mid - this.buf[t0 + i] * zoom * H * 0.45; if (i) x.lineTo(px, py); else x.moveTo(px, py); }
    x.strokeStyle = `${ACCENT}0.9)`; x.lineWidth = 1.2; x.stroke();
    t.st.textContent = id === "master" ? "post-master" : id === "ambience" ? "ambience bus" : this.L.heardOnly ? "heard" : "pre-audition";
    t.val.textContent = `${m.peak < 1e-5 ? "−∞" : (20 * Math.log10(m.peak)).toFixed(0)} dB${zoom > 1 ? ` ×${zoom}` : ""}`;
  }
  /** the shape of a track's sound: its sample's overview, or the oscillator cycle it plays at this hour */
  private shapeOf(ins: Instrument): { data: ArrayLike<number>; label: string } | null {
    const app = this.app, assetId = ins.kind === "granular" ? ins.granular.assetId : ins.synth.sample.mix > 0.5 ? ins.synth.sample.assetId : null;
    if (assetId) {
      const smp = app.samples.get(assetId); if (!smp) return null;
      const d = smp.chs[0], n = 160, out = new Float32Array(n);
      for (let k = 0; k < n; k++) { let pk = 0; const a = Math.floor((k / n) * d.length), b = Math.floor(((k + 1) / n) * d.length); for (let i = a; i < b; i += 16) pk = Math.max(pk, Math.abs(d[i])); out[k] = k % 2 ? -pk : pk; }
      return { data: out, label: "sample" };
    }
    if (ins.kind === "granular") return null;
    const s = ins.synth, sky = app.project.skies.find(k => k.id === ins.skyId) ?? app.project.skies[0];
    const w = s.morph.follow ? morphWeights(s.morph.anchors, sky.timeOfDay + s.morph.shift) : s.morph.manual;
    const c = blendCycle(w, s.pulseWidth, s.wavetable.table, s.wavetable.custom, s.wavetable.position);
    const mx = Math.max(1e-6, ...c.map(Math.abs));
    return { data: [...c, ...c].map(v => v / mx), label: "oscillator cycle" };
  }
  /** the ambience is generated, not a waveform: show the levels the weather voice is running at */
  private ambienceShape(x: CanvasRenderingContext2D, w: number, H: number) {
    const a = this.app.ambienceParams, keys = ["rain", "wind", "air", "aurora", "storm"] as const, bw = w / keys.length;
    x.font = "9px system-ui";
    keys.forEach((k, i) => { const v = Math.max(0, Math.min(1, a[k])); x.fillStyle = `${LAV}${0.25 + 0.5 * v})`; x.fillRect(i * bw + 3, H - 12 - v * (H - 16), bw - 6, v * (H - 16)); x.fillStyle = "rgba(255,255,255,.55)"; x.fillText(k, i * bw + 3, H - 2); });
  }
}
