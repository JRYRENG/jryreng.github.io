// "Sky Affects Song": imported or captured audio runs through effects whose character comes from the
// sky. The dry signal is always kept (the effects are added in parallel and never replace the song).
// Day is crisp, evening warm and smooth, night spacious (reverb, chorus, width); fog, rain, wind,
// storm and aurora each add their own colour, scaled by the user's per-condition amounts.
// skyFxParams is pure (unit-tested); SkyFx builds and drives the Web Audio graph.
import type { EnvVars } from "../world/environment.ts";
import type { SkyFxAmounts } from "../state/project.ts";
import { makeIR } from "./ir.ts";

export interface SkyFxParams {
  dry: number; wet: number;
  lowShelfDb: number; highShelfDb: number; presenceDb: number; lowpassHz: number;
  drive: number; tremRate: number; tremDepth: number;
  chorus: number; width: number; reverb: number; reverbSeconds: number; reverbDamp: number;
  echo: number; echoTime: number; echoHpHz: number;
}

const c01 = (v: number) => (v < 0 ? 0 : v > 1 ? 1 : Number.isFinite(v) ? v : 0);

/** Time-of-day weights: day, evening (golden hour and dusk), night. Sum to 1. */
export function dayParts(e: Pick<EnvVars, "sunElevation" | "night" | "timeOfDay">) {
  const night = c01(e.night);
  const low = c01(1 - Math.abs(e.sunElevation) / 0.35) * (1 - night); // sun near the horizon
  const day = c01(1 - night - low);
  const s = day + low + night || 1;
  return { day: day / s, evening: low / s, night: night / s };
}

export function skyFxParams(e: EnvVars, amt: SkyFxAmounts, wet: number): SkyFxParams {
  const p = dayParts(e);
  const D = p.day * amt.day, Ev = p.evening * amt.evening, N = p.night * amt.night;
  const fog = c01(e.fog) * amt.fog, rain = c01(e.rain) * amt.rain, wind = c01(e.windSpeed * 0.7 + e.turbulence * 0.3) * amt.wind;
  const storm = c01(e.charge * 0.6 + e.lightning + e.thunder * 0.5) * amt.storm, aurora = c01(e.aurora) * amt.aurora;
  const w = c01(wet);
  return {
    // the dry path never goes below 70 %: effects are added, the song is not replaced
    dry: 1 - 0.3 * w, wet: w,
    // day: crisp air (presence and top end); evening: warm low end, softened top
    lowShelfDb: 3.5 * Ev + 2 * N + 2.5 * storm - 1.5 * D,
    highShelfDb: 4 * D - 4 * Ev - 2 * N - 5 * fog + 1.5 * aurora,
    presenceDb: 3 * D - 1.5 * Ev,
    // fog closes the top; rain slightly
    lowpassHz: 18000 * Math.pow(0.2, fog) * Math.pow(0.75, rain) * Math.pow(0.6, Ev * 0.6),
    drive: 0.15 * storm,
    // wind: slow gusting amplitude movement
    tremRate: 0.15 + 0.6 * wind, tremDepth: 0.25 * wind,
    // night and aurora: chorus and width
    chorus: c01(0.5 * N + 0.8 * aurora + 0.15 * Ev),
    width: c01(0.6 * N + 0.3 * aurora + 0.2 * fog),
    // night and fog: space
    reverb: c01(0.15 * D + 0.35 * Ev + 0.7 * N + 0.5 * fog + 0.25 * rain + 0.2 * storm),
    reverbSeconds: 1.2 + 2.5 * N + 3 * fog + 1 * Ev, reverbDamp: c01(0.3 + 0.5 * fog + 0.2 * Ev),
    // rain: a dripping, high-passed echo
    echo: c01(0.55 * rain + 0.15 * storm), echoTime: 0.18 + 0.2 * (1 - rain), echoHpHz: 900 + 1500 * rain,
  };
}

export class SkyFx {
  ctx: BaseAudioContext; input: GainNode; output: GainNode;
  private dry: GainNode; private wetG: GainNode;
  private lowS: BiquadFilterNode; private highS: BiquadFilterNode; private pres: BiquadFilterNode; private lp: BiquadFilterNode;
  private shaper: WaveShaperNode; private trem: GainNode; private tremLfo: OscillatorNode; private tremDepth: GainNode;
  private choD: DelayNode; private choLfo: OscillatorNode; private choDepth: GainNode; private choG: GainNode;
  private widthG: GainNode; private rev: ConvolverNode; private revG: GainNode; private echo: DelayNode; private echoFb: GainNode; private echoHp: BiquadFilterNode; private echoG: GainNode;
  private irKey = ""; private driveKey = -1;
  last: SkyFxParams | null = null;
  /** false when the dry song is already audible elsewhere (a shared tab, a microphone): only effects are output */
  dryEnabled = true; outEnabled = true;

  constructor(ctx: BaseAudioContext) {
    this.ctx = ctx;
    this.input = ctx.createGain(); this.output = ctx.createGain();
    this.dry = ctx.createGain(); this.wetG = ctx.createGain(); this.wetG.gain.value = 0;
    this.input.connect(this.dry).connect(this.output);
    // wet: tone -> drive -> tremolo, then parallel chorus / width / reverb / echo
    this.lowS = ctx.createBiquadFilter(); this.lowS.type = "lowshelf"; this.lowS.frequency.value = 220;
    this.highS = ctx.createBiquadFilter(); this.highS.type = "highshelf"; this.highS.frequency.value = 5500;
    this.pres = ctx.createBiquadFilter(); this.pres.type = "peaking"; this.pres.frequency.value = 2800; this.pres.Q.value = 0.8;
    this.lp = ctx.createBiquadFilter(); this.lp.type = "lowpass"; this.lp.frequency.value = 18000; this.lp.Q.value = 0.5;
    this.shaper = ctx.createWaveShaper(); this.shaper.oversample = "2x";
    this.trem = ctx.createGain(); this.tremLfo = ctx.createOscillator(); this.tremDepth = ctx.createGain(); this.tremDepth.gain.value = 0;
    this.tremLfo.connect(this.tremDepth).connect(this.trem.gain); this.tremLfo.start();
    this.input.connect(this.lowS).connect(this.highS).connect(this.pres).connect(this.lp).connect(this.shaper).connect(this.trem);
    const body = ctx.createGain(); body.gain.value = 0.6; this.trem.connect(body).connect(this.wetG);
    // chorus
    this.choD = ctx.createDelay(0.05); this.choD.delayTime.value = 0.014; this.choLfo = ctx.createOscillator(); this.choLfo.frequency.value = 0.35;
    this.choDepth = ctx.createGain(); this.choDepth.gain.value = 0.003; this.choLfo.connect(this.choDepth).connect(this.choD.delayTime); this.choLfo.start();
    this.choG = ctx.createGain(); this.choG.gain.value = 0; this.trem.connect(this.choD).connect(this.choG).connect(this.wetG);
    // width: a short Haas delay on one side
    const split = ctx.createChannelSplitter(2), merge = ctx.createChannelMerger(2), haas = ctx.createDelay(0.05); haas.delayTime.value = 0.013;
    this.widthG = ctx.createGain(); this.widthG.gain.value = 0;
    this.trem.connect(split); split.connect(merge, 0, 0); split.connect(haas, 1); haas.connect(merge, 0, 1); merge.connect(this.widthG).connect(this.wetG);
    // reverb
    this.rev = ctx.createConvolver(); this.rev.buffer = makeIR(ctx, 2.4, 0.4, 17); this.revG = ctx.createGain(); this.revG.gain.value = 0;
    this.trem.connect(this.rev).connect(this.revG).connect(this.wetG);
    // rain echo
    this.echo = ctx.createDelay(2); this.echoFb = ctx.createGain(); this.echoFb.gain.value = 0.35; this.echoHp = ctx.createBiquadFilter(); this.echoHp.type = "highpass";
    this.echoG = ctx.createGain(); this.echoG.gain.value = 0;
    this.trem.connect(this.echoHp).connect(this.echo).connect(this.echoG).connect(this.wetG); this.echo.connect(this.echoFb).connect(this.echo);
    this.wetG.connect(this.output);
  }

  /** Apply new parameters with short ramps (no zipper noise, no clicks). */
  set(p: SkyFxParams, when: number) {
    const k = 0.15, t = (a: AudioParam, v: number, tc = k) => a.setTargetAtTime(v, when, tc);
    t(this.dry.gain, this.dryEnabled ? p.dry : 0, 0.05); t(this.wetG.gain, p.wet, 0.05); t(this.output.gain, this.outEnabled ? 1 : 0, 0.05);
    t(this.lowS.gain, p.lowShelfDb); t(this.highS.gain, p.highShelfDb); t(this.pres.gain, p.presenceDb); t(this.lp.frequency, Math.max(300, p.lowpassHz), 0.3);
    t(this.tremLfo.frequency, p.tremRate, 0.5); t(this.tremDepth.gain, p.tremDepth * 0.5, 0.3); t(this.trem.gain, 1 - p.tremDepth * 0.5, 0.3);
    t(this.choG.gain, p.chorus * 0.6); t(this.widthG.gain, p.width * 0.5); t(this.revG.gain, p.reverb * 0.9); t(this.echoG.gain, p.echo * 0.5);
    t(this.echo.delayTime, p.echoTime, 0.4); t(this.echoHp.frequency, p.echoHpHz, 0.3);
    const dk = Math.round(p.drive * 20); if (dk !== this.driveKey) { this.driveKey = dk; this.shaper.curve = driveCurve(p.drive); }
    const ik = `${Math.round(p.reverbSeconds * 2)}:${Math.round(p.reverbDamp * 5)}`; if (ik !== this.irKey) { this.irKey = ik; this.rev.buffer = makeIR(this.ctx, p.reverbSeconds, p.reverbDamp, 17); }
    this.last = p;
  }
  dispose() { try { this.tremLfo.stop(); this.choLfo.stop(); } catch { /* stopped */ } this.input.disconnect(); this.output.disconnect(); }
}

function driveCurve(d: number) {
  const n = 1025, c = new Float32Array(n), k = 1 + d * 10;
  for (let i = 0; i < n; i++) { const x = (i / (n - 1)) * 2 - 1; c[i] = Math.tanh(k * x) / Math.tanh(k); }
  return c;
}
