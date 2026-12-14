// Visualize: imported or captured music and the sky, in two independent directions. "Sky affects song"
// runs the music through effects shaped by the weather and time of day (dry always kept); "Song affects
// sky" lets its features move the atmosphere (off = full bypass). Tempo: auto, manual, tap and lock.
import type { PanelCtx } from "./panels.ts";
import { num, pct, meters } from "./panels.ts";
import { h, section, note, btn, toast, pickFile, toggle, chips, slider } from "./dom.ts";
import { ExternalSource, detectSources, type SourceKind } from "../audio/capture.ts";
import type { Project } from "../state/project.ts";

let ext: ExternalSource | null = null;
const LABEL: Record<SourceKind, string> = { internal: "CloudSynth", file: "Audio file", mic: "Microphone", tab: "Tab or system" };

export function visualizePanel(ctx: PanelCtx) {
  const { app } = ctx; ext ??= new ExternalSource(app);
  const V = (p: Project) => p.visual;
  const out: (Node | null)[] = [section("Listen to", ext.kind === "internal" ? "CloudSynth itself" : ext.label)];
  const caps = detectSources();
  const row = h("div", { class: "big-tiles" });
  for (const c of caps) {
    const b = h("button", { type: "button", "aria-pressed": String(ext.kind === c.kind), disabled: !c.available, title: c.why ?? LABEL[c.kind], onclick: () => choose(c.kind) }, h("span", {}, LABEL[c.kind]));
    row.append(b);
  }
  out.push(row);
  const unavailable = caps.filter(c => !c.available);
  for (const c of unavailable) out.push(note(`${LABEL[c.kind]}: ${c.why}`));
  const tabCap = caps.find(c => c.kind === "tab");
  if (tabCap?.available && tabCap.why) out.push(note(tabCap.why, "adv"));
  out.push(note(ext.kind === "internal" ? "The sky is following CloudSynth's own music. Choose another source to let any music shape it; your instruments keep playing unless you stop them." : "The music's bass pushes pressure waves through the clouds, transients kick the air and condense cloud, highs light the edges, mids bring rain and strong beats can call lightning."));

  async function choose(k: SourceKind) {
    try {
      if (k === "internal") ext!.stop();
      else if (k === "file") { const f = await pickFile("audio/*"); if (!f) return; await ext!.useFile(f); }
      else if (k === "mic") await ext!.useMic();
      else if (k === "tab") await ext!.useTab();
      if (k !== "internal" && app.seq.transport.playing) app.stop();
      toast(k === "internal" ? "Listening to CloudSynth" : `Listening to ${ext!.label}`);
    } catch (e) {
      const err = e as Error; toast(err.name === "NotAllowedError" ? "Permission was refused, so nothing is being captured" : err.message, 6000);
    }
    ctx.rerender();
  }
  if (ext.kind === "file" && ext.el) {
    const el = ext.el;
    out.push(h("div", { class: "btnrow" }, btn(el.paused ? "Play" : "Pause", () => { if (el.paused) el.play(); else el.pause(); ctx.rerender(); })));
  }
  const external = ext.kind !== "internal";
  const X = ext;

  // ---------- two independent directions ----------
  out.push(section("Directions", "each one on its own"));
  out.push(h("div", { class: "directions" },
    toggle("Sky affects song", V(app.project).skyAffectsSong, v => { app.store.update(v ? "Sky affects song" : "Song untouched", p => { p.visual.skyAffectsSong = v; }); ctx.rerender(); }),
    toggle("Song affects sky", V(app.project).songAffectsSky, v => { app.store.update(v ? "Song affects sky" : "Sky ignores song", p => { p.visual.songAffectsSky = v; }); ctx.rerender(); })));
  if (V(app.project).skyAffectsSong) {
    out.push(num(app, "Effect amount (wet)", V, "wet", 0, 1, 0.01, pct, { title: "The song itself (dry) is always kept: effects are added in parallel" }));
    out.push(note("Day is crisp, evening warm and smooth, night spacious (reverb, chorus, width). Fog closes the top and opens a room, rain adds a dripping echo, wind gusts the level, storms add weight and grit, the aurora shimmers. The original song is never replaced."));
    const F = (p: Project) => p.visual.fx;
    out.push(h("details", { class: "adv" }, h("summary", {}, "Effect per condition"),
      ...(["day", "evening", "night", "fog", "rain", "wind", "storm", "aurora"] as const).map(k => num(app, k[0].toUpperCase() + k.slice(1), F, k, 0, 1, 0.01, pct))));
  } else out.push(note("Sky affects song is off: the imported audio passes through untouched."));
  if (!V(app.project).songAffectsSky) out.push(note("Song affects sky is off: the analysis is bypassed, the sky follows only its own weather (and CloudSynth's instruments)."));
  if (external) {
    const lbl = X.kind === "file" ? "Hear the song through CloudSynth" : "Output the effects (the original is already audible from its source)";
    out.push(toggle(lbl, X.monitor, v => { X.setMonitor(v); }));
    out.push(toggle("Analyse the original signal (before effects)", V(app.project).analyzeDry, v => { app.store.update("Analysis source", p => { p.visual.analyzeDry = v; }); X.routeAnalysis(); }, "adv"));
    out.push(slider("Imported level", app.project.buses.imported.gain, 0, 1.5, 0.01, v => app.setBus("imported", { gain: v }), pct, { cls: "adv" }));
  }

  // ---------- tempo ----------
  out.push(section("Tempo", external ? "from the imported audio" : "of CloudSynth"));
  const T = (p: Project) => p.visual.tempo;
  const tempo = h("p", { class: "note mono tempo-readout" });
  ctx.ticks.push(() => {
    const tr = app.tempo;
    if (!external) { tempo.textContent = `${Math.round(app.project.music.tempo)} bpm (the song's tempo; choose a source above to detect one)`; return; }
    if (!tr) { tempo.textContent = "Tempo: listening…"; return; }
    const st = tr.state, bar = "●".repeat(Math.round(st.confidence * 5)).padEnd(5, "○");
    tempo.textContent = st.bpm > 0 ? `${st.bpm} bpm · ${st.status} · confidence ${bar} ${(st.confidence * 100).toFixed(0)}% · beat ${(tr.phase * 4 | 0) + 1}` : `Tempo: ${st.status}…`;
  });
  out.push(tempo);
  if (external) {
    const tm = app.project.visual.tempo;
    out.push(chips(["auto", "manual", "tap"] as const, tm.mode, v => { app.store.update("Tempo mode", p => { T(p).mode = v; }); const tr = app.tempo; if (tr) { if (v === "auto") tr.clearManual(); else if (v === "manual") tr.setManual(app.project.visual.tempo.bpm); } ctx.rerender(); }, v => ({ auto: "Auto", manual: "Manual", tap: "Tap" })[v]));
    if (tm.mode === "manual") out.push(slider("BPM", tm.bpm, 40, 220, 0.5, v => { app.store.update("Manual BPM", p => { T(p).bpm = v; }); app.tempo?.setManual(v); }, v => `${v.toFixed(1)} bpm`));
    if (tm.mode === "tap") out.push(h("div", { class: "btnrow" }, h("button", { type: "button", class: "btn primary tap", onpointerdown: () => { const b = app.tempo?.tap(performance.now() / 1000); if (b) app.store.update("Tap tempo", p => { T(p).bpm = b; }, false); } }, "Tap")));
    out.push(h("div", { class: "btnrow" },
      toggle("Lock BPM", tm.lock, v => { app.store.update("Lock BPM", p => { T(p).lock = v; }); app.tempo?.setLock(v); }),
      btn("½×", () => { const tr = app.tempo; if (tr?.state.bpm) tr.setManual(tr.state.bpm / 2); app.store.update("Tempo mode", p => { T(p).mode = "manual"; T(p).bpm = tr?.state.bpm ?? T(p).bpm; }); ctx.rerender(); }, "", "Half time"),
      btn("2×", () => { const tr = app.tempo; if (tr?.state.bpm) tr.setManual(tr.state.bpm * 2); app.store.update("Tempo mode", p => { T(p).mode = "manual"; T(p).bpm = tr?.state.bpm ?? T(p).bpm; }); ctx.rerender(); }, "", "Double time"),
      btn("Use as song tempo", () => { const b = app.tempo?.state.bpm; if (b) { app.store.update("Tempo", p => { p.music.tempo = Math.round(b); }); toast(`Song tempo set to ${Math.round(b)} bpm`); } })));
    out.push(note("Uploaded files are analysed whole for a stable tempo; live input uses a rolling window that only accepts a new tempo after it persists. The beat phase is tracked separately, so the displayed BPM never jitters with it.", "adv"));
  }

  out.push(section("Detected", "live"));
  const A = () => (app.songDrivesSky() ? app.extAudio : app.audio);
  out.push(meters(ctx, [["Level", () => A().rms], ["Bass", () => A().low], ["Mids", () => A().mid], ["Highs", () => A().high], ["Brightness", () => A().centroid], ["Flux", () => A().flux], ["Transient", () => A().onset], ["Beat", () => A().beat], ["Stereo width", () => A().width]]));

  out.push(section("How it moves the sky"));
  out.push(num(app, "Sensitivity", V, "sensitivity", 0, 2, 0.01, pct));
  out.push(num(app, "Bass → pressure", V, "bass", 0, 2, 0.01, pct), num(app, "Transients → gusts", V, "transients", 0, 2, 0.01, pct),
    num(app, "Highs → light", V, "highs", 0, 2, 0.01, pct), num(app, "Mids → turbulence", V, "mids", 0, 2, 0.01, pct, { cls: "adv" }),
    num(app, "Mids → rain", V, "rain", 0, 2, 0.01, pct, { cls: "adv" }), num(app, "Glow", V, "light", 0, 2, 0.01, pct, { cls: "adv" }),
    num(app, "Beats → lightning, meteors", V, "celestial", 0, 2, 0.01, pct, { cls: "adv" }));
  return out;
}
