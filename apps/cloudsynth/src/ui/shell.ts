// The floating interface around the sky: mode dock with transport and readout, the Sculpt tool bar,
// sky tabs, top-bar actions, the project menu, keyboard shortcuts and autosave.
import type { App, Mode, Tool } from "../app.ts";
import { h, toast, hint } from "./dom.ts";
import { icon } from "./icons.ts";
import { renderPanel } from "./panels.ts";
import { openMenu } from "./menu.ts";
import { bindKeyboard } from "../input/keyboard.ts";
import { saveProject, saveCheckpoint } from "../io/persistence.ts";
import { noteName } from "../music/theory.ts";

export const MODES: { id: Mode; label: string; icon: string; key: string }[] = [
  { id: "sculpt", label: "Sculpt", icon: "sculpt", key: "1" },
  { id: "compose", label: "Compose", icon: "compose", key: "2" },
  { id: "perform", label: "Perform", icon: "perform", key: "3" },
  { id: "visualize", label: "Visualize", icon: "visualize", key: "4" },
  { id: "lab", label: "Laboratory", icon: "lab", key: "5" },
  { id: "cinema", label: "Cinema", icon: "cinema", key: "6" },
];
const TOOLS: (Tool | "|")[] = ["paint", "erase", "wind", "heat", "moisture", "|", "cloud", "vortex", "lightning", "star", "|", "sun", "moon", "select"];
const TOOL_LABEL: Record<Tool, string> = {
  paint: "Paint cloud", erase: "Eraser: wipes cloud and deletes any star, cloud or vortex it touches", wind: "Push wind", heat: "Heat air (updrafts, new cloud)", moisture: "Add moisture",
  cloud: "Place a cloud (drag to size)", vortex: "Place a vortex (drag right: clockwise)", lightning: "Strike lightning", star: "Add a constellation star",
  sun: "Drag the sun (time of day)", moon: "Drag the moon", select: "Select and move clouds",
};

export function initShell(app: App) {
  const body = document.body;
  const level = localStorage.getItem("cloudsynth:level") === "advanced" ? "advanced" : "simple";
  body.dataset.level = level;

  // ---------- dock ----------
  const dock = document.getElementById("dock")!;
  const modes = h("div", { class: "modes", role: "tablist", "aria-label": "Modes" });
  for (const m of MODES) {
    const b = h("button", { type: "button", role: "tab", "data-mode": m.id, title: `${m.label} (${m.key})`, "aria-selected": String(app.mode === m.id), onclick: () => setMode(m.id) }, icon(m.icon), h("span", {}, m.label));
    modes.append(b);
  }
  const playBtn = h("button", { type: "button", title: "Play / stop (Space)", "aria-label": "Play", onclick: () => (app.seq.transport.playing ? app.stop() : app.play()) }, icon("play"));
  const rewBtn = h("button", { type: "button", title: "Back to the start", "aria-label": "Rewind", onclick: () => app.rewind() }, icon("rewind"));
  const recBtn = h("button", { type: "button", title: "Record a take: what you play becomes a clip (R)", "aria-label": "Record take", onclick: () => toggleTake() }, icon("rec"));
  const frzBtn = h("button", { type: "button", title: "Freeze the last 8 bars of generated music into editable clips", "aria-label": "Freeze music", onclick: () => freeze() }, icon("freeze"));
  const tuneBtn = h("button", { type: "button", class: "tune", title: "Pad only, or the full tune: bass, melody, arpeggios, birds and percussion (B)", "aria-pressed": "false", onclick: () => toggleFull() }, icon("pad"), h("span", {}, "Pad only"));
  const transport = h("div", { class: "transport" }, rewBtn, playBtn, recBtn, frzBtn, tuneBtn);
  const readout = h("div", { class: "readout", "aria-live": "off" });
  const panelToggle = h("button", { type: "button", class: "panel-toggle", title: "Show or hide the panel (Tab)", "aria-label": "Toggle panel", onclick: () => body.classList.toggle("panel-closed") }, "☰");
  dock.append(modes, transport, readout, panelToggle);

  // ---------- tools ----------
  const tools = document.getElementById("tools")!;
  function buildTools() {
    tools.replaceChildren();
    if (app.mode === "compose") { // constellation tools: place, erase, clear
      const ct = (t: "star" | "erase", label: string, ic: string) => h("button", { type: "button", "data-tool": t, "data-label": label, "aria-label": label, "aria-pressed": String(app.composeTool === t), onclick: () => { app.composeTool = t; buildTools(); } }, icon(ic));
      tools.append(ct("star", "Place stars (click the sky)", "star"), ct("erase", "Erase stars (click or drag over them)", "eraser"), h("span", { class: "sep" }),
        h("button", { type: "button", "data-label": "Clear every star in this sky", "aria-label": "Clear all stars", onclick: () => { const n = app.sky.stars.length; if (!n) { toast("No stars to clear"); return; } app.store.update("Clear stars", p => { p.skies.find(s => s.id === p.view.sky)!.stars = []; }); toast(`Cleared ${n} star${n > 1 ? "s" : ""}. Ctrl+Z brings them back.`); } }, icon("clear")));
      return;
    }
    if (app.mode !== "sculpt") return;
    for (const t of TOOLS) {
      if (t === "|") { tools.append(h("span", { class: "sep" })); continue; }
      tools.append(h("button", { type: "button", "data-tool": t, "data-label": TOOL_LABEL[t], "aria-label": TOOL_LABEL[t], "aria-pressed": String(app.tool === t), onclick: () => { app.tool = t; buildTools(); app.emit("tool"); } }, icon(t === "erase" ? "eraser" : t)));
    }
  }

  // ---------- sky tabs ----------
  const tabs = document.getElementById("skytabs")!;
  function buildTabs() {
    tabs.replaceChildren();
    const P = app.project;
    if (P.skies.length > 1) for (const s of P.skies) {
      const ins = P.instruments.filter(i => i.skyId === s.id);
      tabs.append(h("button", { type: "button", role: "tab", "aria-selected": String(s.id === P.view.sky && !P.view.panorama), title: ins.map(i => i.name).join(", "), onclick: () => { if (P.view.panorama) app.store.update("View", p => { p.view.panorama = false; }, false); app.viewSky(s.id); } }, h("i", { style: `background:${ins[0]?.color ?? "#fff"}` }), s.name));
    }
    if (P.skies.length > 1) tabs.append(h("button", { type: "button", role: "tab", "aria-selected": String(P.view.panorama), title: "All skies side by side (P)", onclick: () => togglePanorama() }, icon("panorama"), "Panorama"));
  }
  function togglePanorama() {
    if (app.project.skies.length < 2) { hint("Panorama shows every instrument's sky side by side. Add an instrument with its own sky first (Compose → Instruments)."); return; }
    app.store.update("View", p => { p.view.panorama = !p.view.panorama; }, false); buildTabs();
  }

  // ---------- top bar ----------
  const soundBtn = document.getElementById("sound")!;
  soundBtn.classList.add("pulse");
  soundBtn.addEventListener("click", () => app.toggleSound());
  const levelBtn = document.getElementById("level")!;
  const setLevel = (l: string) => { body.dataset.level = l; levelBtn.textContent = l === "advanced" ? "Advanced" : "Simple"; localStorage.setItem("cloudsynth:level", l); };
  setLevel(level);
  levelBtn.addEventListener("click", () => setLevel(body.dataset.level === "advanced" ? "simple" : "advanced"));
  const act = (name: string, fn: (b: HTMLElement) => void) => { const b = document.querySelector<HTMLElement>(`[data-act="${name}"]`)!; b.addEventListener("click", () => fn(b)); };
  act("undo", () => undo()); act("redo", () => redo());
  act("file", b => openMenu(app, b));
  act("help", () => (document.getElementById("help") as HTMLDialogElement).showModal());
  act("hide", () => toggleClean());
  act("fullscreen", () => toggleFullscreen());

  function undo() { const l = app.store.undo(); if (l) toast(`Undid: ${l}`); }
  function redo() { const l = app.store.redo(); if (l) toast(`Redid: ${l}`); }
  function toggleClean() { body.classList.toggle("clean"); if (body.classList.contains("clean")) hint("Interface hidden. Press H or tap the top edge to bring it back."); }
  function toggleFullscreen() { if (document.fullscreenElement) document.exitFullscreen(); else document.documentElement.requestFullscreen?.().catch(() => toast("Fullscreen is not available here")); }
  document.addEventListener("pointerdown", e => { if (body.classList.contains("clean") && e.clientY < 24) body.classList.remove("clean"); });

  function setMode(m: Mode) {
    if (app.mode === "perform" && m !== "perform") app.setPerformY(0.5);
    app.mode = m; body.dataset.mode = m;
    modes.querySelectorAll("button").forEach(b => b.setAttribute("aria-selected", String(b.dataset.mode === m)));
    buildTools(); renderPanel(app);
    (document.getElementById("keys") as HTMLElement).hidden = m !== "perform";
    if (m === "cinema") hint("Cinema: the camera drifts and the interface fades. Move to the top or bottom edge for controls; H hides everything.");
    if (m === "compose" && !app.project.skies.find(s => s.id === app.project.view.sky)?.stars.length) hint("Click the sky to place stars: they form a constellation that plays in order.");
    app.emit("mode");
  }

  function toggleTake() {
    if (app.recordingTake) { const n = app.armRecord(false); recBtn.classList.remove("on"); toast(n ? `Recorded ${n} notes into a clip` : "Nothing was played, so no clip was made"); if (n) renderPanel(app); }
    else { app.armRecord(true); recBtn.classList.add("on"); toast("Recording: play the keyboard, a MIDI controller or the sky in Perform"); }
  }
  function toggleFull() {
    const on = !app.project.music.full;
    app.store.update(on ? "Full tune on" : "Pad only", p => { p.music.full = on; });
    if (on && app.soundOn && !app.seq.transport.playing) app.play();
    toast(on ? "Full tune: every instrument plays, with birds and weather percussion" : "Pad only: just the pads hold chords under you");
    renderPanel(app);
  }
  function freeze() {
    if (!app.soundOn) { toast("Start the sound first, then freeze what the sky has been playing"); return; }
    const n = app.freeze(8);
    toast(n ? `Froze ${n} instrument${n > 1 ? "s" : ""} into looping clips. Compose → Continue evolving to let them grow again.` : "Nothing generated yet to freeze");
    renderPanel(app);
  }

  // ---------- readout ----------
  let lastRead = "";
  function updateReadout() {
    const P = app.project, c = app.conductor, beat = app.beat(), bl = c.barLen();
    const bar = Math.floor(beat / bl) + 1, b = Math.floor(beat % bl) + 1;
    const txt = `${noteName(P.music.key).replace(/-?\d+$/, "")} ${P.music.scale} · ${Math.round(P.music.tempo)} bpm · ${c.chordName()} · ${c.section} · ${bar}.${b}`;
    if (txt !== lastRead) { readout.textContent = txt; lastRead = txt; }
    const full = P.music.full;
    if (tuneBtn.getAttribute("aria-pressed") !== String(full)) { tuneBtn.setAttribute("aria-pressed", String(full)); tuneBtn.classList.toggle("on", full); tuneBtn.replaceChildren(icon(full ? "tune" : "pad"), h("span", {}, full ? "Full tune" : "Pad only")); }
    playBtn.replaceChildren(icon(app.seq.transport.playing ? "stop" : "play")); playBtn.classList.toggle("on", app.seq.transport.playing);
  }
  setInterval(updateReadout, 120);

  // ---------- app events ----------
  app.on(what => {
    if (what === "sound") {
      soundBtn.textContent = app.soundOn ? "Sound on" : app.starting ? "Starting…" : "Sound off";
      soundBtn.setAttribute("aria-pressed", String(app.soundOn)); soundBtn.classList.toggle("pulse", !app.soundOn);
    }
    if (what === "project") { buildTabs(); renderPanel(app); }
    if (what === "edit") buildTabs();
    if (what === "region" && app.mode === "sculpt") renderPanel(app);
    if (what === "pane" && app.mode === "compose") renderPanel(app);
    if ((what === "select-instrument" || what === "audition") && (app.mode === "compose" || app.mode === "lab" || app.mode === "perform")) renderPanel(app);
    if (what === "contextlost") toast("The graphics context was lost. CloudSynth will reload when the GPU is back.", 8000);
  });

  // ---------- shortcuts ----------
  bindKeyboard(app, {
    mode: setMode, undo, redo, clean: toggleClean, fullscreen: toggleFullscreen, panorama: togglePanorama, take: toggleTake,
    level: () => setLevel(body.dataset.level === "advanced" ? "simple" : "advanced"),
    help: () => (document.getElementById("help") as HTMLDialogElement).showModal(),
    panel: () => body.classList.toggle("panel-closed"),
    full: () => toggleFull(),
  });

  // ---------- autosave: IndexedDB after edits settle, a checkpoint every 5 minutes ----------
  let saveT = 0, lastCheckpoint = Date.now();
  app.store.subscribe(() => {
    clearTimeout(saveT);
    saveT = window.setTimeout(async () => {
      try {
        await saveProject(app.project); app.store.dirty = false;
        if (Date.now() - lastCheckpoint > 5 * 60_000) { lastCheckpoint = Date.now(); await saveCheckpoint(app.project, "Autosave"); }
      } catch (e) { console.warn("autosave failed", e); }
    }, 1500);
  });
  addEventListener("beforeunload", () => { if (app.store.dirty) saveProject(app.project); });

  setMode(app.mode); buildTabs(); updateReadout();
  return { setMode, buildTabs, toggleFull };
}
