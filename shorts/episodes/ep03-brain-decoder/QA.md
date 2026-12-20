# Ep03 QA report — "Can AI Reconstruct What Your Brain Sees?"

Final file: `out/final/Can AI Reconstruct What Your Brain Sees.mp4`. Only results that were actually checked are listed.

## Gate A — narration
| Item | Test performed | Result |
|---|---|---|
| Voice choice | 12 voices auditioned on the same passage (one continuous take each) | User picked bm_daniel 0.6 + bm_fable 0.4 — **pass** |
| Prosody | Whole script rendered as one continuous take (sliding-window synthesis), not per caption | pass |
| Stress markup | Pitch range and word durations measured with and without misaki stress marks: no measurable change (6.43 vs 6.40 st) | markup removed (no effect) |
| Stutter at ~46 s (user report, v1) | Energy profile: "devices" stretched into a ~0.4 s held hiss before an added comma | fixed: comma removed — **pass** (v2) |
| Clipped word tails | `tools/cutscan.py`: inserted comma pauses cut 5 decaying syllables in v1 | fixed: breaks only at ≥30 ms quiet points with 8 ms fades; every edge into silence ≤ −51 dB — **pass** |
| Pace | 145 words, 156 wpm over the speech span, 56.5 s take | pass (brief: ~140–155) |
| Master | 48 kHz / 24-bit WAV, gentle EQ, 2:1 comp, de-ess, 4 soft breaths, small-room ambience, peak −1.5 dBFS | pass |
| Human listen of the **final mix** at 1× (headphones + phone) | v1 narration reviewed by user (one issue, fixed); final mix not yet re-auditioned | **pending** |

## Gate B — geometry (programmatic, every frame: 1709/1709)
`node tools/audit.mjs 1` poses every shot exactly as rendered and runs these assertions per frame:
| Shot | Assertion | Result |
|---|---|---|
| Hook / gist | figure stays on the diorama base and out of the pond; ball stays on the bench seat, resting on it, rolling without sliding | pass |
| Lab | every patient vertex inside the bore cylinder (6 cm clearance) while in the bore; table inside bore (3 cm); volunteers on the floor and clear of the scanner | pass |
| Decoder | video diorama base never sinks through its plate | pass (found + fixed a 6 cm sink) |
| BCI concept | fingers never penetrate the cube (contact only); arm never below the table top; arm links never inside the cube; cube rests on the table or is held exactly between the fingers | pass (found + fixed: elbow on the wrong side, 3 cm grasp jump, forearm cutting into the cube during the lift) |

## Gate C — framing and text (programmatic, every frame)
| Check | Result |
|---|---|
| Essential objects (projected from all animated vertices) inside safe area x 108–972 | pass |
| Essential objects out of the label band (≤380 px) and caption band (≥1290 px) | pass (31 issue groups at first run → 0) |
| Every text box (measured in the real font) inside safe area y 180–1560 | pass |
| Text boxes never overlap each other; labels single-line; captions ≤ 2 lines | pass |
| Captions/labels | screen-space at full 1080 px (Inter 56 px captions with solid backing, 38 px labels, 34–36 px source/sub) — not pixel-upscaled | pass |

## Gate D — encoded file
| Check | Result |
|---|---|
| ffprobe | 1080×1920, 30 fps, 1709 frames, H.264 + AAC 48 kHz stereo, 56.967 s (≤ 60.000) — pass |
| Loudness (ebur128 on the final file) | −14.2 LUFS-I, true peak −1.4 dBTP — pass |
| Music vs speech | music 15 dB under speech while speaking (integrated: voice −16.8, music −33.6 LUFS) — pass |
| Black frames (blackdetect) | none — pass |
| One-frame pops (frame-difference scan) | none; all larger changes coincide with intended motion (block rebuild 1.4–2.1 s, decoder pan 24.2–25 s) — pass |
| Flashing | v1 had a white flash transition at 32.2 s (diff 65) → replaced with a dissolve (now 3.2) — pass |
| Contact sheet every 0.5 s | `out/final/contact_sheet_0.5s.png`, reviewed — pass |
| Phone-size preview of captions/credits | reviewed on the 0.5 s sheet and 540×960 stills; not on a real phone | **pending** |

## Factual boundaries (checked against sources)
- fMRI measures blood-oxygen changes; shown as slow colour changes on an fMRI-style slice, no EEG.
- Four volunteers; Dec 10, 2026; labelled "preprint · not a product".
- All reconstructions are invented scenes, labelled "illustration, not study output"; nothing from Meta's demo is used.
- The brain-computer interface/prosthetics section is labelled "FUTURE CONCEPT" throughout; the arm moves only after a "person confirms" step.
- Script change: "understood" → "captured" (the paper says the model "often reconstructs the gist"); ~12 words trimmed for pace.
