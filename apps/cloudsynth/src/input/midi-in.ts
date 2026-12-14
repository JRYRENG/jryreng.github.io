// Web MIDI input: notes with velocity, pitch bend (±2 semitones), mod wheel as the Perform "height",
// sustain pedal. Channel 10 notes become environmental percussion. Asked for only on a click.
import type { App } from "../app.ts";
import { gmDrum } from "../io/midi.ts";

export interface MidiStatus { ok: boolean; inputs: string[]; reason?: string }

export async function connectMidi(app: App, onChange: (s: MidiStatus) => void): Promise<MidiStatus> {
  if (!("requestMIDIAccess" in navigator)) { const s = { ok: false, inputs: [], reason: "This browser has no Web MIDI. Chrome, Edge and Opera support it; Firefox needs a site permission add-on; Safari does not." }; onChange(s); return s; }
  let access: MIDIAccess;
  try { access = await navigator.requestMIDIAccess(); }
  catch { const s = { ok: false, inputs: [], reason: "MIDI access was refused. Allow MIDI for this site in the browser's settings and try again." }; onChange(s); return s; }
  const sustained = new Set<number>(); let sustain = false;
  const attach = () => {
    const names: string[] = [];
    access.inputs.forEach(inp => {
      names.push(inp.name ?? "MIDI input");
      inp.onmidimessage = (m: MIDIMessageEvent) => {
        const d = m.data; if (!d || d.length < 2) return;
        const st = d[0] & 0xf0, ch = d[0] & 0x0f;
        if (st === 0x90 && d[2] > 0) {
          if (ch === 9) { app.liveDrum(gmDrum(d[1]), d[2] / 127); return; }
          sustained.delete(d[1]); app.noteOn(d[1], d[2] / 127, app.instrument, `midi:${d[1]}`);
        } else if (st === 0x80 || (st === 0x90 && d[2] === 0)) {
          if (ch === 9) return;
          if (sustain) sustained.add(d[1]); else app.noteOff(d[1], app.instrument, `midi:${d[1]}`);
        } else if (st === 0xe0) {
          const v = ((d[2] << 7) | d[1]) - 8192; app.bend((v / 8192) * 200);
        } else if (st === 0xb0) {
          if (d[1] === 1) app.setPerformY(d[2] / 127);
          if (d[1] === 64) { sustain = d[2] >= 64; if (!sustain) { for (const n of sustained) app.noteOff(n, app.instrument, `midi:${n}`); sustained.clear(); } }
          if (d[1] === 123) for (let n = 0; n < 128; n++) app.noteOff(n, app.instrument, `midi:${n}`);
        }
      };
    });
    const s = { ok: true, inputs: names, reason: names.length ? undefined : "MIDI is allowed, but no device is connected. Plug one in; it will appear here." };
    onChange(s); return s;
  };
  access.onstatechange = () => attach();
  return attach();
}
