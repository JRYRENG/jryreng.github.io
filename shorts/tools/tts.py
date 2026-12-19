"""Local narration with Kokoro (free, offline). One clip per line -> exact line timings.
Usage: python tools/tts.py episodes/<ep>/episode.json out/<ep>/voice [--voice bm_george] [--speed 0.92]
Writes voice.wav (48 kHz mono) + timing.json ({id, start, end} per line, seconds)."""
import json, sys, argparse, os
import numpy as np, soundfile as sf
from scipy.signal import resample_poly, butter, sosfilt
from kokoro_onnx import Kokoro

MODELS = os.environ.get("KOKORO_DIR", "/home/user/models")

def warm(x, sr):
    # gentle "warm radio" voicing: low-shelf lift, de-harsh the top, soft compression
    sos_lo = butter(2, 220, "low", fs=sr, output="sos")
    sos_hi = butter(2, 7500, "low", fs=sr, output="sos")
    y = sosfilt(sos_hi, x) + 0.35 * sosfilt(sos_lo, x)
    y = np.tanh(1.6 * y / (np.max(np.abs(y)) + 1e-9)) / np.tanh(1.6)
    return y

def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("episode"); ap.add_argument("outdir")
    ap.add_argument("--voice"); ap.add_argument("--speed", type=float)
    a = ap.parse_args()
    ep = json.load(open(a.episode))
    v = ep["voice"]; voice = a.voice or v["voice"]; speed = a.speed or v["speed"]
    k = Kokoro(f"{MODELS}/kokoro-v1.0.onnx", f"{MODELS}/voices-v1.0.bin")
    os.makedirs(a.outdir, exist_ok=True)
    SR = 48000
    lead = 0.15
    out = [np.zeros(int(lead * SR))]; t = lead; timing = []
    for line in ep["lines"]:
        audio, sr = k.create(line["text"], voice=voice, speed=speed, lang=v.get("lang", "en-gb"))
        audio = resample_poly(audio, SR, sr)
        # trim silence the model leaves at the ends
        thr = 0.01 * np.max(np.abs(audio))
        idx = np.where(np.abs(audio) > thr)[0]
        audio = audio[max(0, idx[0] - 480): idx[-1] + 2400]
        audio = warm(audio, SR) * 0.8
        timing.append({"id": line["id"], "start": round(t, 3), "end": round(t + len(audio) / SR, 3)})
        out.append(audio); t += len(audio) / SR
        gap = np.zeros(int(line.get("gapAfter", 0.3) * SR)); out.append(gap); t += len(gap) / SR
    out.append(np.zeros(int(0.6 * SR))); t += 0.6
    y = np.concatenate(out).astype(np.float32)
    sf.write(f"{a.outdir}/voice.wav", y, SR)
    json.dump({"voice": voice, "speed": speed, "duration": round(t, 3), "lines": timing}, open(f"{a.outdir}/timing.json", "w"), indent=1)
    print(voice, "duration", round(t, 2))

main()
