# JRYRENG science shorts

A recurring series of animated science shorts (1080×1920, 30 fps, 25–45 s). The look is pixel 3D with papercraft touches. Every frame, sound and voice line is made locally, with no stock footage and no paid APIs.

## Pipeline

| Step | Tool | Ideas borrowed from |
|---|---|---|
| Script, captions, sources | `episodes/<id>/episode.json` (hand-written, plain language, checked with unslop) | claude-shorts-skills, unslop |
| Narration | `tools/tts.py`: Kokoro (kokoro-onnx, local) with misaki British G2P, one clip per line (exact line + word timings), no saturation | MoneyPrinterTurbo (Kokoro backend, TTS → subtitles flow) |
| Animation | Remotion 4 + three.js, rendered at 360×640 and upscaled ×3 with pixelated filtering; ink outlines, bloom, paper grain, ordered dither (`src/engine`) | claude-shorts / cartoon-3d-short (camera grammar, safe zones) |
| In-scene captions | `src/engine/captions.ts`: pixel-font text planes placed in the 3D scene, dither-in and crumble-out | MoneyPrinterTurbo subtitles |
| Music + SFX | `tools/audio.py`: procedural score and sound design in numpy, cued to word timings, voice ducking | cartoon-3d-short (cue list, the music resolves on the last frame) |
| Mux + loudness | `tools/finish.sh`: ffmpeg, loudnorm −14 LUFS, AAC, faststart | MoneyPrinterTurbo BGM mix |

## Making an episode

```bash
npm install
python3 -m venv ~/.venv-shorts && ~/.venv-shorts/bin/pip install kokoro-onnx soundfile scipy numpy
# model files from github.com/thewh1teagle/kokoro-onnx releases -> ~/models
```

```bash
~/.venv-shorts/bin/python tools/tts.py episodes/ep01-cochlea/episode.json out/ep01-cochlea --voice bm_daniel
cp out/ep01-cochlea/timing.json episodes/ep01-cochlea/
```

```bash
~/.venv-shorts/bin/python tools/audio.py episodes/ep01-cochlea out/ep01-cochlea/voice.wav out/ep01-cochlea/audio
```

```bash
tools/still.sh Ep01Voice 300 out/stills/f300.png
```

```bash
tools/render.sh Ep01Voice out/ep01-cochlea/video_voice.mp4
tools/finish.sh out/ep01-cochlea/video_voice.mp4 out/ep01-cochlea/audio/mix_voice.wav "out/final/<Title> (Narrated).mp4"
```

The final cut is `EpNNCaptions` (captions in the scene) muxed with `mix_voice.wav` (narration + music + SFX). Captions are exact splits of each spoken line; tts.py writes per-word times (misaki phoneme counts, snapped to the real comma pauses) so each chunk lands on its first word. For a new episode:

1. Copy `episodes/ep01-cochlea` and `src/episodes/ep01`.
2. Write the shots as `Shot` objects, which are a three.js scene plus `update(localTime)`.
3. Key them to `wordT(line, wordIndex)`.
4. Register the episode in `src/Root.tsx`.

The video ends with a dissolve into the first frame, so it loops. The JRYRENG tag sits small in the final scene.

## Episodes

- **ep01-cochlea**: "Your Ear Sorts Music Before Your Brain Hears It". The sources are listed in `episode.json`.
- **ep02-muscle-robots**: "Robots Made of Living Muscle" (composition `Ep02`, audio `tools/audio_ep02.py`). Sources in `episode.json`; the limb is labelled as a theoretical concept on screen.

### ep03 — Can AI Reconstruct What Your Brain Sees? (pipeline additions)
- `tools/tts_take.py`: whole script as ONE continuous Kokoro take, real word timings; extra pauses only at measured quiet points.
- `tools/voice_polish.py`, `tools/cutscan.py`, `tools/prosody.py`: voice master polish, clipped-tail detector, pitch-range check.
- `src/engine/overlay.ts`: screen-space captions/labels at full resolution with reserved text bands and a safe area.
- `tools/audit.mjs` + `src/audit/ep03.ts`: per-frame geometry/containment, framing and text-box audit (`node tools/audit.mjs 1`).
- `tools/stills.mjs`: many stills from one bundle. `tools/audio_ep03.py`: ambient score + SFX with sidechain ducking.
