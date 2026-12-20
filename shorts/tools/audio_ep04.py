"""Ep04 (cramming): original procedural lo-fi beat + sound design, synced to the narration
timings, mixed so narration always leads (music ducked to ~12-18 dB under speech, smooth automation;
no effects placed on important words). Everything is synthesised locally.
Usage: python tools/audio_ep03.py episodes/ep04-cramming out/ep04/voice/voice_master.wav out/ep04/audio"""
import json, sys, os, re
import numpy as np, soundfile as sf
from scipy.signal import butter, sosfilt, fftconvolve

SR = 48000
epdir, voice_path, outdir = sys.argv[1], sys.argv[2], sys.argv[3]
os.makedirs(outdir, exist_ok=True)
ep = json.load(open(f"{epdir}/episode.json")); tm = json.load(open(f"{epdir}/timing.json"))
OUTRO, LOOP = 0.45, 0.8   # match src/episodes/ep04/context.ts
DUR = round((tm["duration"] + OUTRO) * 30) / 30
N = int(DUR * SR); t_all = np.arange(N) / SR
L = {l["id"]: {**l, **next(x for x in tm["lines"] if x["id"] == l["id"])} for l in ep["lines"]}
norm_w = lambda x: re.sub(r"[^a-z0-9'-]", "", x.lower())
def wordOf(i, w, nth=0):
    ws = [norm_w(x) for x in L[i]["text"].split()]; idx = [k for k, x in enumerate(ws) if x == w][nth]
    return L[i]["words"][idx]
T = dict(dorm=L["cram"]["start"] - 0.3, curve=L["curve"]["start"] - 0.3, split=L["study"]["start"] - 0.3, week=L["plan"]["start"] - 0.3, send=L["send"]["start"] - 0.3)
W = lambda i, w: wordOf(i, w)
THIS = W("then", "this"); CRUMBLE = THIS + 0.05; BONK = THIS + 0.41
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

# ---------------- music: playful lo-fi beat, 90 BPM, F major (Fmaj7 Em7 Dm7 Cmaj7), with a comedic dropout
music = buf(); BPM = 90; BEAT = 60 / BPM; BAR = 4 * BEAT
CH = [[41, 57, 60, 64, 69], [40, 55, 59, 62, 67], [38, 53, 57, 60, 65], [36, 52, 55, 59, 64]]
def keys(f, d):   # soft electric-piano: FM sine with a quick decay
    tt = np.arange(int(d * SR)) / SR
    return np.sin(2 * np.pi * f * tt + 1.2 * np.exp(-tt * 5) * np.sin(2 * np.pi * f * tt)) * np.exp(-tt * 1.6)
def kick(g=0.5):
    n = int(0.35 * SR); tt = np.arange(n) / SR
    return np.sin(2 * np.pi * (48 * tt + 90 * (1 - np.exp(-tt * 30)) / 30)) * np.exp(-tt * 9) * g
def snare(g=0.18):
    n = int(0.22 * SR); tt = np.arange(n) / SR
    return (bp(noise(0.22), 1200, 6000) * np.exp(-tt * 18) + np.sin(2 * np.pi * 190 * tt) * np.exp(-tt * 25) * 0.5) * g
def hat(g=0.05):
    n = int(0.05 * SR); tt = np.arange(n) / SR; return hp(noise(0.05), 7000) * np.exp(-tt * 90) * g
drop0, drop1 = CRUMBLE - 0.05, T["curve"] + 0.25          # the beat stops dead when the tower falls
def live(at): return not (drop0 <= at < drop1)
nb = int(np.ceil(DUR / BAR)) + 1
for b in range(nb):
    at = b * BAR; ch = CH[b % 4]
    for k, m in enumerate(ch[1:]):
        if live(at): place(music, lp(keys(mtof(m), BAR + 0.5), 2600) * 0.05, at + k * 0.012, pan=-0.3 + 0.2 * k)
    if live(at): place(music, np.sin(2 * np.pi * mtof(ch[0]) * np.arange(int(BAR * 0.9 * SR)) / SR) * env(int(BAR * 0.9 * SR), 0.02, 0.4) * 0.12, at)
    for s in range(8):
        tb = at + s * BEAT / 2 + (0.03 if s % 2 else 0)        # swung eighths
        if not live(tb) or tb < 0.25: continue
        if s in (0, 5): place(music, kick(0.42), tb)
        if s in (2, 6): place(music, snare(0.16), tb, 0.05)
        place(music, hat(0.045 if s % 2 else 0.03), tb, 0.35)
    # little melodic tag every other bar
    if b % 2 == 1:
        for k, m in enumerate([72, 74, 76, 79]):
            tb = at + 2 * BEAT + k * BEAT / 2
            if live(tb): place(music, keys(mtof(m), 0.5) * env(int(0.5 * SR), 0.005, 0.2) * 0.025, tb, 0.3)
# the beat starts a bar into the hook (just the keys first)
dyn = np.interp(t_all, [0, 0.4, 2.2, 3.0, DUR - 1.0, DUR], [0.55, 0.7, 0.75, 1.0, 1.0, 0.85])
music *= dyn[:, None]
# tape-stop on the crumble
n = int(0.5 * SR); seg = music[int(drop0 * SR) - n:int(drop0 * SR)].copy()
idx = np.cumsum(np.linspace(1.0, 0.1, n)); idx = np.clip(idx.astype(int), 0, n - 1)
music[int(drop0 * SR) - n:int(drop0 * SR)] = seg[idx] * np.linspace(1, 0, n)[:, None]
music = reverb(music, 1.6, 0.18)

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
def ding(at, g=0.05, f=1320):   # phone notification: two bright tones
    for k, ff in enumerate([f, f * 1.5]): blip(at + k * 0.09, ff, g, 0.35)
def buzz(at, d=0.3, g=0.05):
    tt = np.arange(int(d * SR)) / SR; place(sfx, lp(np.sign(np.sin(2 * np.pi * 150 * tt)), 600) * (np.sin(2 * np.pi * 22 * tt) > -0.2) * env(len(tt), 0.01, 0.05) * g, at)
def popfx(at, g=0.05, f=600):
    tt = np.arange(int(0.09 * SR)) / SR; place(sfx, np.sin(2 * np.pi * (f * tt + 900 * tt * tt)) * np.exp(-tt * 40) * g, at)
def boing(at, g=0.12):
    tt = np.arange(int(0.6 * SR)) / SR; f = 220 + 120 * np.sin(2 * np.pi * 9 * tt) * np.exp(-tt * 4)
    place(sfx, np.sin(2 * np.pi * np.cumsum(f) / SR) * np.exp(-tt * 5) * g, at)
def clack(at, g=0.04, pan=0.0):  # block landing
    tt = np.arange(int(0.06 * SR)) / SR; place(sfx, bp(noise(0.06), 700, 3000) * np.exp(-tt * 70) * g + np.sin(2 * np.pi * 420 * tt) * np.exp(-tt * 60) * g * 0.6, at, pan)
def chime(at, notes, g=0.03, step=0.08):
    for k, m in enumerate(notes): blip(at + k * step, mtof(m), g, 0.5)
def wrong(at, g=0.06):
    tt = np.arange(int(0.45 * SR)) / SR; place(sfx, lp(np.sign(np.sin(2 * np.pi * 110 * tt)) + np.sign(np.sin(2 * np.pi * 116 * tt)), 900) * env(len(tt), 0.01, 0.1) * g * 0.5, at)
def gap_after(t, maxshift=0.5):
    ws = sorted(w for l in L.values() for w in l["words"])
    for w in ws:
        if abs(w - t) < 0.06: return w + 0.12 if w + 0.12 - t < maxshift else t
    return t

# chat: message lands with a buzz + ding, thumbs pop in
sun = W("sunday", "we'll"); buzz(sun - 0.15, 0.25, 0.04); ding(sun - 0.12, 0.035)
for i in range(3): popfx(sun + 0.75 + i * 0.22 + 0.1, 0.05, 700 + 120 * i)
whoosh(0.6, 600, 2400, 0.05, at=T["dorm"] - 0.35)
# cram: block clicks as the tower builds
c0, g1 = W("cram", "sunday") + 0.1, W("cram", "genius") + 0.6
for k in range(28):
    at = c0 + (1 - (1 - k / 27) ** 1.6) * (g1 - c0) + 0.35
    tick(at, 0.03, 0.35, (1500, 5000))
chime(W("cram", "genius") + 0.05, [76, 79, 84], 0.02, 0.06)
# the crumble: rumble + cascading clacks + BONK + dizzy twinkles
# the user's Jenga-collapse recording (onset 0.55 s into the file) lands as the blocks hit the desk
from scipy.signal import resample_poly
jx, jsr = sf.read(f"{epdir}/jenga_collapse_sfx.wav"); jx = jx if jx.ndim > 1 else np.stack([jx, jx], 1)
jx = np.stack([resample_poly(jx[:, c], SR, jsr) for c in range(2)], 1); jx /= np.abs(jx).max()
JON = 0.55
def jenga(at, g):
    i = int(at * SR); x = jx[: max(0, N - i)]
    sfx[i:i + len(x)] += x * g
jenga(CRUMBLE + 0.3 - JON, 2.0)
boing(BONK, 0.09)
for i in range(6): blip(BONK + 0.45 + i * 0.13, [1568, 1760, 1976][i % 3], 0.012, 0.15, -0.5 + 0.2 * i)
# curve: day passes, red blocks fall off, paper pop-up, stuck update buzzer
whoosh(1.2, 400, 1400, 0.04, at=W("curve", "later") - 0.2)
wk = W("curve", "work")
for k in range(8): clack(wk - 0.1 + k * 0.06 + 0.4, 0.035, -0.3)
kn = W("known", "known"); whoosh(0.35, 1500, 3500, 0.05, at=kn - 0.15)   # paper flap
upd = W("known", "updated"); wrong(gap_after(upd + 0.55), 0.05)
whoosh(0.6, 2400, 600, 0.05, rise=False, at=T["split"] - 0.35)
# split: build ticks both sides, left collapse, spaced side steady
sp = W("study", "spreading")
for k in range(16): tick(sp - 0.2 + k * 0.08 + 0.35, 0.025, -0.4, (1500, 5000))
for d in range(4):
    for k in range(4): tick(sp + d * 0.9 + k * 0.12 + 0.35, 0.025, 0.4, (2000, 6000))
bt = W("study", "beat")
jenga(bt + 0.4 - JON, 0.9)
chime(gap_after(W("study", "nine") + 0.4), [72, 76, 79], 0.02)
chime(gap_after(W("swore", "confidently") + 0.05), [79, 84], 0.018, 0.1)
wrong(gap_after(W("swore", "incorrectly") + 0.7), 0.05)
# weekend: turntable whooshes, snores, card flicks, the success chime on "sticks"
whoosh(0.5, 500, 1800, 0.05, at=T["week"] - 0.3)
for nm in [("sat", "saturday"), ("sat", "sunday")]: whoosh(0.6, 700, 2200, 0.05, at=W(*nm) - 0.55)
sl = W("plan", "actually")
for i in range(2):
    tt = np.arange(int(0.8 * SR)) / SR; place(sfx, lp(noise(0.8), 500) * np.sin(np.pi * tt / 0.8) ** 2 * 0.03, sl + 0.4 + i * 1.0)
for t0, t1 in [(W("sat", "quiz"), W("sat", "sunday") - 0.5), (W("sat", "again"), W("stick", "sticks"))]:
    k = 0
    while t0 + k * 0.6 < t1: tick(t0 + k * 0.6 + 0.05, 0.03, (k % 3 - 1) * 0.4, (2500, 8000)); k += 1
chime(W("stick", "sticks") + 0.1, [72, 76, 79, 84], 0.028, 0.07)
# send: paper-plane swoosh + notification, loop back
s0 = W("send", "send"); whoosh(1.2, 900, 3600, 0.06, at=s0 + 0.3); buzz(s0 + 1.5, 0.25, 0.04); ding(s0 + 1.55, 0.03)
whoosh(0.9, 700, 2400, 0.05, at=DUR - 0.9)
sfx = reverb(sfx, 1.2, 0.15)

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
g_m = rms(voice, mask) / rms(mus_d, mask) * 10 ** (-14 / 20)
mus_d *= g_m; sfx_d *= g_m * 1.1
mix = voice + mus_d + sfx_d
rel = 20 * np.log10(rms(voice, mask) / rms(mus_d, mask)); rel_gap = 20 * np.log10(rms(voice, mask) / rms(mus_d, speaking < 0.1))
peak = np.abs(mix).max(); mix *= 0.89 / peak
def loopfix(x, fade=0.04):
    n = int(fade * SR); w = np.linspace(0, 1, n)[:, None]; x = x.copy(); x[:n] *= w; x[-n:] *= w[::-1]; return x
for name, x in [("music", mus_d / peak * 0.89), ("sfx", sfx_d / peak * 0.89), ("voice", voice / peak * 0.89), ("mix", mix)]:
    sf.write(f"{outdir}/{name}.wav", loopfix(x).astype(np.float32), SR, subtype="PCM_24")
print(f"audio done {DUR}s | music under speech: {rel:.1f} dB (speaking), music in gaps vs speech level: {rel_gap:.1f} dB")
