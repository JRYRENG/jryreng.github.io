"""Find hard cuts in a narration take: speech falling to digital silence within ~60 ms (an inserted
pause clipping a word's tail, which is heard as a stutter). Usage: python tools/cutscan.py voice.wav"""
import sys, numpy as np, soundfile as sf
y, sr = sf.read(sys.argv[1]); hop = int(0.01 * sr); pk = np.abs(y).max()
db = np.array([20 * np.log10(np.sqrt(np.mean(y[i*hop:(i+1)*hop]**2)) / pk + 1e-9) for i in range(len(y) // hop)])
hits = [round(i * 0.01, 2) for i in range(8, len(db)) if db[i] < -100 and db[i-1] >= -100 and db[i-8:i-2].max() > -50]
print(sys.argv[1], "hard cuts at:", hits)
