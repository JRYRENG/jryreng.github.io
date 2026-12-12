// The Experimental Features control center: a movable, collapsible panel on the left (a dismissible sheet on phones).
// Built with the same small DOM helpers as the main panel; it is rebuilt only when structure changes, never per audio frame.
import { h, slider, chips, toggle, toast, pickFile } from "../ui.ts";
import { support } from "./audio.ts";
import { FAMILIES, FAMILY_LABEL, SOURCES, DESTS, PHYS, presetRoutes, type Route, type Family } from "./modulate.ts";
import { PROCEDURAL, parseCues, type Method, type Content, type Proc } from "./symbols.ts";
import { svgMask, imageMask } from "./glyphs.ts";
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
  open = false;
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
    const x = this.x, s = x.s, b = this.body, sup = support();
    b.replaceChildren();
    const sec = (title: string, note?: string) => { b.append(h("h3", {}, title)); if (note) b.append(h("p", { class: "note" }, note)); };
    const change = () => { x.apply(); };

    // ---------------- Audio Morphogenesis ----------------
    sec("Audio morphogenesis", "Music shapes growth through bounded local changes. Off by default; nothing is captured until you choose a source. All analysis stays on this device.");
    b.append(toggle("Enable audio", s.audioOn, v => { s.audioOn = v; if (!v) x.input.stop(); change(); this.build(); }));
    if (s.audioOn) {
      const srcBtns = h("div", { class: "btns" },
        h("button", { class: "btn", type: "button", onclick: async () => { const f = await pickFile("audio/*,.wav,.mp3,.ogg,.flac,.m4a,.aac,.opus"); if (!f) return; try { await x.input.useFile(f, s.volume); } catch (e) { toast((e as Error).message, 5000); } this.build(); } }, "Local file"),
        sup.mic ? h("button", { class: "btn", type: "button", onclick: async () => { try { await x.input.useMic(); } catch (e) { toast((e as Error).message, 5000); } this.build(); } }, "Microphone") : null,
        sup.tab ? h("button", { class: "btn", type: "button", title: "Share a browser tab with its audio, or a screen with system audio where your browser and OS support it", onclick: async () => { try { await x.input.useTab(); } catch (e) { toast((e as Error).message, 7000); } this.build(); } }, "Tab / system audio") : null,
        x.input.kind ? h("button", { class: "btn", type: "button", onclick: async () => { await x.input.stop(); this.build(); } }, "Stop capture") : null);
      b.append(srcBtns, h("p", { class: "note", "data-status": "" }, x.input.status));
      if (!sup.tab) b.append(h("p", { class: "note" }, "Tab and system audio capture is not available in this browser; use a local file or the microphone."));
      b.append(h("p", { class: "note" }, "Tab/system audio depends on your browser and OS (desktop Chrome and Edge share tab audio; system audio varies). It never works for DRM-protected apps, and nothing here connects to streaming services."));
      if (x.input.kind === "file" && x.input.el) {
        const el = x.input.el, seek = h("input", { type: "range", min: 0, max: 1000, value: "0", "aria-label": "Seek", oninput: () => { if (el.duration) el.currentTime = (+seek.value / 1000) * el.duration; } }) as HTMLInputElement;
        const upd = () => { if (!seek.isConnected) return el.removeEventListener("timeupdate", upd); if (el.duration) seek.value = String(Math.round((el.currentTime / el.duration) * 1000)); };
        el.addEventListener("timeupdate", upd);
        b.append(h("div", { class: "btns" }, h("button", { class: "btn", type: "button", onclick: () => (el.paused ? el.play() : el.pause()) }, "Play / pause"),
          h("button", { class: "btn", type: "button", "aria-pressed": String(el.loop), onclick: (e: Event) => { el.loop = !el.loop; (e.currentTarget as HTMLElement).setAttribute("aria-pressed", String(el.loop)); } }, "Loop")),
          h("div", { class: "row" }, h("label", {}, "Position"), h("span"), seek),
          slider("Monitor volume (not analysis)", s.volume, 0, 1, 0.01, v => { s.volume = v; x.input.setVolume(v); change(); }, v => `${Math.round(v * 100)}%`));
      }
      this.meters = h("canvas", { class: "meters", width: 560, height: 120, "aria-label": "Live audio feature meters" }); b.append(this.meters);
      b.append(h("div", { class: "row" }, h("label", {}, "Response")),
        chips(["auto", ...FAMILIES, "custom"] as const, s.mod.preset, v => { s.mod.preset = v as Family | "auto" | "custom"; if (v !== "auto" && v !== "custom") s.mod.routes = presetRoutes(v as Family); change(); this.build(); }, v => (v === "auto" ? "Auto" : v === "custom" ? "Custom" : FAMILY_LABEL[v as Family])),
        slider("Master intensity", s.mod.master, 0, 1, 0.01, v => { s.mod.master = v; change(); }, pct),
        slider("Physical influence (simulation)", s.mod.physical, 0, 1, 0.01, v => { s.mod.physical = v; change(); }, pct),
        slider("Visual influence (render only)", s.mod.visual, 0, 1, 0.01, v => { s.mod.visual = v; change(); }, pct),
        slider("Attack", s.mod.attackScale, 0.25, 4, 0.05, v => { s.mod.attackScale = v; change(); }, v => `×${v.toFixed(2)}`),
        slider("Release", s.mod.releaseScale, 0.25, 4, 0.05, v => { s.mod.releaseScale = v; change(); }, v => `×${v.toFixed(2)}`),
        slider("Return to baseline after silence", s.mod.silenceReturn, 0.3, 10, 0.1, v => { s.mod.silenceReturn = v; change(); }, v => `${v.toFixed(1)} s`),
        h("p", { class: "note" }, "Tip: audio changes act on simulation ticks. At 2-minute duration or 2–4× speed the organism answers the music much more closely."));
      b.append(this.matrix());
    }

    // ---------------- Symbolic Growth ----------------
    sec("Symbolic growth", "Letters, words and shapes become an attractant the agents sense locally: the biomass has to grow into them, then they dissolve back. Artistic, not biological.");
    const st = s.sym;
    b.append(toggle("Enable symbols", st.enabled, v => { st.enabled = v; x.resetCueClock(); change(); this.build(); }));
    if (st.enabled) {
      b.append(h("div", { class: "row" }, h("label", {}, "Method")), chips(["guidance", "scaffold", "emergence"] as Method[], st.method, v => { st.method = v; change(); this.build(); }, v => ({ guidance: "Chemical guidance", scaffold: "Scaffold", emergence: "Pure emergence" })[v]),
        h("p", { class: "note" }, { guidance: "The whole revealed shape emits a soft attractant.", scaffold: "A short moving segment of the stroke emits: a temporary guide the agents must colonise.", emergence: "Experimental: no guidance at all. The biomass is compared with templates every 2 s and the closest match is reported, or no match." }[st.method]),
        h("div", { class: "row" }, h("label", {}, "Content")), chips(["random", "text", "procedural", "custom", "collage"] as Content[], st.content, v => { st.content = v; change(); this.build(); }, v => ({ random: "Random letters", text: "Words", procedural: "Procedural", custom: "Custom shape", collage: "Collage" })[v]));
      if (st.content === "random" || st.method === "emergence") b.append(textRow("Allowed characters", st.allowed, 60, v => { st.allowed = v; change(); }));
      if (st.content === "text") b.append(textRow("Words (one per symbol)", st.text, 120, v => { st.text = v; change(); }));
      if (st.content === "procedural" || st.content === "collage") b.append(h("div", { class: "row" }, h("label", {}, "Motif"), h("select", { "aria-label": "Motif", onchange: (e: Event) => { st.proc = (e.target as HTMLSelectElement).value as Proc | "any"; change(); } }, ...["any", ...PROCEDURAL].map(p => h("option", { value: p, selected: st.proc === p }, p)))));
      if (st.content === "custom") b.append(h("div", { class: "btns" },
        h("button", { class: "btn", type: "button", onclick: async () => { const f = await pickFile(".svg,image/svg+xml"); if (!f) return; try { if (f.size > 200_000) throw new Error("SVG is larger than 200 kB"); x.customMask = svgMask(await f.text(), st.size); toast("Shape loaded (geometry only; scripts and links are refused)"); } catch (e) { toast(`Shape refused: ${(e as Error).message}`, 5000); } } }, "Load SVG"),
        h("button", { class: "btn", type: "button", onclick: async () => { const f = await pickFile("image/png,image/jpeg,image/webp"); if (!f) return; try { x.customMask = await imageMask(f, st.size); toast("Image mask loaded"); } catch (e) { toast(`Image refused: ${(e as Error).message}`, 5000); } } }, "Load image mask")),
        h("p", { class: "note" }, x.customMask ? `Loaded: ${x.customMask.label} (${x.customMask.w}×${x.customMask.h} cells)` : "SVG ≤ 200 kB (paths and basic shapes only) or an image ≤ 4 MB."));
      b.append(slider("Physical influence (attractant)", st.influence, 0, 2, 0.01, v => { st.influence = v; change(); }, v => v.toFixed(2)),
        slider("Visual influence (guidance field shown)", st.visual, 0, 1, 0.01, v => { st.visual = v; change(); }, pct),
        slider("Size", st.size, 30, 160, 1, v => { st.size = v; change(); }, v => `${v} cells`),
        slider("Grow", st.life.grow, 2, 60, 0.5, v => { st.life.grow = v; change(); }, sec1), slider("Hold", st.life.hold, 0, 90, 0.5, v => { st.life.hold = v; change(); }, sec1),
        slider("Dissolve", st.life.dissolve, 1, 60, 0.5, v => { st.life.dissolve = v; change(); }, sec1),
        slider("Active symbols at once", st.maxActive, 1, 6, 1, v => { st.maxActive = v; change(); }),
        toggle("Regenerate when one dissolves", st.regenerate, v => { st.regenerate = v; change(); }),
        h("div", { class: "row" }, h("label", {}, "Trigger")),
        chips(["manual", "interval", "random", "onset", "beat", "section", "chop", "cues"] as SymTrigger[], st.trigger, v => { st.trigger = v; x.resetCueClock(); change(); this.build(); }, v => ({ manual: "Manual", interval: "Interval", random: "Random", onset: "Onset", beat: "Beat", section: "Section", chop: "Chop", cues: "Cue sheet" })[v]));
      if (st.trigger === "interval" || st.trigger === "random") b.append(slider(st.trigger === "interval" ? "Every" : "About every", st.interval, 2, 120, 1, v => { st.interval = v; change(); }, sec1));
      if (["onset", "beat", "section", "chop"].includes(st.trigger) && !s.audioOn) b.append(h("p", { class: "note" }, "This trigger listens to Audio morphogenesis: enable audio above."));
      if (st.trigger === "cues") b.append(h("div", { class: "btns" }, h("button", { class: "btn", type: "button", onclick: async () => {
        const f = await pickFile(".json,.csv,.txt,application/json,text/csv"); if (!f) return;
        try { if (f.size > 500_000) throw new Error("Cue file is larger than 500 kB"); x.setCues(parseCues(await f.text()), f.name); toast(`${x.cues.length} cues loaded`); this.build(); } catch (e) { toast(`Cue file refused: ${(e as Error).message}`, 5000); }
      } }, "Load cue sheet")), h("p", { class: "note" }, x.cues.length ? `${x.cueName}: ${x.cues.length} cues, timed to the local audio file (or to when symbols were enabled).` : "JSON [{\"t\":12.5,\"text\":\"BLOOM\",\"dur\":20}] or CSV lines t,text,dur. Your own words only; no lyrics are fetched."));
      b.append(toggle("Audio-reactive strength", st.audioReactive, v => { st.audioReactive = v; change(); }),
        toggle("Debug overlay (marked, never exported)", st.debug, v => { st.debug = v; change(); }),
        h("div", { class: "btns" }, h("button", { class: "btn primary", type: "button", title: "Grow a symbol now (G)", onclick: () => x.request(null) }, "Grow now (G)"), h("button", { class: "btn", type: "button", onclick: () => x.clearSymbols() }, "Clear symbols")),
        h("p", { class: "note", "data-symstatus": "" }, ""));
    }

    // ---------------- recording / offline ----------------
    sec("Recording", "● Rec (top right) records the canvas without controls. Audio is added only if you opt in, and only from the source you chose.");
    b.append(toggle("Include the audio source in ● Rec", s.recordAudio, v => { s.recordAudio = v; change(); }));
    const ostat = h("p", { class: "progress", "aria-live": "polite" });
    const opt = { res: 1080 as 720 | 1080 | 2160, fps: 30, maxSec: 120, markers: false };
    b.append(h("p", { class: "note" }, "Offline render: pick a local audio file; it is decoded once, analysed into timestamped features and rendered tick-exact at the chosen frame rate (not in real time), then muxed with the original audio where this browser can encode it."),
      h("div", { class: "row" }, h("label", {}, "Resolution"), chips(["720", "1080", "2160"], "1080", v => (opt.res = +v as 720 | 1080 | 2160), v => (v === "2160" ? "4K" : `${v}p`))),
      h("div", { class: "row" }, h("label", {}, "Frame rate"), chips(["24", "30", "60"], "30", v => (opt.fps = +v))),
      slider("Duration cap", opt.maxSec, 5, 600, 5, v => (opt.maxSec = v), v => `${v} s`),
      toggle("Burn in sync markers (testing)", false, v => (opt.markers = v)),
      h("div", { class: "btns" }, h("button", { class: "btn", type: "button", onclick: async () => { const f = await pickFile("audio/*,.wav,.mp3,.ogg,.flac,.m4a,.aac,.opus"); if (f) this.hooks.offline(f, opt, ostat); } }, "Render from audio file…"),
        h("button", { class: "btn", type: "button", onclick: () => this.hooks.cancelOffline() }, "Cancel")), ostat);

    // ---------------- presets ----------------
    sec("Presets", "Settings only (no audio). Saved on this device, versioned.");
    const list = h("div", { class: "chips" });
    const presets = (): Record<string, unknown> => { try { return JSON.parse(localStorage.getItem(PRESETS_KEY) ?? "{}"); } catch { return {}; } };
    for (const name of Object.keys(presets())) list.append(h("button", { type: "button", onclick: () => { Object.assign(x.s, migrate(presets()[name])); change(); this.build(); toast(`Loaded ${name}`); } }, name),
      h("button", { type: "button", "aria-label": `Delete ${name}`, onclick: () => { const p = presets(); delete p[name]; localStorage.setItem(PRESETS_KEY, JSON.stringify(p)); this.build(); } }, "×"));
    b.append(h("div", { class: "btns" },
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
