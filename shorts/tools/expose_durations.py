"""Expose Kokoro's per-phoneme duration prediction as a model output named "duration", which
kokoro-onnx turns into phoneme timings (used for word-synced captions). One-off:
python tools/expose_durations.py ~/models/kokoro-v1.0.onnx ~/models/kokoro-v1.0.timed.onnx"""
import sys, onnx
m = onnx.load(sys.argv[1])
m.graph.node.append(onnx.helper.make_node("Identity", ["/encoder/Clip_output_0"], ["duration"], name="expose_duration"))
m.graph.output.append(onnx.helper.make_tensor_value_info("duration", onnx.TensorProto.FLOAT, None))
onnx.save(m, sys.argv[2])
