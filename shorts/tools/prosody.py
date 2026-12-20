"""Rough prosody check: pitch range (semitones) per narration line, via autocorrelation F0.
Low spread = flat, read-out delivery. Usage: python tools/prosody.py voice.wav timing.json"""
import sys, json, numpy as np, soundfile as sf
y, sr = sf.read(sys.argv[1], dtype="float32"); T = json.load(open(sys.argv[2]))
def f0(seg):
    fr, hop = int(0.04*sr), int(0.01*sr); out = []
    for i in range(0, len(seg)-fr, hop):
        x = seg[i:i+fr] * np.hanning(fr); x -= x.mean()
        if np.sqrt(np.mean(x**2)) < 0.02: continue
        ac = np.correlate(x, x, "full")[fr-1:]; lo, hi = int(sr/320), int(sr/65)
        k = lo + np.argmax(ac[lo:hi])
        if ac[k] / (ac[0]+1e-9) > 0.5: out.append(sr / k)
    return np.array(out)
allst = []
for l in T["lines"]:
    p = f0(y[int(l["start"]*sr):int(l["end"]*sr)]); st = 12*np.log2(p/np.median(p))
    allst.append(np.percentile(st,90)-np.percentile(st,10))
    print(f'{l["id"]:10s} median {np.median(p):5.0f} Hz  10-90% range {allst[-1]:4.1f} st')
print(f"mean range {np.mean(allst):.2f} st")
