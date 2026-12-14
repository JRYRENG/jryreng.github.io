// Standard MIDI File (SMF) type 1 writer and type 0/1 reader. Pure.
export interface MidiNote { pitch: number; start: number; dur: number; vel: number; channel?: number } // beats
export interface MidiTrack { name: string; notes: MidiNote[]; channel?: number; bends?: { beat: number; value: number }[] }
export interface MidiSong { tempo: number; meter: [number, number]; key?: { sharps: number; minor: boolean }; markers?: { beat: number; text: string }[]; tracks: MidiTrack[]; ppq?: number }

const vlq = (n: number) => { n = Math.max(0, Math.round(n)); const b = [n & 0x7f]; while ((n >>= 7)) b.unshift((n & 0x7f) | 0x80); return b; };
const str = (s: string) => Array.from(new TextEncoder().encode(s));
const u32 = (n: number) => [(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255];
const u16 = (n: number) => [(n >>> 8) & 255, n & 255];

function chunk(type: string, data: number[]) { return [...str(type), ...u32(data.length), ...data]; }

export function writeMidi(song: MidiSong): Uint8Array {
  const ppq = song.ppq ?? 480;
  const tick = (beats: number) => Math.round(beats * ppq);
  const tracks: number[][] = [];
  // conductor track: tempo, meter, key, loop markers
  const meta: [number, number[]][] = [];
  meta.push([0, [0xff, 0x03, ...vlq(str("CloudSynth").length), ...str("CloudSynth")]]);
  const mpq = Math.round(60000000 / song.tempo);
  meta.push([0, [0xff, 0x51, 3, (mpq >> 16) & 255, (mpq >> 8) & 255, mpq & 255]]);
  meta.push([0, [0xff, 0x58, 4, song.meter[0], Math.round(Math.log2(song.meter[1])), 24, 8]]);
  if (song.key) meta.push([0, [0xff, 0x59, 2, song.key.sharps & 255, song.key.minor ? 1 : 0]]);
  for (const m of song.markers ?? []) meta.push([tick(m.beat), [0xff, 0x06, ...vlq(str(m.text).length), ...str(m.text)]]);
  tracks.push(encodeEvents(meta));
  song.tracks.forEach((t, ti) => {
    const ch = (t.channel ?? (ti >= 9 ? ti + 1 : ti)) & 15;
    const evs: [number, number[]][] = [[0, [0xff, 0x03, ...vlq(str(t.name).length), ...str(t.name)]]];
    for (const n of t.notes) {
      const c = (n.channel ?? ch) & 15, p = Math.max(0, Math.min(127, Math.round(n.pitch))), v = Math.max(1, Math.min(127, Math.round(n.vel * 127)));
      evs.push([tick(n.start), [0x90 | c, p, v]]);
      evs.push([tick(n.start + Math.max(1 / ppq, n.dur)), [0x80 | c, p, 0]]);
    }
    for (const b of t.bends ?? []) { const v = Math.max(0, Math.min(16383, Math.round(8192 + b.value * 8191))); evs.push([tick(b.beat), [0xe0 | ch, v & 127, v >> 7]]); }
    tracks.push(encodeEvents(evs));
  });
  const header = chunk("MThd", [...u16(1), ...u16(tracks.length), ...u16(ppq)]);
  return new Uint8Array([...header, ...tracks.flatMap(t => chunk("MTrk", t))]);
}

function encodeEvents(evs: [number, number[]][]) {
  // stable sort: note-offs before note-ons at the same tick
  evs.sort((a, b) => a[0] - b[0] || ((a[1][0] & 0xf0) === 0x80 ? -1 : 0) - ((b[1][0] & 0xf0) === 0x80 ? -1 : 0));
  const out: number[] = []; let last = 0;
  for (const [t, d] of evs) { out.push(...vlq(t - last), ...d); last = t; }
  out.push(0, 0xff, 0x2f, 0);
  return out;
}

export function readMidi(buf: ArrayBuffer | Uint8Array): MidiSong {
  const d = buf instanceof Uint8Array ? buf : new Uint8Array(buf);
  let p = 0;
  const rd32 = () => { const v = (d[p] << 24) | (d[p + 1] << 16) | (d[p + 2] << 8) | d[p + 3]; p += 4; return v >>> 0; };
  const rd16 = () => { const v = (d[p] << 8) | d[p + 1]; p += 2; return v; };
  const rdStr = (n: number) => { const s = new TextDecoder().decode(d.slice(p, p + n)); p += n; return s; };
  const rdVlq = () => { let v = 0, b; do { b = d[p++]; v = (v << 7) | (b & 0x7f); } while (b & 0x80); return v; };
  if (rdStr(4) !== "MThd") throw new Error("Not a MIDI file");
  const hl = rd32(); rd16(); const ntr = rd16(), div = rd16(); p += hl - 6;
  if (div & 0x8000) throw new Error("SMPTE time division is not supported");
  const ppq = div;
  const song: MidiSong = { tempo: 120, meter: [4, 4], markers: [], tracks: [], ppq };
  let tempoSet = false;
  for (let t = 0; t < ntr && p < d.length; t++) {
    const id = rdStr(4), len = rd32(), end = p + len;
    if (id !== "MTrk") { p = end; continue; }
    let tick = 0, status = 0; const open = new Map<number, { start: number; vel: number }>();
    const tr: MidiTrack = { name: `Track ${t + 1}`, notes: [] };
    const chans = new Set<number>();
    while (p < end) {
      tick += rdVlq();
      let b = d[p];
      if (b & 0x80) { status = b; p++; } else b = status;
      const type = status & 0xf0, ch = status & 15;
      if (status === 0xff) {
        const mt = d[p++], ml = rdVlq(), data = d.slice(p, p + ml); p += ml;
        if (mt === 0x03) tr.name = new TextDecoder().decode(data);
        else if (mt === 0x51 && !tempoSet) { song.tempo = Math.round(60000000 / ((data[0] << 16) | (data[1] << 8) | data[2]) * 100) / 100; tempoSet = true; }
        else if (mt === 0x58) song.meter = [data[0], Math.pow(2, data[1])];
        else if (mt === 0x59) song.key = { sharps: (data[0] << 24) >> 24, minor: data[1] === 1 };
        else if (mt === 0x06) song.markers!.push({ beat: tick / ppq, text: new TextDecoder().decode(data) });
      } else if (status === 0xf0 || status === 0xf7) { const l = rdVlq(); p += l; }
      else if (type === 0x90 || type === 0x80) {
        const note = d[p++], vel = d[p++], key = ch * 128 + note; chans.add(ch);
        if (type === 0x90 && vel > 0) { if (!open.has(key)) open.set(key, { start: tick, vel }); }
        else { const o = open.get(key); if (o) { tr.notes.push({ pitch: note, start: o.start / ppq, dur: Math.max(1, tick - o.start) / ppq, vel: o.vel / 127, channel: ch }); open.delete(key); } }
      } else if (type === 0xe0) { const lo = d[p++], hi = d[p++]; (tr.bends ??= []).push({ beat: tick / ppq, value: (((hi << 7) | lo) - 8192) / 8191 }); }
      else if (type === 0xc0 || type === 0xd0) p += 1;
      else p += 2;
    }
    p = end;
    if (chans.size === 1) tr.channel = [...chans][0];
    if (tr.notes.length || tr.bends?.length) song.tracks.push(tr);
  }
  return song;
}

/** General MIDI percussion (channel 10) mapped onto CloudSynth's environmental percussion. */
export function gmDrum(pitch: number): "kick" | "snare" | "hat" | "tom" | "crash" {
  if (pitch === 35 || pitch === 36) return "kick";
  if (pitch === 38 || pitch === 40 || pitch === 37 || pitch === 39) return "snare";
  if (pitch === 42 || pitch === 44 || pitch === 46 || pitch === 51 || pitch === 53) return "hat";
  if (pitch === 49 || pitch === 57 || pitch === 52 || pitch === 55) return "crash";
  return "tom";
}
