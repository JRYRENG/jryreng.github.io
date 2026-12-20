"""Whole-script narration as ONE continuous Kokoro take (sliding-window synthesis keeps prosody
running across sentences), with real per-word timings from the duration-predictor model.
Usage: python tools/tts_take.py episodes/<ep>/episode.json out/<ep>/voice [--voice bm_daniel] [--speed 1.0]
Extra pause after a line ("gapAfter", s) is added as silence inside the model's own pause after it,
so no syllable is ever cut. Writes voice.wav (48 kHz mono) + timing.json (same format as tts.py)."""
import json, argparse, os
import numpy as np, soundfile as sf
from scipy.signal import resample_poly, butter, sosfilt
from kokoro_onnx import Kokoro
from misaki import en as misaki_en

MODELS = os.environ.get("KOKORO_DIR", "/home/user/models")
SR = 48000

def style(k, spec):
    parts = [p.split(":") for p in spec.split("+")]
    if len(parts) == 1: return parts[0][0]
    return sum(k.get_voice_style(n) * float(w) for n, w in parts)

def synth(k, g2p, lines, voice, speed, sp, cp):
    """lines: list of spoken strings. Returns audio@48k and, per line, word start times + last phoneme end."""
    phs = [g2p(s)[0] for s in lines]
    ph = " ".join(phs)
    audio, sr, tm = k.create_timed(ph, voice=voice, speed=speed, is_phonemes=True, continuous=True,
                                   sentence_pause=sp, clause_pause=cp)
    known = k.tokenizer.known(ph)
    assert len(tm) == len(known), (len(tm), len(known))
    # walk the phoneme string word by word (index into the 'known' string == index into tm)
    out, c = [], 0
    for p, s in zip(phs, lines):
        wp = p.split(" ")
        assert len(wp) == len(s.split()), (s, p)
        starts = []
        for w in wp:
            starts.append(tm[c].start); c += len(k.tokenizer.known(w)) + 1
        last = tm[c - 2].end
        out.append((starts, last))
    return resample_poly(audio, SR, sr).astype(np.float32), out

def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("episode"); ap.add_argument("outdir")
    ap.add_argument("--voice"); ap.add_argument("--speed", type=float)
    ap.add_argument("--only", help="comma list of line ids (auditions)")
    ap.add_argument("--lang", help="en-gb | en-us (G2P accent)")
    a = ap.parse_args()
    ep = json.load(open(a.episode)); v = ep["voice"]
    voice = a.voice or v["voice"]; speed = a.speed or v["speed"]
    sp, cp = v.get("sentencePause", 0.32), v.get("clausePause", 0.12)
    k = Kokoro(f"{MODELS}/kokoro-v1.0.timed.onnx", f"{MODELS}/voices-v1.0.bin")
    g2p = misaki_en.G2P(trf=False, british=(a.lang or v.get("lang", "en-gb")) == "en-gb", fallback=None)
    L = [l for l in ep["lines"] if not a.only or l["id"] in a.only.split(",")]
    audio, per = synth(k, g2p, [l.get("say", l["text"]) for l in L], style(k, voice), speed, sp, cp)
    audio = sosfilt(butter(2, 70, "high", fs=SR, output="sos"), audio)
    audio = (audio / (np.max(np.abs(audio)) + 1e-9) * 0.8).astype(np.float32)  # clean level, no saturation
    # pauses: extra silence after lines ("gapAfter") and short breaks at commas the model ran through.
    # Every insert goes at the quietest 10 ms point between the two words (below -38 dB), with 8 ms fades,
    # so no word tail is ever clipped (an inserted pause over a decaying syllable is heard as a stutter).
    hop = int(0.01 * SR); pk = np.max(np.abs(audio))
    def quietest(t0, t1):
        i0, i1 = int(t0 * SR), int(t1 * SR); best, bt = 1e9, None
        w = 3 * hop  # need 30 ms of real quiet, not a single dip between co-articulated words
        for i in range(i0, max(i0 + 1, i1 - w), hop // 2):
            e = np.sqrt(np.mean(audio[i:i + w] ** 2))
            if e < best: best, bt = e, (i + w // 2) / SR
        return bt, 20 * np.log10(best / pk + 1e-12)
    comma = v.get("commaPause", 0.15); inserts = []; skipped = []
    for i, (l, (starts, last)) in enumerate(zip(L, per)):
        words = l["text"].split()
        for j, w in enumerate(words[:-1]):
            if not w.endswith(","): continue
            nxt = starts[j + 1]; t, db = quietest(nxt - 0.22, nxt - 0.005)
            # already a natural break of >= comma length? leave it
            gap_ok = all(np.sqrt(np.mean(audio[int((t + k * 0.01) * SR): int((t + k * 0.01) * SR) + hop] ** 2)) < pk * 10 ** (-40 / 20) for k in range(-int(comma * 50), int(comma * 50)))
            if gap_ok: continue
            if db < -45: inserts.append((t, comma))
            else: skipped.append((l["id"], w, round(db, 1)))
        if i < len(L) - 1 and l.get("gapAfter", 0) > 0:
            t, db = quietest(last, per[i + 1][0][0]); inserts.append((t, l["gapAfter"]))
    inserts.sort()
    print("comma breaks added:", sum(1 for x in inserts if x[1] == comma), "skipped (no quiet point):", skipped)
    lead = 0.15; first = np.where(np.abs(audio) > 0.01)[0][0] / SR; t0 = max(0, first - 0.03)
    segs = [np.zeros(int(lead * SR), np.float32)]; cur = int(t0 * SR); fade = int(0.008 * SR)
    for t, d in inserts:
        c = int(t * SR); seg = audio[cur:c].copy()
        if len(seg) > 2 * fade: seg[-fade:] *= np.linspace(1, 0, fade)
        if cur != int(t0 * SR) and len(seg) > 2 * fade: seg[:fade] *= np.linspace(0, 1, fade)
        segs += [seg, np.zeros(int(d * SR), np.float32)]; cur = c
    last_seg = audio[cur:min(len(audio), int((per[-1][1] + 0.3) * SR))].copy(); last_seg[:fade] *= np.linspace(0, 1, fade)
    segs.append(last_seg)
    def shift(x): return x - t0 + lead + sum(d for t, d in inserts if t <= x)
    timing = [{"id": l["id"], "start": round(shift(st[0]), 3), "end": round(shift(la), 3), "words": [round(shift(x), 3) for x in st]} for l, (st, la) in zip(L, per)]
    tail = 0.6; segs.append(np.zeros(int(tail * SR), np.float32))
    y = np.concatenate(segs)
    os.makedirs(a.outdir, exist_ok=True)
    sf.write(f"{a.outdir}/voice.wav", y, SR, subtype="PCM_24")
    dur = len(y) / SR
    json.dump({"voice": voice, "speed": speed, "duration": round(dur, 3), "lines": timing}, open(f"{a.outdir}/timing.json", "w"), indent=1)
    words = sum(len(l["text"].split()) for l in L); speech = timing[-1]["end"] - timing[0]["start"]
    print(f"{voice} speed {speed}: total {dur:.2f}s, speech {speech:.2f}s, {words} words, {60*words/speech:.0f} wpm")

main()
