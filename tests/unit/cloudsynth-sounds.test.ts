// CloudSynth: the pad-only start, the full-tune switch, sound presets and moods.
import { test } from "node:test";
import assert from "node:assert/strict";
import { newProject, serialize, deserialize } from "../../apps/cloudsynth/src/state/project.ts";
import { conductorPlayers } from "../../apps/cloudsynth/src/music/sequencer.ts";
import { Conductor, type SkyInputs } from "../../apps/cloudsynth/src/music/conductor.ts";
import { SOUNDS, MOODS, applySound, applyMood, soundById } from "../../apps/cloudsynth/src/music/sounds.ts";
import { engineParams } from "../../apps/cloudsynth/src/mod/matrix.ts";
import { emptyEnv } from "../../apps/cloudsynth/src/world/environment.ts";
import { scaleOf, inScale } from "../../apps/cloudsynth/src/music/theory.ts";

function inputs(skyId: string): Map<string, SkyInputs> {
  const env = emptyEnv(); env.cloudCover = 0.5; env.rain = 0.6; env.charge = 0.7; env.windSpeed = 0.4; env.birds = 0.5;
  return new Map([[skyId, { env, flock: { height: 0.6, spread: 0.3, speed: 0.4, dir: 1, activity: 0.6 }, stars: [], constellationTarget: null }]]);
}
const run = (p: ReturnType<typeof newProject>) => {
  const c = new Conductor(p.music), players = conductorPlayers(p), notes = [], perc = [];
  for (let s = 0; s < 16 * 16; s += 8) { const o = c.generate(s, s + 8, players, inputs(p.skies[0].id)); notes.push(...o.notes); perc.push(...o.perc); }
  return { notes, perc };
};

test("first start: only the pad plays, no percussion; the full tune brings everyone in", () => {
  const p = newProject();
  assert.equal(p.music.full, false, "a new project starts pad only");
  const pad = p.instruments.find(i => i.role === "pad")!;
  const calm = run(p);
  assert.ok(calm.notes.length > 0, "the pad plays");
  assert.ok(calm.notes.every(n => n.instrument === pad.id), "nothing but the pad");
  assert.equal(calm.perc.length, 0, "no percussion while pad only");

  p.music.full = true;
  const full = run(p);
  const who = new Set(full.notes.map(n => n.instrument));
  assert.equal(who.size, p.instruments.length, "every instrument plays in the full tune");
  assert.ok(full.perc.length > 0, "weather percussion returns with the full tune");
});

test("the full-tune switch survives save and load; older files load as pad only", () => {
  const p = newProject(); p.music.full = true;
  assert.equal(deserialize(serialize(p)).music.full, true);
  const old = JSON.parse(serialize(newProject())); delete old.music.full;
  assert.equal(deserialize(old).music.full, false);
});

test("every sound preset gives finite, in-range engine parameters and a fixed waveform", () => {
  const p = newProject(), sky = p.skies[0];
  for (const s of SOUNDS) {
    const ins = structuredClone(p.instruments[0]); ins.role = s.role;
    applySound(ins, s);
    assert.equal(ins.synth.morph.follow, false, `${s.id}: a preset keeps its own waveform`);
    const e = engineParams(ins, sky, new Map());
    for (const [k, v] of Object.entries(e)) if (typeof v === "number") assert.ok(Number.isFinite(v), `${s.id}.${k} is finite`);
    assert.ok(e.cutoff > 20 && e.cutoff <= 20000, `${s.id}: cutoff in range`);
    assert.ok(ins.mix.reverb >= 0 && ins.mix.reverb <= 1);
  }
  assert.ok(SOUNDS.filter(s => s.group === "Pads").length >= 3 && SOUNDS.filter(s => s.group === "Melody").length >= 3);
});

test("a sound replaces the old one completely but keeps a loaded sample layer", () => {
  const p = newProject(), ins = p.instruments[0];
  ins.synth.sample.assetId = "my-sample"; ins.synth.fm.index = 3.9;
  applySound(ins, soundById("haze")!);
  assert.equal(ins.synth.fm.index, 0, "nothing of the old sound lingers");
  assert.equal(ins.synth.sample.assetId, "my-sample");
});

test("moods set the key, scale, tempo, sky and sounds, adding a melody instrument when missing", () => {
  const p = newProject(), m = MOODS.find(x => x.id === "night")!;
  const added = applyMood(p, m);
  assert.equal(p.music.key, m.key); assert.equal(p.music.scale, m.scale); assert.equal(p.music.tempo, m.tempo);
  assert.equal(p.skies[0].timeOfDay, m.timeOfDay);
  assert.deepEqual(added, ["Night bell"]);
  assert.equal(p.instruments.find(i => i.role === "pad")!.name, "Haze pad");
  assert.equal(p.instruments.find(i => i.role === "bass")!.synth.glide > 0, true, "the sub bass glides");
  // music generated after a mood stays in its scale
  p.music.full = true;
  const sc = scaleOf(p.music.scale);
  assert.ok(run(p).notes.filter(n => n.source === "conductor").every(n => inScale(n.pitch, p.music.key, sc)));
  assert.equal(applyMood(p, m).length, 0, "applying it again adds nothing");
});
