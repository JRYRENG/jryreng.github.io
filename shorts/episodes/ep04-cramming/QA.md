# Ep04 QA: "Why Cramming Fails"

Final file: `out/final/Why Cramming Fails.mp4` (v2, with the Jenga line). Only checked results are listed.

| Check | Result |
|---|---|
| Format | 1080x1920, 30 fps, 1378 frames, H.264 + AAC 48 kHz, 45.93 s, loops |
| Loudness | −14.2 LUFS integrated, −1.4 dBTP |
| Black frames | none |
| Narration | Daniel+Fable blend, speed 0.95, one continuous take, 132 words. Clipped-tail scan (`tools/cutscan.py`): no hard cuts |
| Opening line | Rewritten without commas after the creator heard pauses: "Every group chat before finals starts looking like this." |
| Collapse sound | The creator's own recording, placed so its hit lands as the blocks reach the desk; loudest 0.3 s is about 4 dB under the speaking voice. A quieter copy plays on the crammer's tower in the split scene |
| Music | Original lo-fi beat, 14 dB under speech while speaking; it tape-stops on the collapse and comes back on "A day later" |
| Framing + text audit | `node tools/audit.mjs 1 ep04`: 1378 of 1378 frames, 0 issues (essential objects inside the safe area and out of the text bands; text inside the safe area, no overlaps, captions ≤ 2 lines) |
| Facts | Ebbinghaus (1885) and Kornell (2009), see ATTRIBUTION.md. Checked against abstracts and secondary sources only; full texts were not reachable from the build machine |
| Human listen / phone-size viewing | pending (creator) |
