"""Caption SRT from episode.json + timing.json, using the same cue rules as the on-screen captions
(a cue starts 0.18 s before its first word and is held until the next).
Usage: python tools/srt.py episodes/<ep>"""
import json, sys
d = sys.argv[1]; ep = json.load(open(f"{d}/episode.json")); tm = json.load(open(f"{d}/timing.json"))
DUR = round((tm["duration"] + 0.45) * 30) / 30
L = [{**l, **next(x for x in tm["lines"] if x["id"] == l["id"])} for l in ep["lines"]]
cues = []
for li, l in enumerate(L):
    wi, starts = 0, []
    for c in l["caption"]: starts.append(l["words"][wi] - 0.18); wi += len(c.split())
    for k, c in enumerate(l["caption"]):
        nx = L[li + 1] if li + 1 < len(L) else None
        end = starts[k + 1] if k + 1 < len(starts) else min(l["end"] + 0.5, nx["words"][0] - 0.18 if nx else DUR - 0.3)
        cues.append((max(0, starts[k]), end, c))
f = lambda t: "%02d:%02d:%02d,%03d" % (t // 3600, t % 3600 // 60, int(t % 60), round((t % 1) * 1000) % 1000)
open(f"{d}/captions.srt", "w").write("\n".join(f"{i+1}\n{f(a)} --> {f(b)}\n{c}\n" for i, (a, b, c) in enumerate(cues)))
print(len(cues), "cues; shortest", round(min(b - a for a, b, c in cues), 2), "s")
