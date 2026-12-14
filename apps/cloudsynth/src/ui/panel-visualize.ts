// Visualize: any music moves the sky. Pick a source, see what is detected, and tune how features
// map onto the atmosphere (bass pressure, transients, highs to light, mids to rain, beats to events).
import type { PanelCtx } from "./panels.ts";
import { num, pct, meters } from "./panels.ts";
import { h, section, note, btn, toast, pickFile, toggle } from "./dom.ts";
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
    out.push(h("div", { class: "btnrow" }, btn(el.paused ? "Play" : "Pause", () => { if (el.paused) el.play(); else el.pause(); ctx.rerender(); }), toggle("Hear it", true, v => ext!.setMonitor(v))));
  }

  out.push(section("Detected", "live"));
  const A = () => (app.visualSource === "external" ? app.extAudio : app.audio);
  out.push(meters(ctx, [["Level", () => A().rms], ["Bass", () => A().low], ["Mids", () => A().mid], ["Highs", () => A().high], ["Brightness", () => A().centroid], ["Flux", () => A().flux], ["Transient", () => A().onset], ["Beat", () => A().beat], ["Stereo width", () => A().width]]));
  const tempo = h("p", { class: "note mono" });
  ctx.ticks.push(() => { const ex = (app.visualSource === "external" ? app.extAnalyzer : app.analyzer)?.ex; tempo.textContent = ex && ex.tempo > 0 ? `Tempo ≈ ${ex.tempo.toFixed(0)} bpm · beat confidence ${(ex.beatConfidence * 100).toFixed(0)}%` : "Tempo: listening…"; });
  out.push(tempo);
  if (app.visualSource === "external") out.push(h("div", { class: "btnrow adv" }, btn("Use this tempo", () => { const ex = app.extAnalyzer?.ex; if (ex && ex.tempo > 0) app.store.update("Tempo", p => { p.music.tempo = Math.round(ex.tempo); }); })));

  out.push(section("How it moves the sky"));
  out.push(num(app, "Sensitivity", V, "sensitivity", 0, 2, 0.01, pct));
  out.push(num(app, "Bass → pressure", V, "bass", 0, 2, 0.01, pct), num(app, "Transients → gusts", V, "transients", 0, 2, 0.01, pct),
    num(app, "Highs → light", V, "highs", 0, 2, 0.01, pct), num(app, "Mids → turbulence", V, "mids", 0, 2, 0.01, pct, { cls: "adv" }),
    num(app, "Mids → rain", V, "rain", 0, 2, 0.01, pct, { cls: "adv" }), num(app, "Glow", V, "light", 0, 2, 0.01, pct, { cls: "adv" }),
    num(app, "Beats → lightning, meteors", V, "celestial", 0, 2, 0.01, pct, { cls: "adv" }));
  return out;
}
