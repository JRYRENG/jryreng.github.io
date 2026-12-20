"""Ep03 (brain decoder): original procedural ambient score + sound design, synced to the narration
timings, mixed so narration always leads (music ducked to ~12-18 dB under speech, smooth automation;
no effects placed on important words). Everything is synthesised locally.
Usage: python tools/audio_ep03.py episodes/ep03-brain-decoder out/ep03/voice/voice_master.wav out/ep03/audio"""
import json, sys, os, re
import numpy as np, soundfile as sf
from scipy.signal import butter, sosfilt, fftconvolve

SR = 48000
epdir, voice_path, outdir = sys.argv[1], sys.argv[2], sys.argv[3]
os.makedirs(outdir, exist_ok=True)
ep = json.load(open(f"{epdir}/episode.json")); tm = json.load(open(f"{epdir}/timing.json"))
OUTRO, LOOP = 0.45, 0.8   # match src/episodes/ep03/context.ts
DUR = round((tm["duration"] + OUTRO) * 30) / 30
N = int(DUR * SR); t_all = np.arange(N) / SR
L = {l["id"]: {**l, **next(x for x in tm["lines"] if x["id"] == l["id"])} for l in ep["lines"]}
norm_w = lambda x: re.sub(r"[^a-z0-9'-]", "", x.lower())
def wordOf(i, w, nth=0):
    ws = [norm_w(x) for x in L[i]["text"].split()]; idx = [k for k, x in enumerate(ws) if x == w][nth]
    return L[i]["words"][idx]
T = dict(lab=L["meta"]["start"] - 0.3, brain=wordOf("scan", "which") - 0.15, dec=L["learn"]["start"] - 0.3, gist=L["gist"]["start"] - 0.3,
         bci=L["imagine"]["start"] - 0.3, out=L["outro"]["start"] - 0.3)
cut = wordOf("hook", "parts") - 0.15
rng = np.random.default_rng(11)

def buf(): return np.zeros((N, 2))
def place(dst, x, at, pan=0.0, gain=1.0):
    i = int(at * SR)
    if i >= N or i + len(x) <= 0: return
    if i < 0: x = x[-i:]; i = 0
    x = x[: N - i]; l = np.cos((pan + 1) * np.pi / 4); r = np.sin((pan + 1) * np.pi / 4)
    dst[i:i + len(x), 0] += x * l * gain; dst[i:i + len(x), 1] += x * r * gain
def lp(x, f, o=2): return sosfilt(butter(o, f, "low", fs=SR, output="sos"), x)
def hp(x, f, o=2): return sosfilt(butter(o, f, "high", fs=SR, output="sos"), x)
def bp(x, lo, hi, o=2): return sosfilt(butter(o, [lo, hi], "band", fs=SR, output="sos"), x)
def env(n, a, r):
    a, r = int(a * SR), int(r * SR); s = max(0, n - a - r)
    return np.concatenate([np.linspace(0, 1, a, False), np.ones(s), np.linspace(1, 0, r)])[:n]
def noise(d): return rng.standard_normal(int(d * SR))
mtof = lambda m: 440 * 2 ** ((m - 69) / 12)
def pad_tone(f, d, det=0.0025):
    t = np.arange(int(d * SR)) / SR
    return sum(np.sin(2 * np.pi * f * k * (1 + s * det) * t + s) / k ** 1.8 for k in range(1, 6) for s in (-1, 1)) / 2
def reverb(x, secs=3.0, wet=0.35):
    n = int(secs * SR); ir = rng.standard_normal((n, 2)) * np.exp(-np.linspace(0, 7, n))[:, None]
    ir = np.stack([lp(ir[:, 0], 5500), lp(ir[:, 1], 5000)], 1); ir /= np.sqrt((ir ** 2).sum(0))
    y = np.stack([fftconvolve(x[:, c], ir[:, c])[:N] for c in range(2)], 1)
    return x * (1 - wet) + y * wet

# ---------------- music: slow electronic ambient, D minor, chords every 3.2 s
music = buf(); BAR = 3.2
CH = [[38, 57, 62, 65, 69, 76], [34, 53, 58, 62, 65, 69], [31, 55, 58, 62, 65, 69], [33, 52, 57, 61, 64, 67]]  # Dm9 Bbmaj7 Gm9 A7sus-ish
for b in range(int(np.ceil(DUR / BAR)) + 1):
    ch = CH[b % 4]; at = b * BAR - 0.4
    p = sum(pad_tone(mtof(m), BAR + 1.6) for m in ch[1:]) * env(int((BAR + 1.6) * SR), 1.0, 1.4)
    place(music, lp(p, 1400) * 0.028, at, pan=0.25 if b % 2 else -0.25)
    sub = np.sin(2 * np.pi * mtof(ch[0]) * np.arange(int(BAR * SR)) / SR) * env(int(BAR * SR), 0.4, 0.8)
    place(music, sub * 0.07, at + 0.4)
    for k in range(6):   # soft sine arpeggio (glassy, sparse)
        m = ch[[2, 4, 3, 5, 4, 3][k]] + 12; n = int(1.1 * SR); tt = np.arange(n) / SR
        x = np.sin(2 * np.pi * mtof(m) * tt + 0.8 * np.sin(2 * np.pi * mtof(m) * 2 * tt) * np.exp(-tt * 6)) * np.exp(-tt * 4.5)
        place(music, x * 0.016, at + 0.4 + k * BAR / 6, pan=np.sin(k * 1.7 + b) * 0.6)
# section dynamics: thinner under the dense explanation, fuller at the future concept + ending
dyn = np.interp(t_all, [0, 2, T["lab"], T["dec"], T["gist"], T["bci"], T["bci"] + 3, T["out"], DUR - 1.0, DUR], [0.9, 0.8, 0.75, 0.7, 0.7, 0.8, 0.95, 1.0, 1.0, 0.85])
music *= dyn[:, None]
music = reverb(music, 3.2, 0.35)

# ---------------- sound design
sfx = buf()
def tick(at, g=0.05, pan=0.0, f=(2500, 7000)):
    n = int(0.025 * SR); place(sfx, bp(noise(0.025), *f) * np.exp(-np.arange(n) / SR * 180) * g, at, pan)
def blip(at, f, g=0.03, d=0.14, pan=0.0):
    n = int(d * SR); tt = np.arange(n) / SR; place(sfx, np.sin(2 * np.pi * f * tt) * np.exp(-tt * 16) * g, at, pan)
def whoosh(d, lo, hi, g=0.12, rise=True, at=0.0):
    x = noise(d); n = len(x); o = np.zeros(n); seg = 1200
    for i in range(0, n, seg):
        u = i / n; f = lo + (hi - lo) * (u if rise else 1 - u); o[i:i + seg] = bp(x[i:i + seg], f * 0.7, f * 1.3, 1)
    place(sfx, o * np.sin(np.linspace(0, np.pi, n)) ** 2 * g, at)
def impact(at, g=0.22):   # soft, low reveal hit
    n = int(1.4 * SR); tt = np.arange(n) / SR
    x = np.sin(2 * np.pi * (52 * tt + 18 * np.exp(-tt * 9) / 9)) * np.exp(-tt * 3.2) + lp(noise(1.4), 400) * np.exp(-tt * 10) * 0.4
    place(sfx, x * g, at)
def gap_after(t, maxshift=0.5):
    """Nudge an effect into the nearest gap between words (never on a word onset)."""
    ws = sorted(w for l in L.values() for w in l["words"])
    for w in ws:
        if abs(w - t) < 0.06: return w + 0.12 if w + 0.12 - t < maxshift else t
    return t

# hook: rough rebuild = soft impact + tumbling block ticks; scan sweep = filtered riser
impact(cut - 0.02, 0.2)
for k in range(14): tick(cut + 0.05 + k * 0.07 + rng.random() * 0.03, 0.035 * (1 - k / 16), -0.5 + rng.random())
sc0 = wordOf("hook", "recorded"); whoosh(1.4, 900, 3200, 0.06, at=sc0 - 0.1)
whoosh(0.9, 2400, 500, 0.08, rise=False, at=T["lab"] - 0.45)
# lab + brain: understated MRI-like pulse (low, filtered knocking), table glide
p0, p1 = T["lab"] + 0.5, T["dec"] + 0.2
k = 0
while p0 + k * 0.3 < p1:
    at = p0 + k * 0.3; n = int(0.08 * SR); tt = np.arange(n) / SR
    g = 0.028 * np.clip(min((at - p0) / 1.5, (p1 - at) / 1.0), 0, 1) * (1.0 if k % 4 else 1.4)
    place(sfx, bp(np.sign(np.sin(2 * np.pi * 330 * tt)), 200, 900) * np.exp(-tt * 40) * g, at, 0.0); k += 1
wa = wordOf("scan", "watched"); n = int(1.6 * SR); tt = np.arange(n) / SR
place(sfx, lp(noise(1.6), 500) * np.sin(np.pi * tt / 1.6) * 0.05, wa + 0.2, 0.2)   # table sliding in
for i in range(4): blip(gap_after(wordOf("scan", "four") + 0.12 * i), 660 + 110 * i, 0.02, pan=-0.45 + 0.3 * i)
whoosh(0.9, 500, 1800, 0.07, at=T["brain"] - 0.4)
whoosh(0.9, 400, 1600, 0.07, at=T["dec"] - 0.4)
# decoder: soft data ticks as slice tiles enter (every 0.75 s, matching the tile stream), outputs chime in
for k in range(40):
    at = T["dec"] + k * 0.75 + 2.1
    if at < wordOf("generate", "rough") - 0.6: tick(gap_after(at), 0.03, 0.15, (3000, 8000))
for nm, f in [("rough", 784), ("audio", 988), ("meaning", 1175)]:
    blip(gap_after(wordOf("generate", nm) + 0.25), f, 0.025, 0.3, 0.2)
whoosh(0.8, 2000, 600, 0.07, rise=False, at=T["gist"] - 0.4)
# gist: two soft marks when the mismatch brackets appear, one when the shared layout is outlined
ex = wordOf("gist", "exact"); [tick(gap_after(ex + 0.3 + 0.12 * i), 0.04, 0.3) for i in range(2)]
blip(gap_after(wordOf("gist", "gist") + 0.35), 587, 0.025, 0.4)
# future concept: shift (flash) with a gentle airy swell
whoosh(1.0, 600, 4000, 0.06, at=T["bci"] - 0.6)
li = wordOf("instead", "limited")
for i in range(3): blip(gap_after(li + i * 0.55 + 0.1), 1320, 0.018, 0.1, -0.3 + 0.3 * i)
co = wordOf("instead", "context"); whoosh(0.8, 800, 2600, 0.04, at=co)
go = wordOf("transform", "this") + 0.1
for i in range(2): blip(go - 0.85 + 0.35 * i, [880, 1320][i], 0.02, 0.18)     # confirm (before the move, between phrases)
n = int(2.4 * SR); tt = np.arange(n) / SR
place(sfx, (np.sin(2 * np.pi * np.cumsum(np.linspace(180, 360, n)) / SR) * 0.4 + lp(noise(2.4), 1200) * 0.3) * np.sin(np.pi * tt / 2.4) ** 2 * 0.035, go, 0.3)   # servo
tick(go + 1.5, 0.05, 0.2, (1200, 4000))   # grip contact
whoosh(1.0, 2600, 500, 0.06, rise=False, at=T["out"] - 0.5)
# outro: data condenses into the symbol (soft shimmer + low reveal)
bt = wordOf("outro", "but")
for i in range(16): blip(bt + 0.1 + i * 0.09, 1500 + 160 * (i % 6), 0.009, 0.12, -0.7 + 0.09 * i)
impact(bt + 1.45, 0.14)
whoosh(1.1, 700, 2400, 0.07, at=DUR - 1.0)   # loop rush back into the opening
sfx = reverb(sfx, 1.8, 0.22)

# ---------------- mix: voice leads; music + sfx sidechain-ducked with smooth automation
v, vsr = sf.read(voice_path)
if v.ndim > 1: v = v.mean(1)
assert vsr == SR
v = np.pad(v, (0, max(0, N - len(v))))[:N]
def smooth_env(x, att, rel):
    e = np.abs(x); out = np.zeros_like(e); a, r = np.exp(-1 / (att * SR)), np.exp(-1 / (rel * SR)); y = 0.0
    dec = 48; small = e[::dec]; o = np.zeros_like(small)
    a, r = np.exp(-dec / (att * SR)), np.exp(-dec / (rel * SR))
    for i, s in enumerate(small): c = a if s > y else r; y = c * y + (1 - c) * s; o[i] = y
    return np.interp(np.arange(len(x)), np.arange(len(o)) * dec, o)
ve = smooth_env(v, 0.05, 0.45); ve /= ve.max()
speaking = np.clip(ve * 6, 0, 1)
duck_db = -9.0 * speaking            # music/sfx down 9 dB while speech is present, back up in the gaps
duck = 10 ** (duck_db / 20)
voice = np.stack([v, v], 1)
def rms(x, mask): return np.sqrt(np.mean(x[mask] ** 2) + 1e-12)
mask = speaking > 0.8
# set the bed level so music sits ~15 dB under speech while speaking (within the 12-18 dB brief)
mus_d = music * duck[:, None]; sfx_d = sfx * duck[:, None]
g_m = rms(voice, mask) / rms(mus_d, mask) * 10 ** (-15 / 20)
mus_d *= g_m; sfx_d *= g_m * 1.1
mix = voice + mus_d + sfx_d
rel = 20 * np.log10(rms(voice, mask) / rms(mus_d, mask)); rel_gap = 20 * np.log10(rms(voice, mask) / rms(mus_d, speaking < 0.1))
peak = np.abs(mix).max(); mix *= 0.89 / peak
def loopfix(x, fade=0.04):
    n = int(fade * SR); w = np.linspace(0, 1, n)[:, None]; x = x.copy(); x[:n] *= w; x[-n:] *= w[::-1]; return x
for name, x in [("music", mus_d / peak * 0.89), ("sfx", sfx_d / peak * 0.89), ("voice", voice / peak * 0.89), ("mix", mix)]:
    sf.write(f"{outdir}/{name}.wav", loopfix(x).astype(np.float32), SR, subtype="PCM_24")
print(f"audio done {DUR}s | music under speech: {rel:.1f} dB (speaking), music in gaps vs speech level: {rel_gap:.1f} dB")
