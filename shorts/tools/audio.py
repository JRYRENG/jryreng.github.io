"""Original procedural score + sound design for ep01, synced to the voice timings, then the two
mixes: 'voice' (narration + ducked music + SFX) and 'captions' (music + SFX, no voice).
Everything is synthesised locally with numpy (no samples, no API).
Usage: python tools/audio.py episodes/ep01-cochlea out/ep01-cochlea/voice.wav out/ep01-cochlea/audio"""
import json, sys, os, re
import numpy as np, soundfile as sf
from scipy.signal import butter, sosfilt, fftconvolve

SR = 48000
epdir, voice_path, outdir = sys.argv[1], sys.argv[2], sys.argv[3]
os.makedirs(outdir, exist_ok=True)
ep = json.load(open(f"{epdir}/episode.json")); tm = json.load(open(f"{epdir}/timing.json"))
OUTRO = 0.5  # held after the last line into the loop (matches context.ts)
DUR = round((tm["duration"] + OUTRO) * 30) / 30
N = int(DUR * SR)
L = {l["id"]: {**l, **next(x for x in tm["lines"] if x["id"] == l["id"])} for l in ep["lines"]}
def wordT(i, k):
    l = L[i]; w = l["text"].split(); c = sum(len(x) + 1 for x in w[:k]); return l["start"] + (l["end"] - l["start"]) * c / len(l["text"])
def wordOf(i, w):
    ws = [re.sub(r"[^a-z']", "", x.lower()) for x in L[i]["text"].split()]; return wordT(i, ws.index(w))
tMap = L["map"]["start"] - 0.3
tCanal, tMid = L["bones"]["start"] - 0.25, wordOf("bones", "bones") - 0.25
tUnroll, tMem = L["unroll"]["start"] - 0.2, L["treble"]["start"] - 0.15
tHair, tReveal = L["hair"]["start"] - 0.15, L["reveal"]["start"] - 0.2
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

# ------------------------------------------------------------------ music (D major, 80 bpm)
music = buf()
BAR = 3.0
CHORDS = [[50, 57, 61, 64, 66], [47, 54, 59, 62, 66], [43, 50, 55, 59, 62], [45, 52, 57, 61, 64]]  # Dmaj9  Bm11  Gmaj7  A6
nbars = int(np.ceil(DUR / BAR)) + 1
for b in range(nbars):
    ch = CHORDS[b % 4]; at = b * BAR
    pad = sum(tone(mtof(m), BAR + 1.2, "warm", 0.0015) for m in ch[1:]) * env_adsr(int((BAR + 1.2) * SR), 0.9, 0.5, 0.8, 1.1)
    place(music, lp(pad, 1800) * 0.05, at - 0.3, pan=-0.2 if b % 2 else 0.2)
    bass = tone(mtof(ch[0] - 12), BAR, "sine") * env_adsr(int(BAR * SR), 0.05, 0.6, 0.6, 0.6)
    place(music, bass * 0.11, at)
    # music-box arpeggio, soft, 8ths
    for k in range(8):
        m = ch[[1, 2, 3, 4, 3, 2, 4, 1][k]] + 12
        n = tone(mtof(m), 1.2, "bell") * np.exp(-np.arange(int(1.2 * SR)) / SR * 4.5)
        place(music, n * 0.028 * (0.85 + 0.3 * rng.random()), at + k * BAR / 8, pan=np.sin(k) * 0.5)
# dynamics: thin during narration-dense middle, swell at the reveal, resolve on the last frame
dyn = np.interp(t_all, [0, 3, tMap + 1, tCanal, tMem, tHair, tReveal, DUR - 1.2, DUR], [0.9, 0.8, 0.85, 0.8, 0.7, 0.65, 0.9, 1.0, 0.9])
music *= dyn[:, None]
# final resolve chord lands on the last frame (and rings into the loop)
res = sum(tone(mtof(m), 2.0, "warm") for m in [50, 57, 62, 66, 69]) * env_adsr(int(2.0 * SR), 0.02, 0.4, 0.5, 1.5)
place(music, lp(res, 3000) * 0.05, DUR - 1.0)
music = reverb(music, 3.2, 0.35)

# ------------------------------------------------------------------ sound design
sfx = buf()
def whoosh(dur, lo, hi, rise=True):
    x = noise(dur); n = len(x); out = np.zeros(n); seg = 1200
    for i in range(0, n, seg):
        u = i / n; f = lo + (hi - lo) * (u if rise else 1 - u)
        out[i:i + seg] = bp(x[i:i + seg], f * 0.7, f * 1.3, 1)
    return out * np.sin(np.linspace(0, np.pi, n)) ** 2
# hook: the wave unbraids -> five pure tones peel off left to right
place(sfx, whoosh(1.4, 400, 3000) * 0.25, 0.25)
for i, (f, pan) in enumerate(zip([110, 220, 440, 880, 1760], [-0.8, -0.4, 0, 0.4, 0.8])):
    x = tone(f, 2.6, "sine") * env_adsr(int(2.6 * SR), 0.03, 0.4, 0.35, 1.6)
    place(sfx, x * 0.09, 0.5 + i * 0.22, pan)
# canal: wind-tunnel rush + soft thumps as rings reach the drum
place(sfx, whoosh(tMid - tCanal + 0.4, 200, 900) * 0.32, tCanal - 0.2)
for k in range(int((tMid - tCanal) / 0.45)):
    th = tone(70, 0.35, "sine") * np.exp(-np.arange(int(0.35 * SR)) / SR * 14)
    place(sfx, th * 0.18, tCanal + 0.6 + k * 0.45)
place(sfx, tone(52, 1.2) * np.exp(-np.arange(int(1.2 * SR)) / SR * 3.5) * 0.35, wordOf("bones", "shakes") - 0.05)  # eardrum boom
# middle ear: little bone clicks in time with the rocking (2.4 Hz)
for k in range(int((tUnroll - tMid) * 2.4)):
    x = bp(noise(0.05), 800, 2600) * np.exp(-np.arange(int(0.05 * SR)) / SR * 90)
    x += tone(1150, 0.05) * np.exp(-np.arange(int(0.05 * SR)) / SR * 70) * 0.5
    place(sfx, x * 0.2, tMid + 0.1 + k / 2.4, pan=-0.3 + 0.6 * (k % 3) / 2)
cw = wordOf("bones", "cochlea")
for i, f in enumerate([1568, 2093, 2637, 3136]):  # watery glass shimmer when the cochlea lights up
    x = tone(f, 1.6, "bell") * np.exp(-np.arange(int(1.6 * SR)) / SR * 3) * (1 + 0.3 * np.sin(np.arange(int(1.6 * SR)) / SR * 30))
    place(sfx, x * 0.05, cw + i * 0.09, pan=-0.5 + i * 0.33)
# unroll: paper unfurling swish + rising glide
place(sfx, whoosh(tMem - tUnroll + 0.3, 300, 5000) * 0.22, tUnroll)
gl = np.sin(2 * np.pi * np.cumsum(np.linspace(220, 660, int(2.6 * SR))) / SR) * env_adsr(int(2.6 * SR), 0.6, 0.5, 0.6, 1.0)
place(sfx, gl * 0.04, tUnroll + 0.3)
# treble: faint glassy tremolo; bass: deep slow sway
tb = L["treble"]; dur = L["bass"]["start"] - tb["start"] + 0.3
x = sum(tone(f, dur) for f in [2350, 3520]) * (0.6 + 0.4 * np.sin(2 * np.pi * 5.6 * np.arange(int(dur * SR)) / SR)) * env_adsr(int(dur * SR), 0.4, 0.3, 0.8, 0.6)
place(sfx, x * 0.018, tb["start"] - 0.1, pan=0.2)
bb = L["bass"]; dur = L["place"]["start"] - bb["start"] + 0.4
x = tone(55, dur) * (0.6 + 0.4 * np.sin(2 * np.pi * 1.0 * np.arange(int(dur * SR)) / SR)) * env_adsr(int(dur * SR), 0.5, 0.3, 0.9, 0.6)
place(sfx, x * 0.22, bb["start"] - 0.1)
# place: four bell notes ring out as the light columns rise (bass -> treble)
for i, f in enumerate([110, 440, 1760, 3520]):
    x = tone(f if f > 200 else f * 2, 2.2, "bell") * np.exp(-np.arange(int(2.2 * SR)) / SR * 2.2)
    place(sfx, x * 0.07, L["place"]["start"] + 0.1 + i * 0.12, pan=-0.6 + i * 0.4)
# hair: gate ticks, ion fizz, electric spike zaps (1.25 Hz like the picture)
hs, he = tHair, tReveal
for k in range(int((he - hs) * 1.25)):
    at = hs + 0.2 + k / 1.25
    tick = bp(noise(0.02), 3000, 9000) * np.exp(-np.arange(int(0.02 * SR)) / SR * 200)
    for j in range(5): place(sfx, tick * 0.12, at + j * 0.025, pan=-0.6 + j * 0.3)
    fz = hp(noise(0.35), 5000) * np.sin(np.linspace(0, np.pi, int(0.35 * SR))) ** 2
    place(sfx, fz * 0.04, at + 0.05)
    if at > wordOf("hair", "electrical") - 0.6:
        n = int(0.16 * SR); tt = np.arange(n) / SR
        zap = np.sin(2 * np.pi * (1800 * tt - 4000 * tt * tt) + 3 * np.sin(2 * np.pi * 90 * tt)) * np.exp(-tt * 22)
        place(sfx, zap * 0.08, at + 0.25, pan=0.15)
# reveal: pea pop, then a descending sparkle from base (treble) to apex (bass): the song sorted
pea = wordOf("reveal", "pea")
n = int(0.25 * SR); tt = np.arange(n) / SR
place(sfx, np.sin(2 * np.pi * (900 * tt - 1500 * tt * tt)) * np.exp(-tt * 18) * 0.16, pea + 0.05)
srt = wordOf("reveal", "sorted")
for i, m in enumerate([93, 88, 86, 81, 76, 74, 69, 64, 62, 57]):
    x = tone(mtof(m), 1.0, "bell") * np.exp(-np.arange(SR) / SR * 4)
    place(sfx, x * 0.045, srt - 0.1 + i * 0.12, pan=0.7 - i * 0.14)
# the map (full ear, right after the hook): the sound's journey, one cue per part as it lights up and its tag pops in
A = {"pinna": 0.35, **{k: wordOf("map", w) - tMap for k, w in [("canal", "ear"), ("drum", "eardrum"), ("bones", "three"), ("coch", "spiral"), ("nerve", "nerve"), ("brain", "brain")]}}
tAnat = tMap
place(sfx, whoosh(1.6, 200, 3000) * 0.16, tAnat - 0.3)                              # settle onto the map
place(sfx, whoosh(0.7, 400, 1800) * 0.12, tAnat + A["pinna"], pan=-0.6)             # air into the outer ear
n = int(0.4 * SR); tt = np.arange(n) / SR
place(sfx, lp(noise(0.4), 140) * np.exp(-tt * 9) * 0.5 + np.sin(2 * np.pi * 70 * tt) * np.exp(-tt * 10) * 0.2, tAnat + A["drum"], pan=-0.3)
for j in range(3):
    x = bp(noise(0.05), 900, 2800) * np.exp(-np.arange(int(0.05 * SR)) / SR * 90)
    place(sfx, x * 0.22, tAnat + A["bones"] + j * 0.12, pan=-0.2 + j * 0.1)
for i, f in enumerate([2093, 2637, 3136, 4186]):
    x = tone(f, 1.4, "bell") * np.exp(-np.arange(int(1.4 * SR)) / SR * 3.2)
    place(sfx, x * 0.04, tAnat + A["coch"] + i * 0.07, pan=0.1 + i * 0.1)
for k in range(6):
    n = int(0.12 * SR); tt = np.arange(n) / SR
    zap = np.sin(2 * np.pi * (1500 * tt - 3000 * tt * tt)) * np.exp(-tt * 26)
    place(sfx, zap * 0.05, tAnat + A["nerve"] + k * 0.11, pan=0.3 + 0.05 * k)
x = sum(tone(mtof(m), 2.2, "warm") for m in [62, 66, 69, 74]) * env_adsr(int(2.2 * SR), 0.3, 0.5, 0.6, 1.2)
place(sfx, x * 0.05, tAnat + A["brain"], pan=0.4)
for i, tg in enumerate([A["pinna"], A["canal"], A["drum"], A["bones"], A["coch"], A["coch"] + 0.35, A["nerve"], A["brain"]]):                 # paper tag pops
    n = int(0.03 * SR); x = bp(noise(0.03), 2000, 6000) * np.exp(-np.arange(n) / SR * 150)
    place(sfx, x * 0.12, tAnat + tg, pan=-0.6 + i * 0.17)
place(sfx, whoosh(1.0, 300, 2400) * 0.2, tCanal - 0.8)  # dive into the canal
# loop: a soft rush back into the opening shot
place(sfx, whoosh(1.2, 600, 2500) * 0.2, DUR - 1.0)
sfx = reverb(sfx, 1.8, 0.22)

# ------------------------------------------------------------------ voice + mixes
v, vsr = sf.read(voice_path)
if v.ndim > 1: v = v.mean(1)
v = np.pad(v, (0, max(0, N - len(v))))[:N]
voice = np.stack([v, v], 1) * 0.95
# duck music under the voice (sidechain from a smoothed voice envelope)
envv = lp(np.abs(v), 6, 1); envv /= envv.max() + 1e-9
duck = 1 - 0.55 * np.clip(envv * 3, 0, 1)
def norm(x, peak=0.89): return x * (peak / (np.abs(x).max() + 1e-9))
def loopfix(x, fade=0.06):
    # tiny fades so the loop point never clicks
    n = int(fade * SR); w = np.linspace(0, 1, n)[:, None]; x = x.copy(); x[:n] *= w; x[-n:] *= w[::-1]; return x
mix_voice = voice + music * 1.0 * duck[:, None] + sfx * 0.95
mix_caps = music * 0.95 + sfx * 0.8
for name, x in [("music", music), ("sfx", sfx), ("mix_voice", mix_voice), ("mix_captions", mix_caps)]:
    sf.write(f"{outdir}/{name}.wav", loopfix(norm(x)).astype(np.float32), SR)
print("audio done", DUR, "s")
