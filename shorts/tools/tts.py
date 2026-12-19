"""Local narration with Kokoro (free, offline). One clip per line -> exact line timings.
Usage: python tools/tts.py episodes/<ep>/episode.json out/<ep>/voice [--voice bm_george] [--speed 0.92]
Writes voice.wav (48 kHz mono) + timing.json ({id, start, end} per line, seconds)."""
import json, sys, argparse, os
import numpy as np, soundfile as sf
from scipy.signal import resample_poly, butter, sosfilt
from kokoro_onnx import Kokoro
from misaki import en as misaki_en  # Kokoro's own G2P: real British stress/intonation (espeak sounds flat)

MODELS = os.environ.get("KOKORO_DIR", "/home/user/models")

def clean(x, sr):
    # transparent clean-up only (no saturation): rumble high-pass + level
    y = sosfilt(butter(2, 70, "high", fs=sr, output="sos"), x)
    return y / (np.max(np.abs(y)) + 1e-9)

def word_times(text, ph, audio, sr):
    """Word start times (s, from clip start). Kokoro-onnx exposes no durations, so: split the clip at
    its real pauses (one per comma), then share each stretch between its words by phoneme count."""
    words = text.split(); pw = ph.split()
    if len(pw) != len(words): pw = words  # fall back to letters as weights
    # stretches of words between commas
    groups, cur = [], []
    for i, w in enumerate(words):
        cur.append(i)
        if w.endswith(",") or i == len(words) - 1: groups.append(cur); cur = []
    # find silent gaps inside the clip (20 ms frames)
    hop = int(0.02 * sr); n = len(audio) // hop
    rms = np.array([np.sqrt(np.mean(audio[j * hop:(j + 1) * hop] ** 2)) for j in range(n)])
    quiet = rms < 0.06 * rms.max()
    gaps, j = [], 0
    while j < n:
        if quiet[j]:
            k = j
            while k < n and quiet[k]: k += 1
            if j > 3 and k < n - 3 and k - j >= 3: gaps.append((k - j, j * hop / sr, k * hop / sr))
            j = k
        else: j += 1
    need = len(groups) - 1
    gaps = sorted(sorted(gaps, reverse=True)[:need], key=lambda g: g[1])
    if len(gaps) == need: spans = list(zip([0.0] + [g[2] for g in gaps], [g[1] for g in gaps] + [len(audio) / sr]))
    else:  # no clean pauses: share the whole clip by weight
        tot = sum(len(pw[i]) for g in groups for i in g); spans, t = [], 0.0
        for g in groups: d = len(audio) / sr * sum(len(pw[i]) for i in g) / tot; spans.append((t, t + d)); t += d
    out = []
    for g, (a, b) in zip(groups, spans):
        wts = [len(pw[i]) + 1 for i in g]; t = a
        for w in wts: out.append(round(t, 3)); t += (b - a) * w / sum(wts)
    return out

def style(k, spec):
    # "bm_daniel" or a blend "bm_daniel:0.6+bm_george:0.4"
    parts = [p.split(":") for p in spec.split("+")]
    if len(parts) == 1: return parts[0][0]
    return sum(k.get_voice_style(n) * float(w) for n, w in parts)

def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("episode"); ap.add_argument("outdir")
    ap.add_argument("--voice"); ap.add_argument("--speed", type=float)
    a = ap.parse_args()
    ep = json.load(open(a.episode))
    v = ep["voice"]; voice = a.voice or v["voice"]; speed = a.speed or v["speed"]
    # kokoro-v1.0.timed.onnx = the stock model with its duration-predictor output exposed
    # (tools/expose_durations.py), so every phoneme, and therefore every word, has its real start time
    timed = os.path.exists(f"{MODELS}/kokoro-v1.0.timed.onnx")
    k = Kokoro(f"{MODELS}/kokoro-v1.0{'.timed' if timed else ''}.onnx", f"{MODELS}/voices-v1.0.bin")
    g2p = misaki_en.G2P(trf=False, british=v.get("lang", "en-gb") == "en-gb", fallback=None)
    vs = style(k, voice)
    os.makedirs(a.outdir, exist_ok=True)
    SR = 48000
    lead = 0.15
    out = [np.zeros(int(lead * SR))]; t = lead; timing = []
    for line in ep["lines"]:
        ph = g2p(line.get("say", line["text"]))[0]
        audio, sr, ptimes = k.create_timed(ph, voice=vs, speed=speed, is_phonemes=True)
        audio = resample_poly(audio, SR, sr)
        words_ph = ph.split(" "); text_words = line.get("say", line["text"]).split()
        real = None
        if ptimes and len(ptimes) == len(ph) and len(words_ph) == len(text_words):
            real, c = [], 0
            for w in words_ph: real.append(ptimes[c].start); c += len(w) + 1
        # trim silence the model leaves at the ends
        thr = 0.01 * np.max(np.abs(audio))
        idx = np.where(np.abs(audio) > thr)[0]
        cut = max(0, idx[0] - 480)
        audio = audio[cut: idx[-1] + 2400]
        audio = clean(audio, SR) * 0.8
        wt = [max(0.0, x - cut / SR) for x in real] if real else word_times(line.get("say", line["text"]), ph, audio, SR)
        print(line["id"], "word timings:", "model" if real else "estimated")
        timing.append({"id": line["id"], "start": round(t, 3), "end": round(t + len(audio) / SR, 3), "words": [round(t + x, 3) for x in wt]})
        out.append(audio); t += len(audio) / SR
        gap = np.zeros(int(line.get("gapAfter", 0.3) * SR)); out.append(gap); t += len(gap) / SR
    out.append(np.zeros(int(0.6 * SR))); t += 0.6
    y = np.concatenate(out).astype(np.float32)
    sf.write(f"{a.outdir}/voice.wav", y, SR)
    json.dump({"voice": voice, "speed": speed, "duration": round(t, 3), "lines": timing}, open(f"{a.outdir}/timing.json", "w"), indent=1)
    print(voice, "duration", round(t, 2))

main()
