// Compose: who plays (autonomous / hybrid / manual), the musical frame, instruments and their skies,
// constellations, the arrangement timeline, the piano roll and automation lanes.
import type { PanelCtx } from "./panels.ts";
import { num, flag, pct, insOf } from "./panels.ts";
import { h, slider, section, note, chips, select, btn, toast, pickFile, toggle } from "./dom.ts";
import { MOODS, SOUNDS, applyMood, applySound, soundById } from "../music/sounds.ts";
import { SCALES, NOTE_NAMES, scaleOf, quantize, chordPitchClasses } from "../music/theory.ts";
import type { Project, Role, Autonomy, Clip } from "../state/project.ts";
import { PianoRoll, type RollTool } from "./pianoroll.ts";
import { Timeline } from "./timeline.ts";
import { TARGETS } from "../mod/matrix.ts";
import { importMidiFile } from "../io/actions.ts";

let currentClip: string | null = null;
let rollTool: RollTool = "draw", rollGrid = 0.25;
const ROLES: Role[] = ["pad", "lead", "bass", "arp", "pluck", "texture"];
const AUTONOMY_TEXT: Record<Autonomy, string> = {
  auto: "The sky composes: the conductor plays every instrument from the weather, the birds and the stars.",
  hybrid: "Each instrument follows its own source: the sky, your clips, or both together.",
  manual: "Only your clips and drums play. The sky still shapes the sound and listens to it.",
};

export function composePanel(ctx: PanelCtx) {
  const { app } = ctx, P = app.project, M = (p: Project) => p.music;
  const out: (Node | null)[] = [];

  out.push(section("Mood", "sets key, tempo, sky and sounds"));
  out.push(h("div", { class: "moods", role: "group", "aria-label": "Moods" }, ...MOODS.map(m => h("button", { type: "button", "data-mood": m.id, title: m.blurb, onclick: () => {
    let added: string[] = [];
    app.store.update(`Mood: ${m.label}`, p => { added = applyMood(p, m); });
    toast(`${m.label}: ${m.blurb}${added.length ? `. Added ${added.join(", ")}.` : ""}`, 4200); ctx.rerender();
  } }, h("b", {}, m.label), h("small", {}, m.blurb)))));

  out.push(section("Who plays"));
  out.push(toggle("Full tune (bass, melody, birds, percussion). Off: only the pads play", P.music.full, v => { app.store.update(v ? "Full tune on" : "Pad only", p => { p.music.full = v; }); if (v && app.soundOn && !app.seq.transport.playing) app.play(); ctx.rerender(); }));
  out.push(chips(["auto", "hybrid", "manual"] as const, P.music.autonomy, v => { app.store.update("Autonomy", p => { p.music.autonomy = v; }); ctx.rerender(); }, v => ({ auto: "The sky", hybrid: "Together", manual: "Me" })[v]));
  out.push(note(AUTONOMY_TEXT[P.music.autonomy]));
  out.push(h("div", { class: "btnrow" },
    btn("Freeze 8 bars", () => { const n = app.freeze(8); toast(n ? "Frozen into clips. Edit them below, then let them evolve again." : "Nothing generated yet: start the sound and let the sky play first"); ctx.rerender(); }, "", "The last 8 bars of generated music become editable, looping clips"),
    btn("Continue evolving", () => { app.evolve(); toast("Clips play and seed the conductor's motifs"); ctx.rerender(); }, "", "Frozen clips become motifs the conductor develops"),
    P.clips.length ? btn("Clear clips", () => { app.store.update("Clear clips", p => { p.clips = []; p.drums = []; }); currentClip = null; ctx.rerender(); }) : null));

  const editorAt = out.length; // the arrangement and piano roll are moved up here at the end

  out.push(section("Music"));
  out.push(h("div", { class: "grid2" },
    select("Key", NOTE_NAMES.map((n, i) => [String(i), n] as [string, string]), String(P.music.key), v => app.store.update("Key", p => { p.music.key = +v; })),
    select("Scale", Object.keys(SCALES), P.music.scale, v => app.store.update("Scale", p => { p.music.scale = v; }))));
  out.push(num(app, "Tempo", M, "tempo", 40, 200, 1, v => `${Math.round(v)} bpm`));
  out.push(chips(["4/4", "3/4", "5/4", "6/8", "7/8"] as const, `${P.music.meter[0]}/${P.music.meter[1]}` as "4/4", v => app.store.update("Meter", p => { const [a, b] = v.split("/").map(Number); p.music.meter = [a, b]; })));
  out.push(num(app, "Complexity", M, "complexity", 0, 1, 0.01, pct, { title: "Richer chords, longer progressions, more motif development" }));
  out.push(num(app, "Density", M, "density", 0, 1, 0.01, pct, { title: "How many notes; the weather adds to it (storms are dense, clear skies sparse)" }));
  out.push(num(app, "Sky percussion", M, "percussion", 0, 1, 0.01, pct, { title: "Rain, thunder and wind as rhythm (not a drum machine: it follows the weather)" }));
  out.push(num(app, "Swing", M, "swing", 0, 0.5, 0.01, pct, { cls: "adv" }));
  out.push(h("div", { class: "row adv" }, h("label", {}, "Seed"), h("output", {}, String(P.music.seed)), btn("New seed", () => { app.store.update("Music seed", p => { p.music.seed = Math.floor(Math.random() * 1e6); }); ctx.rerender(); })));
  out.push(note("The same seed with the same sky gives the same music, so a piece can be replayed or rendered exactly.", "adv"));

  // ---------- instruments ----------
  out.push(section("Instruments", `${P.instruments.length}`));
  for (const ins of P.instruments) {
    const I = (p: Project) => insOf(p, ins.id)!;
    const sky = P.skies.find(s => s.id === ins.skyId);
    const row = h("details", { open: ins.id === app.instrument },
      h("summary", {}, h("i", { class: "swatch", style: `background:${ins.color}` }), `${ins.name} · ${ins.kind === "granular" ? "grains" : ins.role} · ${sky?.name ?? ""}${ins.mix.mute ? " · muted" : ""}`),
      h("div", { class: "row" }, h("label", {}, "Name"), h("input", { type: "text", value: ins.name, onchange: (e: Event) => app.store.update("Rename", p => { I(p).name = (e.target as HTMLInputElement).value || I(p).name; }) })),
      select("Sound", [["", ins.kind === "granular" ? "grain cloud" : "custom"], ...SOUNDS.map(s => [s.id, `${s.label} (${s.group.toLowerCase()})`] as [string, string])], "", v => { const pr = soundById(v); if (!pr) return; app.store.update(`Sound: ${pr.label}`, p => { applySound(I(p), pr); }); toast(`${ins.name}: ${pr.blurb}`); ctx.rerender(); app.auditionSound(ins.id); }),
      select("Role", ROLES, ins.role, v => app.store.update("Role", p => { I(p).role = v; })),
      select("Plays", [["generative", "what the sky composes"], ["arrangement", "my clips"], ["both", "both"]] as [Project["instruments"][0]["source"], string][], ins.source, v => app.store.update("Note source", p => { I(p).source = v; if (p.music.autonomy === "auto" && v !== "generative") p.music.autonomy = "hybrid"; })),
      num(app, "Octave", I, "octave", -3, 3, 1, v => (v > 0 ? `+${v}` : String(v))),
      num(app, "Level", p => I(p).mix, "gain", 0, 1.2, 0.01, pct),
      num(app, "Pan", p => I(p).mix, "pan", -1, 1, 0.01, v => (Math.abs(v) < 0.02 ? "C" : v < 0 ? `L${Math.round(-v * 100)}` : `R${Math.round(v * 100)}`), { cls: "adv" }),
      select("Sky", P.skies.map(s => [s.id, s.name] as [string, string]), ins.skyId, v => app.store.update("Instrument sky", p => { I(p).skyId = v; }), "adv"),
      h("div", { class: "btnrow" },
        flag(app, "Mute", p => I(p).mix, "mute"), flag(app, "Solo", p => I(p).mix, "solo"),
        btn("Edit notes", () => { app.instrument = ins.id; document.querySelector<HTMLButtonElement>(`.ins-tabs [data-ins="${ins.id}"]`)?.click(); document.querySelector(".note-editor")?.scrollIntoView({ behavior: "smooth", block: "start" }); }, "", "Open this instrument's piano roll"),
        btn("Edit sound", () => { app.instrument = ins.id; document.querySelector<HTMLButtonElement>('[data-mode="lab"]')?.click(); }),
        P.instruments.length > 1 ? btn("Remove", () => { if (confirm(`Remove ${ins.name}${P.clips.some(c => c.instrumentId === ins.id) ? " and its clips" : ""}?`)) { app.removeInstrument(ins.id); ctx.rerender(); } }) : null));
    row.addEventListener("toggle", () => { if ((row as HTMLDetailsElement).open) app.instrument = ins.id; });
    out.push(row);
  }
  let newRole: Role = "lead", ownSky = false;
  out.push(h("div", { class: "row" }, h("label", {}, "Add"), h("select", { onchange: (e: Event) => { newRole = (e.target as HTMLSelectElement).value as Role; } }, ...ROLES.map(r => h("option", { value: r, selected: r === newRole }, r)))));
  out.push(h("div", { class: "btnrow" },
    h("label", { class: "inline" }, h("input", { type: "checkbox", onchange: (e: Event) => { ownSky = (e.target as HTMLInputElement).checked; } }), " in its own sky"),
    btn("Add synth", () => { app.addInstrument(newRole, "synth", ownSky); ctx.rerender(); }, "primary"),
    btn("Add grain cloud", () => { app.addInstrument("texture", "granular", ownSky); ctx.rerender(); }, "", "A granular instrument: its grains fall as rain")));
  out.push(note("An instrument in its own sky gets an independent atmosphere: its own time of day, weather and waveform. Panorama (P) shows all skies together.", "adv"));

  // ---------- constellation ----------
  const sky = P.skies.find(s => s.id === P.view.sky)!;
  out.push(section("Constellation", `${sky.stars.length} stars`));
  out.push(note("Click the sky to place stars. Pick the eraser on the left (or hold Shift, or press E) and click or drag over stars to remove them; the bin clears them all. The stars play in the order you placed them: height is pitch (snapped to the scale), brightness is velocity, distance between stars is time."));
  out.push(select("Stars play", [["", "the arp / pluck (automatic)"] as [string, string], ...P.instruments.filter(i => i.skyId === sky.id).map(i => [i.id, i.name] as [string, string])], sky.constellationTarget ?? "", v => app.store.update("Constellation target", p => { p.skies.find(s => s.id === sky.id)!.constellationTarget = v || null; })));
  if (sky.stars.length) out.push(h("div", { class: "btnrow" }, btn("Clear stars", () => { app.store.update("Clear stars", p => { p.skies.find(s => s.id === sky.id)!.stars = []; }); ctx.rerender(); })));

  // ---------- arrangement ----------
  const editorFrom = out.length;
  out.push(section("Notes", "pick an instrument, then write its part"));
  const clipWrap = h("div", { class: "note-editor" });
  out.push(clipWrap);
  out.push(section("Arrangement", "every part on a timeline · double-click a lane for a new one"));
  const tl = new Timeline(app);
  if (currentClip && !P.clips.some(c => c.id === currentClip)) currentClip = null;
  if (!currentClip) currentClip = P.clips.find(c => c.instrumentId === app.instrument)?.id ?? P.clips[0]?.id ?? null;
  tl.selected = currentClip; tl.onSelect = id => { currentClip = id; buildClip(); };
  out.push(tl.canvas);
  out.push(h("div", { class: "grid2" },
    flag(app, "Loop", M => M.music.loop, "on"),
    h("div", { class: "row" }, h("label", {}, "Bars shown"), h("select", { onchange: (e: Event) => { tl.bars = +(e.target as HTMLSelectElement).value; } }, ...[8, 16, 32, 64].map(n => h("option", { value: n, selected: n === 16 }, String(n)))))));
  out.push(h("div", { class: "btnrow" },
    btn("Import MIDI", async () => { const f = await pickFile(".mid,.midi,audio/midi"); if (f) { const r = await importMidiFile(app, f); toast(r); ctx.rerender(); } }),
    btn("Record take (R)", () => document.querySelector<HTMLButtonElement>('.transport [aria-label="Record take"]')?.click())));

  /** A new empty clip for one instrument, placed after its last clip; makes sure clips are heard. */
  function newClip(insId: string) {
    const id = `clip${Date.now().toString(36)}`, bl = app.conductor.barLen();
    app.store.update("New clip", p => {
      const mine = p.clips.filter(c => c.instrumentId === insId), start = mine.reduce((e, c) => Math.max(e, c.start + c.length), 0);
      p.clips.push({ id, instrumentId: insId, start, length: bl * 2, loop: mine.length === 0, notes: [], automation: [], name: `Part ${mine.length + 1}` });
      const i = p.instruments.find(i => i.id === insId); if (i && i.source === "generative") i.source = "both";
      if (p.music.autonomy === "auto") p.music.autonomy = "hybrid";
    });
    currentClip = id; buildClip();
  }

  function buildClip() {
    clipWrap.replaceChildren(); tl.selected = currentClip;
    const P2 = app.project;
    let clip = P2.clips.find(c => c.id === currentClip);
    const editing = clip?.instrumentId ?? app.instrument ?? P2.instruments[0]?.id;
    const eIns = insOf(P2, editing);
    // 1. which instrument: one tab each
    clipWrap.append(h("div", { class: "ins-tabs", role: "tablist", "aria-label": "Instrument to edit" }, ...P2.instruments.map(i => {
      const n = P2.clips.filter(c => c.instrumentId === i.id).length;
      return h("button", { type: "button", role: "tab", "data-ins": i.id, "aria-selected": String(i.id === editing), onclick: () => { app.instrument = i.id; currentClip = P2.clips.find(c => c.instrumentId === i.id)?.id ?? null; buildClip(); } },
        h("i", { class: "swatch", style: `background:${i.color}` }), i.name, n ? h("small", {}, ` ${n}`) : null);
    })));
    if (!eIns) return;
    // 2. how it plays while you work on it
    const mine = P2.clips.filter(c => c.instrumentId === eIns.id);
    clipWrap.append(h("div", { class: "edit-opts" },
      chips(["arrangement", "both"] as const, (eIns.source === "generative" ? "both" : eIns.source) as "both", v => { app.store.update("Note source", p => { const x = insOf(p, eIns.id); if (x) x.source = v; if (p.music.autonomy === "auto") p.music.autonomy = "hybrid"; }); toast(v === "arrangement" ? `${eIns.name} now plays only your notes` : `${eIns.name} plays your notes and what the sky composes`); }, v => (v === "arrangement" ? "Only my notes" : "My notes + the sky")),
      h("label", { class: "inline", title: "Mutes every other instrument so you hear just this one (Solo)" }, h("input", { type: "checkbox", checked: eIns.mix.solo && P2.instruments.filter(i => i.mix.solo).length === 1, onchange: (e: Event) => { const on = (e.target as HTMLInputElement).checked; app.store.update("Solo", p => { for (const i of p.instruments) i.mix.solo = on && i.id === eIns.id; }); } }), ` Hear only ${eIns.name}`)));
    if (P2.music.autonomy === "auto" && mine.length) clipWrap.append(note("'The sky' composes everything right now, so your notes are silent. Pick 'Only my notes' or 'My notes + the sky' above to hear them."));
    // 3. its parts (clips)
    clipWrap.append(h("div", { class: "chips clip-chips" }, ...mine.map(c => h("button", { type: "button", "aria-pressed": String(c.id === clip?.id), onclick: () => { currentClip = c.id; buildClip(); } }, `${c.name} · ${c.notes.length} notes`)),
      h("button", { type: "button", class: "add", onclick: () => newClip(eIns.id) }, mine.length ? "+ New part" : `+ Start a part for ${eIns.name}`)));
    if (!clip || clip.instrumentId !== eIns.id) {
      clipWrap.append(note(`${eIns.name} has no notes of its own yet. Start a part to open its piano roll, or freeze what the sky played, record a take (R) or import MIDI.`));
      return;
    }
    const C = (p: Project): Clip => p.clips.find(c => c.id === clip.id) ?? clip;
    const ins = insOf(app.project, clip.instrumentId);
    const roll = new PianoRoll(app, clip.id); roll.tool = rollTool; roll.grid = rollGrid;
    const noteBox = h("div");
    roll.onSelect = n => {
      noteBox.replaceChildren();
      if (!n) return;
      const N = (p: Project) => C(p).notes.find(x => x.id === n.id) ?? n;
      noteBox.append(
        num(app, "Velocity", N, "vel", 0.05, 1, 0.01, pct),
        slider("Bend to (cents)", n.bend?.length ? n.bend[n.bend.length - 1].cents : 0, -1200, 1200, 25, v => app.store.update("Pitch bend", p => { const x = N(p); x.bend = v === 0 ? undefined : [{ t: 0, cents: 0 }, { t: 0.35, cents: 0 }, { t: 1, cents: v }]; }), v => `${v > 0 ? "+" : ""}${Math.round(v)}¢`, { title: "Glides the note's pitch over its length" }));
    };
    clipWrap.append(
      section("Piano roll", `${ins?.name ?? ""} · ${clip.name}${app.seq.transport.playing ? "" : " · press Space to hear it"}`),
      chips(["draw", "path", "velocity", "erase"] as const, rollTool, v => { rollTool = v; roll.tool = v; }, v => ({ draw: "Draw", path: "Freehand path", velocity: "Velocity", erase: "Eraser" })[v]),
      chips(["1", "0.5", "0.25", "0.3333", "0.1667", "0"] as const, String(rollGrid) as "0.25", v => { rollGrid = +v; roll.grid = +v; }, v => ({ "1": "1/4", "0.5": "1/8", "0.25": "1/16", "0.3333": "1/8T", "0.1667": "1/16T", "0": "free" })[v], "adv"),
      roll.canvas,
      note("Click to add, drag to move, drag the right edge to resize, right-click or Alt-click to delete. Scroll to see other octaves. Freehand path: draw a line and it becomes notes in the scale.", "simple-only"),
      noteBox,
      h("div", { class: "grid2" },
        slider("Length (bars)", clip.length / app.conductor.barLen(), 1, 16, 1, v => app.store.update("Clip length", p => { C(p).length = v * app.conductor.barLen(); }), v => String(v)),
        flag(app, "Loop clip", C, "loop")),
      h("div", { class: "btnrow" },
        btn("Quantize", () => app.store.update("Quantize", p => { const g = rollGrid || 0.25; for (const n of C(p).notes) { n.start = Math.round(n.start / g) * g; n.dur = Math.max(g, Math.round(n.dur / g) * g); } })),
        btn("Snap to scale", () => app.store.update("Snap to scale", p => { const m = p.music; for (const n of C(p).notes) n.pitch = quantize(n.pitch, m.key, scaleOf(m.scale)); })),
        btn("Chords", () => app.store.update("Make chords", p => { const m = p.music, sc = scaleOf(m.scale), c = C(p), add: typeof c.notes = []; for (const n of c.notes) { const pcs = chordPitchClasses(m.key, sc, sc.findIndex(s => (m.key + s) % 12 === ((n.pitch % 12) + 12) % 12) >= 0 ? sc.findIndex(s => (m.key + s) % 12 === ((n.pitch % 12) + 12) % 12) : 0, 3); for (const pc of pcs.slice(1)) { let q = n.pitch - (((n.pitch % 12) + 12) % 12) + pc; if (q <= n.pitch) q += 12; if (!c.notes.some(x => x.pitch === q && Math.abs(x.start - n.start) < 1e-3)) add.push({ ...n, id: `${n.id}c${q}`, pitch: q, vel: n.vel * 0.8 }); } } c.notes.push(...add); }), "", "Stack scale-correct thirds on every note"),
        btn("−12", () => app.store.update("Transpose", p => { for (const n of C(p).notes) n.pitch -= 12; })), btn("+12", () => app.store.update("Transpose", p => { for (const n of C(p).notes) n.pitch += 12; })),
        btn("Delete clip", () => { app.store.update("Delete clip", p => { p.clips = p.clips.filter(c => c.id !== clip.id); }); currentClip = null; buildClip(); })),
      automationEditor(ctx, clip.id));
  }
  buildClip();
  out.splice(editorAt, 0, ...out.splice(editorFrom));
  return out;
}

/** Automation lanes for a clip: pick a target and draw its value over the clip. */
function automationEditor(ctx: PanelCtx, clipId: string) {
  const { app } = ctx;
  const wrap = h("details", { class: "adv" }, h("summary", {}, "Automation"));
  const clip = app.project.clips.find(c => c.id === clipId); if (!clip) return wrap;
  let target = clip.automation[0]?.target ?? "synth.cutoff";
  const cv = h("canvas", { class: "wave", "aria-label": "Automation lane: draw the value over the clip" });
  const draw = () => {
    const c = app.project.clips.find(c => c.id === clipId); if (!c) return;
    const r = cv.getBoundingClientRect(), d = Math.min(2, devicePixelRatio || 1); if (!r.width) return;
    cv.width = r.width * d; cv.height = r.height * d; const x = cv.getContext("2d")!; x.setTransform(d, 0, 0, d, 0, 0);
    x.fillStyle = "rgba(255,255,255,.08)"; x.fillRect(0, r.height / 2, r.width, 1);
    const lane = c.automation.find(l => l.target === target); if (!lane) return;
    x.strokeStyle = "#EDC5AD"; x.lineWidth = 2; x.beginPath();
    lane.points.forEach((p, i) => { const px = (p.t / c.length) * r.width, py = (1 - p.v) * r.height; if (i) x.lineTo(px, py); else x.moveTo(px, py); }); x.stroke();
  };
  let drawing = false;
  const put = (e: PointerEvent) => {
    const r = cv.getBoundingClientRect(), c = app.project.clips.find(c => c.id === clipId)!; const t = Math.max(0, Math.min(1, (e.clientX - r.left) / r.width)) * c.length, v = Math.max(0, Math.min(1, 1 - (e.clientY - r.top) / r.height));
    app.store.update("Draw automation", p => { const cc = p.clips.find(x => x.id === clipId)!; let lane = cc.automation.find(l => l.target === target); if (!lane) { lane = { target, points: [] }; cc.automation.push(lane); } const step = cc.length / 64; lane.points = lane.points.filter(q => Math.abs(q.t - t) > step / 2); lane.points.push({ t: Math.round(t / step) * step, v }); lane.points.sort((a, b) => a.t - b.t); });
    draw();
  };
  cv.addEventListener("pointerdown", e => { drawing = true; cv.setPointerCapture(e.pointerId); put(e); });
  cv.addEventListener("pointermove", e => { if (drawing) put(e); });
  cv.addEventListener("pointerup", () => { drawing = false; });
  wrap.append(select("Target", Object.entries(TARGETS).filter(([k]) => !k.startsWith("sim.")).map(([k, d]) => [k, d.label] as [string, string]), target, v => { target = v; draw(); }), cv,
    note("The middle line is 'no change'. Above it pushes the target up, below pulls it down, on top of what the sky is doing."),
    h("div", { class: "btnrow" }, btn("Clear lane", () => { app.store.update("Clear automation", p => { const cc = p.clips.find(x => x.id === clipId)!; cc.automation = cc.automation.filter(l => l.target !== target); }); draw(); })));
  wrap.addEventListener("toggle", () => requestAnimationFrame(draw));
  return wrap;
}
