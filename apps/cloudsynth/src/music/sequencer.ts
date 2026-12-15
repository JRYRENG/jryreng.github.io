// Transport and lookahead scheduler. A Worker timer wakes it every 25 ms; it schedules everything
// that falls inside the next ~120 ms at exact AudioContext times. Rendering frames never drive audio.
import type { Project, Clip, DrumHit, BendPoint } from "../state/project.ts";
import type { Conductor, PlayerSpec, SkyInputs } from "./conductor.ts";

export interface Sink {
  note(instrument: string, pitch: number, vel: number, time: number, dur: number, source: string, bend?: BendPoint[]): void;
  perc(skyId: string | null, kind: DrumHit["kind"], vel: number, time: number): void;
  automation(instrument: string, target: string, value: number, time: number): void;
}

export class Transport {
  playing = false; bpm = 76; anchorTime = 0; anchorBeat = 0;
  beatAt(t: number) { return this.playing ? this.anchorBeat + ((t - this.anchorTime) * this.bpm) / 60 : this.anchorBeat; }
  timeAt(b: number) { return this.anchorTime + ((b - this.anchorBeat) * 60) / this.bpm; }
  start(t: number, beat = this.anchorBeat) { this.anchorTime = t; this.anchorBeat = beat; this.playing = true; }
  stop(t: number) { this.anchorBeat = this.beatAt(t); this.anchorTime = t; this.playing = false; }
  setTempo(bpm: number, t: number) { this.anchorBeat = this.beatAt(t); this.anchorTime = t; this.bpm = bpm; }
}

/** Song position for an absolute beat, honouring the loop region. */
export function songPos(b: number, loop: Project["music"]["loop"]) {
  if (!loop.on || loop.end <= loop.start || b < loop.start) return b;
  const len = loop.end - loop.start; return loop.start + ((b - loop.start) % len);
}

/** Split absolute [b0,b1) into song-position segments (a loop wrap makes two). */
export function segments(b0: number, b1: number, loop: Project["music"]["loop"]) {
  const out: { s0: number; s1: number; offset: number }[] = [];
  if (!loop.on || loop.end <= loop.start) { out.push({ s0: b0, s1: b1, offset: 0 }); return out; }
  let b = b0;
  while (b < b1 - 1e-9) {
    const s = songPos(b, loop);
    const segEnd = b < loop.start ? Math.min(b1, loop.start) : Math.min(b1, b + (loop.end - s));
    out.push({ s0: s, s1: s + (segEnd - b), offset: b - s });
    b = segEnd;
  }
  return out;
}

/** Notes of a clip that start inside song window [s0,s1), with absolute song beats. */
export function clipNotesIn(c: Clip, s0: number, s1: number) {
  const res: { pitch: number; beat: number; dur: number; vel: number; bend?: BendPoint[] }[] = [];
  const end = c.start + c.length;
  if (s1 <= c.start || (!c.loop && s0 >= end)) return res;
  const len = Math.max(0.25, c.length);
  const k0 = c.loop ? Math.max(0, Math.floor((s0 - c.start) / len)) : 0, k1 = c.loop ? Math.floor((s1 - c.start) / len) : 0;
  for (let k = k0; k <= k1; k++) for (const n of c.notes) {
    if (n.start >= len) continue;
    const b = c.start + k * len + n.start;
    if (b >= s0 && b < s1 && (c.loop || b < end)) res.push({ pitch: n.pitch, beat: b, dur: Math.min(n.dur, len - n.start), vel: n.vel, bend: n.bend });
  }
  return res;
}

/** Automation value at song beat s (linear between points, held outside). */
export function automationAt(points: { t: number; v: number }[], s: number) {
  if (!points.length) return null;
  if (s <= points[0].t) return points[0].v;
  for (let i = 1; i < points.length; i++) if (s < points[i].t) { const a = points[i - 1], b = points[i]; return a.v + (b.v - a.v) * ((s - a.t) / (b.t - a.t)); }
  return points[points.length - 1].v;
}

/** Who is heard: the audition mode decides which instruments the sequencer and conductor feed. */
export interface Audibility { audible: (id: string) => boolean; generate?: string | null; drums: boolean }

export class Sequencer {
  transport = new Transport();
  /** the absolute beat window scheduled by the last tick (lightning on the beat uses the same window) */
  window: { b0: number; b1: number } | null = null;
  lookahead = 0.12; lastBeat = 0; lastAuto = 0;
  conductor: Conductor; sink: Sink;
  constructor(conductor: Conductor, sink: Sink) { this.conductor = conductor; this.sink = sink; }

  play(now: number, fromBeat?: number) { this.transport.start(now + 0.05, fromBeat ?? this.transport.anchorBeat); this.lastBeat = this.transport.anchorBeat; }
  stop(now: number) { this.transport.stop(now); }

  tick(now: number, p: Project, skies: Map<string, SkyInputs>, aud?: Audibility) {
    const T = this.transport; this.window = null; if (!T.playing) return;
    if (T.bpm !== p.music.tempo) T.setTempo(p.music.tempo, now);
    const b1 = T.beatAt(now + this.lookahead), b0 = Math.max(this.lastBeat, T.beatAt(now) - 0.01);
    if (b1 <= b0) return;
    this.lastBeat = b1; this.window = { b0, b1 };
    const heard = (id: string, mute: boolean) => (aud ? aud.audible(id) : !mute);
    const autonomy = p.music.autonomy;
    // auto: the conductor plays every instrument. hybrid: each instrument follows its own source
    // (generative, arrangement or both). manual: only the arrangement plays.
    const usesArrangement = (src: string) => autonomy === "manual" || (autonomy === "hybrid" && src !== "generative");
    // arrangement clips, drums and automation, in song position (loop aware)
    for (const seg of segments(b0, b1, p.music.loop)) {
      for (const c of p.clips) {
        const ins = p.instruments.find(i => i.id === c.instrumentId);
        if (!ins || !heard(ins.id, ins.mix.mute) || !usesArrangement(ins.source)) continue;
        for (const n of clipNotesIn(c, seg.s0, seg.s1)) this.sink.note(ins.id, n.pitch, n.vel, T.timeAt(n.beat + seg.offset), (n.dur * 60) / T.bpm, "clip", n.bend);
      }
      if (!aud || aud.drums) for (const d of p.drums) if (d.beat >= seg.s0 && d.beat < seg.s1) this.sink.perc(null, d.kind, d.vel, T.timeAt(d.beat + seg.offset));
    }
    // automation lanes at ~20 Hz
    if (now - this.lastAuto > 0.05) {
      this.lastAuto = now;
      const s = songPos(T.beatAt(now), p.music.loop);
      for (const c of p.clips) for (const lane of c.automation) {
        if (s < c.start || s >= c.start + c.length && !c.loop) continue;
        const local = c.loop ? ((s - c.start) % c.length) : s - c.start;
        const v = automationAt(lane.points, local); if (v !== null) this.sink.automation(c.instrumentId, lane.target, v, now);
      }
    }
    // the conductor, on its own endless sixteenth grid
    const players = conductorPlayers(p, aud);
    const { notes, perc } = this.conductor.generate(Math.floor(b0 * 4 + 0.999), Math.floor(b1 * 4 + 0.999), players, skies);
    for (const n of notes) this.sink.note(n.instrument, n.pitch, n.vel, T.timeAt(n.beat), (n.dur * 60) / T.bpm, n.source);
    if (!aud || aud.drums) for (const h of perc) this.sink.perc(h.sky, h.kind, h.vel, T.timeAt(h.beat));
  }
}

/** Roles that keep playing when the full tune is off: a calm bed under whatever the user plays. */
const BED_ROLES = new Set(["pad", "texture"]);
/** The instruments the conductor drives: heard (unmuted, or by the audition mode), following the sky, and
 *  (unless the full tune is on) only the bed. An instrument auditioned on its own is always generated, so
 *  selecting a lead in Notes lets you hear what the sky would play on it. */
export function conductorPlayers(p: Project, aud?: Audibility): PlayerSpec[] {
  const a = p.music.autonomy, usesConductor = (src: string) => a === "auto" || (a === "hybrid" && src !== "arrangement");
  return p.instruments.map(i => ({ id: i.id, role: i.role, octave: i.octave, skyId: i.skyId,
    active: (aud ? aud.audible(i.id) : !i.mix.mute) && usesConductor(i.source) && (p.music.full || BED_ROLES.has(i.role) || aud?.generate === i.id),
    locked: i.locks?.notes && i.lockedNotes?.notes.length ? i.lockedNotes : null }));
}

/** A Worker-based clock: keeps ticking at 25 ms even when the tab's frame rate drops. */
export function workerClock(fn: () => void, ms = 25) {
  try {
    const src = `let id=null;onmessage=e=>{clearInterval(id);if(e.data>0)id=setInterval(()=>postMessage(0),e.data)}`;
    const w = new Worker(URL.createObjectURL(new Blob([src], { type: "text/javascript" })));
    w.onmessage = fn; w.postMessage(ms);
    return () => w.postMessage(0);
  } catch {
    const id = setInterval(fn, ms); return () => clearInterval(id);
  }
}
