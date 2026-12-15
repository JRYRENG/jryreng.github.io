// CloudSynth boot: check the browser can run the sky, restore the last project from this browser,
// start the living atmosphere, and build the interface. Sound starts on the first gesture (browsers
// require one), and never before.
import { App, type Settings } from "./app.ts";
import { lastProjectId, loadProject } from "./io/persistence.ts";
import { initShell } from "./ui/shell.ts";
import { bindPointer } from "./ui/pointer.ts";
import { shouldAutoTour, startTour } from "./ui/tour.ts";
import { Workspace } from "./ui/workspace.ts";
import { WaveView } from "./ui/waveview.ts";
import { toast } from "./ui/dom.ts";
import type { Project } from "./state/project.ts";

const canvas = document.getElementById("sky") as HTMLCanvasElement;

function fail(msg: string) {
  document.body.classList.add("failed");
  const p = document.createElement("div"); p.className = "fatal"; p.setAttribute("role", "alert");
  p.innerHTML = `<h2>The sky can't open here</h2><p>${msg}</p><p><a href="../../">Back to JRYRENG</a></p>`;
  document.body.append(p);
}

async function boot() {
  const probe = document.createElement("canvas").getContext("webgl2");
  if (!probe) return fail("CloudSynth simulates the atmosphere on the GPU and needs WebGL 2, which this browser or device has turned off. Try a current Chrome, Edge, Firefox or Safari, and check that hardware acceleration is enabled.");
  if (!probe.getExtension("EXT_color_buffer_float")) return fail("This GPU cannot render to floating-point textures (EXT_color_buffer_float), which the cloud simulation needs.");
  probe.getExtension("WEBGL_lose_context")?.loseContext();

  const q = new URLSearchParams(location.search);
  let project: Project | undefined;
  if (!q.has("fresh")) {
    try { const id = lastProjectId(); if (id) project = (await loadProject(id)) ?? undefined; }
    catch (e) { console.warn("Could not restore the last project", e); }
  }
  let app: App;
  try { app = new App(canvas, project); }
  catch (e) { return fail(`The renderer could not start: ${(e as Error).message}`); }
  try { Object.assign(app.settings, JSON.parse(localStorage.getItem("cloudsynth:settings") ?? "{}") as Partial<Settings>); app.applyQuality(); } catch { /* defaults */ }
  if (matchMedia("(prefers-reduced-motion: reduce)").matches) app.settings.reducedMotion = true;
  // test and demo hooks: ?t=0.5 time of day, ?storm=1, ?aurora=1, ?mode=lab
  const sky = app.sky;
  if (q.get("t")) sky.timeOfDay = +q.get("t")!;
  if (q.get("storm")) Object.assign(sky.weather, { storm: 1, humidity: 0.95, rain: 0.6, wind: 0.6, turbulence: 0.8 });
  if (q.get("aurora")) Object.assign(sky.weather, { aurora: 1, stars: 1 });

  const shell = initShell(app);
  bindPointer(app);
  app.workspace = new Workspace(app, new WaveView(app));
  app.start();
  const mode = q.get("mode"); if (mode && ["sculpt", "compose", "perform", "visualize", "lab", "cinema"].includes(mode)) shell.setMode(mode as App["mode"]);

  // sound: the first deliberate gesture anywhere starts it (except the explicit mute button)
  const first = (e: Event) => {
    const t = e.target as HTMLElement;
    if (t.closest("#sound") || t.closest("a")) return;
    removeEventListener("pointerdown", first, true); removeEventListener("keydown", first, true);
    app.startSound().catch(err => toast(`Sound could not start: ${(err as Error).message}`, 8000));
  };
  addEventListener("pointerdown", first, true); addEventListener("keydown", first, true);
  // the guided tour: by itself on the first visit, and from Help at any time
  document.getElementById("tour-start")?.addEventListener("click", () => { (document.getElementById("help") as HTMLDialogElement).close(); startTour(app, shell.setMode); });
  if (shouldAutoTour()) setTimeout(() => startTour(app, shell.setMode), 900);
  else if (project) toast(`Welcome back to ${project.name}`); else setTimeout(() => toast("Touch the sky to hear it. Drag to paint clouds."), 800);
  (window as unknown as { __cs: App }).__cs = app;
}
boot();
