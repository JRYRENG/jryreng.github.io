// File-level actions shared by panels and the project menu: importing MIDI, samples, Pulse Loom
// interchange and project files; exporting MIDI, interchange, project files and atmosphere presets.
import type { App } from "../app.ts";
import { uid, defaultInstrument, serialize, deserialize, skyPreset, fromSkyPreset, type Role, type Note, type Project } from "../state/project.ts";
import { readMidi, writeMidi, gmDrum, type MidiTrack } from "./midi.ts";
import { saveAsset, download } from "./persistence.ts";
import { setSampleMode } from "../state/project.ts";
import { toInterchange, applyInterchange } from "./interchange.ts";
import { SCALES } from "../music/theory.ts";

const safe = (s: string) => s.replace(/[^\w\- ]+/g, "").trim().replace(/\s+/g, "-").toLowerCase() || "cloudsynth";

/** MIDI file -> clips (one per track, on a matching or new instrument) and channel-10 drums -> sky percussion. */
export async function importMidiFile(app: App, file: File) {
  const song = readMidi(await file.arrayBuffer());
  let clips = 0, drums = 0;
  app.store.update("Import MIDI", p => {
    p.music.tempo = Math.round(song.tempo) || p.music.tempo; p.music.meter = song.meter;
    if (song.key) { // key signature -> tonic (major or relative minor)
      const pc = (((song.key.sharps * 7) % 12) + 12) % 12; p.music.key = song.key.minor ? (pc + 9) % 12 : pc; p.music.scale = song.key.minor ? "minor" : "major";
    }
    const bl = p.music.meter[0] * (4 / p.music.meter[1]);
    for (const t of song.tracks) {
      const dn = t.notes.filter(n => n.channel === 9), mn = t.notes.filter(n => n.channel !== 9);
      for (const n of dn) { p.drums.push({ beat: n.start, kind: gmDrum(n.pitch), vel: n.vel }); drums++; }
      if (!mn.length) continue;
      const insId = matchInstrument(p, t, mn);
      const end = Math.max(...mn.map(n => n.start + n.dur));
      const notes: Note[] = mn.map(n => ({ id: uid("n"), pitch: n.pitch, start: n.start, dur: n.dur, vel: n.vel }));
      p.clips.push({ id: uid("clip"), instrumentId: insId, start: 0, length: Math.max(bl, Math.ceil(end / bl) * bl), loop: false, notes, automation: [], name: t.name });
      const ins = p.instruments.find(i => i.id === insId)!; ins.source = "arrangement"; clips++;
    }
    const ls = song.markers?.find(m => /loop ?start/i.test(m.text)), le = song.markers?.find(m => /loop ?end/i.test(m.text));
    if (ls && le && le.beat > ls.beat) p.music.loop = { on: true, start: ls.beat, end: le.beat };
    if (p.music.autonomy === "auto") p.music.autonomy = "hybrid";
  });
  return `Imported ${clips} track${clips === 1 ? "" : "s"}${drums ? ` and ${drums} drum hits as sky percussion` : ""} at ${Math.round(song.tempo)} bpm`;
}

function matchInstrument(p: Project, t: MidiTrack, notes: { pitch: number; dur: number }[]) {
  const byName = p.instruments.find(i => i.name.toLowerCase() === t.name.toLowerCase()); if (byName) return byName.id;
  const avg = notes.reduce((a, n) => a + n.pitch, 0) / notes.length, avgDur = notes.reduce((a, n) => a + n.dur, 0) / notes.length;
  const role: Role = avg < 50 ? "bass" : avgDur > 1.5 ? "pad" : avgDur < 0.3 ? "arp" : "lead";
  const ins = defaultInstrument(p.view.sky, role, t.name, p.instruments.length); ins.source = "arrangement";
  p.instruments.push(ins); return ins.id;
}

/** An audio file becomes a local asset (IndexedDB) and the sample layer or grain source of an instrument. */
export async function importSample(app: App, file: File, insId: string, kind: "synth" | "granular") {
  if (file.size > 64 * 1024 * 1024) throw new Error("that file is larger than 64 MB");
  const bytes = await file.arrayBuffer();
  const dctx = app.ctx ?? new OfflineAudioContext(1, 1, 48000);
  const buf = await dctx.decodeAudioData(bytes.slice(0)).catch(() => { throw new Error("the browser cannot decode this audio format"); });
  const id = uid("smp");
  await saveAsset(id, file.name, bytes, file.type);
  app.samples.set(id, { chs: Array.from({ length: Math.min(2, buf.numberOfChannels) }, (_, c) => buf.getChannelData(c)), rate: buf.sampleRate });
  app.store.update("Import sample", p => {
    p.samples.push({ id, name: file.name, duration: buf.duration, sampleRate: buf.sampleRate, channels: buf.numberOfChannels });
    const ins = p.instruments.find(i => i.id === insId)!;
    if (kind === "granular") ins.granular.assetId = id;
    else { ins.synth.sample.assetId = id; ins.synth.sample.start = 0; ins.synth.sample.end = 1; ins.synth.sample.mix = Math.max(ins.synth.sample.mix, 0.8); setSampleMode(ins.synth.sample, buf.duration > 1.5 ? "loop" : "oneshot"); ins.synth.sample.loopStart = 0; ins.synth.sample.loopEnd = 1; }
  });
  return `${file.name}: ${buf.duration.toFixed(1)} s, ${buf.numberOfChannels} ch, ${buf.sampleRate} Hz`;
}

/** Clips and drums as a type-1 MIDI file; with `generated`, also everything the conductor played recently. */
export function exportMidi(app: App, generated: boolean) {
  const P = app.project, m = P.music, tracks: MidiTrack[] = [];
  P.instruments.forEach((ins, i) => {
    const ch = i >= 9 ? i + 1 : i;
    const notes = generated ? [] : P.clips.filter(c => c.instrumentId === ins.id).flatMap(c => {
      const reps = c.loop ? Math.max(1, Math.round(32 / Math.max(1, c.length)) ) : 1;
      return Array.from({ length: reps }, (_, k) => c.notes.map(n => ({ pitch: n.pitch, start: c.start + k * c.length + n.start, dur: n.dur, vel: n.vel }))).flat();
    });
    let bends: MidiTrack["bends"] = [];
    for (const c of P.clips.filter(c => c.instrumentId === ins.id)) for (const n of c.notes) if (n.bend?.length) {
      for (const b of n.bend) bends.push({ beat: c.start + n.start + b.t * n.dur, value: Math.max(-1, Math.min(1, b.cents / 200)) });
      bends.push({ beat: c.start + n.start + n.dur, value: 0 });
    }
    if (generated) {
      const cap = app.conductor.capture.filter(n => n.instrument === ins.id);
      const t0 = Math.min(...app.conductor.capture.map(n => n.beat), Infinity);
      notes.push(...cap.map(n => ({ pitch: n.pitch, start: n.beat - (Number.isFinite(t0) ? t0 : 0), dur: n.dur, vel: n.vel })));
      bends = bends.length ? bends : undefined;
    }
    if (notes.length) tracks.push({ name: ins.name, channel: ch, notes, bends: bends?.length ? bends : undefined });
  });
  if (P.drums.length) tracks.push({ name: "Sky percussion", channel: 9, notes: P.drums.map(d => ({ pitch: { kick: 36, snare: 38, hat: 42, tom: 45, crash: 49 }[d.kind], start: d.beat, dur: 0.25, vel: d.vel, channel: 9 })) });
  const sc = SCALES[m.scale] ?? SCALES.major, minor = sc[2] === 3;
  const tonicMajor = minor ? (m.key + 3) % 12 : m.key, sharps = [0, -5, 2, -3, 4, -1, 6, 1, -4, 3, -2, 5][tonicMajor];
  const markers = P.music.loop.on ? [{ beat: P.music.loop.start, text: "loopStart" }, { beat: P.music.loop.end, text: "loopEnd" }] : [];
  if (!tracks.length) return false;
  download(`${safe(P.name)}${generated ? "-performance" : ""}.mid`, writeMidi({ tempo: m.tempo, meter: m.meter, key: { sharps, minor }, markers, tracks }) as BlobPart, "audio/midi");
  return true;
}

export function exportInterchange(app: App) {
  download(`${safe(app.project.name)}.pulseloom.json`, JSON.stringify(toInterchange(app.project), null, 2), "application/json");
}
export async function importInterchangeFile(app: App, file: File) {
  const data = JSON.parse(await file.text());
  app.store.update("Import Pulse Loom", p => applyInterchange(p, data, (name, role) => { const ins = defaultInstrument(p.view.sky, (["pad", "lead", "bass", "arp", "pluck", "texture", "keys"].includes(role) ? role : "lead") as Role, name, p.instruments.length); ins.source = "arrangement"; p.instruments.push(ins); return ins.id; }));
  if (app.project.music.autonomy === "auto") app.store.update("Autonomy", p => { p.music.autonomy = "hybrid"; });
  return `Imported "${data.generator ?? "Pulse Loom"}" at ${data.tempo} bpm`;
}

export function saveProjectFile(app: App) { download(`${safe(app.project.name)}.cloudsynth.json`, serialize(app.project), "application/json"); }
export async function openProjectFile(app: App, file: File) {
  const text = await file.text(), d = JSON.parse(text);
  if (d.format === "cloudsynth-atmosphere") { const sky = fromSkyPreset(text); app.store.update("Load atmosphere", p => { const cur = p.skies.find(s => s.id === p.view.sky)!; Object.assign(cur, { ...sky, id: cur.id, name: sky.name }); }); app.skies.rebuild(app.project.skies); return `Atmosphere "${sky.name}" loaded into this sky`; }
  if (d.format === "pulseloom-interchange") return importInterchangeFile(app, file);
  const p = deserialize(d); app.store.replace(p, "load"); app.skies.rebuild(p.skies);
  return `Opened ${p.name}${p.samples.length ? ` (${p.samples.length} samples: they load from this browser if they were imported here)` : ""}`;
}
export function exportAtmosphere(app: App) { const s = app.sky; download(`${safe(s.name)}.atmosphere.json`, JSON.stringify(skyPreset(s), null, 2), "application/json"); }
