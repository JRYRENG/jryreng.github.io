// The Experimental Features control center: a movable, collapsible panel on the left (a dismissible sheet on phones).
// Built with the same small DOM helpers as the main panel; it is rebuilt only when structure changes, never per audio frame.
import { h, slider, chips, toggle, toast, pickFile } from "../ui.ts";
import { support } from "./audio.ts";
import { FAMILIES, FAMILY_LABEL, SOURCES, DESTS, PHYS, presetRoutes, type Route, type Family } from "./modulate.ts";
import { PROCEDURAL, parseCues, type Method, type Content, type Proc } from "./symbols.ts";
import { svgMask, imageMask } from "./glyphs.ts";
import { WORDS, maskToCustom, type SymObject } from "./editor.ts";
import { migrate, DEFAULT_EXP, type Experimental, type SymTrigger } from "./index.ts";

const POS_KEY = "slime-exp-pos", PRESETS_KEY = "slime-exp-presets-v1";
export interface PanelHooks { offline: (file: File, opts: { res: 720 | 1080 | 2160; fps: number; maxSec: number; markers: boolean }, status: HTMLElement) => Promise<void>; cancelOffline: () => void }

export class ExpPanel {
  el: HTMLElement;
  private body: HTMLElement;
  private meters: HTMLCanvasElement | null = null;
  private x: Experimental;
  private hooks: PanelHooks;
  private raf = 0;
  private folds = new Map<string, boolean>();
  private diag = false;
  /** Content and settings for the next placed object (and the selected object's settings while one is selected). */
  private draft: Pick<SymObject, "kind" | "text" | "proc" | "custom" | "size" | "source" | "life" | "hold" | "regen" | "color"> = { kind: "text", text: "SLIME", proc: "spiral", size: 60, source: "both", life: 30, hold: false, regen: false, color: null };
  private place() {
    const d = this.draft, f = this.x.host.frame(); if (d.kind === "custom" && !d.custom) return toast("Load an SVG or image first");
    try { this.x.editor.startPlacing({ ...d, cx: (f?.w ?? 400) / 2, cy: (f?.h ?? 280) / 2 }); } catch (e) { return toast((e as Error).message); }
    this.x.host.dirty(); this.build();
  }
  open = false;
  private tickN = 0;
  constructor(x: Experimental, hooks: PanelHooks) {
    this.x = x; this.hooks = hooks;
    this.el = document.getElementById("exp")!;
    this.body = h("div", { class: "exp-body" });
    const head = h("div", { class: "exp-head" },
      h("span", { class: "grip", "aria-hidden": "true" }, "⠿"), h("b", {}, "Experimental"),
      h("span", { class: "ind", id: "exp-ind", "aria-live": "polite" }),
      h("button", { type: "button", class: "mini", "aria-label": "Collapse", "aria-expanded": "true", onclick: (e: Event) => { const c = this.el.classList.toggle("collapsed"); (e.currentTarget as HTMLElement).setAttribute("aria-expanded", String(!c)); } }, "–"),
      h("button", { type: "button", class: "mini", "aria-label": "Close experimental features", onclick: () => this.toggle(false) }, "×"));
    this.el.replaceChildren(head, this.body);
    this.drag(head);
    x.onChange = () => { this.indicator(); };
    x.onEdit = () => { if (this.open) this.build(); };
  }
  toggle(on = !this.open) {
    this.open = on; this.el.hidden = !on;
    document.querySelectorAll('[data-act="exp"]').forEach(b => b.setAttribute("aria-pressed", String(on)));
    if (on) { this.build(); this.loop(); } else cancelAnimationFrame(this.raf);
  }
  private drag(head: HTMLElement) {
    try { const p = JSON.parse(localStorage.getItem(POS_KEY) ?? "null"); if (p) Object.assign(this.el.style, { left: `${Math.max(0, Math.min(innerWidth - 120, p.x))}px`, top: `${Math.max(48, Math.min(innerHeight - 80, p.y))}px` }); } catch { /* default position */ }
    let start: { x: number; y: number; l: number; t: number } | null = null;
    head.addEventListener("pointerdown", e => {
      if ((e.target as Element).closest("button") || matchMedia("(max-width: 760px)").matches) return;
      const r = this.el.getBoundingClientRect(); start = { x: e.clientX, y: e.clientY, l: r.left, t: r.top }; head.setPointerCapture(e.pointerId);
    });
    head.addEventListener("pointermove", e => {
      if (!start) return;
      const l = Math.max(0, Math.min(innerWidth - 120, start.l + e.clientX - start.x)), t = Math.max(48, Math.min(innerHeight - 60, start.t + e.clientY - start.y));
      this.el.style.left = `${l}px`; this.el.style.top = `${t}px`;
    });
    head.addEventListener("pointerup", () => { if (!start) return; start = null; localStorage.setItem(POS_KEY, JSON.stringify({ x: this.el.offsetLeft, y: this.el.offsetTop })); });
  }
  indicator() {
    const i = document.getElementById("exp-ind"), x = this.x, inp = x.input;
    const txt = inp.capturing ? `● ${inp.kind === "mic" ? "mic" : "tab audio"} live` : inp.kind === "file" ? "♪ file" : "";
    if (i) { i.textContent = txt; i.classList.toggle("live", inp.capturing); }
    document.body.classList.toggle("exp-capturing", inp.capturing);
    const st = this.body.querySelector<HTMLElement>("[data-status]"); if (st) st.textContent = inp.status;
    const sy = this.body.querySelector<HTMLElement>("[data-symstatus]"); if (sy) sy.textContent = x.s.sym.method === "emergence" ? (x.match ? `Closest template: “${x.match.label}” · similarity ${x.match.score.toFixed(2)} (a score, not reading)` : "No match: nothing in the biomass resembles a template right now.") : x.status;
  }

  private loop() {
    cancelAnimationFrame(this.raf);
    const draw = () => {
      this.raf = requestAnimationFrame(draw);
      if (++this.tickN % 20 === 0) { for (const el of this.body.querySelectorAll<HTMLElement>("[data-objstat]")) { const o = this.x.editor.objects.find(q => String(q.id) === el.dataset.objstat); if (o) el.textContent = this.x.editor.statusText(o); }
        const pl = this.body.querySelector<HTMLElement>("[data-placing]"); if (pl && !this.x.editor.placing && pl.textContent?.startsWith("Placing")) this.build(); }
      const c = this.meters; if (!c?.isConnected) return;
      const g = c.getContext("2d")!, m = this.x.meters, W = c.width, H = c.height, aw = this.x.mod.autoWeights();
      g.clearRect(0, 0, W, H);
      const bars: [string, number][] = [["rms", m.rms], ["low", m.low], ["mid", m.mid], ["high", m.high], ["flux", m.flux], ["rough", m.rough], ["onset", m.onset]];
      const fam: [string, number][] = FAMILIES.map(f => [FAMILY_LABEL[f].split(" ")[0].slice(0, 5).toLowerCase(), aw[f]]);
      const all = this.x.s.mod.preset === "auto" ? [...bars, ...fam] : bars, bw = W / all.length;
      g.font = "18px ui-monospace, monospace"; g.textAlign = "center";
      all.forEach(([k, v], i) => {
        const fill = i >= bars.length ? "#C4B5E5" : "#BCE3CD";
        g.fillStyle = "rgba(232,230,222,0.08)"; g.fillRect(i * bw + 4, 6, bw - 8, H - 34);
        g.fillStyle = fill; const hh = Math.max(0, Math.min(1, v)) * (H - 34); g.fillRect(i * bw + 4, H - 28 - hh, bw - 8, hh);
        g.fillStyle = "#9a9c9e"; g.fillText(k, i * bw + bw / 2, H - 6);
      });
    };
    draw();
  }

  build() {
    const x = this.x, s = x.s, b = this.body, sup = support(), sel = () => x.editor.objects.find(o => o.id === x.editor.sel);
    b.replaceChildren();
    // folding: top sections and nested "more" folds; which ones are open survives rebuilds
    let cur: HTMLElement = b, top: HTMLElement = b;
    const fold = (title: string, def: boolean, parent: HTMLElement, cls: string, note?: string) => {
      const d = h("details", { class: cls, title: note ?? "" }, h("summary", {}, title)) as HTMLDetailsElement; d.open = this.folds.get(title) ?? def;
      d.addEventListener("toggle", () => this.folds.set(title, d.open)); parent.append(d); return d;
    };
    const sec = (title: string, note?: string, open = true) => { top = cur = fold(title, open, b, "sec", note); };
    const sub = (title: string) => { cur = fold(title, false, top, "sub"); };
    const change = () => { x.apply(); };

    // ---------------- Audio Morphogenesis ----------------
    sec("Audio morphogenesis", "Music moves the agents themselves: beats travel out from the food the colony holds, hits throw out branches, build-ups grow a flowering bush. Nothing is captured until you choose a source; analysis stays on this device.");
    cur.append(toggle("Enable audio", s.audioOn, v => { s.audioOn = v; if (!v) x.input.stop(); change(); this.build(); }));
    if (s.audioOn) {
      const srcBtns = h("div", { class: "btns" },
        h("button", { class: "btn", type: "button", onclick: async () => { const f = await pickFile("audio/*,.wav,.mp3,.ogg,.flac,.m4a,.aac,.opus"); if (!f) return; try { await x.input.useFile(f, s.volume); } catch (e) { toast((e as Error).message, 5000); } this.build(); } }, "Local file"),
        sup.mic ? h("button", { class: "btn primary", type: "button", title: "Listens to what your computer is playing (e.g. Spotify) without sharing a tab: uses a system-audio input if you have one, otherwise the microphone", onclick: async () => { try { await x.input.detect(); } catch (e) { toast((e as Error).message, 5000); } this.build(); } }, "Detect audio") : null,
        sup.mic ? h("button", { class: "btn", type: "button", onclick: async () => { try { await x.input.useMic(); } catch (e) { toast((e as Error).message, 5000); } this.build(); } }, "Microphone") : null,
        sup.tab ? h("button", { class: "btn", type: "button", title: "Share a browser tab with its audio, or a screen with system audio where your browser and OS support it", onclick: async () => { try { await x.input.useTab(); } catch (e) { toast((e as Error).message, 7000); } this.build(); } }, "Tab / system audio") : null,
        x.input.kind ? h("button", { class: "btn", type: "button", onclick: async () => { await x.input.stop(); this.build(); } }, "Stop capture") : null);
      cur.append(srcBtns, h("p", { class: "note", "data-status": "", title: "Tab/system audio depends on your browser and OS (desktop Chrome and Edge share tab audio; system audio varies). DRM-protected apps may block it; nothing here connects to streaming services." }, x.input.status));
      if (!sup.tab) cur.append(h("p", { class: "note" }, "Tab/system audio is not available in this browser: use a file or the microphone."));
      if (x.input.kind === "file" && x.input.el) {
        const el = x.input.el, seek = h("input", { type: "range", min: 0, max: 1000, value: "0", "aria-label": "Seek", oninput: () => { if (el.duration) el.currentTime = (+seek.value / 1000) * el.duration; } }) as HTMLInputElement;
        const upd = () => { if (!seek.isConnected) return el.removeEventListener("timeupdate", upd); if (el.duration) seek.value = String(Math.round((el.currentTime / el.duration) * 1000)); };
        el.addEventListener("timeupdate", upd);
        cur.append(h("div", { class: "btns" }, h("button", { class: "btn", type: "button", onclick: () => (el.paused ? el.play() : el.pause()) }, "Play / pause"),
          h("button", { class: "btn", type: "button", "aria-pressed": String(el.loop), onclick: (e: Event) => { el.loop = !el.loop; (e.currentTarget as HTMLElement).setAttribute("aria-pressed", String(el.loop)); } }, "Loop")),
          h("div", { class: "row" }, h("label", {}, "Position"), h("span"), seek),
          slider("Monitor volume (not analysis)", s.volume, 0, 1, 0.01, v => { s.volume = v; x.input.setVolume(v); change(); }, v => `${Math.round(v * 100)}%`));
      }
      this.meters = h("canvas", { class: "meters", width: 560, height: 120, "aria-label": "Live audio feature meters" }); cur.append(this.meters);
      const m = s.mod, am = m.amounts;
      cur.append(h("div", { class: "row" }, h("label", {}, "Response")),
        chips(["auto", ...FAMILIES, "custom"] as const, m.preset, v => { m.preset = v as Family | "auto" | "custom"; if (v !== "auto" && v !== "custom") m.routes = presetRoutes(v as Family); change(); this.build(); }, v => (v === "auto" ? "Auto" : v === "custom" ? "Custom" : FAMILY_LABEL[v as Family])),
        slider("Intensity", m.master, 0, 1, 0.01, v => { m.master = v; change(); }, pct),
        slider("Physical influence (simulation)", m.physical, 0, 1, 0.01, v => { m.physical = v; change(); }, pct),
        slider("Visual influence (render only)", m.visual, 0, 1, 0.01, v => { m.visual = v; change(); }, pct),
        h("div", { class: "row", title: "Subtle: gentle growth. Preserve network: never erases established connections. Aggressive: weak paths thin and the network may restructure." }, h("label", {}, "Strength")),
        chips(["0", "1", "2"], String(m.strength), v => { m.strength = +v as 0 | 1 | 2; change(); }, v => ["Subtle", "Preserve network", "Aggressive"][+v]),
        h("div", { class: "row", title: "Local: each sound grows near its own region of the organism. Anywhere: on any living part. Both: alternating." }, h("label", {}, "Where")),
        chips(["local", "global", "both"] as const, m.spatial, v => { m.spatial = v; change(); }, v => ({ local: "Local", global: "Anywhere", both: "Both" })[v]),
        h("p", { class: "note" }, "Sound grows from the network that is already there."),
        h("div", { class: "btns" }, h("button", { class: "btn", type: "button", title: "Clears the dish and starts a new organism from spores", onclick: () => { if (confirm("Seed a new organism? The current slime is cleared.")) x.reseed(); } }, "Seed a new organism…")),
        slider("Pumping (hubs contract on the beat)", m.contract, 0, 1, 0.01, v => { m.contract = v; change(); }, pct),
        slider("Canvas ripples (picture only)", m.warp, 0, 1, 0.01, v => { m.warp = v; change(); }, pct),
        h("p", { class: "note" }, "Amounts (families blend):"),
        ...([["percussion", "Branching (percussion)"], ["bloom", "Bloom"], ["pulse", "Pulse"], ["fracture", "Fracture"], ["atmosphere", "Atmosphere"], ["chop", "Sample chop"]] as [Family, string][])
          .map(([f, l]) => slider(l, am[f], 0, 1, 0.01, v => { am[f] = v; change(); }, pct)),
        toggle("Fast response (simulation ≥ 4× while on)", s.fast, v => { s.fast = v; change(); }));
      sub("Advanced");
      const num = (label: string, k: "fusionR" | "persistence" | "reinforce" | "budget" | "shootSpeed" | "branch" | "angular" | "bloomRate" | "curl" | "extent" | "drift" | "sigSpeed" | "sigAtten" | "chopContract" | "flow" | "segments" | "ripple" | "rippleR" | "cohesion" | "tipDisperse" | "conversion", min: number, max: number, step: number, fmt: (v: number) => string, tip = "") => { const r = slider(label, m[k], min, max, step, v => { m[k] = v; change(); }, fmt); r.title = tip; return r; };
      cur.append(h("p", { class: "note" }, "Nodal signals (waves start at the food the organism holds and travel through it)"),
        num("Signal speed", "sigSpeed", 30, 300, 5, v => `${v} cells/s`, "How fast a beat travels from each node through the veins"),
        num("Signal reach", "sigAtten", 40, 400, 10, v => `${v} cells`, "Distance over which a wave fades (attenuation length)"));
      cur.append(h("p", { class: "note" }, "Transport (packets of real biomass pumped from each hub)"),
        num("Flow speed", "flow", 10, 120, 1, v => `${v} cells/s`, "How fast a packet travels down a tube"),
        num("Segmentation", "segments", 1, 4, 1, v => `${v} per exit`, "Packets each exit splits a contraction into"),
        num("Cohesion", "cohesion", 0.1, 1, 0.01, pct, "How tightly a packet's agents keep together"),
        num("Tip dispersion", "tipDisperse", 0, 1, 0.01, pct, "How widely a packet scatters where a tube ends"),
        num("Growth conversion", "conversion", 0, 1, 0.01, pct, "How much new growth a dispersed packet feeds at a tip"),
        num("Ripple strength", "ripple", 0, 1.5, 0.01, pct, "How hard the beat's ripple from the middle moves the agents it passes (simulation)"),
        num("Ripple radius", "rippleR", 30, 220, 5, v => `${v} cells`, "How far the beat's ripple from the middle reaches"));
      cur.append(h("p", { class: "note" }, "Shoots and fusion"),
        toggle("Fusion (shoots join nearby branches)", m.fusion, v => { m.fusion = v; change(); }),
        num("Fusion radius", "fusionR", 2, 6, 0.5, v => `${v} cells`), num("Shoot speed", "shootSpeed", 0.3, 2.5, 0.05, v => `${v.toFixed(2)} cells/tick`),
        num("Branching / fragmentation", "branch", 0, 1, 0.01, pct), num("Chop angularity (direction changes)", "angular", 0, 1, 0.01, pct), num("Chop contraction", "chopContract", 0, 1, 0.01, pct, "How hard agents draw in behind each chopped fragment"),
        num("Reinforcement", "reinforce", 0, 1, 0.01, pct, "How strongly supported, fused paths thicken into primary veins"),
        num("Persistence", "persistence", 5, 60, 1, v => `${v} s`, "How long a path or bloom holds without support or music"),
        num("New-agent budget", "budget", 0, 400, 10, v => (v ? `${v}/s` : "recruit only"), "Agents a shoot may add per second (bounded by the population cap); 0 = only existing agents are recruited"),
        h("p", { class: "note" }, "Bloom"),
        num("Bloom growth rate", "bloomRate", 0.3, 2.5, 0.05, v => `×${v.toFixed(2)}`), num("Petal curvature", "curl", 0, 3, 0.05, v => `×${v.toFixed(2)}`), num("Max extent", "extent", 20, 160, 5, v => `${v} cells`),
        h("p", { class: "note" }, "Atmosphere: food drift (never in Laboratory or Competition)"),
        toggle("Food drifts gently (visual only)", m.driftVisual, v => { m.driftVisual = v; change(); }),
        toggle("Food drifts physically (the slime adapts)", m.driftPhysical, v => { m.driftPhysical = v; change(); }),
        num("Drift radius", "drift", 0.01, 0.03, 0.001, v => `${(v * 100).toFixed(1)}% of the dish`),
        h("p", { class: "note" }, "Envelopes"),
        slider("Attack", m.attackScale, 0.25, 4, 0.05, v => { m.attackScale = v; change(); }, v => `×${v.toFixed(2)}`),
        slider("Release", m.releaseScale, 0.25, 4, 0.05, v => { m.releaseScale = v; change(); }, v => `×${v.toFixed(2)}`),
        slider("Return to baseline after silence", m.silenceReturn, 0.3, 10, 0.1, v => { m.silenceReturn = v; change(); }, v => `${v.toFixed(1)} s`),
        toggle("Diagnostics", this.diag, v => { this.diag = v; this.build(); }));
      if (this.diag) { const pre = h("pre", { class: "formula", "aria-live": "off" }); const upd = () => { if (!pre.isConnected) return; pre.textContent = x.diagnostics(); setTimeout(upd, 500); }; cur.append(pre); upd(); }
      cur.append(this.matrix());
    }

    // ---------------- Symbols (on-canvas editor) ----------------
    sec("Symbols", "Place words, shapes and images on the dish. Each one is a guide the slime grows into: its status is measured coverage, not a drawn overlay. Artistic, not biological.");
    const st = s.sym, ed = x.editor, d = this.draft;
    cur.append(toggle("Enable symbols", st.enabled, v => { st.enabled = v; x.resetCueClock(); change(); this.build(); }));
    if (st.enabled) {
      cur.append(h("div", { class: "row" }, h("label", {}, "Content")), chips(["text", "shape", "custom"] as const, d.kind, v => { d.kind = v; this.build(); }, v => ({ text: "Words", shape: "Symbol", custom: "Image / SVG" })[v]));
      if (d.kind === "text") {
        const ta = h("textarea", { rows: 2, maxlength: 80, "aria-label": "Text to place (new line = new line)", oninput: () => { d.text = ta.value; } }, d.text) as HTMLTextAreaElement;
        cur.append(h("div", { class: "row text" }, h("label", {}, "Text"), ta),
          h("div", { class: "btns" }, h("button", { class: "btn", type: "button", onclick: () => { const set = [...(st.allowed.replace(/\s/g, "") || "A")]; d.text = set[Math.floor(Math.random() * set.length)]; this.build(); } }, "Random letter"),
            h("button", { class: "btn", type: "button", onclick: () => { d.text = WORDS[Math.floor(Math.random() * WORDS.length)]; this.build(); } }, "Random word")));
      } else if (d.kind === "shape") {
        cur.append(h("div", { class: "row" }, h("label", {}, "Symbol"), h("select", { "aria-label": "Symbol", onchange: (e: Event) => { d.proc = (e.target as HTMLSelectElement).value as Proc; } }, ...PROCEDURAL.map(p => h("option", { value: p, selected: d.proc === p }, p)))),
          h("div", { class: "btns" }, h("button", { class: "btn", type: "button", onclick: () => { d.proc = PROCEDURAL[Math.floor(Math.random() * PROCEDURAL.length)]; this.build(); } }, "Random symbol")));
      } else {
        cur.append(h("div", { class: "btns" },
          h("button", { class: "btn", type: "button", onclick: async () => { const f = await pickFile(".svg,image/svg+xml"); if (!f) return; try { if (f.size > 200_000) throw new Error("SVG is larger than 200 kB"); d.custom = maskToCustom(svgMask(await f.text(), 120)); toast("Shape loaded (geometry only; scripts and links are refused)"); this.build(); } catch (e) { toast(`Shape refused: ${(e as Error).message}`, 5000); } } }, "Load SVG"),
          h("button", { class: "btn", type: "button", onclick: async () => { const f = await pickFile("image/png,image/jpeg,image/webp"); if (!f) return; try { d.custom = maskToCustom(await imageMask(f, 120)); toast("Image shape loaded"); this.build(); } catch (e) { toast(`Image refused: ${(e as Error).message}`, 5000); } } }, "Load image")),
          h("p", { class: "note" }, d.custom ? `Loaded: ${d.custom.label} (${d.custom.w}×${d.custom.h})` : "SVG ≤ 200 kB (paths and basic shapes only) or an image ≤ 4 MB (dark shapes on light work best)."));
      }
      cur.append(h("div", { class: "row", title: "Recruit: only agents already on the dish grow into it. Spawn: new agents appear inside it (bounded). Both: existing agents first, new ones if growth stalls." }, h("label", {}, "Grow with")),
        chips(["recruit", "spawn", "both"] as const, d.source, v => { d.source = v; const o = sel(); if (o) ed.update(o.id, { source: v }); }, v => ({ recruit: "Existing agents", spawn: "New agents", both: "Both" })[v]),
        slider("Size", d.size, 16, 220, 1, v => { d.size = v; const o = sel(); if (o && !o.locked) ed.update(o.id, { size: v }); }, v => `${v} cells`),
        slider("Lifetime once grown", d.life, 5, 300, 5, v => { d.life = v; const o = sel(); if (o) ed.update(o.id, { life: v }); }, v => `${v} s`),
        toggle("Hold permanently", d.hold, v => { d.hold = v; const o = sel(); if (o) ed.update(o.id, { hold: v }); }),
        toggle("Regrow after it dissolves", d.regen, v => { d.regen = v; const o = sel(); if (o) ed.update(o.id, { regen: v }); }),
        slider("Growth speed", st.speed, 0.25, 2, 0.05, v => { st.speed = v; change(); }, v => `×${v.toFixed(2)}`),
        h("div", { class: "row" }, h("label", {}, "Palette"), h("span", {}, chips(["inherit", "custom"] as const, d.color ? "custom" : "inherit", v => { d.color = v === "custom" ? d.color ?? "#E9D5A6" : null; const o = sel(); if (o) ed.update(o.id, { color: d.color }); this.build(); }, v => (v === "inherit" ? "Inherit" : "Custom")),
          d.color ? h("input", { type: "color", value: d.color, "aria-label": "Symbol colour", onchange: (e: Event) => { d.color = (e.target as HTMLInputElement).value; const o = sel(); if (o) ed.update(o.id, { color: d.color }); } }) : null)),
        h("div", { class: "btns" },
          h("button", { class: "btn primary", type: "button", title: "A ghost follows the pointer: click (or tap) the dish to place it. [ ] size, R rotate, Enter place, Esc cancel.", onclick: () => this.place() }, "Place on canvas"),
          h("button", { class: "btn", type: "button", disabled: !ed.canUndo, onclick: () => ed.undo() }, "Undo"), h("button", { class: "btn", type: "button", disabled: !ed.canRedo, onclick: () => ed.redo() }, "Redo")),
        h("p", { class: "note", "data-placing": "" }, ed.placing ? "Placing: click or tap the dish (Esc cancels)." : "Select an object on the canvas to move it, drag the square handle to resize, the round one to rotate. Delete removes it, Ctrl+D duplicates."));
      const list = h("div", { class: "objlist" });
      for (const o of ed.objects) {
        const on = o.id === ed.sel, lab = o.kind === "text"
          ? h("input", { type: "text", value: o.text.replace(/\n/g, " / "), maxlength: 80, "aria-label": `Text of object ${o.id}`, disabled: o.locked, onchange: (e: Event) => { try { ed.update(o.id, { text: (e.target as HTMLInputElement).value.replace(/ \/ /g, "\n") }); } catch (er) { toast((er as Error).message); this.build(); } } })
          : h("span", {}, ed.label(o));
        list.append(h("div", { class: "obj" + (on ? " sel" : "") },
          h("button", { type: "button", class: "mini", "aria-label": `Select ${ed.label(o)}`, "aria-pressed": String(on), onclick: () => { ed.sel = on ? null : o.id; Object.assign(d, { size: o.size, source: o.source, life: o.life, hold: o.hold, regen: o.regen, color: o.color }); this.build(); x.host.dirty(); } }, on ? "●" : "○"),
          lab, h("small", { "data-objstat": String(o.id) }, ed.statusText(o)),
          h("button", { type: "button", class: "mini", title: "Duplicate", "aria-label": `Duplicate ${ed.label(o)}`, onclick: () => { try { ed.duplicate(o.id); } catch (er) { toast((er as Error).message); } } }, "⧉"),
          h("button", { type: "button", class: "mini", title: o.locked ? "Unlock" : "Lock", "aria-pressed": String(o.locked), "aria-label": `${o.locked ? "Unlock" : "Lock"} ${ed.label(o)}`, onclick: () => ed.update(o.id, { locked: !o.locked }) }, o.locked ? "🔒" : "🔓"),
          h("button", { type: "button", class: "mini", title: "Grow again", "aria-label": `Grow ${ed.label(o)} again`, onclick: () => ed.regrow(o.id) }, "↻"),
          h("button", { type: "button", class: "mini", title: "Remove (the slime stays and moves on)", "aria-label": `Remove ${ed.label(o)}`, disabled: o.locked, onclick: () => ed.remove(o.id) }, "×")));
        if (on) list.append(slider("Rotation", Math.round(((o.rot * 180) / Math.PI) % 360), -180, 180, 1, v => { if (!o.locked) ed.update(o.id, { rot: (v * Math.PI) / 180 }); }, v => `${v}°`));
      }
      cur.append(ed.objects.length ? list : h("p", { class: "note" }, "No objects yet. Choose content and press “Place on canvas”."),
        h("div", { class: "btns" }, ed.objects.length ? h("button", { class: "btn", type: "button", onclick: () => { if (confirm("Remove every placed object? (Undo brings them back.)")) ed.clear(); } }, "Remove all") : null));
      sub("Advanced symbol settings");
      cur.append(h("div", { class: "row" }, h("label", {}, "Method")), chips(["guidance", "scaffold", "emergence"] as Method[], st.method, v => { st.method = v; change(); this.build(); }, v => ({ guidance: "Chemical guidance", scaffold: "Scaffold", emergence: "Pure emergence (experimental)" })[v]),
        h("p", { class: "note" }, { guidance: "The whole shape emits an attractant.", scaffold: "A moving segment of the stroke guides the agents (automatic symbols).", emergence: "Experimental: no guidance for automatic symbols; the colony is compared with letters and shapes. A similarity score, never a reading." }[st.method]),
        slider("Guidance strength", st.influence, 0, 2, 0.01, v => { st.influence = v; change(); }, v => v.toFixed(2)),
        slider("Guide shown (visual)", st.visual, 0, 1, 0.01, v => { st.visual = v; change(); }, pct),
        slider("Grown at coverage", st.mature, 0.3, 0.95, 0.01, v => { st.mature = v; change(); }, pct),
        toggle("Music deforms the guide (audio-reactive strength)", st.audioReactive, v => { st.audioReactive = v; change(); }),
        toggle("Debug overlay (marked, never exported)", st.debug, v => { st.debug = v; change(); }),
        h("p", { class: "note", "data-symstatus": "" }, ""));
      sub("Automatic symbols (sequences, collage, cues, audio triggers)");
      if (st.content !== "text") st.content = "random";   // the text is either chosen at random or pasted (older saved choices fall back to random)
      cur.append(h("div", { class: "row" }, h("label", {}, "Text")), chips(["random", "text"] as Content[], st.content, v => { st.content = v; change(); this.build(); }, v => ({ random: "Random", text: "Pasted" })[v as "random" | "text"]));
      if (st.content === "random" || st.method === "emergence") cur.append(textRow("Random from these characters", st.allowed, 60, v => { st.allowed = v; change(); }));
      if (st.content === "text") cur.append(textRow("Paste text (one word per symbol)", st.text, 400, v => { st.text = v; change(); }));
      cur.append(slider("Size", st.size, 30, 160, 1, v => { st.size = v; change(); }, v => `${v} cells`),
        slider("Grow", st.life.grow, 2, 60, 0.5, v => { st.life.grow = v; change(); }, sec1), slider("Hold", st.life.hold, 0, 90, 0.5, v => { st.life.hold = v; change(); }, sec1),
        slider("Dissolve", st.life.dissolve, 1, 60, 0.5, v => { st.life.dissolve = v; change(); }, sec1),
        slider("Active at once", st.maxActive, 1, 6, 1, v => { st.maxActive = v; change(); }),
        toggle("Regenerate when one dissolves", st.regenerate, v => { st.regenerate = v; change(); }),
        h("div", { class: "row" }, h("label", {}, "Trigger")),
        chips(["manual", "interval", "random", "onset", "beat", "section", "chop", "cues"] as SymTrigger[], st.trigger, v => { st.trigger = v; x.resetCueClock(); change(); this.build(); }, v => ({ manual: "Manual only", interval: "Interval", random: "Random", onset: "Onset", beat: "Beat", section: "Section", chop: "Chop", cues: "Cue sheet" })[v]));
      if (st.trigger === "interval" || st.trigger === "random") cur.append(slider(st.trigger === "interval" ? "Every" : "About every", st.interval, 2, 120, 1, v => { st.interval = v; change(); }, sec1));
      if (["onset", "beat", "section", "chop"].includes(st.trigger) && !s.audioOn) cur.append(h("p", { class: "note" }, "This trigger listens to Audio morphogenesis: enable audio above."));
      if (st.trigger === "cues") cur.append(h("div", { class: "btns" }, h("button", { class: "btn", type: "button", onclick: async () => {
        const f = await pickFile(".json,.csv,.txt,application/json,text/csv"); if (!f) return;
        try { if (f.size > 500_000) throw new Error("Cue file is larger than 500 kB"); x.setCues(parseCues(await f.text()), f.name); toast(`${x.cues.length} cues loaded`); this.build(); } catch (e) { toast(`Cue file refused: ${(e as Error).message}`, 5000); }
      } }, "Load cue sheet")), h("p", { class: "note" }, x.cues.length ? `${x.cueName}: ${x.cues.length} cues, timed to the local audio file (or to when symbols were enabled).` : "JSON [{\"t\":12.5,\"text\":\"BLOOM\",\"dur\":20}] or CSV lines t,text,dur. Your own words only; no lyrics are fetched."));
      cur.append(h("div", { class: "btns" }, h("button", { class: "btn", type: "button", title: "Grow an automatic symbol now (G)", onclick: () => x.request(null) }, "Grow one now (G)"), h("button", { class: "btn", type: "button", onclick: () => x.clearSymbols() }, "Clear automatic symbols")));
    }

    // ---------------- recording / offline ----------------
    sec("Recording", "● Rec (top right) records the canvas without controls. Audio is added only if you opt in, and only from the source you chose.", false);
    cur.append(toggle("Include the audio source in ● Rec", s.recordAudio, v => { s.recordAudio = v; change(); }));
    const ostat = h("p", { class: "progress", "aria-live": "polite" });
    const opt = { res: 1080 as 720 | 1080 | 2160, fps: 30, maxSec: 120, markers: false };
    sub("Offline render from an audio file");
    cur.append(h("p", { class: "note" }, "Rendered frame by frame in sync with the file (not in real time), then saved with the original audio."),
      h("div", { class: "row" }, h("label", {}, "Resolution"), chips(["720", "1080", "2160"], "1080", v => (opt.res = +v as 720 | 1080 | 2160), v => (v === "2160" ? "4K" : `${v}p`))),
      h("div", { class: "row" }, h("label", {}, "Frame rate"), chips(["24", "30", "60"], "30", v => (opt.fps = +v))),
      slider("Duration cap", opt.maxSec, 5, 600, 5, v => (opt.maxSec = v), v => `${v} s`),
      toggle("Burn in sync markers (testing)", false, v => (opt.markers = v)),
      h("div", { class: "btns" }, h("button", { class: "btn", type: "button", onclick: async () => { const f = await pickFile("audio/*,.wav,.mp3,.ogg,.flac,.m4a,.aac,.opus"); if (f) this.hooks.offline(f, opt, ostat); } }, "Render from audio file…"),
        h("button", { class: "btn", type: "button", onclick: () => this.hooks.cancelOffline() }, "Cancel")), ostat);

    // ---------------- presets ----------------
    sec("Presets", "Settings only (no audio). Saved on this device, versioned.", false);
    const list = h("div", { class: "chips" });
    const presets = (): Record<string, unknown> => { try { return JSON.parse(localStorage.getItem(PRESETS_KEY) ?? "{}"); } catch { return {}; } };
    for (const name of Object.keys(presets())) list.append(h("button", { type: "button", onclick: () => { Object.assign(x.s, migrate(presets()[name])); change(); this.build(); toast(`Loaded ${name}`); } }, name),
      h("button", { type: "button", "aria-label": `Delete ${name}`, onclick: () => { const p = presets(); delete p[name]; localStorage.setItem(PRESETS_KEY, JSON.stringify(p)); this.build(); } }, "×"));
    cur.append(h("div", { class: "btns" },
      h("button", { class: "btn", type: "button", onclick: () => { const n = prompt("Preset name", "My experiment"); if (!n) return; const p = presets(); p[n.slice(0, 40)] = x.s; localStorage.setItem(PRESETS_KEY, JSON.stringify(p)); this.build(); } }, "Save preset"),
      h("button", { class: "btn", type: "button", onclick: () => { const a = document.createElement("a"); a.href = URL.createObjectURL(new Blob([JSON.stringify(x.s, null, 1)], { type: "application/json" })); a.download = "slime-experimental-preset.json"; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 4000); } }, "Export"),
      h("button", { class: "btn", type: "button", onclick: async () => { const f = await pickFile(".json,application/json"); if (!f) return; try { if (f.size > 200_000) throw new Error("too large"); const was = { a: x.s.audioOn, s: x.s.sym.enabled }; Object.assign(x.s, migrate(JSON.parse(await f.text()))); x.s.audioOn = was.a; x.s.sym.enabled = was.s; change(); this.build(); toast("Preset imported"); } catch (e) { toast(`Not a preset: ${(e as Error).message}`); } } }, "Import"),
      h("button", { class: "btn", type: "button", title: "Stop capture, clear symbols, return the simulation to its ordinary behaviour", onclick: async () => { await x.shutdown(false); Object.assign(x.s, DEFAULT_EXP()); change(); this.build(); toast("Experimental module reset"); } }, "Reset module")), list);
    this.indicator();
  }

  private matrix() {
    const x = this.x, s = x.s.mod, d = h("details", { class: "adv" }, h("summary", {}, "Modulation matrix (advanced)"));
    d.append(h("p", { class: "note" }, "Each route: source feature → destination, signed depth, curve, threshold, attack/release, region and trigger. Editing switches to Custom. Physical destinations change the simulation, visual ones only the picture."));
    const edit = () => { if (s.preset !== "custom") { s.routes = x.mod.routes().map(r => ({ ...r })); s.preset = "custom"; } };
    const rows = h("div", { class: "routes" });
    const routes = s.preset === "custom" ? s.routes : x.mod.routes();
    routes.forEach((r, i) => {
      const sel = <K extends keyof Route>(k: K, opts: readonly string[], label: string) => h("select", { "aria-label": `Route ${i + 1} ${label}`, onchange: (e: Event) => { edit(); (s.routes[i] as unknown as Record<string, unknown>)[k] = (e.target as HTMLSelectElement).value; x.apply(); this.build(); } }, ...opts.map(o => h("option", { value: o, selected: String(r[k]) === o }, o)));
      const num = (k: "depth" | "threshold" | "attack" | "release" | "cooldown", min: number, max: number, step: number) => h("input", { type: "number", min, max, step, value: String(+(+r[k]).toFixed(3)), "aria-label": `Route ${i + 1} ${k}`, onchange: (e: Event) => { edit(); s.routes[i][k] = Math.min(max, Math.max(min, +(e.target as HTMLInputElement).value || 0)); x.apply(); } });
      rows.append(h("div", { class: "route" + ((PHYS as readonly string[]).includes(r.dst) ? " phys" : " vis") },
        sel("src", SOURCES, "source"), h("span", {}, "→"), sel("dst", DESTS, "destination"), num("depth", -1, 1, 0.05),
        sel("curve", ["lin", "exp", "thresh"], "curve"), num("threshold", 0, 0.95, 0.05), num("attack", 0.005, 5, 0.005), num("release", 0.02, 10, 0.01),
        sel("region", ["all", "maskA", "maskB", "maskC", "biomass", "event"], "region"), sel("trigger", ["continuous", "onset", "beat", "section", "manual"], "trigger"), num("cooldown", 0, 10, 0.05),
        h("label", { class: "mute" }, h("input", { type: "checkbox", checked: !!r.mute, "aria-label": `Mute route ${i + 1}`, onchange: (e: Event) => { edit(); s.routes[i].mute = (e.target as HTMLInputElement).checked; x.apply(); } }), "mute"),
        h("button", { type: "button", class: "mini", "aria-label": `Delete route ${i + 1}`, onclick: () => { edit(); s.routes.splice(i, 1); x.apply(); this.build(); } }, "×")));
    });
    d.append(h("div", { class: "route head" }, ...["source", "", "dest", "depth", "curve", "thr", "att s", "rel s", "region", "trigger", "cool s", "", ""].map(t => h("span", {}, t))), rows,
      h("div", { class: "btns" }, h("button", { class: "btn", type: "button", onclick: () => { edit(); if (s.routes.length < 24) s.routes.push({ src: "rms", dst: "deposit", depth: 0.5, curve: "lin", threshold: 0.05, attack: 0.05, release: 0.3, region: "all", trigger: "continuous", cooldown: 0 }); x.apply(); this.build(); } }, "Add route")),
      slider("Manual source value", s.manual, 0, 1, 0.01, v => { s.manual = v; x.apply(); }, pct),
      h("div", { class: "btns" }, h("button", { class: "btn", type: "button", onclick: () => x.mod.fireManual() }, "Fire manual trigger")));
    const act = h("pre", { class: "formula", "aria-live": "off" });
    const upd = () => { if (!act.isConnected) return; const a = x.actual(); act.textContent = `Actual vs base (base = 1 / 0):\n${a.rows.map(([k, v]) => `${k.padEnd(18)} ${v}`).join("\n") || "at baseline"}\nVisual: ${a.vis ? Object.entries(a.vis).map(([k, v]) => `${k} ${(v as number).toFixed(2)}`).join(" · ") : "—"}`; setTimeout(upd, 400); };
    d.append(act); upd();
    return d;
  }
}
const pct = (v: number) => `${Math.round(v * 100)}%`, sec1 = (v: number) => `${v} s`;
function textRow(label: string, value: string, max: number, on: (v: string) => void) {
  const i = h("input", { type: "text", value, maxlength: max, "aria-label": label, oninput: () => on(i.value) }) as HTMLInputElement;
  return h("div", { class: "row text" }, h("label", {}, label), i);
}
