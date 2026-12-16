"""Automatic context detection: decide which genre rules apply to a text.

Each mode collects weighted evidence from signals in the lexicon (citations for
academic text, "shall" and defined terms for legal text, code fences for technical
text, a greeting and sign-off for email, and so on). Evidence is normalized by
length so a long document doesn't win on volume alone. If no mode is clearly
ahead, the text is treated as general prose.

The same signals drive the web app, so both pick the same mode.
"""
from __future__ import annotations

import math
import re
from functools import lru_cache
from typing import Any, Dict, List, Optional, Tuple

from . import text as T
from .detect import _py_regex, load_lexicon

MODES = ["general", "academic", "grant", "technical", "social", "business", "email", "legal", "medical",
         "creative", "resume", "ux", "informal"]

ALIASES = {
    "auto": "auto", "professional": "business", "work": "business", "corporate": "business", "memo": "business",
    "paper": "academic", "thesis": "academic", "research": "academic", "scientific": "academic", "essay": "general",
    "proposal": "grant", "docs": "technical", "documentation": "technical", "readme": "technical", "code": "technical",
    "instagram": "social", "linkedin": "social", "twitter": "social", "x": "social", "tiktok": "social", "post": "social",
    "mail": "email", "message": "email", "slack": "email", "contract": "legal", "policy": "legal",
    "health": "medical", "clinical": "medical", "fiction": "creative", "story": "creative", "novel": "creative",
    "cv": "resume", "cover-letter": "resume", "ui": "ux", "microcopy": "ux", "casual": "informal", "chat": "informal",
    "blog": "general", "article": "general",
}
LABELS = {
    "general": "general prose", "academic": "academic", "grant": "grant proposal", "technical": "technical",
    "social": "social media", "business": "professional", "email": "email", "legal": "legal", "medical": "medical",
    "creative": "creative", "resume": "resume", "ux": "interface text", "informal": "informal",
}
THRESHOLD = 3.0


def normalize_mode(mode: Optional[str]) -> str:
    """Map a user-facing name to a mode. Unknown names fall back to auto."""
    if not mode:
        return "auto"
    m = mode.strip().lower().lstrip("-")
    if m in MODES or m == "auto":
        return m
    return ALIASES.get(m, "auto")


@lru_cache(maxsize=2)
def _signals() -> List[Tuple[str, float, int, "re.Pattern[str]"]]:
    out = []
    for c in load_lexicon()["contexts"]:
        flags = 0
        if "i" in c["flags"]:
            flags |= re.I
        if "m" in c["flags"]:
            flags |= re.M
        out.append((c["mode"], float(c["weight"]), int(c["cap"]), re.compile(_py_regex(c["regex"]), flags)))
    return out


_EMOJI = re.compile("[\U0001F300-\U0001FAFF☀-➿]")


def detect_mode(text: str, lang: Optional[str] = None) -> Dict[str, Any]:
    """Return {"mode", "label", "confidence", "scores", "reasons"} for a text."""
    sample = text[:20000]
    words = max(T.word_count(T.blank_noise(sample, tables=False, quotes=False), lang or "en"), 1)
    scores: Dict[str, float] = {m: 0.0 for m in MODES}
    reasons: Dict[str, List[str]] = {m: [] for m in MODES}
    for mode, weight, cap, rx in _signals():
        n = sum(1 for _ in rx.finditer(sample))
        if n:
            scores[mode] += weight * min(n, cap)
            m = rx.search(sample)
            if m and len(reasons[mode]) < 3:
                reasons[mode].append(m.group(0).strip()[:40])
    emoji = len(_EMOJI.findall(sample))
    if emoji >= 3:
        scores["social"] += min(emoji, 8) * 0.5
        reasons["social"].append(f"{emoji} emoji")
    lines = [ln for ln in sample.splitlines() if ln.strip()]
    starts = [ln.strip()[0] for ln in lines if ln.strip()[0].isalpha()]
    if len(starts) >= 2 and sum(1 for c in starts if c.islower()) / len(starts) > 0.6 and (lang or "en") in ("en", "es", "fr", "de", "pt", "it", "tr"):
        scores["informal"] += 3.0
        reasons["informal"].append("lowercase sentences")
    # Normalize: evidence per sqrt(100 words), so long texts need proportionally more signal.
    scale = math.sqrt(max(words, 40) / 100)
    norm = {m: s / scale for m, s in scores.items()}
    # Grant proposals contain academic language; a clear grant signal wins.
    if norm["grant"] >= THRESHOLD:
        norm["academic"] *= 0.5
    ranked = sorted(((v, m) for m, v in norm.items() if m != "general"), reverse=True)
    best_v, best = ranked[0]
    second_v = ranked[1][0] if len(ranked) > 1 else 0.0
    if best_v < THRESHOLD:
        mode, conf = "general", 0.5 if best_v < 1.5 else 0.4
    else:
        mode = best
        conf = min(0.99, 0.5 + 0.5 * (best_v - second_v) / best_v + min(best_v, 12) / 60)
    return {"mode": mode, "label": LABELS[mode], "confidence": round(conf, 2),
            "scores": {m: round(v, 2) for m, v in sorted(norm.items(), key=lambda x: -x[1]) if v > 0},
            "reasons": reasons.get(mode, [])}


def resolve_mode(mode: Optional[str], text: str, lang: Optional[str] = None) -> Tuple[str, Optional[Dict[str, Any]]]:
    """Turn 'auto' (or an alias) into a concrete mode. Returns (mode, detection or None)."""
    m = normalize_mode(mode)
    if m != "auto":
        return m, None
    d = detect_mode(text, lang)
    return d["mode"], d
