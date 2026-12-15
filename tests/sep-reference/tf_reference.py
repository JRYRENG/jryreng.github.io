# Runs the released Spleeter 4stems TensorFlow graph (model.meta + checkpoint) on a synthetic 12.5 s
# stereo signal and writes the input and the graph's outputs as raw float32 files, for compare.ts.
# Usage: python tf_reference.py <dir with model.meta/model.index/model.data-*> <out dir>
# Needs TensorFlow 2.x (run with tf.compat.v1). Not part of npm test: the model is not in this repo.
import sys, numpy as np, tensorflow as tf
tf.compat.v1.disable_eager_execution()
model, out = sys.argv[1], sys.argv[2]
sr = 44100; n = int(sr * 12.5); t = np.arange(n) / sr; rng = np.random.default_rng(7)
bass = 0.35 * np.sin(2 * np.pi * 55 * t * (1 + 0.5 * (np.floor(t * 2) % 2)))
drum = np.zeros(n)
for k in range(int(12.5 * 4)):
    s = int(k * sr / 4); L = min(6000, n - s); drum[s:s + L] += 0.5 * rng.standard_normal(L) * np.exp(-np.arange(L) / 900)
ph = np.cumsum(2 * np.pi * 220 * (1 + 0.01 * np.sin(2 * np.pi * 5 * t)) / sr)
voc = sum(0.12 / h * np.sin(h * ph) for h in range(1, 12)) * (0.5 + 0.5 * np.sin(2 * np.pi * 0.3 * t))
pad = sum(0.08 * np.sin(2 * np.pi * f * t) for f in (293.66, 349.23, 440, 523.25))
w = (np.stack([bass + drum + voc + pad, bass + 0.8 * drum + 0.7 * voc + pad * 1.1], 1) * 0.6).astype(np.float32)
w.tofile(f"{out}/wave.f32")
g = tf.Graph()
with g.as_default():
    saver = tf.compat.v1.train.import_meta_graph(f"{model}/model.meta", clear_devices=True)
    with tf.compat.v1.Session(graph=g) as ss:
        saver.restore(ss, f"{model}/model")
        names = ["vocals", "drums", "bass", "other"]
        res = ss.run(["strided_slice_3:0"] + [f"{s}_spectrogram/mul:0" for s in names] + ["strided_slice_13:0", "strided_slice_23:0", "strided_slice_33:0", "strided_slice_43:0"], {"waveform:0": w})
res[0][0].astype(np.float32).tofile(f"{out}/mag0.f32")
for i, s in enumerate(names):
    res[1 + i][0].astype(np.float32).tofile(f"{out}/{s}0.f32")
    res[5 + i].astype(np.float32).tofile(f"{out}/{s}_wave.f32")
print("wrote", out)
