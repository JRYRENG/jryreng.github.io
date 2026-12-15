// Laboratory: the synthesizer, sampler and granular engine of one instrument, the modulation matrix
// (every environment <-> sound route), the atmospheric physics, and engine settings with live meters.
import type { PanelCtx } from "./panels.ts";
import { num, flag, pct, sec, hz, insOf, skyOf, meters, dbMeter } from "./panels.ts";
import { h, slider, section, note, chips, select, btn, toast, pickFile, toggle } from "./dom.ts";
import { defaultPhysics, defaultRoutes, uid, type TrackLocks, type Project, type WaveWeights, type Lfo, type ModRoute, type Physics } from "../state/project.ts";
import { TARGETS, sourceLabel, morphWeights, domainOf, AUDIO_KEYS, readSource } from "../mod/matrix.ts";
import { ENV_KEYS } from "../world/environment.ts";
import { importSample } from "../io/actions.ts";
import { clock } from "./panels.ts";
import { SOUNDS, SOUND_GROUPS, applySound } from "../music/sounds.ts";

const WAVE_LABEL = ["Sine", "Triangle", "Square/pulse", "Saw", "Supersaw", "Wavetable"];
const MUSIC_KEYS = ["tension", "density", "phrase", "chordChange"];

export function labPanel(ctx: PanelCtx) {
  const { app } = ctx, P = app.project;
  let ins = app.ins() ?? P.instruments[0];
  if (!ins) return [note("No instruments. Add one in Compose.")];
  const id = ins.id, I = (p: Project) => insOf(p, id) ?? p.instruments[0], S = (p: Project) => I(p).synth;
  const out: (Node | null)[] = [];
  // the same selection as Notes in Compose (one shared state, no separate instrument dropdown)
  out.push(focusTabs(ctx));
  const f = P.view.focus;
  if (f === "master" || f === "ambience") { out.push(...busSection(ctx, f), ...modMatrix(ctx), ...physicsSection(ctx), ...engineSection(ctx)); return out; }
  if (ins.stem) {
    // a recording, not a synth: its level and place in the mix; trim, fades and gain are in the workspace
    const st = ins.stem;
    out.push(section(ins.name, `${st.part === "original" ? "the original mix" : `${st.part} stem`} · ${st.by}`));
    out.push(note(`From ${st.source}. It plays from bar 1 in sync with the transport at its own speed (no time-stretch), through the Imported bus, with no sends and no weather.${st.reference ? " This is the reference: unmute it to compare with the stems." : ""}`));
    out.push(slider("Level", ins.mix.gain, 0, 1.5, 0.01, v => app.store.update("Stem level", p => { I(p).mix.gain = v; }), pct));
    out.push(toggle("Muted", ins.mix.mute, v => { app.store.update(v ? "Mute stem" : "Unmute stem", p => { I(p).mix.mute = v; }); ctx.rerender(); }));
    out.push(dbMeter(ctx, "Stem level", () => app.trackLevel(id)));
    return out;
  }
  out.push(h("div", { class: "btnrow" }, btn(P.view.overlay.show ? "Hide signal views" : "Show signal views", () => { app.store.update("Waveform overlay", p => { p.view.overlay.show = !p.view.overlay.show; }, false); app.emit("overlay"); ctx.rerender(); }, "", "Raw and processed signal, spectrum, filter response, envelopes and modulation over the sky")));

  // ---------- locks: each freezes only its own domain ----------
  const LOCKS: [keyof TrackLocks, string, string][] = [
    ["notes", "Notes", "The part it is playing now repeats; nothing new is generated for it"],
    ["waveform", "Waveform", "The oscillator shape stays: no time-of-day morph, no weather routes into it"],
    ["effects", "Effects", "No weather routes into its reverb, delay and chorus sends"],
    ["environment", "Environment", "The weather does not touch this track at all"]];
  out.push(h("div", { class: "locks chips", role: "group", "aria-label": `${ins.name} locks` }, h("small", {}, "Lock"),
    ...LOCKS.map(([k, label, title]) => h("button", { type: "button", "data-lock": k, "aria-pressed": String(ins.locks[k]), title, onclick: () => { toast(app.setLock(id, k, !app.ins(id)!.locks[k])); ctx.rerender(); } }, label))));
  if (ins.locks.notes && !ins.lockedNotes) out.push(note("Notes lock: waiting for this track to play, then its first bars repeat."));

  // ---------- sound presets: a starting point; every slider below still edits it ----------
  const groups = SOUND_GROUPS;
  out.push(h("details", { open: true, class: "sounds" }, h("summary", {}, "Sounds"),
    ...groups.map(g => h("div", { class: "sound-group" }, h("small", {}, g), h("div", { class: "chips" }, ...SOUNDS.filter(s => s.group === g).map(s =>
      h("button", { type: "button", class: "chip", "data-sound": s.id, title: s.blurb, onclick: () => { app.store.update(`Sound: ${s.label}`, p => { applySound(I(p), s); }); toast(`${s.label}: ${s.blurb}`); ctx.rerender(); app.auditionSound(id); } }, s.label))))),
    note("Pick a sound, then sculpt it here or with the sky: clouds still close the filter, wind still moves it.")));

  if (ins.kind === "granular") out.push(...granularSection(ctx, id));
  else out.push(...synthSections(ctx, id));

  // ---------- mix ----------
  out.push(h("details", {}, h("summary", {}, "Mix and effects"),
    num(app, "Level", p => I(p).mix, "gain", 0, 1.2, 0.01, pct),
    num(app, "Pan", p => I(p).mix, "pan", -1, 1, 0.01, v => v.toFixed(2)),
    num(app, "Reverb (fog)", p => I(p).mix, "reverb", 0, 1, 0.01, pct),
    num(app, "Delay", p => I(p).mix, "delay", 0, 1, 0.01, pct),
    num(app, "Chorus (aurora)", p => I(p).mix, "chorus", 0, 1, 0.01, pct),
    dbMeter(ctx, "Track level", () => app.trackLevel(id))));
  if (ins.kind === "synth") out.push(h("details", {}, h("summary", {}, "Colour: tape, phaser, flanger"),
    num(app, "Tape saturation", p => I(p).synth.fx, "tape", 0, 1, 0.01, pct, { title: "Warm asymmetric saturation with a soft top end" }),
    num(app, "Tape wow", p => I(p).synth.fx, "wow", 0, 1, 0.01, pct, { title: "Slow pitch drift and flutter, like a worn tape transport" }),
    num(app, "Phaser", p => I(p).synth.fx.phaser, "mix", 0, 1, 0.01, pct),
    num(app, "Phaser rate", p => I(p).synth.fx.phaser, "rate", 0.02, 4, 0.01, v => `${v.toFixed(2)} Hz`, { log: true, cls: "adv" }),
    num(app, "Phaser depth", p => I(p).synth.fx.phaser, "depth", 0, 1, 0.01, pct, { cls: "adv" }),
    num(app, "Phaser feedback", p => I(p).synth.fx.phaser, "feedback", 0, 0.9, 0.01, pct, { cls: "adv" }),
    num(app, "Flanger", p => I(p).synth.fx.flanger, "mix", 0, 1, 0.01, pct),
    num(app, "Flanger rate", p => I(p).synth.fx.flanger, "rate", 0.02, 4, 0.01, v => `${v.toFixed(2)} Hz`, { log: true, cls: "adv" }),
    num(app, "Flanger depth", p => I(p).synth.fx.flanger, "depth", 0, 1, 0.01, pct, { cls: "adv" }),
    num(app, "Flanger feedback", p => I(p).synth.fx.flanger, "feedback", -0.9, 0.9, 0.01, pct, { cls: "adv" })));

  out.push(...modMatrix(ctx));
  out.push(...physicsSection(ctx));
  out.push(...engineSection(ctx));
  void S; ins = ins!;
  return out;
}

/** One tab row for the shared focus: Master, Ambience, then every instrument. */
function focusTabs(ctx: PanelCtx) {
  const { app } = ctx, P = app.project, f = P.view.focus;
  const tab = (key: string, label: string, on: () => void, sw?: string) => h("button", { type: "button", role: "tab", "data-focus": key, "data-ins": key === "master" || key === "ambience" ? undefined : key, "aria-selected": String(f === key), onclick: on }, sw ? h("i", { class: "swatch", style: `background:${sw}` }) : null, label);
  return h("div", { class: "ins-tabs", role: "tablist", "aria-label": "Focus" },
    tab("master", "Master", () => app.selectMaster()), tab("ambience", "Ambience", () => app.setFocus("ambience")),
    ...P.instruments.map(i => tab(i.id, i.name, () => app.selectInstrument(i.id), i.color)));
}

/** The master (levels, limiter, meters, level match) or the ambience bus. */
function busSection(ctx: PanelCtx, f: "master" | "ambience") {
  const { app } = ctx, P = app.project, out: (Node | null)[] = [];
  if (f === "master") {
    out.push(section("Master", "what leaves the speakers"),
      slider("Master level", P.buses.master.gain, 0, 1.5, 0.01, v => app.setBus("master", { gain: v }), pct),
      toggle("Master muted", P.buses.master.mute, v => app.setBus("master", { mute: v })),
      dbMeter(ctx, "Master out", () => app.masterLevel()),
      slider("Instruments level", P.buses.music.gain, 0, 1.5, 0.01, v => app.setBus("music", { gain: v }), pct),
      slider("Imported level", P.buses.imported.gain, 0, 1.5, 0.01, v => app.setBus("imported", { gain: v }), pct),
      toggle("Match solo loudness", P.view.levelMatch, v => app.store.update("Audition level match", p => { p.view.levelMatch = v; }, false)),
      note("The limiter holds peaks under −0.8 dBFS; the CLIP light means the mix went over 0 dBFS before it. Level matching only applies to Solo + sky, is bounded (+9 / −6 dB), ignores silence, and is never saved into the mix."),
      ...P.instruments.map(i => dbMeter(ctx, i.name, () => app.trackLevel(i.id))));
  } else {
    out.push(section("Ambience", "the weather voice"),
      toggle("Ambience on", !P.buses.ambience.mute, v => app.setBus("ambience", { mute: !v })),
      slider("Ambience level", P.buses.ambience.gain, 0, 1.5, 0.01, v => app.setBus("ambience", { gain: v }), pct),
      dbMeter(ctx, "Ambience", () => app.busLevel("ambience")),
      note("Rain, wind, air, aurora and thunder come from the sky itself; shape them in Sculpt or with the weather routes below."));
  }
  return out;
}

function synthSections(ctx: PanelCtx, id: string) {
  const { app } = ctx, I = (p: Project) => insOf(p, id)!, S = (p: Project) => I(p).synth;
  const s = S(app.project), sky = skyOf(app.project, I(app.project).skyId);
  const out: (Node | null)[] = [];

  // --- oscillator / morph ---
  const morphWrap = h("div");
  const buildMorph = () => {
    morphWrap.replaceChildren();
    const sp = S(app.project);
    morphWrap.append(toggle("Waveform follows the time of day", sp.morph.follow, v => { app.store.update("Morph follow", p => { S(p).morph.follow = v; }); buildMorph(); }));
    if (sp.morph.follow) {
      const now = morphWeights(sp.morph.anchors, sky.timeOfDay + sp.morph.shift);
      const bar = h("canvas", { class: "scope", "aria-label": "The day's waveform morph: which waves sound at each time of day" });
      requestAnimationFrame(() => drawMorph(bar, sp.morph.anchors, skyOf(app.project, I(app.project).skyId).timeOfDay));
      morphWrap.append(bar, note(`Now (${clock(sky.timeOfDay)}): ${now.map((w, i) => (w > 0.05 ? `${WAVE_LABEL[i]} ${Math.round(w * 100)}%` : "")).filter(Boolean).join(", ")}. Dawn triangle, day square, evening sine, night saw and supersaw: blends are continuous and phase-locked, so morphing never clicks.`),
        num(app, "Shift the day", p => S(p).morph, "shift", -0.25, 0.25, 0.005, v => `${v >= 0 ? "+" : ""}${Math.round(v * 24 * 10) / 10} h`, { title: "Plays the waveform of an earlier or later hour" }));
      const anchors = h("details", { class: "adv" }, h("summary", {}, "Edit the day's waveforms"));
      sp.morph.anchors.forEach((a, k) => {
        const dom = a.w.indexOf(Math.max(...a.w));
        anchors.append(h("div", { class: "row" }, h("label", {}, clock(a.t)),
          h("select", { onchange: (e: Event) => { const wi = +(e.target as HTMLSelectElement).value; app.store.update("Morph anchor", p => { const w = [0, 0, 0, 0, 0, 0] as WaveWeights; w[wi] = 1; S(p).morph.anchors[k].w = w; }); buildMorph(); } }, ...WAVE_LABEL.map((l, i) => h("option", { value: i, selected: i === dom }, l))),
          h("input", { type: "range", min: 0, max: 0.999, step: 0.005, value: a.t, "aria-label": "Time", onchange: (e: Event) => { app.store.update("Morph anchor", p => { S(p).morph.anchors[k].t = +(e.target as HTMLInputElement).value; S(p).morph.anchors.sort((x, y) => x.t - y.t); }); buildMorph(); } })));
      });
      anchors.append(h("div", { class: "btnrow" },
        h("button", { type: "button", class: "btn", onclick: () => { app.store.update("Add morph anchor", p => { S(p).morph.anchors.push({ t: skyOf(p, I(p).skyId).timeOfDay, w: morphWeights(S(p).morph.anchors, skyOf(p, I(p).skyId).timeOfDay) }); S(p).morph.anchors.sort((x, y) => x.t - y.t); }); buildMorph(); } }, "Add at current time"),
        h("button", { type: "button", class: "btn", onclick: () => { app.store.update("Reset morph", p => { S(p).morph.anchors = structuredClone(DEFAULT_ANCHORS_COPY); }); buildMorph(); } }, "Reset")));
      morphWrap.append(anchors);
    } else {
      for (let i = 0; i < 6; i++) morphWrap.append(slider(WAVE_LABEL[i], sp.morph.manual[i], 0, 1, 0.01, v => app.store.update("Wave mix", p => { S(p).morph.manual[i] = v; }), pct));
    }
  };
  buildMorph();
  out.push(h("details", { open: true }, h("summary", {}, "Oscillators"), morphWrap,
    num(app, "Pulse width", S, "pulseWidth", 0.05, 0.95, 0.01, pct, { cls: "adv", title: "Square becomes a pulse" }),
    h("div", { class: "adv" },
      num(app, "Supersaw voices", p => S(p).supersaw, "voices", 1, 9, 1, String),
      num(app, "Supersaw detune", p => S(p).supersaw, "detune", 0, 60, 0.5, v => `${v.toFixed(1)}¢`),
      num(app, "Supersaw spread", p => S(p).supersaw, "spread", 0, 1, 0.01, pct),
      num(app, "Unison voices", p => S(p).unison, "voices", 1, 4, 1, String),
      num(app, "Unison detune", p => S(p).unison, "detune", 0, 40, 0.5, v => `${v.toFixed(1)}¢`),
      num(app, "Unison spread", p => S(p).unison, "spread", 0, 1, 0.01, pct)),
    num(app, "Sub", p => S(p).sub, "level", 0, 1, 0.01, pct),
    select("Sub octave", [["1", "−1 oct"], ["2", "−2 oct"]] as ["1" | "2", string][], String(s.sub.octave) as "1", v => app.store.update("Sub octave", p => { S(p).sub.octave = +v as 1 | 2; }), "adv"),
    num(app, "Noise", p => S(p).noise, "level", 0, 1, 0.01, pct),
    num(app, "Noise colour", p => S(p).noise, "color", 0, 1, 0.01, v => (v < 0.33 ? "dark" : v < 0.66 ? "pink" : "bright"), { cls: "adv" })));

  // --- wavetable + custom cycle ---
  const wt = h("details", { class: "adv" }, h("summary", {}, "Wavetable and custom wave"),
    select("Table", ["harmonic", "vocal", "glass", "custom"] as const, s.wavetable.table, v => { app.store.update("Wavetable", p => { S(p).wavetable.table = v; }); ctx.rerender(); }),
    num(app, "Position", p => S(p).wavetable, "position", 0, 1, 0.005, pct, { title: "Morphs through the table's frames; the aurora moves it" }));
  if (s.wavetable.table === "custom") {
    const cv = h("canvas", { class: "wave", "aria-label": "Draw one cycle of your own waveform" });
    const cyc = s.wavetable.custom.length === 256 ? s.wavetable.custom.slice() : Array.from({ length: 256 }, (_, i) => Math.sin((i / 256) * Math.PI * 2));
    const draw = () => { const r = cv.getBoundingClientRect(), d = Math.min(2, devicePixelRatio || 1); if (!r.width) return; cv.width = r.width * d; cv.height = r.height * d; const x = cv.getContext("2d")!; x.setTransform(d, 0, 0, d, 0, 0); x.strokeStyle = "rgba(255,255,255,.1)"; x.beginPath(); x.moveTo(0, r.height / 2); x.lineTo(r.width, r.height / 2); x.stroke(); x.strokeStyle = "#EDC5AD"; x.lineWidth = 2; x.beginPath(); cyc.forEach((v, i) => { const px = (i / 255) * r.width, py = (0.5 - v * 0.45) * r.height; if (i) x.lineTo(px, py); else x.moveTo(px, py); }); x.stroke(); };
    let down = false, last = -1;
    const put = (e: PointerEvent) => { const r = cv.getBoundingClientRect(); const i = Math.max(0, Math.min(255, Math.round(((e.clientX - r.left) / r.width) * 255))); const v = Math.max(-1, Math.min(1, (0.5 - (e.clientY - r.top) / r.height) / 0.45)); const a = last < 0 ? i : last; for (let k = Math.min(a, i); k <= Math.max(a, i); k++) cyc[k] = v; last = i; draw(); };
    cv.addEventListener("pointerdown", e => { down = true; last = -1; cv.setPointerCapture(e.pointerId); put(e); });
    cv.addEventListener("pointermove", e => { if (down) put(e); });
    cv.addEventListener("pointerup", () => { down = false; // smooth lightly, remove DC, then build a band-limited table from it
      const m = cyc.reduce((a, b) => a + b, 0) / 256; const sm = cyc.map((_, i) => (cyc[(i + 255) % 256] + 2 * cyc[i] + cyc[(i + 1) % 256]) / 4 - m);
      app.store.update("Custom wave", p => { S(p).wavetable.custom = sm; }); });
    requestAnimationFrame(draw);
    wt.append(cv, note("Draw one cycle. It is turned into a band-limited wavetable (its harmonics are rebuilt per octave), so it never aliases. Raise the Wavetable weight to hear it (turn off 'follows the time of day' or edit the day's waveforms)."));
  }
  out.push(wt);

  // --- modulation synthesis ---
  out.push(h("details", { class: "adv" }, h("summary", {}, "FM, PM, AM, ring"),
    num(app, "FM ratio", p => S(p).fm, "ratio", 0.25, 8, 0.25, v => v.toFixed(2)),
    num(app, "FM index", p => S(p).fm, "index", 0, 4, 0.01, v => v.toFixed(2)),
    num(app, "Phase mod", p => S(p).pm, "amount", 0, 2, 0.01, v => v.toFixed(2)),
    num(app, "AM ratio", p => S(p).am, "ratio", 0.125, 8, 0.125, v => v.toFixed(3)),
    num(app, "AM depth", p => S(p).am, "depth", 0, 1, 0.01, pct),
    num(app, "Ring ratio", p => S(p).ring, "ratio", 0.25, 8, 0.25, v => v.toFixed(2)),
    num(app, "Ring mix", p => S(p).ring, "mix", 0, 1, 0.01, pct)));

  // --- filter + envelopes ---
  out.push(h("details", {}, h("summary", {}, "Filter"),
    chips(["lp", "bp", "hp", "notch"] as const, s.filter.type, v => app.store.update("Filter type", p => { S(p).filter.type = v; }), v => ({ lp: "Low-pass", bp: "Band", hp: "High-pass", notch: "Notch" })[v]),
    num(app, "Cutoff", p => S(p).filter, "cutoff", 40, 18000, 1, hz, { log: true, title: "The base cutoff. Cloud over the sun closes it: f = f_min (f_max/f_min)^(1−ρ)" }),
    num(app, "Resonance", p => S(p).filter, "resonance", 0, 0.95, 0.01, pct),
    num(app, "Envelope amount", p => S(p).filter, "envAmount", -4, 4, 0.05, v => `${v.toFixed(2)} oct`, { cls: "adv" }),
    num(app, "Key tracking", p => S(p).filter, "keytrack", 0, 1, 0.01, pct, { cls: "adv" }),
    num(app, "Drive", p => S(p).filter, "drive", 0, 1, 0.01, pct),
    h("div", { class: "adv" }, h("h3", {}, "Filter envelope"), ...adsr(app, p => S(p).filterEnv))));
  out.push(h("details", {}, h("summary", {}, "Amplitude"), ...adsr(app, p => S(p).ampEnv),
    num(app, "Glide", S, "glide", 0, 1, 0.005, sec, { cls: "adv" }),
    num(app, "Analog drift", S, "drift", 0, 30, 0.5, v => `${v.toFixed(1)}¢`, { cls: "adv" }),
    num(app, "Velocity response", S, "velocity", 0, 1, 0.01, pct, { cls: "adv" }),
    num(app, "Gain", S, "gain", 0, 1, 0.01, pct)));
  out.push(h("details", { class: "adv" }, h("summary", {}, "LFOs"), ...lfo(app, "LFO 1 (wind sets its rate)", p => S(p).lfo1), ...lfo(app, "LFO 2", p => S(p).lfo2)));

  // --- sampler ---
  const smp = s.sample;
  out.push(h("details", { class: "adv" }, h("summary", {}, "Sampler layer"),
    h("div", { class: "btnrow" }, btn(smp.assetId ? "Replace sample" : "Import sample", async () => { const f = await pickFile("audio/*"); if (!f) return; try { toast(await importSample(app, f, id, "synth")); ctx.rerender(); } catch (e) { toast(`Could not import: ${(e as Error).message}`); } }),
      smp.assetId ? btn("Remove", () => app.store.update("Remove sample", p => { S(p).sample.assetId = null; })) : null),
    smp.assetId ? waveView(app, smp.assetId, () => [S(app.project).sample.start, S(app.project).sample.end], S(app.project).sample.slices) : note("Load any audio file the browser can decode (WAV, MP3, OGG, FLAC, M4A). It stays in this browser (IndexedDB) and plays as a layer of this instrument."),
    smp.assetId ? h("div", {},
      num(app, "Layer mix", p => S(p).sample, "mix", 0, 1, 0.01, pct),
      num(app, "Root note", p => S(p).sample, "root", 24, 96, 1, v => String(v)),
      num(app, "Start", p => S(p).sample, "start", 0, 0.99, 0.001, pct),
      num(app, "End", p => S(p).sample, "end", 0.01, 1, 0.001, pct),
      num(app, "Slices", p => S(p).sample, "slices", 0, 16, 1, v => (v ? `${v} (keys pick slices)` : "off")),
      flag(app, "Loop", p => S(p).sample, "loop"), flag(app, "Reverse", p => S(p).sample, "reverse")) : null));
  return out;
}
const DEFAULT_ANCHORS_COPY = [
  { t: 0.0, w: [0, 0, 0, 0.45, 0.55, 0] as WaveWeights }, { t: 0.15, w: [0, 0, 0, 0.45, 0.55, 0] as WaveWeights }, { t: 0.27, w: [0.1, 0.9, 0, 0, 0, 0] as WaveWeights },
  { t: 0.38, w: [0, 0.15, 0.85, 0, 0, 0] as WaveWeights }, { t: 0.6, w: [0, 0.1, 0.9, 0, 0, 0] as WaveWeights }, { t: 0.75, w: [1, 0, 0, 0, 0, 0] as WaveWeights }, { t: 0.86, w: [0.4, 0, 0, 0.3, 0.3, 0] as WaveWeights },
];

function drawMorph(cv: HTMLCanvasElement, anchors: { t: number; w: WaveWeights }[], now: number) {
  const r = cv.getBoundingClientRect(), d = Math.min(2, devicePixelRatio || 1); if (!r.width) return;
  cv.width = r.width * d; cv.height = r.height * d; const x = cv.getContext("2d")!; x.setTransform(d, 0, 0, d, 0, 0);
  const cols = ["#B7D9EA", "#BCE3CD", "#E8DDAE", "#EDC5AD", "#E8BACB", "#C4B5E5"];
  for (let px = 0; px < r.width; px++) {
    const w = morphWeights(anchors, px / r.width); let y = r.height;
    w.forEach((v, i) => { const hh = v * (r.height - 12); x.fillStyle = cols[i]; x.fillRect(px, y - hh, 1, hh); y -= hh; });
  }
  x.fillStyle = "#fff"; x.fillRect(now * r.width, 0, 2, r.height);
  x.font = "9px system-ui"; x.fillStyle = "rgba(0,0,0,.6)"; ["night", "dawn", "day", "dusk"].forEach((l, i) => x.fillText(l, (i * 0.25 + 0.02) * r.width, 10));
}

function adsr(app: PanelCtx["app"], get: (p: Project) => { a: number; d: number; s: number; r: number }) {
  return [num(app, "Attack", get, "a", 0.001, 8, 0.001, sec, { log: true }), num(app, "Decay", get, "d", 0.005, 8, 0.001, sec, { log: true }), num(app, "Sustain", get, "s", 0, 1, 0.01, pct), num(app, "Release", get, "r", 0.01, 12, 0.001, sec, { log: true })];
}
function lfo(app: PanelCtx["app"], title: string, get: (p: Project) => Lfo) {
  const l = get(app.project);
  return [h("h3", {}, title), chips(["sine", "triangle", "saw", "square", "random", "smooth"] as const, l.shape, v => app.store.update("LFO shape", p => { get(p).shape = v; })),
    num(app, "Rate", get, "rate", 0.01, 20, 0.01, v => `${v.toFixed(2)} Hz`, { log: true }),
    num(app, "→ Pitch", get, "pitch", 0, 100, 0.5, v => `${v.toFixed(1)}¢`), num(app, "→ Filter", get, "filter", 0, 3, 0.01, v => `${v.toFixed(2)} oct`),
    num(app, "→ Pan", get, "pan", 0, 1, 0.01, pct), num(app, "→ Amp", get, "amp", 0, 1, 0.01, pct), num(app, "→ Morph", get, "morph", 0, 0.5, 0.005, v => v.toFixed(3))];
}

function waveView(app: PanelCtx["app"], assetId: string, range: () => [number, number], slices: number) {
  const cv = h("canvas", { class: "wave", "aria-label": "Sample waveform" });
  const draw = () => {
    const s = app.samples.get(assetId), r = cv.getBoundingClientRect(), d = Math.min(2, devicePixelRatio || 1); if (!r.width) return;
    cv.width = r.width * d; cv.height = r.height * d; const x = cv.getContext("2d")!; x.setTransform(d, 0, 0, d, 0, 0);
    if (!s) { x.fillStyle = "rgba(255,255,255,.4)"; x.font = "10px system-ui"; x.fillText("Start the sound to load the sample", 8, 16); return; }
    const ch = s.chs[0], step = Math.max(1, Math.floor(ch.length / r.width));
    x.fillStyle = "rgba(196,181,229,.8)";
    for (let px = 0; px < r.width; px++) { let mn = 1, mx = -1; for (let i = px * step; i < Math.min(ch.length, (px + 1) * step); i++) { const v = ch[i]; if (v < mn) mn = v; if (v > mx) mx = v; } x.fillRect(px, (0.5 - mx * 0.48) * r.height, 1, Math.max(1, (mx - mn) * 0.48 * r.height)); }
    const [a, b] = range(); x.fillStyle = "rgba(0,0,0,.45)"; x.fillRect(0, 0, a * r.width, r.height); x.fillRect(b * r.width, 0, r.width, r.height);
    if (slices > 1) { x.fillStyle = "rgba(237,197,173,.7)"; for (let k = 1; k < slices; k++) x.fillRect((a + (b - a) * (k / slices)) * r.width, 0, 1, r.height); }
  };
  requestAnimationFrame(draw); app.store.subscribe(() => { if (cv.isConnected) draw(); });
  return cv;
}

function granularSection(ctx: PanelCtx, id: string) {
  const { app } = ctx, G = (p: Project) => insOf(p, id)!.granular, g = G(app.project);
  const out: (Node | null)[] = [];
  out.push(section("Grain cloud", "granular synthesis"));
  out.push(note("Each grain is a short window of the source. Grains fall from this instrument's sky as rain: their size becomes the droplet size, their density the rain density, their spray the turbulence."));
  out.push(h("div", { class: "btnrow" }, btn(g.assetId ? "Replace source" : "Import source", async () => { const f = await pickFile("audio/*"); if (!f) return; try { toast(await importSample(app, f, id, "granular")); ctx.rerender(); } catch (e) { toast(`Could not import: ${(e as Error).message}`); } }),
    g.assetId ? btn("Use the built-in glass chord", () => app.store.update("Granular source", p => { G(p).assetId = null; })) : null));
  out.push(waveView(app, g.assetId ?? "__default_granular", () => [Math.max(0, G(app.project).position - G(app.project).spray / 2), Math.min(1, G(app.project).position + G(app.project).spray / 2)], 0));
  out.push(num(app, "Position", G, "position", 0, 1, 0.001, pct), num(app, "Spray", G, "spray", 0, 1, 0.005, pct, { title: "Random position spread (turbulence adds to it)" }),
    num(app, "Grain size", G, "size", 0.005, 0.5, 0.001, sec, { log: true }), num(app, "Density", G, "density", 1, 120, 0.5, v => `${v.toFixed(0)}/s`, { title: "Grains per second (rain adds to it)" }),
    num(app, "Pitch", G, "pitch", -24, 24, 0.1, v => `${v > 0 ? "+" : ""}${v.toFixed(1)} st`),
    num(app, "Pitch randomness", G, "pitchRand", 0, 1, 0.01, pct, { cls: "adv" }), num(app, "Envelope shape", G, "envelope", 0, 1, 0.01, v => (v < 0.33 ? "percussive" : v < 0.66 ? "bell" : "swell"), { cls: "adv" }),
    num(app, "Overlap", G, "overlap", 0, 1, 0.01, pct, { cls: "adv" }), num(app, "Stereo spread", G, "spread", 0, 1, 0.01, pct, { cls: "adv" }),
    num(app, "Reverse grains", G, "reverse", 0, 1, 0.01, pct, { cls: "adv" }), num(app, "Gain", G, "gain", 0, 1.2, 0.01, pct),
    flag(app, "Spectral freeze (hold the sound's spectrum)", G, "freeze"), flag(app, "Drone (plays without notes)", G, "drone"));
  return out;
}

// ---------- modulation matrix ----------
function modMatrix(ctx: PanelCtx) {
  const { app } = ctx, P = app.project, inf = (p: Project) => p.mod.influence;
  const sources = [...ENV_KEYS.map(k => `env.${k}`), ...AUDIO_KEYS.map(k => `audio.${k}`), ...MUSIC_KEYS.map(k => `music.${k}`)];
  const wrap = h("details", {}, h("summary", {}, `Modulation (${P.mod.routes.length} routes)`));
  wrap.append(num(app, "Sky → sound", inf, "env2sound", 0, 1.5, 0.01, pct, { title: "Scales every route from the environment to synthesis" }),
    num(app, "Sound → sky", inf, "sound2env", 0, 1.5, 0.01, pct, { title: "Scales how strongly the music pushes the simulation (pressure waves, light, condensation)" }),
    num(app, "Sky → sky", inf, "env2env", 0, 1.5, 0.01, pct, { title: "Scales feedback inside the atmosphere (sunlight condensing cloud, charge stirring wind)" }));
  const table = h("table", { class: "matrix adv" });
  const vals: { el: HTMLElement; r: ModRoute }[] = [];
  const R = (p: Project, rid: string) => p.mod.routes.find(r => r.id === rid)!;
  for (const r of P.mod.routes) {
    const val = h("td", { class: "val" });
    vals.push({ el: val, r });
    table.append(h("tr", { class: r.enabled ? "" : "off", title: domainOf(r) },
      h("td", {}, h("input", { type: "checkbox", checked: r.enabled, "aria-label": "Enabled", onchange: (e: Event) => app.store.update("Route on/off", p => { R(p, r.id).enabled = (e.target as HTMLInputElement).checked; }) })),
      h("td", {}, h("select", { "aria-label": "Source", onchange: (e: Event) => app.store.update("Route source", p => { R(p, r.id).source = (e.target as HTMLSelectElement).value; }) }, ...sources.map(s => h("option", { value: s, selected: s === r.source }, sourceLabel(s))))),
      h("td", {}, h("select", { "aria-label": "Target", onchange: (e: Event) => app.store.update("Route target", p => { R(p, r.id).target = (e.target as HTMLSelectElement).value; }) }, ...Object.entries(TARGETS).map(([k, d]) => h("option", { value: k, selected: k === r.target }, d.label)))),
      h("td", {}, h("input", { type: "range", min: -2, max: 2, step: 0.01, value: r.amount, "aria-label": "Amount", oninput: (e: Event) => app.store.update("Route amount", p => { R(p, r.id).amount = +(e.target as HTMLInputElement).value; }) })),
      h("td", {}, h("select", { "aria-label": "Curve", onchange: (e: Event) => app.store.update("Route curve", p => { R(p, r.id).curve = (e.target as HTMLSelectElement).value as ModRoute["curve"]; }) }, ...["linear", "exp", "smooth", "invert"].map(c => h("option", { value: c, selected: c === r.curve }, c)))),
      h("td", {}, h("select", { "aria-label": "Applies to", onchange: (e: Event) => app.store.update("Route scope", p => { R(p, r.id).instrument = (e.target as HTMLSelectElement).value; }) }, h("option", { value: "*", selected: r.instrument === "*" }, "all"), ...P.instruments.map(i => h("option", { value: i.id, selected: i.id === r.instrument }, i.name)))),
      val,
      h("td", {}, h("button", { type: "button", "aria-label": "Remove route", title: "Remove", onclick: () => { app.store.update("Remove route", p => { p.mod.routes = p.mod.routes.filter(x => x.id !== r.id); }); ctx.rerender(); } }, "×"))));
  }
  wrap.append(h("p", { class: "note simple-only" }, "Switch to Advanced to see and edit every route: any sky, audio or music variable can drive any synthesis, effect or simulation target, with amount, curve and smoothing. Each route is bounded, smoothed and summed in a normalised (log for frequencies) space, so nothing can run away."), table,
    h("div", { class: "btnrow adv" },
      btn("Add route", () => { app.store.update("Add route", p => { p.mod.routes.push({ id: uid("m"), source: "env.windSpeed", target: "synth.cutoff", amount: 0.3, curve: "linear", smooth: 0.2, enabled: true, instrument: "*" }); }); ctx.rerender(); }),
      btn("Reset to defaults", () => { if (confirm("Replace all routes with the default mappings?")) { app.store.update("Reset routes", p => { p.mod.routes = defaultRoutes(); }); ctx.rerender(); } })));
  ctx.ticks.push(() => {
    if (!(wrap as HTMLDetailsElement).open || document.body.dataset.level !== "advanced") return;
    const ins = app.ins(); const rt = ins && app.rt(ins.skyId); if (!rt) return;
    const S = app.sources(rt);
    for (const v of vals) v.el.textContent = readSource(v.r.source, S).toFixed(2);
  });
  return [wrap];
}

// ---------- physics ----------
const PHYS: [keyof Physics, string, number, number, number, string][] = [
  ["diffusion", "Diffusion D (∇²ρ)", 0, 2, 0.01, "Spreads density: soft edges"],
  ["condensation", "Condensation k_c", 0, 5, 0.01, "S = k_c·max(0, q − q_sat(T))"],
  ["evaporation", "Evaporation k_e", 0, 3, 0.01, "Cloud back to vapour where air is dry"],
  ["rainRate", "Rain rate k_r", 0, 3, 0.01, "R = k_r·max(0, ρ − ρ_crit)"],
  ["rhoCrit", "Rain threshold ρ_crit", 0.2, 1.5, 0.01, "How dense cloud must be to rain"],
  ["buoyancy", "Buoyancy β", 0, 4, 0.01, "Warm air rises (updrafts build cumulus)"],
  ["drag", "Wind drag", 0, 2, 0.01, "Decay of the dynamic wind"],
  ["waveSpeed", "Wave speed c", 5, 120, 1, "p_tt + 2γp_t = c²∇²p + S_audio"],
  ["waveDamping", "Wave damping γ", 0, 4, 0.01, "How fast sound waves fade"],
  ["pressureCoupling", "Pressure coupling k_p", 0, 30, 0.1, "u_eff = u_weather − k_p∇p: how hard sound pushes air"],
  ["chargeRate", "Charge rate", 0, 3, 0.01, "Charge from updrafts in wet cloud"],
  ["lightningThreshold", "Lightning threshold", 0.2, 1.2, 0.01, "Discharge when charge passes it"],
  ["extinction", "Extinction σ", 0.5, 8, 0.05, "Beer–Lambert I = I₀e^(−σρd): light through cloud"],
  ["solarHeating", "Solar heating", 0, 3, 0.01, "Sun warms the ground: thermals"],
];
function physicsSection(ctx: PanelCtx) {
  const { app } = ctx, sid = app.ins()?.skyId ?? app.project.view.sky, PH = (p: Project) => skyOf(p, sid).physics;
  const d = h("details", { class: "adv" }, h("summary", {}, `Atmospheric physics · ${skyOf(app.project, sid).name}`),
    note("A reduced cloud model on the GPU: density ρ per layer, moisture q, temperature T, wind u, pressure p, light L, energy E and charge Q, advected semi-Lagrangian with divergence-free curl-noise wind u = (∂ψ/∂y, −∂ψ/∂x)."));
  for (const [k, label, min, max, step, tip] of PHYS) d.append(num(app, label, PH, k, min, max, step, v => (step >= 1 ? String(Math.round(v)) : v.toFixed(2)), { title: tip }));
  d.append(h("div", { class: "btnrow" }, btn("Reset physics", () => { app.store.update("Reset physics", p => { skyOf(p, sid).physics = defaultPhysics(); }); ctx.rerender(); }), btn("Reset the fields", () => { const rt = app.rt(sid); rt?.sim.reset(skyOf(app.project, sid)); })));
  return [d];
}

// ---------- engine ----------
function engineSection(ctx: PanelCtx) {
  const { app } = ctx;
  const d = h("details", {}, h("summary", {}, "Engine and performance"));
  d.append(chips(["auto", "low", "medium", "high"] as const, app.settings.quality, v => { app.settings.quality = v; app.applyQuality(); saveSettings(app); }, v => `Graphics: ${v}`),
    toggle("Painterly filter", app.settings.painterly, v => { app.settings.painterly = v; app.applyQuality(); saveSettings(app); }),
    toggle("Reduced motion", app.settings.reducedMotion, v => { app.settings.reducedMotion = v; saveSettings(app); }),
    select("Audio latency", [["interactive", "lowest (playing)"], ["balanced", "balanced"], ["playback", "safest (listening)"]] as [typeof app.settings.audioLatency, string][], app.settings.audioLatency, v => { app.settings.audioLatency = v; saveSettings(app); toast("Applies the next time the page loads"); }));
  const scope = h("canvas", { class: "scope", "aria-label": "Oscilloscope and spectrum of the output" });
  const perf = h("p", { class: "note mono" });
  d.append(scope, perf, meters(ctx, [["Output", () => app.audio.rms], ["Low", () => app.audio.low], ["Mid", () => app.audio.mid], ["High", () => app.audio.high]]));
  ctx.ticks.push(() => {
    if (!(d as HTMLDetailsElement).open) return;
    const g = app.graph, m = g?.meter as { peak?: number; reduction?: number } | undefined;
    const voices = g ? [...g.channels.values()].reduce((a, c) => a + c.voices, 0) : 0;
    perf.textContent = `${app.perf.fps.toFixed(0)} fps · ${app.perf.frameMs.toFixed(1)} ms/frame · render ${Math.round(app.renderer.quality.scale * 100)}% · field ${app.skies.fieldQuality} · ${voices} voices · limiter ${m?.reduction ? m.reduction.toFixed(1) : "0.0"} dB · ${app.ctx ? `${app.ctx.sampleRate} Hz, ${Math.round(((app.ctx.baseLatency || 0) + ((app.ctx as AudioContext).outputLatency || 0)) * 1000)} ms` : "audio off"}`;
    const an = app.analyzer; if (!an) return;
    const r = scope.getBoundingClientRect(), dp = Math.min(2, devicePixelRatio || 1); if (!r.width) return;
    if (scope.width !== Math.round(r.width * dp)) { scope.width = r.width * dp; scope.height = r.height * dp; }
    const x = scope.getContext("2d")!; x.setTransform(dp, 0, 0, dp, 0, 0); x.clearRect(0, 0, r.width, r.height);
    const sp = an.spectrum(); x.fillStyle = "rgba(196,181,229,.35)";
    for (let px = 0; px < r.width; px += 2) { const i = Math.floor(Math.pow(sp.length, px / r.width)); const v = Math.max(0, (sp[i] + 100) / 100); x.fillRect(px, r.height * (1 - v), 2, r.height * v); }
    const w = an.waveform(); x.strokeStyle = "#EDC5AD"; x.beginPath();
    for (let px = 0; px < r.width; px++) { const v = w[Math.floor((px / r.width) * w.length)]; const py = (0.5 - v * 0.45) * r.height; if (px) x.lineTo(px, py); else x.moveTo(px, py); } x.stroke();
  });
  return [d];
}
export function saveSettings(app: PanelCtx["app"]) { localStorage.setItem("cloudsynth:settings", JSON.stringify(app.settings)); }
