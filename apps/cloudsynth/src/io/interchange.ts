// Versioned interchange with Pulse Loom (and any other tool): tempo, key, time signature, loop
// markers, note tracks and percussion, as JSON. MIDI and WAV stems carry the same information.
import type { Project, DrumHit, Note } from "../state/project.ts";
import { uid } from "../state/project.ts";
import { SCALES } from "../music/theory.ts";

export const INTERCHANGE_FORMAT = "pulseloom-interchange";
export const INTERCHANGE_VERSION = 1;

export interface InterchangeNote { pitch: number; start: number; duration: number; velocity: number }
export interface Interchange {
  format: typeof INTERCHANGE_FORMAT; version: number; generator: string;
  tempo: number; timeSignature: [number, number]; key: { tonic: number; scale: string };
  loop: { enabled: boolean; startBeat: number; endBeat: number } | null;
  tracks: { id: string; name: string; role: string; notes: InterchangeNote[] }[];
  percussion: { beat: number; kind: DrumHit["kind"]; velocity: number }[];
  stems?: { trackId: string; file: string }[];
}

export function toInterchange(p: Project): Interchange {
  return {
    format: INTERCHANGE_FORMAT, version: INTERCHANGE_VERSION, generator: "CloudSynth",
    tempo: p.music.tempo, timeSignature: p.music.meter, key: { tonic: p.music.key, scale: p.music.scale },
    loop: p.music.loop.on ? { enabled: true, startBeat: p.music.loop.start, endBeat: p.music.loop.end } : null,
    tracks: p.instruments.map(ins => ({
      id: ins.id, name: ins.name, role: ins.role,
      notes: p.clips.filter(c => c.instrumentId === ins.id).flatMap(c => c.notes.map(n => ({ pitch: n.pitch, start: c.start + n.start, duration: n.dur, velocity: n.vel }))).sort((a, b) => a.start - b.start),
    })),
    percussion: p.drums.map(d => ({ beat: d.beat, kind: d.kind, velocity: d.vel })),
  };
}

/** Merge an interchange file into a project: tempo, meter, key, loop; tracks become clips on matching
 *  (by name or role) or new instruments; percussion becomes atmospheric drums. */
export function applyInterchange(p: Project, data: Interchange, makeInstrument: (name: string, role: string) => string) {
  if (data.format !== INTERCHANGE_FORMAT) throw new Error("Not a Pulse Loom interchange file");
  if (data.version > INTERCHANGE_VERSION) throw new Error(`Interchange version ${data.version} is newer than supported (${INTERCHANGE_VERSION})`);
  p.music.tempo = data.tempo || p.music.tempo;
  if (data.timeSignature) p.music.meter = data.timeSignature;
  if (data.key) { p.music.key = data.key.tonic; if (SCALES[data.key.scale]) p.music.scale = data.key.scale; }
  if (data.loop) p.music.loop = { on: data.loop.enabled, start: data.loop.startBeat, end: data.loop.endBeat };
  for (const t of data.tracks ?? []) {
    if (!t.notes?.length) continue;
    const ins = p.instruments.find(i => i.name === t.name) ?? null;
    const id = ins?.id ?? makeInstrument(t.name, t.role);
    const end = Math.max(...t.notes.map(n => n.start + n.duration));
    const notes: Note[] = t.notes.map(n => ({ id: uid("n"), pitch: n.pitch, start: n.start, dur: n.duration, vel: n.velocity }));
    p.clips.push({ id: uid("clip"), instrumentId: id, start: 0, length: Math.ceil(end / 4) * 4 || 4, loop: false, notes, automation: [], name: t.name });
  }
  if (data.percussion?.length) p.drums = data.percussion.map(d => ({ beat: d.beat, kind: d.kind, vel: d.velocity }));
}
