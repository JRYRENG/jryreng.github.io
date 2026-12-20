# Ep03 — sources and asset manifest

## Sources (cited on screen and in the post description)
- Careil et al. (2026), *Brain Perception Decoder: Reconstructing Long-Form Videos, Sounds and Language from fMRI*. Manuscript / preprint, released 10 Dec 2026. https://github.com/facebookresearch/brain-perception-decoder
  - Used for: fMRI while watching movies; up to 30 s of fMRI → continuous video, sound and language; "imperfect at the level of pixels, waveforms or words, … often reconstructs the gist"; builds on the Universal Brain Model.
- Four volunteers: the public Courtois NeuroMod dataset used by the study (reported by Dealroom, AI Weekly, FourWeekMBA coverage, Dec 2026).
- Meta demo page (terms prohibit downloading/recording its media; **nothing from it is used**): https://aidemos.atmeta.com/brain-perception-decoder
- Meta neuroscience research: https://facebookresearch.github.io/neuroai/
- Le Monde, 15 Dec 2026 (release reporting): https://www.lemonde.fr/en/science/article/2026/12/15/meta-strives-to-transcribe-what-our-brain-sees-into-video-with-universal-ai-neuroscience-model_6804481_10.html
- BOLD/fMRI physiology review: https://pmc.ncbi.nlm.nih.gov/articles/PMC2707999/

## Assets (all original or openly licensed)
| Asset | Origin | License |
|---|---|---|
| All 3D scenes (park diorama, MRI lab, voxel brain, decoder, gripper, symbol) | Procedural three.js code in `src/episodes/ep03/` | Original |
| "Reconstruction" scenes | Invented teaching illustrations, labelled on screen; **not study output** | Original |
| Narration | Kokoro-82M v1.0 (local), voice blend bm_daniel 0.6 + bm_fable 0.4 | Apache-2.0 model/voices |
| Music + sound effects | Synthesised locally (`tools/audio_ep03.py`) | Original |
| Inter (captions/labels) | Google Fonts | SIL OFL 1.1 |
| Pixelify Sans (JRYRENG tag) | Google Fonts | SIL OFL 1.1 |

No movie footage, demo media, logos, quotations, or recordings from the research are used.
