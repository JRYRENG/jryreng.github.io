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

## Workflow and interaction patch (project format v3)

Changes made to the existing app (same engine, renderer, look and synthesis; nothing rebuilt).

**Start and buses.** The first gesture starts the atmosphere only (air, rain, wind, aurora, storm rumble),
never a melody. Play starts the music. Ambience, instruments (with their effect returns) and imported audio
are three independent buses (`Graph.buses`), each with its own level and mute (Compose → Listen).

**Lightning.** Repeated strikes used to sum unbounded thunder rolls into the master limiter, which then
pumped (−3 dB average reduction) and turned each new crack into a muffled crunch. Now: at most three
thunder rolls at once (the oldest fades out over 60 ms), each roll has its own decorrelated noise, overlapping
rolls are normalised by `1/sqrt(load)`, and the crack is a clean click + band-passed snap + air without
soft clipping. Measured on 16 strikes at 0.35 s: pre-limiter peak 3.17 → 0.96, limiter reduction −3.1 dB
→ 0, onset clarity 25–55 dB (falling) → 30–50 dB (steady). A single strike is as loud as before
(peak 0.52 → 0.56). Strike accents on instruments only happen with the full tune, only on audible
instruments, and at most every 0.6 s.

**Sculpt.** Painted clouds persist: dense cores resist evaporation and rain-out by the Persistence amount,
painted moisture lasts the configured Lifetime, so clouds erode from the edges; Lock clouds stops them
dissolving (they still drift). Storm cells (lightning tool: drag to draw one, click to strike) with modes
Manual, Weather (charge accumulates under cloud), Timed (every N per minute, or cues on the timeline) and
On the beat (every N beats, offset, probability, scheduled sample-accurately), plus intensity, rate,
accumulation, thunder delay (from distance or fixed), discharge (single, branched, sheet) and size. Day
length: paused, 1, 2, 5 (default), 10, 20 or 60 minutes, or any value in Advanced.

**Compose.** Listen: Sky only / Solo + sky (default) / Play together. Solo + sky plays only the instrument
selected in Notes (its generated part even with the full tune off); Play together plays everything not
muted (Solo in the mix still works there). Mute, solo in the mix and audition are separate. The Instruments
dropdown is gone: Notes (tabs) is the one selector (add, remove, rename, sound, role, level, weather
influence, mute, solo, hear it), then the Piano roll of the selected instrument, then the Arrangement.
Selecting never restarts audio: one AudioContext, one graph, one scheduler.

**Piano roll.** Root and scale for the roll (follow the song, or major, minor, harmonic minor, melodic
minor, pentatonic major/minor, the modes, chromatic, custom). Highlight scale, Snap pitch to scale and the
timing grid are independent switches. Changing the scale never moves notes; Conform to scale does,
explicitly (it says how many).

**Arrangement.** Duplicate, Repeat ×2/×4 and Combine parts; clicking a lane selects that instrument. A Sky
track on the timeline holds keyframes (time of day and weather) applied on the transport. The ambience is
not a track and keeps running whatever the arrangement does.

**Waveform layer.** A translucent editor over the sky in Compose (hide it, resize it, change its opacity):
Wave (draw freehand, drag control points, or set harmonics; smooth, normalise, presets, import a WAV
wavetable, undo/redo), Sample (upload, trim handles, loop, slices, mix) and Scope (processed output with the
raw oscillator). An edit becomes a band-limited custom wavetable that the voice crossfades to over 40 ms
with continuous phase. Each instrument has a Weather influence amount (how much the sky modulates it).
In Laboratory the same layer shows raw and processed signals, the spectrum, the filter's response from the
exact coefficients the DSP uses, the envelopes and the modulation (LFOs and the sky's cutoff history), all
from the parameters actually sent to the engine.

**Visualize.** Two independent switches: Sky affects song (parallel effects with a wet amount; the dry
signal never drops below 70 %) and Song affects sky (off = the sky ignores the song). Character: day crisp,
evening warm, night spacious; fog dulls and adds space, rain adds a dripping echo, wind a slow tremolo,
storm drive, aurora chorus (each amount adjustable). Analysis uses the original signal by default. For a
file CloudSynth plays the song once (dry + effects); for a tab or microphone it adds only the effects.
Tempo: whole-file analysis when a file is loaded, then a rolling 6–14 s tracker (onsets in the audio
thread, autocorrelation and comb, octave consistency, median of recent estimates, a change accepted only
after it persists), a separate beat phase, modes Auto / Manual / Tap and Lock, ½× and 2×, and a status
line (BPM, state, confidence, beat).

**Migration.** Projects from v2 open unchanged in sound: Play together as the audition mode, the lightning
→ drive route rewritten to the gentler default only if it was untouched, every new field filled.

Modified modules: `audio/dsp/weather.ts`, `audio/dsp/synth.ts`, `audio/dsp/core.ts`, `audio/engine.ts`,
`audio/worklets/processors.ts`, `audio/capture.ts`, `state/project.ts`, `music/sequencer.ts`,
`sim/shaders.ts`, `sim/atmosphere.ts`, `world/objects.ts`, `render/renderer.ts`, `app.ts`, `main.ts`,
`ui/panels.ts`, `ui/panel-compose.ts`, `ui/panel-lab.ts`, `ui/panel-visualize.ts`, `ui/pianoroll.ts`,
`ui/timeline.ts`, `ui/pointer.ts`, `ui/shell.ts`, `style.css`. New: `audio/dsp/tempo.ts`,
`audio/dsp/views.ts`, `audio/skyfx.ts`, `audio/ir.ts`, `music/snap.ts`, `world/lightning.ts`,
`ui/waveview.ts`, `tests/unit/cloudsynth-workflow.test.ts`.

## Harmonic atmosphere and waveform workspace (final brief)

A patch on the same engine, renderer, palettes, weather and project format (still v3: new fields are
optional and old projects migrate on load). **Cinema mode is unchanged**: the workspace is not drawn
there, and its camera, overlays, controls, capture and render are compared against a recorded baseline
(`tests/e2e-cinema-fingerprint.mjs`, `docs/baseline/cinema-baseline.json`) after every gate.

**Gain staging (gate 1).** Four buses: ambience, instruments, imported, master. Each has real peak/RMS
meters with clip latching. The master scope reads the post-limiter output; component scopes read before the
audition gate. Level matching while soloing is bounded (−6…+9 dB toward −20 dBFS) and never saved. New
per-track inserts: tape, wow, phaser, flanger. New palettes: Psychedelic Analog, Expansive Psych Rock,
Dream Pop, with 14 original presets (Solar Lead, Celestial Chords, Gravity Bass, Atmospheric Pad, Weather
Texture, a glass pluck, electric keys and more).

**Workspace and one selection (gate 2).** Outside Cinema, a workspace sits at x 25–75 %, y 13–79 % by
default. It holds a large upper panel and a 3×2 grid of tiles with paging; columns adapt on narrow
screens. You can drag, resize, collapse and reset it, and its placement is saved. It lets the pointer reach
the sky elsewhere, and editor gestures never paint weather. The Master is selected at start and shows the
real composite output. Each tile shows a track's real signal (Live) or its shape. Selecting a tile promotes
its editor, and the Master takes the tile's slot. An instrument plays Solo + sky unless Full mix is set;
the Master plays the full mix unless Sky only is set. There is one shared selected id and no instrument
dropdown.

**Waveform, sampling, piano roll (gate 3).**
- Waveform tools: freehand, points, harmonic level and phase, smooth, normalize, undo/redo, presets,
  wavetable import, sample upload.
- Scopes have a trigger and Freeze.
- Sampler modes: one-shot, pitched, loop, sliced, granular. Controls: trim, fades, loop points, reverse,
  root, transpose, gain, rate, polyphony, slices. All edits are non-destructive and undoable.
- Rate changes pitch and length together; the UI says there is no time-stretch.
- Extras: one-cycle extraction and WAV export of the edited region.
- The piano roll opens in the workspace's upper panel; Back returns.

**Lab, weather, locks, Loop/Song (gate 4).**
- Lab curves: filter, ADSR, spectrum, FM sidebands (Bessel), delay taps, reverb energy decay
  (Schroeder), grain positions. Each is labelled theory or measured.
- Chord progressions, e.g. the brief's `Dm9 Bbmaj7 Gm9 A7sus4/A7`. The borrowed C♯ is kept: snap applies
  only to your own notes.
- Loop and Song forms: intro, verses, choruses, bridge, outro.
- Three independent weather reaches: timbre, harmony, arrangement. Structure changes only at bar and
  section boundaries.
- A harmony lock, per-track locks (notes, waveform, effects, environment), and kept generated music: a new
  seed or new chords save the old music first.

### Stems: split a song, a tab or your own files (gate 5)

Master → Compose → **Stems**.

* **Spleeter 4 stems, in this browser.** The separator is Deezer's Spleeter 4-stem U-Net (vocals, drums,
  bass, other), reimplemented in TypeScript with a small WebAssembly SIMD matrix kernel
  (`src/audio/sep/`). Everything runs in workers, with no ML runtime and no server.
  * The model is **not in this repository**: you download `4stems.tar.gz` (146 MB) from the Spleeter
    GitHub releases (v1.4.0) and choose it.
  * CloudSynth reads the TensorFlow checkpoint directly: gzip, tar, the LevelDB index and the raw tensors.
  * The architecture is checked, then the model is cached in IndexedDB (as Blobs) for the next visit. If
    the browser refuses the storage, the app says so.
  * **Licence:** the Spleeter code is MIT. The authors' JOSS paper describes the pretrained models as
    MIT-licensed, but the repository has open questions about the model licence. That is why the weights
    are not redistributed here.
* **Faithful to the release.** `tests/sep-reference/` runs the released TensorFlow graph and compares:
  * each U-Net output: relative RMS error 1e-5 to 4e-8 (float32 rounding);
  * the whole pipeline: STFT 4096/1024 with periodic Hann, ratio masks s²/Σs², inverse STFT.
    Error energy is 1e-13 to 6e-18 of the mix.
* **High band.** The model leaves every bin above 1024 (about 11 kHz) empty. By default that band goes to
  Other, so the four stems sum back to the mix (measured residual 4e-8). This can be turned off.
* **Tab recording.** Record a tab captures a shared tab (getDisplayMedia, Chrome/Edge: tick Share tab
  audio) as PCM in memory, up to 15 minutes, with time and level shown. Stop and split hands the recording
  to the separator directly; nothing is saved to a file or uploaded. Ending the share in the browser does
  the same.
* **Honest fallback.** Without the model, or without WebAssembly SIMD, a file or recording waits ("Split
  it now" once the model is loaded, or "Add it unsplit"). No fake stems are produced. **Import stems you
  have** always works: any number of files, with vocals/drums/bass/other recognised from file names.
* **What a stem is.**
  * A track that plays its recording from bar 1, sample-accurately, in sync with the transport. It is
    loop-aware and resyncs after relocation or tempo changes, with a short crossfade when it jumps.
  * It goes to the Imported bus with no sends and no weather.
  * It has a tile, solo/mute, a meter and scopes.
  * Its workspace view offers trim handles, gain, fades, reverse, WAV export and undo. There is no
    oscillator, and no time-stretch.
  * The original (as separated, at 44.1 kHz) is added muted as a reference for A/B.
  * Stems are kept in IndexedDB like samples and render offline into takes.
* **Cancel** stops between chunks and adds nothing. The separator sits behind a small interface
  (`Separator` in `src/audio/sep/separator.ts`), so another method can replace it.

**Measured** (this container: 4 cores, Chromium headless with SwiftShader, no GPU):

| What | Result |
| --- | --- |
| One U-Net, 512 frames (11.9 s of audio), one thread, Node | 1.0–1.15 s per stem (was 15 s before the SIMD kernel) |
| Separate 14 s of audio in the app (4 workers) | 11.8–13.0 s wall time (1.1–1.2× real time) |
| Load the 146 MB model from disk (unpack, parse, validate) | 10.4–12.4 s |
| Restore the cached model after a reload | 5.3 s |
| Network requests to anything but the page's own server during the stems run | 0 |

### Hearing a tile, and starting over

- **Clicking a waveform tile plays it.** Sound starts if it is off. A stopped instrument then plays a short phrase in the key: a chord swell on pads, a figure on leads, a root bounce on basses. A stem or the Master starts the transport. While the transport plays, the click just selects, so you hear the selection solo (or in the full mix). The **▶** (Hear it) button in the workspace header does the same thing. When something would keep it silent, a toast names the cause: the Master or a bus is muted, the track is muted in Full mix, or its level is zero.
- Concurrent calls to start the sound now wait for the same start-up. The first click on a cold page used to arrive before the audio graph existed, so it played nothing.
- **Project menu → Reset everything…** deletes saved projects, samples, recordings, checkpoints, settings, the tour flag and undo history, then reloads as a first visit. A checkbox also forgets the cached stem-separation model, which otherwise survives the reset so it doesn't have to be loaded again. Autosave is blocked as soon as the reset starts, so the open project can't write itself back.

### Files changed and added

New:
- `audio/levels.ts`
- `audio/dsp/{inserts,sampler,sampletools,stem}.ts`
- `audio/sep/{ckpt,unet,spleeter,separator,worker}.ts`, `audio/sep/gemm.wat` (source of
  `gemm-wasm.ts`)
- `mod/locks.ts`
- `music/chords.ts`
- `io/stems.ts`
- `ui/workspace.ts`, `ui/panel-stems.ts`

Changed:
- `app.ts`, `audio/engine.ts`, `audio/worklets/processors.ts`, `audio/dsp/{synth,views}.ts`
- `state/project.ts`, `mod/matrix.ts`
- `music/{conductor,sequencer,sounds}.ts`
- `io/{actions,export}.ts`
- `ui/{panels,panel-compose,panel-lab,waveview,tour,shell}.ts`
- `main.ts`, `style.css`

### Commands and results

```
npm test                                                  # unit: 109/109
npx tsc --noEmit -p .                                     # clean
npm run build
node tests/e2e-cloudsynth.mjs                             # 62/62
SPLEETER_MODEL=/path/4stems.tar.gz node tests/e2e-cloudsynth-stems.mjs   # 17/17 (10/10 without the model)
node tests/e2e-cinema-fingerprint.mjs out.json docs/baseline/cinema-baseline.json   # "Cinema identical to baseline"
python tests/sep-reference/tf_reference.py <model dir> <out>; node tests/sep-reference/compare.ts <4stems.tar.gz> <out>
```

New unit files:
- `tests/unit/cloudsynth-atmosphere.test.ts`: gates 1–4.
- `tests/unit/cloudsynth-separator.test.ts`: checkpoint reader, snappy, untar, the SIMD U-Net against a
  direct convolution reference, the FFT, stems summing to the mix, cancel, resampling, the stem player,
  stem tracks.

Acceptance results:
- `docs/cloudsynth-e2e-results.json`
- `docs/cloudsynth-stems-e2e.json`

### Unresolved (honest)

* Separation quality was measured only on synthetic test signals: energy shares, stems summing to the
  mix, and agreement with TensorFlow. No real songs are in this repository, so there are no listening
  tests and no SDR on a benchmark.
* Speed was measured in this 4-core container only; phones and slow machines will be slower. Separation
  holds the song and its stems in memory (about 250 MB for 3 minutes).
* Tab capture was tested with a substitute stream, since headless browsers cannot share a tab. Real tab
  capture depends on the browser, as above.
* The model licence for the pretrained weights is stated as MIT in the authors' paper, but this has not
  been confirmed in the repository itself.
* Stems start at bar 1. There is no offset or tempo detection for them yet, and changing the project tempo
  changes where bars fall, not the stems' speed.
* Frame rates were measured with software rendering only.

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
* `tests/unit/cloudsynth-workflow.test.ts`: rapid strikes (pre-limiter peak, limiter reduction, every
  crack a clear onset, thunder voice cap), one strike as loud as before, the new ambience layers, storm-cell
  scheduling in all four modes, tempo accuracy and stability (90–174 BPM), change acceptance, lock and tap,
  scale snapping vs quantise and Conform, audition in the conductor, Sky FX character and dry level, the
  Lab views against the real SVF and ADSR, click-free custom-wave crossfade, v2 → v3 migration.
* `tests/e2e-cloudsynth.mjs`: drives the production build in Chromium and measures behaviour: the sky
  evolves without input; the first gesture starts audible music; the limiter holds; cloud lowers the cutoff
  actually sent to the synth; the waveform follows the time of day; notes create pressure waves only when
  sound → sky is on; brushes add and remove density; undo/redo; all modes; keyboard notes; freeze; piano
  roll; MIDI, WAV and stems files are valid and contain audio; independent skies and panorama; a granular
  cloud sounds, holds a spectral freeze and rains; autosave
  survives a reload; an audio file drives the visualizer; the fields stay finite; no console errors.
  Results: `docs/cloudsynth-e2e-results.json`, screenshots `docs/screenshots/cloudsynth-*.png`.

Last run (workflow patch): 78/78 unit tests, type check clean, production build OK, 52/52 CloudSynth
acceptance checks in Chromium (SwiftShader, about 7 fps). The patch's 20 acceptance points map to these
measured checks:

| # | Requirement | Measured by |
| --- | --- | --- |
| 1 | Ambience-only start | first gesture: ambience peak 0.059, 0 instrument voices, transport stopped |
| 2 | Clouds persist | painted cloud kept after 8 s in dry air: 0.74 (persistence 0) vs 0.88 (persistence 1); locked sky 0.99 |
| 3 | Rapid strikes clear | unit: peak < 1.1 pre-limiter, every crack > 20 dB onset; browser: 24 strikes at 5/s, 0.0 dB limiter reduction |
| 4 | Four lightning modes | browser: manual 1, weather 4, timed 6, beat 12 bolts in 9 s, each with its sound; unit: scheduling |
| 5 | Five-minute day | 5.00 simulated minutes per day; paused drift 0 |
| 6 | Notes selection solos with ambience | selecting the bass: bass heard 0.084, pad and arpeggio 0 |
| 7 | Play together | pad, arpeggio and bass all sound (solo had kept them out) |
| 8 | Ambience continuous | same graph, ambience level unchanged while switching instruments 10 times |
| 9 | Dropdown removed | no Instruments select; tabs select, the roll follows, parts open per instrument |
| 10 | Waveform edits audible | drawn cycle reaches the engine: spectrum similarity 0.76 before/after; undo/redo |
| 11 | Uploads editable | uploaded WAV becomes the sample; trim, loop and 8 slices applied |
| 12 | Piano roll follows selection | roll heading and part follow the selected tab |
| 13 | Snap independent of quantise | notes land in C major with free timing (1.97, 2.61, …); Conform moves only out-of-scale notes |
| 14 | Arrangement combines parts | duplicate then combine: one part with all 24 notes |
| 15 | Two independent Visualize switches | wet 0 → 0.5; field pressure from the song drops to 0 with Song affects sky off while effects stay on |
| 16 | Effects do not replace the song | dry 0.85; imported level 0.070 → 0.075 with effects |
| 17 | Tempo stable | 120 BPM file reads 120, unchanged over 5 s; unit: 90/120/128/174 exact, live range < 0.6 BPM |
| 18 | Lab overlays real | raw and processed taps carry signal; drawn filter and envelopes use the parameters sent to the DSP |
| 19 | Existing features | every earlier check still passes (tour, sculpt, eraser, freeze, MIDI/WAV/stems, panorama, granular, moods, autosave) |
| 20 | Builds and runs standalone | `npm run build`, served by `vite preview` at `/apps/cloudsynth/` |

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
* **Workflow patch, open points.**
  * Live tempo can sit 0.1–0.2 BPM off on short windows (the whole-file value is exact on the test tracks).
  * Very slow tracks with busy hi-hats can read double time; use ½×.
  * Lightning, persistence and the day cycle were measured in software rendering only.
  * Painted cloud still loses some mass in dry air at full persistence (about 12 % in 8 s, partly advection numerics); Lock stops it dissolving.
  * The waveform layer takes clicks over its own area in Compose; hide it to place stars there.
  * Imported wavetables use the first frame.
  * Sky-track keys apply to the sky being viewed.
  * With tab or microphone input, the added effects reach you with the browser's capture latency, so they can trail the original slightly.
