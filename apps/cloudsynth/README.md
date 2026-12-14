# CloudSynth

*Sculpt living skies to sculpt sound.* A browser synthesizer, generative music ecosystem and atmospheric
simulation, served at `/apps/cloudsynth/` on the JRYRENG site. Everything runs locally in the tab: no
account, no server, no paid service. Projects and imported samples live in the browser (IndexedDB) and
can be saved as files.

## Running it

```bash
npm ci
npm run dev            # then open http://localhost:5173/apps/cloudsynth/
npm run build          # type-check and build the whole site, CloudSynth included
npm test               # unit tests (DSP, model, modulation, theory, conductor, sequencer, formats)
npm run test:e2e:cloudsynth   # browser acceptance run against the production build
```

URL options for demos and tests: `?fresh=1` (ignore the saved project), `?t=0.5` (time of day),
`?storm=1`, `?aurora=1`, `?mode=lab`, `?notour=1` (skip the first-visit tour).

Requirements: WebGL 2 with `EXT_color_buffer_float` (float render targets), AudioWorklet. A clear message
is shown when the GPU can't run the simulation.

## How it is built

Vanilla TypeScript + Vite, like the rest of this site (the brief suggested React; the site deliberately
has no framework, so CloudSynth follows it: the UI is a small set of DOM helpers over one project store).

| Layer | Files | What it does |
| --- | --- | --- |
| Project model | `state/project.ts`, `state/store.ts` | One serialisable `Project` (versioned, with migrations and repair) shared by every mode and by Simple and Advanced. Store with undo/redo (slider drags coalesce). |
| Simulation | `sim/atmosphere.ts`, `sim/shaders.ts` | GPU fields, fixed step 1/30 s, interpolated rendering. |
| World | `world/*.ts` | Sun and moon, palettes, birds (boids), rain particles, lightning, meteors, and the environment summary that feeds the modulation engine. Several independent skies. |
| Renderer | `render/*.ts` | 2.5D layered sky: gradient, celestial bodies, stars, aurora, three cloud layers with parallax, rain, fog, bloom, sea reflection, optional painterly (Kuwahara) filter. |
| DSP | `audio/dsp/*.ts` | Synth voices, weather voice, granular engine, limiter. Pure TypeScript, unit-tested in Node, run in AudioWorklets (`audio/worklets/processors.ts`). |
| Audio graph | `audio/engine.ts` | Per-instrument worklet channel → gain/pan → reverb (fog), tempo-synced ping-pong delay, chorus (aurora) → master limiter worklet → output. The same graph renders offline. |
| Modulation | `mod/matrix.ts` | Routes from sky, audio and music variables to synthesis, effects and simulation targets. |
| Music | `music/*.ts` | Theory, seeded conductor, sample-accurate look-ahead sequencer on a Worker clock. |
| I/O | `io/*.ts` | IndexedDB, MIDI, WAV, Pulse Loom interchange, recording, offline stems. |
| UI | `ui/*.ts`, `input/*.ts` | Dock, tools, panels, piano roll, timeline, menus, keyboard, Web MIDI. |

### The atmosphere

Three RGBA16F textures, ping-ponged on the GPU, hold per cell: cloud density ρ for the high, middle and
foreground layers and moisture q; temperature T, charge Q, music energy E and rain; dynamic wind u and
pressure p (current and previous). x wraps, so the sky is endless sideways.

Each step: wind is the weather wind plus divergence-free curl noise **u = (∂ψ/∂y, −∂ψ/∂x)** plus vortices,
plus the dynamic part, minus the pressure push **u_eff = u_weather − k_p ∇p**. Fields are advected
semi-Lagrangian (each layer at its own speed, for parallax) and diffused. Moisture condenses where it
exceeds saturation, **S = k_c max(0, q − q_sat(T))**, with q_sat falling with height and rising with
temperature, and evaporates where air is dry. Moist air is supplied from below in slowly drifting cells
(thermals), so cumulus form in patches. Dense cloud rains, **R = k_r max(0, ρ − ρ_crit)**. Sun heats the
ground; warm air rises (buoyancy) and latent heat from condensation feeds updrafts. Updrafts in wet cloud
build charge; past a threshold, lightning discharges it.

Pressure obeys a damped wave equation, sub-stepped for stability (c·Δt ≤ 0.7 cells):
**p_tt + 2γ p_t + κ p = c² ∇² p + S_audio**. Every note is a source S_audio placed by pitch and role (or at
the bird or star that played it), injected when the note is actually heard (scheduled time minus output
latency). The small κ term lets the air relax to ambient pressure; without it the uniform mode is
undamped and a stream of notes would pile up (found and fixed during testing).

Light through cloud follows Beer–Lambert, **I = I₀ e^(−σρd)**, both in the renderer (a short march toward
the sun per pixel) and in the sound mapping (sunlight reaching the ground).

The CPU never waits for the GPU: a 32×18 reduction of the fields is read back asynchronously
(pixel-pack buffers and a fence) about 15 times a second, and that grid drives the environment variables,
the birds and the rain. A watchdog resets a sky if its readback ever contains a non-finite value.

### Sound

Each instrument is an AudioWorklet voice engine: band-limited saw and square (PolyBLEP), triangle
(PolyBLAMP), sine, pulse width, supersaw (up to 9 detuned voices, f_k = f₀·2^(d_k/1200)), unison, a
mip-mapped wavetable (three spectra or a single cycle you draw, rebuilt band-limited per octave), FM, PM,
AM, ring modulation, sub oscillator, coloured noise, a sample layer (loop, reverse, start/end, slices),
state-variable filter (LP/BP/HP/notch) with drive, key tracking and envelope, two ADSRs, two LFOs, glide
and analog drift. Events are timestamped in AudioContext time and split sample-accurately. Parameters
are smoothed (about 15 ms) so modulation never clicks. 14 voices with oldest-quietest stealing.

Grain clouds are granular instruments: position, size, density, pitch and its randomness, envelope
shape, overlap, stereo spread, reverse grains, spectral freeze (phase-randomised overlap-add of a held
spectrum) and drone. Their grains fall from the sky as rain (size → droplet length, density → rain,
spray → turbulence).

The weather voice is environmental percussion, not a drum machine: rain bed and pitched droplets (in key),
wind gusts, thunder (tuned to the current chord root), lightning cracks, bird chirps, meteors, and the
conductor's weather-driven hits.

The master limiter looks ahead 4 ms (sliding minimum, smoothed, then soft clip at −0.8 dBFS).

### Sky → sound (defaults, all editable in Laboratory → Modulation)

| Sky | Sound |
| --- | --- |
| Time of day | waveform morph: dawn triangle, morning and day square, evening sine, night saw + supersaw (continuous, editable anchors) |
| Cloud over the sun | filter cutoff, exponentially: f_c = f_min (f_max/f_min)^(1−ρ̄) |
| Sunlight, sun brightness | brightness, gain |
| Moon phase, height, light | detune, sub level, octave layer |
| Cloud variance, cover | attack, release |
| Wind speed, turbulence, direction | LFO rate, pitch drift, pan; the wind voice |
| Rain | noise, the rain voice, droplets |
| Fog | reverb size and send, darker filter |
| Lightning, thunder | drive and a transient; tuned thunder; bright instruments accent, the bass answers |
| Aurora | chorus depth and send, wavetable position, stereo width |
| Birds | arpeggios (flock height = register, spread = range, direction = up or down) |
| Stars you place | a sequencer: height is pitch, brightness velocity, distance time |

Every route has amount, curve, smoothing and scope (all instruments or one), is summed in a normalised
space (logarithmic for frequencies) and clamped to the target's safe range. Three influence controls
scale whole directions: sky → sound, sound → sky, sky → sky.

### Sound → sky

Notes push pressure waves (which move wind and cloud), add music energy (glowing edges) and, by route,
condensation and turbulence. The conductor's tension stirs the air. In Visualize, any music does the
same: bass → pressure, transients → gusts and condensation, highs → light, mids → turbulence and rain,
strong beats → lightning or meteors.

### Music

The conductor is seeded (same seed + same sky = same music): functional-harmony Markov progressions with
voice leading, sections that follow the weather (calm, gathering, storm, clearing), roles (pad, bass, arp,
lead, pluck, texture), motifs, density from weather, birds as arpeggiators, constellations as sequences.
Autonomy: **the sky** composes everything, **together** lets each instrument follow its own source, or
**me** plays only your clips. Freeze turns the last bars of generated music into editable looping clips;
Continue evolving seeds the conductor with them. The sequencer looks ahead 120 ms on a Worker clock, so
timing does not depend on the frame rate.

**Pad only / full tune.** A new sky plays only its pads (and texture instruments): slow chords that
follow the weather, a bed to write and play over. The *Full tune* switch in the dock (or B) brings in
bass, melody, arpeggios, bird chirps and the weather percussion. Constellations and your own clips play
either way. Older project files open in pad-only mode.

**Sounds and moods** (`src/music/sounds.ts`). Sound presets are starting points for songs: pads (Haze,
Glass, Choir, Warm strings), melody makers (Night bell, Tape keys, Breath lead, Hazy pluck, Wide saw lead)
and a Sub glide bass. Each sets the synth from the role's defaults with a fixed waveform; the sky keeps
modulating it (clouds close the filter, wind moves the LFOs). Picking one plays a short phrase in the
project's key. Moods (Night haze, Dusk choir, Rain keys, Glass dawn) set key, scale, tempo, the sky and every
instrument's sound at once, adding a melody instrument if there is none. Bass and texture fifths come
from the scale, so they stay in key in minor modes too.

## Modes

Sculpt (paint, wind, heat, moisture brushes per layer; the eraser wipes cloud and deletes any star, cloud
or vortex it touches; place clouds, vortices, lightning, stars; drag the sun and moon), Compose (moods,
pad only / full tune, autonomy, key/scale/tempo/meter, instruments and their skies,
constellation with place / erase / clear tools, arrangement timeline, piano roll with draw, freehand
path, velocity and eraser tools, quantise, chords, bends,
automation lanes), Perform (on-screen keys, computer keyboard, Web MIDI with bend, mod wheel and sustain,
the sky as a playing surface, gestures), Visualize (file, microphone, tab or system audio, with detection
and explanations of what each browser allows), Laboratory (synthesis, sampler, granular, modulation
matrix, physics, engine settings and meters), Cinema (drifting camera, interface fades).

A guided tour (14 steps, a spotlight on each control) opens on the first visit and again from Help →
Take the tour. Shortcuts: 1–6 modes, Space play, B pad only / full tune, E eraser, R record a take, M
sound, H hide, P panorama, ? help.

## Files

| Export / import | Format |
| --- | --- |
| Project | `.cloudsynth.json`, versioned with migrations (also autosaved to IndexedDB, with checkpoints) |
| Atmosphere preset | `.atmosphere.json` (one sky: weather, physics, clouds, stars) |
| Audio | WAV mix of a recording (24-bit, exactly what was heard); stems: one WAV per instrument plus sky percussion, re-rendered offline from the recorded event stream, plus a metadata JSON |
| MIDI | type 1 SMF: tempo, meter, key, loop markers, one track per instrument, bends, drums on channel 10. Export clips, or what the sky played. Import maps tracks to instruments and channel 10 to sky percussion |
| Pulse Loom | `pulseloom-interchange` v1 JSON: tempo, key, meter, loop, tracks, percussion |
| Picture / video | PNG snapshot; real-time WebM (or MP4) of the canvas with the master output |

## Tests

* `tests/unit/cloudsynth-dsp.test.ts`: aliasing of the band-limited oscillators measured against naive
  ones, wavetable accuracy, filter response, envelope retrigger, pitch and level of a note, sample-accurate
  onsets, click-free morphing, supersaw stereo, voice stealing, limiter ceiling, weather voice, granular
  density and freeze.
* `tests/unit/cloudsynth-model.test.ts`: serialisation and migration, repair, undo coalescing, the cloud
  → cutoff law end to end through the routes, bounded and influence-scaled modulation, continuous morph,
  scale quantisation and voice leading, conductor determinism and key, freeze, loop segments, MIDI, WAV and
  interchange round trips.
* `tests/e2e-cloudsynth.mjs`: drives the production build in Chromium and measures behaviour: the sky
  evolves without input; the first gesture starts audible music; the limiter holds; cloud lowers the cutoff
  actually sent to the synth; the waveform follows the time of day; notes create pressure waves only when
  sound → sky is on; brushes add and remove density; undo/redo; all modes; keyboard notes; freeze; piano
  roll; MIDI, WAV and stems files are valid and contain audio; independent skies and panorama; a granular
  cloud sounds, holds a spectral freeze and rains; autosave
  survives a reload; an audio file drives the visualizer; the fields stay finite; no console errors.
  Results: `docs/cloudsynth-e2e-results.json`, screenshots `docs/screenshots/cloudsynth-*.png`.

Last run: 66/66 unit tests (all suites in the repo, including `cloudsynth-sounds.test.ts` for the pad-only
start, the full-tune switch, presets and moods), 34/34 CloudSynth acceptance checks on two consecutive
runs. The acceptance run also walks the whole tour, checks that a new sky plays only the pad (no bass,
arpeggio or percussion voices) until the switch is on, and exercises every eraser. Sample measurements:
pressure RMS 0.006 with sound → sky off vs ≈0.9 on; WAV mix peak ≈0.5; 6–8 fps in SwiftShader
(software, no GPU).

## Limitations (honest)

* **Measured only in software rendering.** The tests run Chromium with SwiftShader (no GPU) at about 8–14
  fps at 1280×760. Real-GPU frame rates are unmeasured. Auto quality lowers the render scale (never the
  audio) when frames are slow.
* **No offline audio-visual render.** Video is recorded in real time (MediaRecorder). Audio stems are
  rendered offline and deterministically from the event stream, but the picture is not re-rendered
  offline, and the simulation is not replayed from the event log.
* **Stems vs. mix:** stems re-render the recorded events from a fresh start of each instrument's random
  generators, so noise-based detail (rain, drift) can differ slightly from the live mix; notes, timing and
  parameters are identical.
* **Browsers:** tab and system audio capture work in Chrome and Edge (system audio only on Windows and
  ChromeOS); Firefox and Safari share screens without audio, and the Visualizer says so. Web MIDI is not
  available in Safari. Safari and Firefox were not tested here.
* **Not physically exact.** The atmosphere is a reduced, stable model tuned to look and behave like
  weather at interactive rates, not a meteorological solver.
* **Samples stay in the browser where they were imported.** A project file opened elsewhere keeps its
  sample references but not the audio.
