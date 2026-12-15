// The project menu (⋯): projects and checkpoints in this browser, files, recording and exports.
import type { App } from "../app.ts";
import { wipeAll } from "../io/persistence.ts";
import { h, toast, pickFile } from "./dom.ts";
import { newProject } from "../state/project.ts";
import { listProjects, loadProject, deleteProject, saveProject, saveCheckpoint, listCheckpoints, loadCheckpoint, download } from "../io/persistence.ts";
import { saveProjectFile, openProjectFile, exportMidi, exportInterchange, importInterchangeFile, importMidiFile, exportAtmosphere } from "../io/actions.ts";
import { Recorder, VideoRecorder, downloadMix, downloadStems, snapshotPNG, metadata } from "../io/export.ts";

let recorder: Recorder | null = null, video: VideoRecorder | null = null;
let open: HTMLElement | null = null;

export function closeMenu() { open?.remove(); open = null; }

export function openMenu(app: App, anchor: HTMLElement) {
  if (open) { closeMenu(); return; }
  recorder ??= new Recorder(app); video ??= new VideoRecorder(app);
  const R = recorder, V = video;
  const item = (label: string, fn: () => unknown, hint?: string, disabled = false) => h("button", { type: "button", role: "menuitem", disabled, title: hint, onclick: async () => { closeMenu(); try { await fn(); } catch (e) { toast(`Failed: ${(e as Error).message}`, 6000); } } }, label);
  const m = h("div", { class: "menu", role: "menu", "aria-label": "Project" },
    h("small", {}, app.project.name),
    item("Rename…", () => { const n = prompt("Project name", app.project.name); if (n) app.store.update("Rename project", p => { p.name = n.slice(0, 80); }); }),
    item("New project", () => { if (!confirm("Start a new project? The current one stays saved in this browser.")) return; app.store.replace(newProject("Untitled sky"), "load"); app.skies.rebuild(app.project.skies); toast("New project"); }),
    item("Projects in this browser…", () => projectsDialog(app)),
    item("Reset everything…", () => resetDialog(app), "Start from a clean slate: erase every project, sample, stem, checkpoint and setting kept in this browser"),
    item("Save checkpoint", async () => { await saveProject(app.project); await saveCheckpoint(app.project, prompt("Checkpoint name", new Date().toLocaleTimeString()) || "Checkpoint"); toast("Checkpoint saved"); }),
    item("Checkpoints…", () => checkpointsDialog(app)),
    h("hr"),
    item("Open file…", async () => { const f = await pickFile(".json,application/json"); if (f) toast(await openProjectFile(app, f)); }, "A CloudSynth project, an atmosphere preset or a Pulse Loom interchange file"),
    item("Save project file", () => saveProjectFile(app)),
    item("Save atmosphere preset", () => exportAtmosphere(app), "This sky's weather, physics, clouds and stars, reusable in any project"),
    h("hr"),
    R.recording
      ? item(`Stop recording (${R.seconds().toFixed(0)} s)`, async () => { const t = await R.stop(); if (!t) return; downloadMix(t, app.project.name); document.getElementById("rec")!.hidden = true; toast("Mix saved as WAV. Stems can now be rendered from this take (menu → Render stems)."); })
      : item("Record audio (WAV mix + take)", async () => { if (!app.soundOn) await app.startSound(); if (R.start()) { const el = document.getElementById("rec")!; el.hidden = false; const tick = () => { if (!R.recording) return; el.querySelector("span")!.textContent = `${R.seconds().toFixed(0)} s`; setTimeout(tick, 500); }; tick(); toast("Recording the master output and every event"); } }, "Records the master output exactly, and the event stream for stems"),
    item("Render stems from last take", async () => { if (!R.take) return; await downloadStems(app, R.take, msg => toast(msg, 20000)); toast("Stems rendered"); }, "One WAV per instrument plus sky percussion, re-rendered offline from the recorded events", !R.take),
    VideoRecorder.supported()
      ? item(V.rec ? "Stop video" : "Record video (picture + sound)", async () => { if (V.rec) { await V.stop(); document.getElementById("rec")!.hidden = true; toast("Video saved"); } else { const t = await V.start(30); document.getElementById("rec")!.hidden = false; toast(`Recording video (${t})`); } })
      : item("Record video", () => {}, "This browser cannot record the canvas", true),
    item("Snapshot (PNG)", () => snapshotPNG(app)),
    h("hr"),
    item("Export MIDI (clips and drums)", () => { if (!exportMidi(app, false)) toast("No clips or drums to export yet"); }),
    item("Export MIDI (what the sky played)", () => { if (!exportMidi(app, true)) toast("The conductor has not played anything yet"); }, "The last few minutes of generated music, per instrument"),
    item("Export Pulse Loom interchange", () => exportInterchange(app), "Tempo, key, meter, loop markers, tracks and percussion as versioned JSON"),
    item("Export metadata", () => download("cloudsynth-metadata.json", JSON.stringify(metadata(app.project, R.take ?? undefined), null, 2), "application/json")),
    h("hr"),
    item("Import MIDI…", async () => { const f = await pickFile(".mid,.midi,audio/midi"); if (f) toast(await importMidiFile(app, f)); }),
    item("Import Pulse Loom…", async () => { const f = await pickFile(".json,application/json"); if (f) toast(await importInterchangeFile(app, f)); }),
  );
  const r = anchor.getBoundingClientRect();
  m.style.position = "fixed"; m.style.top = `${r.bottom + 6}px`; m.style.right = `${Math.max(8, innerWidth - r.right)}px`;
  document.body.append(m); open = m;
  (m.querySelector("button") as HTMLButtonElement | null)?.focus();
  setTimeout(() => {
    const off = (e: Event) => { if (open && !open.contains(e.target as Node) && e.target !== anchor) { closeMenu(); document.removeEventListener("pointerdown", off); } };
    document.addEventListener("pointerdown", off);
  });
  m.addEventListener("keydown", e => { if (e.key === "Escape") { closeMenu(); anchor.focus(); } });
}

function resetDialog(app: App) {
  const model = h("input", { type: "checkbox" }) as HTMLInputElement;
  const body = h("div", { class: "menu static reset" },
    h("p", { class: "note" }, "This erases everything CloudSynth keeps in this browser: all projects and checkpoints, imported samples and stems, settings and layout, and the tour. The page then reloads as on a first visit. Files you saved or exported to disk are not touched."),
    h("label", { class: "row" }, model, " Also forget the stem-separation model (146 MB; you would load the file again)"),
    h("div", { class: "btnrow" },
      h("button", { type: "button", class: "btn danger", "data-act": "reset-all", onclick: async () => {
        app.stop(); app.store.dirty = false;
        await wipeAll(model.checked);
        location.replace(location.pathname);
      } }, "Erase and start fresh"),
      h("button", { type: "button", class: "btn", onclick: () => d.close() }, "Cancel")));
  const d = dialog("Reset everything", body);
}

function dialog(title: string, body: HTMLElement) {
  const d = h("dialog", {}, h("form", { method: "dialog" }, h("button", { class: "close", "aria-label": "Close" }, "×")), h("h2", {}, title), body);
  document.body.append(d); d.addEventListener("close", () => d.remove()); d.showModal(); return d;
}

async function projectsDialog(app: App) {
  const list = await listProjects(), body = h("div", { class: "menu static" });
  if (!list.length) body.append(h("p", { class: "note" }, "No saved projects yet. Projects save themselves here as you work."));
  const d = dialog("Projects in this browser", body);
  for (const p of list) body.append(h("div", { class: "btnrow" },
    h("button", { type: "button", class: "btn", onclick: async () => { const pr = await loadProject(p.id); if (pr) { app.store.replace(pr, "load"); app.skies.rebuild(pr.skies); await app.loadProjectSamples(); app.syncSamples(); toast(`Opened ${pr.name}`); } d.close(); } }, `${p.name}${p.id === app.project.id ? " (open)" : ""}`),
    h("small", {}, new Date(p.updated).toLocaleString()),
    p.id !== app.project.id ? h("button", { type: "button", class: "btn", "aria-label": `Delete ${p.name}`, onclick: async (e: Event) => { if (confirm(`Delete "${p.name}" from this browser?`)) { await deleteProject(p.id); (e.target as HTMLElement).parentElement!.remove(); } } }, "Delete") : null));
}

async function checkpointsDialog(app: App) {
  const list = await listCheckpoints(app.project.id), body = h("div", { class: "menu static" });
  if (!list.length) body.append(h("p", { class: "note" }, "No checkpoints yet. One is made every five minutes while you work, or save one from the menu."));
  const d = dialog("Checkpoints", body);
  for (const c of list) body.append(h("div", { class: "btnrow" },
    h("button", { type: "button", class: "btn", onclick: async () => { const pr = await loadCheckpoint(c.key); if (pr) { app.store.replace(pr, "load"); app.skies.rebuild(pr.skies); toast(`Restored "${c.label}" (undo brings the previous state back)`); } d.close(); } }, c.label),
    h("small", {}, new Date(c.time).toLocaleString())));
}
