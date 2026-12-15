// Compose, top to bottom: mood and who plays (generation), the musical frame, how you listen while
// editing (audition), Notes (the single instrument selector: add, remove, rename, sound, role), the piano
// roll for the selected instrument, the arrangement of every part with its Sky track, and constellations.
import type { PanelCtx } from "./panels.ts";
import { num, flag, pct, insOf, dbMeter } from "./panels.ts";
import { h, slider, section, note, chips, select, btn, toast, pickFile, toggle } from "./dom.ts";
import { MOODS, SOUNDS, applyMood, applySound, soundById } from "../music/sounds.ts";
import { SCALES, NOTE_NAMES, scaleOf, chordPitchClasses } from "../music/theory.ts";
import { uid, type Project, type Role, type Autonomy, type Clip, type SnapScale } from "../state/project.ts";
import { SNAP_LABEL, snapGrid, inGrid, conform, quantizeBeat } from "../music/snap.ts";
import { PianoRoll, type RollTool } from "./pianoroll.ts";
import { parseProgression, progressionText } from "../music/chords.ts";
import { Timeline } from "./timeline.ts";
import { TARGETS } from "../mod/matrix.ts";
import { importMidiFile } from "../io/actions.ts";
import { stemsSection } from "./panel-stems.ts";

let currentClip: string | null = null;
let rollTool: RollTool = "draw";
const ROLES: Role[] = ["pad", "keys", "lead", "bass", "arp", "pluck", "texture"];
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
  out.push(toggle("Full tune (bass, melody, percussion). Off: the sky generates only pads", P.music.full, v => { app.store.update(v ? "Full tune on" : "Pad only", p => { p.music.full = v; }); if (v && app.soundOn && !app.seq.transport.playing) app.play(); ctx.rerender(); }));
  out.push(chips(["auto", "hybrid", "manual"] as const, P.music.autonomy, v => { app.store.update("Autonomy", p => { p.music.autonomy = v; }); ctx.rerender(); }, v => ({ auto: "The sky", hybrid: "Together", manual: "Me" })[v]));
  out.push(note(AUTONOMY_TEXT[P.music.autonomy]));
  out.push(h("div", { class: "btnrow" },
    btn("Freeze 8 bars", () => { const n = app.freeze(8); toast(n ? "Frozen into clips. Edit them below, then let them evolve again." : "Nothing generated yet: start the sound and let the sky play first"); ctx.rerender(); }, "", "The last 8 bars of generated music become editable, looping clips"),
    btn("Continue evolving", () => { app.evolve(); toast("Clips play and seed the conductor's motifs"); ctx.rerender(); }, "", "Frozen clips become motifs the conductor develops"),
    P.clips.length ? btn("Clear clips", () => { app.store.update("Clear clips", p => { p.clips = []; p.drums = []; }); currentClip = null; ctx.rerender(); }) : null));

  // ---------- music frame (kept above the editors: mood and generation come before sound editing) ----------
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
  out.push(h("div", { class: "row adv" }, h("label", {}, "Seed"), h("output", {}, String(P.music.seed)), btn("New seed", () => {
    // what was playing is kept first, so a new seed never loses music you liked
    const kept = app.saveGenerated(`Seed ${P.music.seed}`);
    app.store.update("Music seed", p => { p.music.seed = Math.floor(Math.random() * 1e6); });
    if (kept) toast(`Kept the last 8 bars of seed ${P.music.seed} (${kept} parts) under Kept music`); ctx.rerender();
  })));

  // ---------- form, progression and the weather's reach ----------
  out.push(section("Form and harmony", "how the music is built"));
  out.push(chips(["sky", "loop", "song"] as const, P.music.form, v => { app.store.update("Form", p => { p.music.form = v; }); app.conductor.reset(); ctx.rerender(); }, v => ({ sky: "Sky leads", loop: "Loop", song: "Song" })[v], "form"));
  out.push(note(P.music.form === "sky" ? "The weather steers the chords and the arrangement as it changes." : P.music.form === "loop" ? "One progression repeats; the weather colours it." : "Intro, verse, chorus, verse, chorus, bridge, chorus, outro. Parts change only at their boundaries; each brings its own instruments."));
  const progIn = h("input", { type: "text", "aria-label": "Chord progression", placeholder: "e.g. Dm9 Bbmaj7 Gm9 A7sus4/A7", value: progressionText(P.music.progression, P.music.meter[0] * 4 / P.music.meter[1]) });
  out.push(h("div", { class: "row" }, h("label", {}, "Chords"), progIn,
    btn("Set", () => {
      const txt = (progIn as HTMLInputElement).value.trim(), bpb = P.music.meter[0] * 4 / P.music.meter[1];
      if (!txt) { app.saveGenerated("Before clearing the chords"); app.store.update("Chords", p => { p.music.progression = []; }); app.conductor.reset(); toast("The conductor writes its own chords again"); ctx.rerender(); return; }
      const prog = parseProgression(txt, bpb);
      if (!prog) { toast("Could not read that: use chord names like Dm9 Bbmaj7 Gm9 A7sus4/A7 (a slash splits a bar)"); return; }
      app.saveGenerated("Before new chords");
      app.store.update("Chords", p => { p.music.progression = prog; }); app.conductor.reset(); toast(`${prog.length} chords; borrowed tones are kept (the piano roll's snap only applies to your own notes)`); ctx.rerender();
    }, "", "Empty and Set: back to generated chords")));
  out.push(toggle("Lock the harmony", P.music.harmonyLock, v => app.store.update("Harmony lock", p => { p.music.harmonyLock = v; }), "", ));
  out.push(note("Weather reach, each on its own: the sound, the chords, the arrangement."));
  out.push(num(app, "Weather → sound", p => p.music.weather, "timbre", 0, 1, 0.01, pct, { title: "Filter, waveform and effects moved by the sky" }));
  out.push(num(app, "Weather → chords", p => p.music.weather, "harmony", 0, 1, 0.01, pct, { title: "Storms build tension and clearing skies resolve home (Sky leads; a harmony lock or written chords hold them)" }));
  out.push(num(app, "Weather → arrangement", p => p.music.weather, "arrangement", 0, 1, 0.01, pct, { title: "How much the sky thickens or thins the parts (changes land on bar lines)" }));
  if (P.saved.length) out.push(h("details", { class: "kept" }, h("summary", {}, `Kept music · ${P.saved.length}`),
    ...P.saved.slice().reverse().map(t => h("div", { class: "row" }, h("label", {}, `${t.name} · ${t.parts.length} parts`), btn("Restore as clips", () => { app.restoreSaved(t.id); toast(`${t.name} restored as looping clips`); ctx.rerender(); })))));

  // ---------- listen: audition mode and the buses ----------
  out.push(section("Listen", "while you edit"));
  out.push(chips(["sky", "solo", "all"] as const, P.view.audition, v => { app.setAudition(v); if (v !== "sky" && app.soundOn && !app.seq.transport.playing) app.play(); }, v => ({ sky: "Sky only", solo: "Solo + sky", all: "Full mix" })[v], "audition"));
  if (P.view.focus === "master" && P.view.audition !== "sky") out.push(note("The Master is selected, so you hear the full enabled mix. Selecting an instrument uses the setting above."));
  out.push(note(P.view.audition === "solo" ? `Only ${app.ins()?.name ?? "the selected instrument"} plays, over the sky's ambience. Pick another instrument in Notes to hear that one instead.`
    : P.view.audition === "all" ? "Every instrument that is not muted plays together (Solo in the mix still works here)." : "Only the atmosphere: rain, wind, air, aurora and thunder. Live playing still sounds on the selected instrument."));
  out.push(h("div", { class: "grid2 buses" },
    toggle("Ambience", !P.buses.ambience.mute, v => app.setBus("ambience", { mute: !v })),
    slider("Ambience level", P.buses.ambience.gain, 0, 1.5, 0.01, v => app.setBus("ambience", { gain: v }), pct),
    toggle("Instruments", !P.buses.music.mute, v => app.setBus("music", { mute: !v }), "adv"),
    slider("Instruments level", P.buses.music.gain, 0, 1.5, 0.01, v => app.setBus("music", { gain: v }), pct, { cls: "adv" }),
    slider("Master level", P.buses.master.gain, 0, 1.5, 0.01, v => app.setBus("master", { gain: v }), pct),
    toggle("Match solo loudness", P.view.levelMatch, v => app.store.update("Audition level match", p => { p.view.levelMatch = v; }, false))));
  out.push(dbMeter(ctx, "Master out", () => app.masterLevel()));
  if (app.audition === "solo" && app.ins()) out.push(dbMeter(ctx, app.ins()!.name, () => { const l = app.trackLevel(app.instrument); return l && { ...l, note: app.auditionMatch !== 1 ? `matched ${(20 * Math.log10(app.auditionMatch)).toFixed(1)} dB` : "pre-audition" }; }));

  // ---------- Notes: the one place an instrument is chosen ----------
  const sel = app.ins() ?? P.instruments[0];
  // the Master owns the song-level audio: splitting a song into stems (or bringing stems in)
  if (P.view.focus === "master") out.push(...stemsSection(ctx));

  out.push(section("Notes", "instruments and sound layers"));
  const notes = h("div", { class: "note-editor" });
  notes.append(h("div", { class: "ins-tabs", role: "tablist", "aria-label": "Selected instrument" }, ...P.instruments.map(i => {
    const n = P.clips.filter(c => c.instrumentId === i.id).length;
    return h("button", { type: "button", role: "tab", "data-ins": i.id, "aria-selected": String(i.id === sel?.id), title: `${i.name} · ${i.kind === "granular" ? "grains" : i.role}${i.mix.mute ? " · muted" : ""}`, onclick: () => { currentClip = P.clips.find(c => c.instrumentId === i.id)?.id ?? null; app.selectInstrument(i.id); } },
      h("i", { class: "swatch", style: `background:${i.color}` }), i.name, i.mix.mute ? h("small", {}, " muted") : n ? h("small", {}, ` ${n}`) : null);
  })));
  let newRole: Role = "lead", ownSky = false;
  notes.append(h("div", { class: "add-row" },
    h("select", { "aria-label": "Role of the new instrument", onchange: (e: Event) => { newRole = (e.target as HTMLSelectElement).value as Role; } }, ...ROLES.map(r => h("option", { value: r, selected: r === newRole }, r))),
    btn("+ Synth", () => { app.addInstrument(newRole, "synth", ownSky); app.selectInstrument(app.instrument); }, "", "Add a synth layer with this role"),
    btn("+ Grain cloud", () => { app.addInstrument("texture", "granular", ownSky); app.selectInstrument(app.instrument); }, "", "A granular layer: its grains fall as rain"),
    h("label", { class: "inline adv" }, h("input", { type: "checkbox", onchange: (e: Event) => { ownSky = (e.target as HTMLInputElement).checked; } }), " own sky")));
  if (sel) {
    const I = (p: Project) => insOf(p, sel.id)!;
    notes.append(h("div", { class: "ins-detail" },
      h("div", { class: "row" }, h("label", {}, "Name"), h("input", { type: "text", value: sel.name, "aria-label": "Instrument name", onchange: (e: Event) => { app.store.update("Rename", p => { I(p).name = (e.target as HTMLInputElement).value || I(p).name; }); ctx.rerender(); } })),
      sel.kind === "granular" ? null : select("Sound", [["", "keep current"], ...SOUNDS.map(s => [s.id, `${s.label} (${s.group.toLowerCase()})`] as [string, string])], "", v => { const pr = soundById(v); if (!pr) return; app.store.update(`Sound: ${pr.label}`, p => { applySound(I(p), pr); }); toast(`${sel.name}: ${pr.blurb}`); app.auditionSound(sel.id); ctx.rerender(); }),
      h("div", { class: "grid2" },
        select("Role", ROLES, sel.role, v => app.store.update("Role", p => { I(p).role = v; })),
        select("Plays", [["generative", "what the sky composes"], ["arrangement", "my notes"], ["both", "both"]] as [Project["instruments"][0]["source"], string][], sel.source, v => app.store.update("Note source", p => { I(p).source = v; if (p.music.autonomy === "auto" && v !== "generative") p.music.autonomy = "hybrid"; }))),
      num(app, "Level", p => I(p).mix, "gain", 0, 1.2, 0.01, pct),
      num(app, "Weather influence", I, "envInfluence", 0, 1, 0.01, pct, { title: "How much the sky modulates this sound (filter, drift, morph). Lower it for custom or imported sounds you want to keep as drawn." }),
      num(app, "Octave", I, "octave", -3, 3, 1, v => (v > 0 ? `+${v}` : String(v)), { cls: "adv" }),
      num(app, "Pan", p => I(p).mix, "pan", -1, 1, 0.01, v => (Math.abs(v) < 0.02 ? "C" : v < 0 ? `L${Math.round(-v * 100)}` : `R${Math.round(v * 100)}`), { cls: "adv" }),
      select("Sky", P.skies.map(s => [s.id, s.name] as [string, string]), sel.skyId, v => app.store.update("Instrument sky", p => { I(p).skyId = v; }), "adv"),
      h("div", { class: "btnrow" },
        flag(app, "Mute in mix", p => I(p).mix, "mute", "", () => ctx.rerender()), flag(app, "Solo in mix", p => I(p).mix, "solo"),
        btn("Hear it", () => { if (!app.soundOn) void app.startSound().then(() => app.auditionSound(sel.id)); else app.auditionSound(sel.id); }, "", "Play a short phrase on this instrument"),
        btn(P.view.overlay.show ? "Hide waveform" : "Show waveform", () => { app.store.update("Waveform overlay", p => { p.view.overlay.show = !p.view.overlay.show; }, false); app.emit("overlay"); ctx.rerender(); }, "", "The translucent waveform editor over the sky"),
        btn("Sound design", () => document.querySelector<HTMLButtonElement>('[data-mode="lab"]')?.click(), "", "Synthesis, envelopes and modulation in Laboratory"),
        P.instruments.length > 1 ? btn("Remove", () => { if (confirm(`Remove ${sel.name}${P.clips.some(c => c.instrumentId === sel.id) ? " and its parts" : ""}?`)) { app.removeInstrument(sel.id); ctx.rerender(); } }) : null)));
  }
  out.push(notes);

  // ---------- Piano roll: always the selected instrument ----------
  out.push(section("Piano roll", sel ? sel.name : ""));
  const rollWrap = h("div", { class: "roll-wrap" });
  out.push(rollWrap);

  // ---------- Arrangement: every part, combined ----------
  out.push(section("Arrangement", "all parts · sky track"));
  const tl = new Timeline(app);
  if (currentClip && !P.clips.some(c => c.id === currentClip)) currentClip = null;
  if (!currentClip || P.clips.find(c => c.id === currentClip)?.instrumentId !== app.instrument) currentClip = P.clips.find(c => c.instrumentId === app.instrument)?.id ?? null;
  tl.selected = currentClip;
  tl.onSelect = id => { const c = app.project.clips.find(x => x.id === id); currentClip = id; if (c && c.instrumentId !== app.instrument) app.selectInstrument(c.instrumentId); else buildRoll(); };
  out.push(tl.canvas);
  out.push(h("div", { class: "grid2" },
    flag(app, "Loop", M => M.music.loop, "on"),
    h("div", { class: "row" }, h("label", {}, "Bars shown"), h("select", { onchange: (e: Event) => { tl.bars = +(e.target as HTMLSelectElement).value; } }, ...[8, 16, 32, 64].map(n => h("option", { value: n, selected: n === 16 }, String(n)))))));
  const cur = () => app.project.clips.find(c => c.id === currentClip);
  out.push(h("div", { class: "btnrow arrange-ops" },
    btn("Duplicate part", () => { const c = cur(); if (!c) return toast("Select a part first"); const id = uid("clip"); app.store.update("Duplicate part", p => { const c2 = p.clips.find(x => x.id === c.id)!; const end = p.clips.filter(x => x.instrumentId === c2.instrumentId).reduce((e, x) => Math.max(e, x.start + x.length), 0); p.clips.push({ ...JSON.parse(JSON.stringify(c2)), id, start: end, loop: false, name: `${c2.name} copy` }); }); currentClip = id; ctx.rerender(); }),
    btn("Repeat ×2", () => repeat(2)), btn("Repeat ×4", () => repeat(4)),
    btn("Combine parts", () => { const c = cur(); if (!c) return toast("Select a part first"); const n = combine(c.instrumentId); toast(n > 1 ? `Combined ${n} parts into one` : "Only one part on this instrument"); ctx.rerender(); }, "", "Merge every part of this instrument into one part, notes kept in place"),
    btn("Import MIDI", async () => { const f = await pickFile(".mid,.midi,audio/midi"); if (f) { const r = await importMidiFile(app, f); toast(r); ctx.rerender(); } }),
    btn("Record take (R)", () => document.querySelector<HTMLButtonElement>('.transport [aria-label="Record take"]')?.click())));
  out.push(skyTrackEditor(ctx));

  function repeat(n: number) {
    const c = cur(); if (!c) return toast("Select a part first");
    app.store.update(`Repeat ×${n}`, p => { const c2 = p.clips.find(x => x.id === c.id)!; const notes = c2.notes; const add: typeof notes = []; for (let k = 1; k < n; k++) for (const nn of notes) add.push({ ...nn, id: `${nn.id}r${k}`, start: nn.start + k * c2.length }); c2.notes = [...notes, ...add]; c2.length *= n; });
    ctx.rerender();
  }
  /** Merge all parts of an instrument into its first part (notes keep their song positions). */
  function combine(insId: string) {
    const mine = app.project.clips.filter(c => c.instrumentId === insId).sort((a, b) => a.start - b.start); if (mine.length < 2) return mine.length;
    app.store.update("Combine parts", p => {
      const list = p.clips.filter(c => c.instrumentId === insId).sort((a, b) => a.start - b.start), first = list[0];
      const end = list.reduce((e, c) => Math.max(e, c.start + c.length), 0), notes: typeof first.notes = [];
      for (const c of list) for (const nn of c.notes) notes.push({ ...nn, id: `${nn.id}m`, start: nn.start + c.start - first.start });
      first.notes = notes; first.length = end - first.start; first.loop = false; first.name = "Combined";
      p.clips = p.clips.filter(c => c.instrumentId !== insId || c.id === first.id);
    });
    currentClip = mine[0].id; return mine.length;
  }

  /** A new empty part for the selected instrument, after its last part; makes sure parts are heard. */
  function newClip(insId: string) {
    const id = uid("clip"), bl = app.conductor.barLen();
    app.store.update("New clip", p => {
      const mine = p.clips.filter(c => c.instrumentId === insId), start = mine.reduce((e, c) => Math.max(e, c.start + c.length), 0);
      p.clips.push({ id, instrumentId: insId, start, length: bl * 2, loop: mine.length === 0, notes: [], automation: [], name: `Part ${mine.length + 1}` });
      const i = p.instruments.find(i => i.id === insId); if (i && i.source === "generative") i.source = "both";
      if (p.music.autonomy === "auto") p.music.autonomy = "hybrid";
    });
    currentClip = id; buildRoll();
  }

  function buildRoll() {
    rollWrap.replaceChildren(); tl.selected = currentClip;
    const P2 = app.project, eIns = app.ins(); if (!eIns) return;
    const mine = P2.clips.filter(c => c.instrumentId === eIns.id);
    const clip = mine.find(c => c.id === currentClip);
    const S = (p: Project) => p.music.snap;
    // pitch grid: root and scale, highlight, enforce and timing quantize are separate switches
    const snap = P2.music.snap;
    rollWrap.append(h("div", { class: "snap-opts" },
      select("Root", [["follow", "Song key"] as [string, string], ...NOTE_NAMES.map((n, i) => [String(i), n] as [string, string])], snap.follow ? "follow" : String(snap.root), v => { app.store.update("Roll root", p => { if (v === "follow") S(p).follow = true; else { S(p).follow = false; S(p).root = +v; if (!S(p).scale) S(p).scale = "major"; } }); buildRoll(); }),
      select("Scale", [["follow", `Song (${P2.music.scale})`] as [string, string], ...(Object.keys(SNAP_LABEL) as SnapScale[]).map(k => [k, SNAP_LABEL[k]] as [string, string])], snap.follow ? "follow" : snap.scale, v => { app.store.update("Roll scale", p => { if (v === "follow") S(p).follow = true; else { if (S(p).follow) S(p).root = p.music.key; S(p).follow = false; S(p).scale = v as SnapScale; } }); buildRoll(); })));
    if (!snap.follow && snap.scale === "custom") rollWrap.append(h("div", { class: "chips custom-scale", role: "group", "aria-label": "Custom scale tones" }, ...NOTE_NAMES.map((_, i) => h("button", { type: "button", "aria-pressed": String(snap.custom[i]), onclick: () => { app.store.update("Custom scale", p => { S(p).custom[i] = !S(p).custom[i]; }); buildRoll(); } }, NOTE_NAMES[(snap.root + i) % 12]))));
    rollWrap.append(h("div", { class: "btnrow snap-flags" },
      flag(app, "Highlight scale", S, "highlight"), flag(app, "Snap pitch to scale", S, "enforce")));
    rollWrap.append(chips(["1", "0.5", "0.25", "0.125", "0.3333", "0.1667", "0"] as const, String(snap.quantize) as "0.25", v => app.store.update("Timing grid", p => { S(p).quantize = +v; }), v => ({ "1": "1/4", "0.5": "1/8", "0.25": "1/16", "0.125": "1/32", "0.3333": "1/8T", "0.1667": "1/16T", "0": "free" })[v], "timing"));
    // its parts
    rollWrap.append(h("div", { class: "chips clip-chips" }, ...mine.map(c => h("button", { type: "button", "aria-pressed": String(c.id === clip?.id), onclick: () => { currentClip = c.id; buildRoll(); } }, `${c.name} · ${c.notes.length} notes`)),
      h("button", { type: "button", class: "add", onclick: () => newClip(eIns.id) }, mine.length ? "+ New part" : `+ Start a part for ${eIns.name}`)));
    if (eIns.source === "generative" && mine.length) rollWrap.append(note(`${eIns.name} plays only what the sky composes, so its parts are silent. Set "Plays" to "my notes" or "both" in Notes.`));
    else if (P2.music.autonomy === "auto" && mine.length) rollWrap.append(note("'The sky' composes everything right now, so parts are silent. Pick 'Together' or 'Me' in Who plays."));
    if (!clip) { rollWrap.append(note(`${eIns.name} has no part selected. Start a part to write notes, or freeze what the sky played, record a take (R) or import MIDI.`)); return; }
    const C = (p: Project): Clip => p.clips.find(c => c.id === clip.id) ?? clip;
    const roll = new PianoRoll(app, clip.id); roll.tool = rollTool;
    const noteBox = h("div");
    roll.onSelect = n => {
      noteBox.replaceChildren();
      if (!n) return;
      const N = (p: Project) => C(p).notes.find(x => x.id === n.id) ?? n;
      noteBox.append(
        num(app, "Velocity", N, "vel", 0.05, 1, 0.01, pct),
        slider("Bend to (cents)", n.bend?.length ? n.bend[n.bend.length - 1].cents : 0, -1200, 1200, 25, v => app.store.update("Pitch bend", p => { const x = N(p); x.bend = v === 0 ? undefined : [{ t: 0, cents: 0 }, { t: 0.35, cents: 0 }, { t: 1, cents: v }]; }), v => `${v > 0 ? "+" : ""}${Math.round(v)}¢`, { title: "Glides the note's pitch over its length" }));
    };
    const grid = snapGrid(snap, P2.music), outOf = clip.notes.filter(n => !inGrid(n.pitch, grid)).length;
    rollWrap.append(
      chips(["draw", "path", "velocity", "erase"] as const, rollTool, v => { rollTool = v; roll.tool = v; }, v => ({ draw: "Draw", path: "Freehand path", velocity: "Velocity", erase: "Eraser" })[v]),
      (() => {
        // the roll can take over the workspace's large panel (the tiles stay); otherwise it lives here
        const ws = app.workspace;
        if (P2.view.workspace.pane === "roll" && ws?.mountRoll(roll.canvas, `${eIns.name} · ${clip.name} · piano roll`))
          return h("div", { class: "btnrow" }, note("The piano roll is open in the workspace above the tiles."), btn("Show it here", () => ws.setPane("signal"), "", "Move the piano roll back into this panel"));
        return h("div", {}, ws?.visible() ? h("div", { class: "btnrow" }, btn("Open in workspace", () => { app.store.update("Workspace pane", p => { p.view.workspace.pane = "roll"; p.view.overlay.show = true; }, false); app.emit("pane"); }, "", "Edit the notes in the workspace's large panel, with the tiles still visible")) : null, roll.canvas);
      })(),
      note("Click to add, drag to move, drag the right edge to resize, right-click or Alt-click to delete. Scroll for other octaves. Changing the scale never moves your notes: use Conform to scale for that.", "simple-only"),
      noteBox,
      h("div", { class: "grid2" },
        slider("Length (bars)", clip.length / app.conductor.barLen(), 1, 16, 1, v => app.store.update("Clip length", p => { C(p).length = v * app.conductor.barLen(); }), v => String(v)),
        flag(app, "Loop part", C, "loop")),
      h("div", { class: "btnrow" },
        btn("Quantize timing", () => app.store.update("Quantize", p => { const g = p.music.snap.quantize || 0.25; for (const n of C(p).notes) { n.start = quantizeBeat(n.start, g); n.dur = Math.max(g, quantizeBeat(n.dur, g)); } })),
        btn(outOf ? `Conform to scale (${outOf})` : "Conform to scale", () => { let moved = 0; app.store.update("Conform to scale", p => { moved = conform(C(p).notes, snapGrid(p.music.snap, p.music)); }); toast(moved ? `Moved ${moved} note${moved > 1 ? "s" : ""} onto the scale` : "Every note is already in the scale"); buildRoll(); }, "", "Move out-of-scale notes to the nearest scale tone (the only operation that changes pitches)"),
        btn("Chords", () => app.store.update("Make chords", p => { const m = p.music, sc = scaleOf(m.scale), c = C(p), add: typeof c.notes = []; for (const n of c.notes) { const deg = sc.findIndex(s => (m.key + s) % 12 === ((n.pitch % 12) + 12) % 12); const pcs = chordPitchClasses(m.key, sc, deg >= 0 ? deg : 0, 3); for (const pc of pcs.slice(1)) { let q = n.pitch - (((n.pitch % 12) + 12) % 12) + pc; if (q <= n.pitch) q += 12; if (!c.notes.some(x => x.pitch === q && Math.abs(x.start - n.start) < 1e-3)) add.push({ ...n, id: `${n.id}c${q}`, pitch: q, vel: n.vel * 0.8 }); } } c.notes.push(...add); }), "", "Stack scale-correct thirds on every note"),
        btn("−12", () => app.store.update("Transpose", p => { for (const n of C(p).notes) n.pitch -= 12; })), btn("+12", () => app.store.update("Transpose", p => { for (const n of C(p).notes) n.pitch += 12; })),
        btn("Delete part", () => { app.store.update("Delete clip", p => { p.clips = p.clips.filter(c => c.id !== clip.id); }); currentClip = null; buildRoll(); })),
      automationEditor(ctx, clip.id));
  }
  buildRoll();

  // ---------- constellation ----------
  const sky = P.skies.find(s => s.id === P.view.sky)!;
  out.push(section("Constellation", `${sky.stars.length} stars`));
  out.push(note("Click the sky to place stars. Pick the eraser on the left (or hold Shift, or press E) and click or drag over stars to remove them; the bin clears them all. The stars play in the order you placed them: height is pitch (snapped to the scale), brightness is velocity, distance between stars is time."));
  out.push(select("Stars play", [["", "the arp / pluck (automatic)"] as [string, string], ...P.instruments.filter(i => i.skyId === sky.id).map(i => [i.id, i.name] as [string, string])], sky.constellationTarget ?? "", v => app.store.update("Constellation target", p => { p.skies.find(s => s.id === sky.id)!.constellationTarget = v || null; })));
  if (sky.stars.length) out.push(h("div", { class: "btnrow" }, btn("Clear stars", () => { app.store.update("Clear stars", p => { p.skies.find(s => s.id === sky.id)!.stars = []; }); ctx.rerender(); })));
  return out;
}

/** The Sky track: weather and time-of-day keyframes that the arrangement plays back. */
function skyTrackEditor(ctx: PanelCtx) {
  const { app } = ctx, P = app.project;
  const wrap = h("details", { class: "sky-track", open: P.skyTrack.length > 0 }, h("summary", {}, `Sky track · ${P.skyTrack.length} key${P.skyTrack.length === 1 ? "" : "s"}`));
  wrap.append(note("Capture the current weather and time of day at the playhead. While the arrangement plays, the sky moves to each key when the playhead reaches it. Ambience stays independent of the instrument tracks."));
  wrap.append(h("div", { class: "btnrow" }, btn("Add key at playhead", () => {
    const b = Math.round(app.beat() * 4) / 4, sky = app.sky, w = sky.weather;
    app.store.update("Sky key", p => { p.skyTrack = p.skyTrack.filter(k => Math.abs(k.beat - b) > 1e-6); p.skyTrack.push({ id: uid("key"), beat: b, timeOfDay: sky.timeOfDay, weather: { humidity: w.humidity, wind: w.wind, turbulence: w.turbulence, rain: w.rain, fog: w.fog, storm: w.storm, aurora: w.aurora }, label: `Bar ${Math.floor(b / app.conductor.barLen()) + 1}` }); p.skyTrack.sort((a, c) => a.beat - c.beat); });
    ctx.rerender();
  }, "primary")));
  for (const k of P.skyTrack) wrap.append(h("div", { class: "row sky-key" }, h("label", {}, `${k.label} · beat ${k.beat}`),
    btn("Go", () => app.applySkyKey(k.id)), btn("×", () => { app.store.update("Delete sky key", p => { p.skyTrack = p.skyTrack.filter(x => x.id !== k.id); }); ctx.rerender(); }, "", "Delete this key")));
  return wrap;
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
