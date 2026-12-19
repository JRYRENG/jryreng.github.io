"""Ep02 (Robots Made of Living Muscle): original procedural score + sound design synced to the
voice timings, mixed under the narration. Everything is synthesised locally with numpy.
Usage: python tools/audio_ep02.py episodes/ep02-muscle-robots out/ep02/voice.wav out/ep02/audio"""
import json, sys, os, re
import numpy as np, soundfile as sf
from scipy.signal import butter, sosfilt, fftconvolve

SR = 48000
epdir, voice_path, outdir = sys.argv[1], sys.argv[2], sys.argv[3]
os.makedirs(outdir, exist_ok=True)
ep = json.load(open(f"{epdir}/episode.json")); tm = json.load(open(f"{epdir}/timing.json"))
OUTRO = 0.45  # matches src/episodes/ep02/context.ts
DUR = round((tm["duration"] + OUTRO) * 30) / 30
N = int(DUR * SR)
L = {l["id"]: {**l, **next(x for x in tm["lines"] if x["id"] == l["id"])} for l in ep["lines"]}
def wordOf(i, w):
    ws = [re.sub(r"[^a-z']", "", x.lower()) for x in L[i]["text"].split()]
    return L[i]["words"][ws.index(w)]
tCyber, tRobots, tDesign, tFib = L["cyber"]["start"] - 0.15, L["robots"]["start"] - 0.25, L["design"]["start"] - 0.25, L["fibres"]["start"] - 0.25
tDif, tArm, tOut = L["bigger"]["start"] - 0.25, L["arm"]["start"] - 0.3, L["outro"]["start"] - 0.25
rng = np.random.default_rng(7)
t_all = np.arange(N) / SR

def buf(): return np.zeros((N, 2))
def env_adsr(n, a, d, s, r):
    a, d, r = int(a * SR), int(d * SR), int(r * SR); sus = max(0, n - a - d - r)
    return np.concatenate([np.linspace(0, 1, a, False), np.linspace(1, s, d, False), np.full(sus, s), np.linspace(s, 0, r)])[:n]
def place(dst, x, at, pan=0.0, gain=1.0):
    i = int(at * SR)
    if i >= N or i + len(x) <= 0: return
    if i < 0: x = x[-i:]; i = 0
    x = x[: N - i]; l = np.cos((pan + 1) * np.pi / 4); r = np.sin((pan + 1) * np.pi / 4)
    dst[i:i + len(x), 0] += x * l * gain; dst[i:i + len(x), 1] += x * r * gain
def lp(x, f, o=2): return sosfilt(butter(o, f, "low", fs=SR, output="sos"), x)
def hp(x, f, o=2): return sosfilt(butter(o, f, "high", fs=SR, output="sos"), x)
def bp(x, lo, hi, o=2): return sosfilt(butter(o, [lo, hi], "band", fs=SR, output="sos"), x)
def tone(f, dur, kind="sine", detune=0.0):
    t = np.arange(int(dur * SR)) / SR
    if kind == "sine": return np.sin(2 * np.pi * f * t)
    if kind == "warm":  # soft additive "felt piano / pad" partials
        return sum(np.sin(2 * np.pi * f * k * (1 + detune * (k - 1)) * t) / k ** 1.6 for k in range(1, 7))
    if kind == "bell":
        return np.sin(2 * np.pi * f * t + 1.4 * np.sin(2 * np.pi * f * 3.5 * t) * np.exp(-t * 3))
def noise(dur): return rng.standard_normal(int(dur * SR))
def reverb(x, secs=2.6, wet=0.3):
    n = int(secs * SR); ir = rng.standard_normal((n, 2)) * np.exp(-np.linspace(0, 7, n))[:, None]
    ir = np.stack([lp(ir[:, 0], 6000), lp(ir[:, 1], 5000)], 1); ir /= np.sqrt((ir ** 2).sum(0))
    y = np.stack([fftconvolve(x[:, c], ir[:, c])[:N] for c in range(2)], 1)
    return x * (1 - wet) + y * wet
mtof = lambda m: 440 * 2 ** ((m - 69) / 12)


# ------------------------------------------------------------------ music (A minor, 96 bpm, warm + glassy)
music = buf()
BAR = 2.5
CHORDS = [[45, 55, 60, 64, 71], [41, 53, 57, 60, 64], [48, 55, 60, 64, 69], [43, 55, 59, 62, 66]]  # Am9 Fmaj7 C6/9 G6
nbars = int(np.ceil(DUR / BAR)) + 1
for b in range(nbars):
    ch = CHORDS[b % 4]; at = b * BAR
    pad = sum(tone(mtof(m), BAR + 1.0, "warm", 0.0015) for m in ch[1:]) * env_adsr(int((BAR + 1.0) * SR), 0.7, 0.4, 0.8, 1.0)
    place(music, lp(pad, 1700) * 0.05, at - 0.25, pan=-0.2 if b % 2 else 0.2)
    place(music, tone(mtof(ch[0] - 12), BAR, "sine") * env_adsr(int(BAR * SR), 0.05, 0.5, 0.6, 0.5) * 0.11, at)
    for k in range(8):  # glassy 8th-note pluck
        m = ch[[1, 3, 2, 4, 3, 2, 4, 1][k]] + 12
        n = tone(mtof(m), 0.9, "bell") * np.exp(-np.arange(int(0.9 * SR)) / SR * 5)
        place(music, n * 0.024 * (0.85 + 0.3 * rng.random()), at + k * BAR / 8, pan=np.sin(k * 1.3) * 0.5)
    for k in range(4):  # soft pulse, like a resting heartbeat
        n = int(0.25 * SR); tt = np.arange(n) / SR
        place(music, np.sin(2 * np.pi * (60 * tt - 40 * tt * tt)) * np.exp(-tt * 16) * 0.12, at + k * BAR / 4)
dyn = np.interp(t_all, [0, 3, tRobots, tFib, tDif, tArm, tArm + 2, DUR - 1.2, DUR], [0.95, 0.8, 0.8, 0.7, 0.62, 0.8, 1.0, 1.0, 0.9])
music *= dyn[:, None]
res = sum(tone(mtof(m), 2.2, "warm") for m in [45, 52, 57, 60, 64, 71]) * env_adsr(int(2.2 * SR), 0.02, 0.4, 0.5, 1.6)
place(music, lp(res, 3000) * 0.05, DUR - 1.1)
music = reverb(music, 3.0, 0.33)

# ------------------------------------------------------------------ sound design
sfx = buf()
def whoosh(dur, lo, hi, rise=True):
    x = noise(dur); n = len(x); out = np.zeros(n); seg = 1200
    for i in range(0, n, seg):
        u = i / n; f = lo + (hi - lo) * (u if rise else 1 - u)
        out[i:i + seg] = bp(x[i:i + seg], f * 0.7, f * 1.3, 1)
    return out * np.sin(np.linspace(0, np.pi, n)) ** 2

def zap(g=0.07, pan=0.0, at=0.0, f0=1800):
    n = int(0.14 * SR); tt = np.arange(n) / SR
    x = np.sin(2 * np.pi * (f0 * tt - 3500 * tt * tt) + 2.5 * np.sin(2 * np.pi * 110 * tt)) * np.exp(-tt * 24) + bp(noise(0.14), 3000, 9000) * np.exp(-tt * 40) * 0.5
    place(sfx, x * g, at, pan)
def squelch(g=0.12, at=0.0, pan=0.0):
    n = int(0.22 * SR); tt = np.arange(n) / SR
    x = lp(noise(0.22), 600) * np.exp(-tt * 14) * (1 + 0.6 * np.sin(2 * np.pi * 18 * tt)) + np.sin(2 * np.pi * (140 - 200 * tt) * tt) * np.exp(-tt * 12) * 0.6
    place(sfx, x * g, at, pan)
def tick(at, g=0.1, pan=0.0):
    n = int(0.03 * SR); place(sfx, bp(noise(0.03), 2000, 6000) * np.exp(-np.arange(n) / SR * 150) * g, at, pan)
def blip(at, f, g=0.05, d=0.12, pan=0.0):
    n = int(d * SR); tt = np.arange(n) / SR
    place(sfx, np.sign(np.sin(2 * np.pi * f * tt)) * 0.4 * np.exp(-tt * 18) * g + np.sin(2 * np.pi * f * tt) * np.exp(-tt * 14) * g, at, pan)

# hook: living walker in its dish: electrode zap + wet twitch on each pulse (shot-local phase 0.3)
for k in range(4):
    at = k + 0.7
    if at < tCyber: zap(0.06, -0.2, at); squelch(0.13, at + 0.02, 0.1)
# "cyberware": servo riser into the concept arm
n = int(1.2 * SR); tt = np.arange(n) / SR
place(sfx, np.sin(2 * np.pi * np.cumsum(np.linspace(180, 620, n)) / SR) * np.sin(np.pi * tt / 1.2) * 0.05 + hp(noise(1.2), 3000) * np.sin(np.pi * tt / 1.2) * 0.03, tCyber - 0.4)
place(sfx, whoosh(0.9, 400, 3000) * 0.18, tCyber - 0.2)
place(sfx, whoosh(1.1, 300, 1800, False) * 0.2, tRobots - 0.4)
# robots: tag pops + a cue per demo
for wd in ["eth", "powered"]: tick(wordOf("robots", wd), 0.08)
w_ = wordOf("robots", "walking"); [squelch(0.08, w_ + k * 0.33, -0.3) for k in range(3)]; tick(w_, 0.1)
s_ = wordOf("robots", "swimming"); place(sfx, bp(noise(0.7), 300, 1500) * np.sin(np.linspace(0, np.pi, int(0.7 * SR))) * 0.12, s_, 0.2); tick(s_, 0.1)
j_ = wordOf("robots", "jumping"); n = int(0.3 * SR); tt = np.arange(n) / SR
place(sfx, np.sin(2 * np.pi * (220 * tt + 900 * tt * tt)) * np.exp(-tt * 9) * 0.08, j_ + 0.05, -0.1); tick(j_, 0.1)
g_ = wordOf("robots", "grabbing"); tick(g_, 0.1); tick(g_ + 0.35, 0.16); squelch(0.1, g_ + 0.3)
# design: computer bleeps per simulated generation, then the comparison
gens = np.arange(tDesign + 0.2, wordOf("design", "achieved") - 0.2, 0.55)
for k, at in enumerate(gens): blip(at, [880, 1175, 988, 1319, 1047][k % 5], 0.035, pan=-0.4 + 0.2 * (k % 5))
ach = wordOf("design", "achieved"); place(sfx, whoosh(0.7, 500, 2500) * 0.12, ach - 0.3)
for k in range(4): zap(0.04, 0.3, ach + 0.85 + k)
el = wordOf("design", "eleven")
for i, f in enumerate([1319, 1760, 2637]): place(sfx, tone(f, 1.2, "bell") * np.exp(-np.arange(int(1.2 * SR)) / SR * 3.5) * 0.05, el - 0.05 + i * 0.08, 0.1 * i)
tick(wordOf("design", "movement"), 0.1)
# fibres: each pulse = electric crack + muscle thump; nutrients fizz; energy sparks
sig = wordOf("fibres", "signals")
for k in range(int(tDif - tFib) + 1):
    at = tFib + k
    if at > sig - 0.3 and at < tDif: zap(0.07, -0.1, at, 2200); n = int(0.3 * SR); tt = np.arange(n) / SR; place(sfx, np.sin(2 * np.pi * 55 * tt) * np.exp(-tt * 12) * 0.25, at + 0.03)
nu = wordOf("fibres", "nutrients"); place(sfx, hp(noise(2.0), 5000) * np.sin(np.linspace(0, np.pi, 2 * SR)) ** 2 * 0.035, nu - 0.2, 0.3)
me = wordOf("fibres", "mechanical")
for k in range(10): blip(me + k * 0.07, 2000 + 300 * (k % 4), 0.015, 0.05, -0.5 + 0.1 * k)
place(sfx, whoosh(1.0, 300, 2000) * 0.18, tDif - 0.4)
# diffusion: slab swells, oxygen fizz, cells starve (dark dip), then vessels: heartbeat
bg = wordOf("bigger", "bigger"); n = int(1.6 * SR); tt = np.arange(n) / SR
place(sfx, np.sin(2 * np.pi * np.cumsum(np.linspace(70, 140, n)) / SR) * np.sin(np.pi * tt / 1.6) * 0.12, bg - 0.3)
ox = wordOf("diffuse", "oxygen"); place(sfx, hp(noise(2.4), 4000) * np.sin(np.linspace(0, np.pi, int(2.4 * SR))) ** 2 * 0.04, ox - 0.1, -0.3)
dy = wordOf("diffuse", "dying"); n = int(2.0 * SR); tt = np.arange(n) / SR
place(sfx, sum(np.sin(2 * np.pi * f * tt) for f in [62, 65.5]) * env_adsr(n, 0.3, 0.4, 0.6, 1.0) * 0.1, dy - 0.2)
cy = wordOf("vessels", "circulatory")
for k in range(int((tArm - cy) / 0.85) + 1):
    for dd, gg in [(0, 0.32), (0.22, 0.2)]:
        n = int(0.25 * SR); tt = np.arange(n) / SR; place(sfx, np.sin(2 * np.pi * (58 - 30 * tt) * tt) * np.exp(-tt * 14) * gg, cy + k * 0.85 + dd)
place(sfx, whoosh(1.0, 250, 2200) * 0.18, tArm - 0.4)
# arm (theoretical): reveal swell, nerve zap, neural crackle on thoughts, two curls, repair sparkle
ne = wordOf("arm", "nervecontrolled"); zap(0.08, 0.0, ne, 2600); tick(ne, 0.1)
gr = wordOf("arm", "grow")
for i, f in enumerate([440, 554, 659, 880]): place(sfx, tone(f, 1.6, "bell") * np.exp(-np.arange(int(1.6 * SR)) / SR * 2.5) * 0.04, gr + i * 0.1, -0.4 + 0.25 * i)
for k in range(3): tick(gr + 0.1 + k * 0.25, 0.09)
th = wordOf("arm", "thoughts")
for k in range(9): zap(0.035, -0.5 + 0.12 * k, th - 0.15 + k * 0.09, 3000)
ex = wordOf("arm", "exercise")
for k in range(2):
    n = int(0.55 * SR); tt = np.arange(n) / SR
    place(sfx, (lp(noise(0.55), 900) * 0.6 + np.sin(2 * np.pi * np.cumsum(np.linspace(140, 260, n)) / SR) * 0.3) * np.sin(np.pi * tt / 0.55) * 0.12, ex + k * 1.1)
rp = wordOf("arm", "repair")
for k in range(12): place(sfx, tone(2000 + 220 * (k % 5), 0.5, "bell") * np.exp(-np.arange(int(0.5 * SR)) / SR * 8) * 0.025, rp + k * 0.1, -0.6 + 0.1 * k)
place(sfx, whoosh(1.0, 300, 2000, False) * 0.16, tOut - 0.4)
# outro: one last twitch in the dish, then the loop rush
for k in range(3):
    at = tOut + 0.7 + k
    if at < DUR - 0.6: zap(0.05, -0.2, at); squelch(0.1, at + 0.02, 0.1)
place(sfx, whoosh(1.2, 600, 2500) * 0.18, DUR - 1.0)
sfx = reverb(sfx, 1.6, 0.2)

v, vsr = sf.read(voice_path)
if v.ndim > 1: v = v.mean(1)
v = np.pad(v, (0, max(0, N - len(v))))[:N]
voice = np.stack([v, v], 1) * 0.95
envv = lp(np.abs(v), 6, 1); envv /= envv.max() + 1e-9
duck = 1 - 0.55 * np.clip(envv * 3, 0, 1)
def norm(x, peak=0.89): return x * (peak / (np.abs(x).max() + 1e-9))
def loopfix(x, fade=0.06):
    n = int(fade * SR); w = np.linspace(0, 1, n)[:, None]; x = x.copy(); x[:n] *= w; x[-n:] *= w[::-1]; return x
mix = voice + music * duck[:, None] + sfx * 0.95
for name, x in [("music", music), ("sfx", sfx), ("mix_voice", mix)]:
    sf.write(f"{outdir}/{name}.wav", loopfix(norm(x)).astype(np.float32), SR)
print("audio done", DUR, "s")
