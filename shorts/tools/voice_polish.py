"""Voice master polish (transparent, no pitch/time manipulation):
 - gentle EQ: low-mid warmth, slight presence, tame boxiness
 - light 2:1 compression with slow release (smooths level, keeps dynamics)
 - split-band de-esser on 5-9 kHz
 - soft synthetic inhale in the longer pauses (TTS never breathes; a human always does)
 - a touch of small-room ambience (dry TTS sounds like a vacuum)
Usage: python tools/voice_polish.py voice.wav timing.json out.wav [--no-breaths]"""
import sys, json, numpy as np, soundfile as sf
from scipy.signal import butter, sosfilt, fftconvolve

y, sr = sf.read(sys.argv[1], dtype="float64"); T = json.load(open(sys.argv[2])); out = sys.argv[3]
rng = np.random.default_rng(7)
def peq(x, f, gain_db, q=0.9):
    # RBJ peaking EQ
    A = 10 ** (gain_db / 40); w = 2 * np.pi * f / sr; al = np.sin(w) / (2 * q)
    b = [1 + al * A, -2 * np.cos(w), 1 - al * A]; a = [1 + al / A, -2 * np.cos(w), 1 - al / A]
    from scipy.signal import lfilter
    return lfilter(np.array(b) / a[0], np.array(a) / a[0], x)
y = peq(y, 160, 1.5, 0.8)    # warmth
y = peq(y, 420, -1.5, 1.2)   # less boxy
y = peq(y, 3200, 1.2, 0.9)   # presence/intelligibility

def env_follow(x, att, rel):
    e = np.zeros_like(x); a1, r1 = np.exp(-1 / (att * sr)), np.exp(-1 / (rel * sr)); v = 0.0
    ax = np.abs(x)
    for i in range(len(x)):
        c = a1 if ax[i] > v else r1; v = c * v + (1 - c) * ax[i]; e[i] = v
    return e
# de-esser: compress only the sibilant band when it is hot
hi = sosfilt(butter(4, [5000, 9000], "band", fs=sr, output="sos"), y)
he = env_follow(hi, 0.001, 0.05); thr = 0.06
g = np.where(he > thr, (thr / (he + 1e-9)) ** 0.5, 1.0)
y = y - hi + hi * g
# compressor 2:1 above -20 dBFS(env), slow release
e = env_follow(y, 0.008, 0.18); thr = 10 ** (-20 / 20)
gain = np.where(e > thr, (thr / (e + 1e-9)) ** 0.5, 1.0)
y = y * gain

# breaths in pauses >= 0.6 s (between lines), ending 0.12 s before the next word
def breath(dur):
    n = int(dur * sr); x = rng.standard_normal(n)
    x = sosfilt(butter(2, [500, 2600], "band", fs=sr, output="sos"), x)
    x += 0.4 * sosfilt(butter(2, [1200, 1900], "band", fs=sr, output="sos"), rng.standard_normal(n))  # 'h' formant
    t = np.linspace(0, 1, n); envl = np.sin(np.pi * t ** 0.7) ** 1.6
    return x * envl / (np.max(np.abs(x * envl)) + 1e-9)
placed = []
if "--no-breaths" not in sys.argv:
    L = T["lines"]; hop = int(0.01 * sr); pk = np.max(np.abs(y))
    for b in L[1:]:
        # real silence before this line (the line timings include the full-stop phoneme)
        j = int((b["start"] - 0.04) * sr)
        while j > hop and np.sqrt(np.mean(y[j - hop:j] ** 2)) < pk * 10 ** (-45 / 20): j -= hop
        gap = b["start"] - 0.04 - j / sr
        if gap >= 0.55:
            d = min(0.34, gap - 0.25); s = b["start"] - 0.1 - d
            i = int(s * sr); br = breath(d) * 10 ** (-34 / 20)
            y[i:i + len(br)] += br; placed.append((round(s, 2), round(gap, 2)))
# small room: short decaying noise IR, mixed well under the dry voice
n = int(0.22 * sr); ir = rng.standard_normal(n) * np.exp(-np.arange(n) / (0.045 * sr))
ir = sosfilt(butter(2, [300, 6000], "band", fs=sr, output="sos"), ir); ir /= np.sqrt(np.sum(ir ** 2))
wet = fftconvolve(y, ir)[: len(y)]
y = y + wet * 10 ** (-24 / 20)
y = y / np.max(np.abs(y)) * 10 ** (-1.5 / 20)
sf.write(out, y.astype(np.float32), sr, subtype="PCM_24")
print("breaths at", placed)
