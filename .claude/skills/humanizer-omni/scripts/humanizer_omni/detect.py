"""Local AI-tell detector.

Scores text 0 to 100 (lower is cleaner) from five transparent signals, lists every
pattern hit with its catalog number and line, flags overshoot, and ranks what to
fix first. It runs offline and is a writing aid, not an authorship test: human
writers use every one of these patterns sometimes, and no score proves anything
about who wrote a text.
"""
from __future__ import annotations

import json
import re
import statistics
import unicodedata
from functools import lru_cache
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple

from . import text as T

DATA = Path(__file__).resolve().parent / "data" / "lexicon.json"

NAMES = {
    1: "Chatbot residue and sycophancy", 2: "Knowledge-limit disclaimers", 3: "Writing about the document",
    4: "Not X but Y", 5: "One-line closers and stated morals", 6: "Sayings that sound deep",
    7: "Staged run-ups and setup questions", 8: "Arguing with no one", 9: "Formulaic openers and closers",
    10: "Stock AI vocabulary", 11: "Inflated significance", 12: "Sales language", 13: "Borrowed authority",
    14: "Shallow -ing tails", 15: "Vague association", 16: "Avoiding is and has", 17: "Filler and empty emphasis",
    18: "Claims stronger than evidence", 19: "Forced triads", 20: "Dashes everywhere", 21: "Connective stacking",
    22: "Repeated sentence openings", 23: "Metronome rhythm", 24: "Overlong clause-stacked sentences",
    25: "Synonym cycling", 26: "False ranges", 27: "Stacked qualifiers", 28: "Hyphenated pairs", 29: "Hidden actors",
    30: "Adjective pileups", 31: "Over-tidy argument", 32: "Missing real-world anchors", 33: "Metaphor saturation",
    34: "Unrelieved earnestness", 35: "Stock body language", 36: "Writing for the wrong reader",
    37: "Bold as decoration", 38: "Decorative headings", 39: "Emoji bullets, hashtag walls, bait", 40: "Typographic fingerprint",
}
STRENGTH_W = {"strong": 1.0, "medium": 0.5, "weak": 0.2}
FORMAL = {"academic", "grant", "legal", "medical", "technical"}
CASUAL = {"general", "social", "email", "informal", "creative", "resume", "business", "ux"}
MODES = sorted(FORMAL | CASUAL)

# Patterns a mode treats as normal: (mode -> ids to ignore).
MODE_IGNORES = {
    "academic": {27, 29}, "grant": {27, 29, 37}, "legal": {27, 29, 23, 24}, "medical": {27, 29},
    "technical": {23, 37}, "creative": {22}, "informal": {5, 19, 20, 23, 27, 28, 30, 40},
    "social": {23, 22}, "ux": {23},
}
VERDICTS = [(15, "Clean"), (35, "Light"), (55, "Mixed"), (75, "Heavy"), (101, "Saturated")]


@lru_cache(maxsize=4)
def load_lexicon(path: Optional[str] = None) -> Dict[str, Any]:
    with open(path or DATA, encoding="utf-8") as fh:
        return json.load(fh)


def _py_regex(rx: str) -> str:
    rx = re.sub(r"\\u\{([0-9A-Fa-f]+)\}", lambda m: chr(int(m.group(1), 16)), rx)
    return rx.replace(r"[\p{L}\p{N}_]", r"[\w]")


@lru_cache(maxsize=4)
def _compiled(path: Optional[str] = None) -> List[Tuple[Dict[str, Any], "re.Pattern[str]"]]:
    out = []
    for p in load_lexicon(path)["patterns"]:
        flags = 0
        if "i" in p["flags"]:
            flags |= re.I
        if "m" in p["flags"]:
            flags |= re.M
        out.append((p, re.compile(_py_regex(p["regex"]), flags)))
    return out


@lru_cache(maxsize=4)
def _word_res(path: Optional[str] = None) -> Dict[str, Any]:
    en = load_lexicon(path)["english"]

    def alt(words: List[str]) -> "re.Pattern[str]":
        body = "|".join(re.escape(w) for w in sorted(words, key=len, reverse=True))
        return re.compile(r"(?<![\w-])(" + body + r")(?![\w-])", re.I)

    return {
        "tier1": alt(en["tier1"]), "tier2": alt(en["tier2"]), "tier3": alt(en["tier3"]),
        "phrases": [(p, re.compile(r"(?<![\w])" + re.escape(p["find"]).replace("'", "['\u2019]").replace(r"\ ", r"\s+") + r"(?![\w])", re.I)) for p in en["phrases"]],
        "connectives": [c.lower() for c in en["connectives"]],
    }


def _hit(pid: int, strength: str, start: int, end: int, src: str, fix: str, source: str, ref: Optional[str] = None) -> Dict[str, Any]:
    ref = ref if ref is not None else src
    while start < end and ref[start] in " \t\n\r.,;:!?":
        start += 1
    while end > start and ref[end - 1] in " \t\n\r":
        end -= 1
    return {"id": pid, "name": NAMES.get(pid, ""), "strength": strength, "start": start, "end": end,
            "line": T.line_of(src, start), "match": src[start:end].strip().lstrip(".!?;: ")[:120], "fix": fix, "source": source}


def _clamp(x: float, lo: float = 0.0, hi: float = 1.0) -> float:
    return max(lo, min(hi, x))


_EMOJI = re.compile("[\U0001F300-\U0001FAFF\u2600-\u27BF\u2B50\u2705\u2728]")
_CONTRACTION = re.compile(r"\b\w+['\u2019](s|t|re|ve|ll|d|m)\b", re.I)
_PRONOUN = re.compile(r"\b(i|me|my|mine|we|us|our|ours|you|your|yours)\b", re.I)
_NUMBER = re.compile(r"\d[\d,.]*%?|[\u06f0-\u06f9\u0660-\u0669]+")
_PROPER = re.compile(r"(?<=[a-z,;:]\s)([A-Z][a-z]+(?:\s[A-Z][a-z]+)*)")
_QUESTION = re.compile(r"[?\uff1f\u061f]")
_SLANG = re.compile(r"\b(gonna|wanna|gotta|kinda|sorta|tbh|ngl|lol|lmao|imo|y'all|dude|bro)\b", re.I)
_QUOTED = re.compile("\"[^\"\n]{1,300}\"|\u201c[^\u201d\n]{1,300}\u201d|\u00ab[^\u00bb\n]{1,300}\u00bb|\u300c[^\u300d\n]{1,300}\u300d")
_TITLE_SMALL = {"a", "an", "the", "and", "or", "but", "of", "in", "on", "at", "to", "for", "by", "with", "vs", "via", "from", "as", "is"}


def analyze(text: str, mode: str = "general", lang: Optional[str] = None, lexicon: Optional[str] = None) -> Dict[str, Any]:
    """Score a text. Returns a JSON-serializable report. mode may be 'auto' or an alias."""
    from .context import resolve_mode
    lang = lang or T.detect_lang(text)
    mode, detected = resolve_mode(mode, text, lang)
    mode = mode if mode in MODES else "general"
    lex = load_lexicon(lexicon)
    is_en = lang == "en"
    clean = T.blank_noise(text)

    def hit(pid: int, strength: str, s: int, e: int, src: str, fix: str, source: str) -> Dict[str, Any]:
        return _hit(pid, strength, s, e, src, fix, source, clean)
    ignore = MODE_IGNORES.get(mode, set())
    hits: List[Dict[str, Any]] = []

    # ---- regex patterns (English ones only on English; 37-39 on everything)
    for p, rx in _compiled(lexicon):
        if not is_en and p["id"] not in (37, 38, 39):
            continue
        for m in rx.finditer(clean):
            if m.end() > m.start():
                hits.append(hit(p["id"], p["strength"], m.start(), m.end(), text, p["fix"], "pattern"))

    # ---- vocabulary (§10) and phrases
    words = T.words(clean)
    n_words = max(T.word_count(clean, lang), 1)
    vocab = {"tier1": [], "tier2": [], "tier3": [], "phrases": []}
    if is_en:
        wr = _word_res(lexicon)
        for tier in ("tier1", "tier2", "tier3"):
            for m in wr[tier].finditer(clean):
                vocab[tier].append((m.start(), m.end(), m.group(0)))
        for p, rx in wr["phrases"]:
            for m in rx.finditer(clean):
                vocab["phrases"].append((m.start(), m.end(), m.group(0), p["id"]))
    else:
        low = clean.lower()
        for item in lex.get("languages", {}).get(lang, []):
            f = item["find"].lower()
            start = 0
            while True:
                k = low.find(f, start)
                if k < 0:
                    break
                vocab["phrases"].append((k, k + len(f), text[k:k + len(f)], item["id"]))
                start = k + len(f)
    for s, e, w in vocab["tier1"]:
        hits.append(hit(10, "medium", s, e, text, "Use the plain word, or cut it.", "vocabulary"))
    for s, e, w in vocab["tier2"]:
        hits.append(hit(10, "weak", s, e, text, "Use the plain word if it is filler here.", "vocabulary"))
    for s, e, w, pid in vocab["phrases"]:
        strength = "strong" if pid in (1, 2, 3, 7, 9) else "medium"
        hits.append(hit(pid, strength, s, e, text, "Stock phrase: cut it or say the plain thing.", "phrase"))

    # ---- computed checks
    sents = T.sentences(clean)
    sent_words = [len(T.words(s)) for _, _, s in sents]
    sent_words_nz = [n for n in sent_words if n > 0]
    paras = [p for p in T.paragraphs(clean) if len(T.words(p[1])) >= 8 and not re.match(r"^\s*([-*+]|\d+[.)])\s", p[1])]
    stats: Dict[str, Any] = {"words": n_words, "sentences": len(sents), "paragraphs": len(paras), "lang": lang, "mode": mode}

    # §20 dashes
    dash_rx = re.compile(r"\u2014|\s\u2013\s|\s--\s")
    dashes = list(dash_rx.finditer(clean))
    stats["dashes"] = len(dashes)
    dash_lang_ok = lang in ("ru", "de", "fr", "es", "zh", "ja", "uk")
    if dashes and not dash_lang_ok:
        per100 = len(dashes) * 100 / n_words
        strength = "medium" if per100 >= 0.5 or len(dashes) >= 3 else "weak"
        for m in dashes:
            hits.append(hit(20, strength, m.start(), m.end(), text, "Choose a comma, colon, parentheses or a period.", "computed"))

    # §21 connective stacking and §22 repeated openings (English)
    if is_en and len(sents) >= 3:
        firsts = []
        for (s0, e0, s) in sents:
            m = re.match(r"[\W_]*([A-Za-z']+(?:\s+[a-z]+)?)", s)
            firsts.append((s0, m.group(1).lower() if m else ""))
        conns = set(_word_res(lexicon)["connectives"])
        conn_idx = [i for i, (_, f) in enumerate(firsts) if f and (f.split()[0] in conns or f in conns)]
        stats["connective_openers"] = len(conn_idx)
        for a, b in zip(conn_idx, conn_idx[1:]):
            if b - a <= 2:
                s0 = firsts[b][0]
                hits.append(hit(21, "medium", s0, s0 + len(firsts[b][1]), text, "Let the logic carry; keep a connective only for a real turn.", "computed"))
        run = 1
        for i in range(1, len(firsts)):
            w_prev = firsts[i - 1][1].split()[0] if firsts[i - 1][1] else ""
            w_cur = firsts[i][1].split()[0] if firsts[i][1] else ""
            run = run + 1 if w_cur and w_cur == w_prev else 1
            if run == 3:
                s0 = firsts[i][0]
                hits.append(hit(22, "medium", s0, s0 + len(w_cur), text, "Merge sentences or vary the subject.", "computed"))

    # §5 rows of fragments
    frag_run = 0
    for (s0, e0, s), nw in zip(sents, sent_words):
        frag_run = frag_run + 1 if 0 < nw <= 3 and re.search(r"[.!?\u3002\uff01\uff1f\u061f]['\"\u201d\u2019)]*$", s) else 0
        if frag_run == 3:
            hits.append(hit(5, "strong", s0, e0, text, "Merge the fragments into one sentence with a specific claim.", "computed"))

    # §24 overlong sentences
    long_cut = 40 if mode in ("academic", "legal", "grant") else 32
    for (s0, e0, s), nw in zip(sents, sent_words):
        if nw >= long_cut and (s.count(",") + len(re.findall(r"\b(which|that|while|whereas|with|thereby)\b", s))) >= 3:
            hits.append(hit(24, "medium", s0, e0, text, "Split into sentences with one idea each.", "computed"))

    # §37 bold density, §38 Title Case headings and rules
    bolds = re.findall(r"\*\*[^*\n]+\*\*|__[^_\n]+__", text)
    stats["bold"] = len(bolds)
    if len(bolds) >= 4 and len(bolds) * 100 / n_words > 1.5 and 37 not in ignore:
        m = re.search(r"\*\*[^*\n]+\*\*", text)
        if m:
            hits.append(hit(37, "medium", m.start(), m.end(), text, f"{len(bolds)} bold spans: keep bold for the one thing a reader must not miss.", "computed"))
    if lang == "en":
        for m in re.finditer(r"(?m)^\s{0,3}#{1,6}\s+(.+)$", text):
            ws = [w for w in re.findall(r"[A-Za-z][\w'-]*", m.group(1))]
            content = [w for w in ws[1:] if w.lower() not in _TITLE_SMALL]
            if len(content) >= 2 and all(w[0].isupper() for w in content) and not all(w.isupper() for w in content):
                hits.append(hit(38, "weak", m.start(1), m.end(1), text, "Use sentence case unless the house style says otherwise.", "computed"))
    rules = re.findall(r"(?m)^\s{0,3}([-*_])(\s*\1){2,}\s*$", text)
    if len(rules) >= 3 and mode != "technical":
        m = re.search(r"(?m)^\s{0,3}([-*_])(\s*\1){2,}\s*$", text)
        hits.append(hit(38, "weak", m.start(), m.end(), text, f"{len(rules)} horizontal rules: drop the decoration.", "computed"))

    # §40 typographic fingerprint
    invisible = [(i, ch) for i, ch in enumerate(text) if unicodedata.category(ch) == "Cf" and not _required_cf(text, i, lang)]
    curly = len(re.findall(r"[\u201c\u201d\u2018]", clean)) if not T.is_cjk(lang) and lang not in ("ru", "de", "fr") else 0
    nbsp = sum(1 for ch in clean if ch in "\u00a0\u202f") if lang != "fr" else 0
    stats.update({"invisible": len(invisible), "curly_quotes": curly, "nbsp": nbsp})
    for i, ch in invisible[:50]:
        hits.append(hit(40, "medium", i, i + 1, text, f"Invisible character U+{ord(ch):04X}: run `clean`.", "computed"))

    # Persian and Chinese specifics
    if lang == "fa":
        bad = [m for m in re.finditer("[\u064a\u0643\u0649]", text)]
        if bad:
            hits.append(hit(40, "medium", bad[0].start(), bad[0].end(), text, f"{len(bad)} Arabic letterforms (ي ك) in Persian text: run `clean --lang fa`.", "computed"))
        digit_sets = sum(1 for rx in (r"[0-9]", r"[\u06f0-\u06f9]", r"[\u0660-\u0669]") if re.search(rx, clean))
        if digit_sets >= 2:
            m = re.search(r"[\u06f0-\u06f9\u0660-\u0669]", clean)
            hits.append(hit(40, "weak", m.start(), m.end(), text, "Mixed digit systems: pick one for prose.", "computed"))
        tavasot = list(re.finditer("توسط", clean))
        if len(tavasot) >= 2:
            hits.append(hit(16, "medium", tavasot[0].start(), tavasot[0].end(), text, "«توسط» passive: name the actor with an active verb.", "computed"))
    if lang == "zh":
        jx = list(re.finditer("进行", clean))
        if len(jx) * 1000 / max(len(clean), 1) > 2 and len(jx) >= 2:
            hits.append(hit(16, "medium", jx[0].start(), jx[0].end(), text, "“进行＋动词”过多：换成直接动词。", "computed"))
        de = re.search(r"(?:[^，。；！？的]{1,8}的){3,}", clean)
        if de:
            hits.append(hit(30, "weak", de.start(), de.end(), text, "层叠的“的”：调整语序。", "computed"))

    # Phrases inside quotation marks are quoted or discussed, not used: leave them alone.
    quote_spans = [(m.start(), m.end()) for m in _QUOTED.finditer(clean)]
    if quote_spans:
        hits = [h for h in hits if h["source"] == "computed" and h["id"] in (23, 40) or
                not any(qs <= h["start"] and h["end"] <= qe for qs, qe in quote_spans)]
    # Drop ignored patterns for this mode; informal keeps only §1 and strong tells.
    hits = [h for h in hits if h["id"] not in ignore]
    if mode == "informal":
        hits = [h for h in hits if h["id"] == 1 or h["strength"] == "strong"]
    hits.sort(key=lambda h: (h["start"], -STRENGTH_W[h["strength"]]))
    hits = _dedupe(hits)

    # ---- signals
    short = n_words < 80
    lex_w = (1.0 * len(vocab["tier1"]) + 0.5 * len(vocab["tier2"]) + 0.12 * len(vocab["tier3"]) +
             1.0 * sum(1 for v in vocab["phrases"]))
    lex_density = lex_w * 100 / n_words
    cluster = _vocab_cluster(clean, vocab)
    n_lex = _clamp(lex_density / 2.5 + (0.15 if cluster else 0.0))

    pat_hits = [h for h in hits if h["source"] in ("pattern", "computed") and h["id"] not in (10, 20, 40, 21, 22, 23)]
    pat_w = sum(STRENGTH_W[h["strength"]] for h in pat_hits)
    strong_ids = {h["id"] for h in hits if h["strength"] == "strong"}
    n_strong = sum(1 for h in hits if h["strength"] == "strong")
    n_pat = _clamp(pat_w * 100 / n_words / 1.5)

    cv = T.cov([float(n) for n in sent_words_nz]) if len(sent_words_nz) >= 5 else None
    pcv = T.cov([float(len(T.words(p))) for _, p in paras]) if len(paras) >= 4 else None
    bullets = [len(T.words(b)) for b in re.findall(r"(?m)^\s*(?:[-*+\u2022]|\d+[.)])\s+(.+)$", clean)]
    uniform_bullets = len(bullets) >= 4 and statistics.pstdev(bullets) < 2.0
    conn_ratio = stats.get("connective_openers", 0) / max(len(sents), 1)
    n_burst = _clamp((0.60 - cv) / 0.35) if cv is not None else 0.0
    n_para = _clamp((0.45 - pcv) / 0.35) if pcv is not None else 0.0
    n_rhythm = _clamp(0.55 * n_burst + 0.2 * n_para + 0.15 * _clamp(conn_ratio / 0.25) + 0.1 * (1.0 if uniform_bullets else 0.0))
    if mode in ("technical", "legal", "ux", "informal"):
        n_rhythm *= 0.4
    stats.update({"sentence_cov": None if cv is None else round(cv, 3), "paragraph_cov": None if pcv is None else round(pcv, 3),
                  "mean_sentence_words": round(statistics.mean(sent_words_nz), 1) if sent_words_nz else 0,
                  "shortest_sentence": min(sent_words_nz) if sent_words_nz else 0,
                  "longest_sentence": max(sent_words_nz) if sent_words_nz else 0,
                  "uniform_bullets": uniform_bullets})
    if cv is not None and cv < 0.3 and 23 not in ignore and len(sent_words_nz) >= 6:
        s0, e0, _ = sents[0]
        hits.append(hit(23, "medium", s0, e0, text, f"Sentence lengths barely vary (variation {cv:.2f}): let length follow the content.", "computed"))
    if uniform_bullets and 23 not in ignore:
        m = re.search(r"(?m)^\s*(?:[-*+\u2022]|\d+[.)])\s+.+$", clean)
        hits.append(hit(23, "weak", m.start(), m.end(), text, "Every bullet has the same length and shape.", "computed"))

    chars = max(len(clean.strip()), 1)
    emoji_bullets = sum(1 for h in hits if h["id"] == 39 and h["source"] == "pattern" and _EMOJI.search(h["match"][:3] or ""))
    fp = (len(dashes) * (2.0 if not dash_lang_ok else 0.3) + len(invisible) * 4 + curly * 0.5 + nbsp * 1.0 +
          emoji_bullets * 2 + max(0, len(bolds) - 2) * 0.7)
    n_fp = _clamp(fp * 1000 / chars / 10)

    spec = (len(_NUMBER.findall(clean)) + len(set(_PROPER.findall(clean))) + len(re.findall(r"[\"\u201c\u00ab][^\"\u201d\u00bb]{3,}[\"\u201d\u00bb]", clean))) * 100 / n_words
    n_spec = _clamp((3.0 - spec) / 3.0)
    if is_en and mode in CASUAL and mode not in ("ux", "business", "resume"):
        contr = len(_CONTRACTION.findall(clean)) * 100 / n_words
        pron = len(_PRONOUN.findall(clean)) * 100 / n_words
        n_tex = 0.5 * n_spec + 0.25 * _clamp((1.5 - contr) / 1.5) + 0.25 * _clamp((3.0 - pron) / 3.0)
        stats.update({"contractions_per_100": round(contr, 2), "pronouns_per_100": round(pron, 2)})
    else:
        n_tex = n_spec
    stats["specificity_per_100"] = round(spec, 2)

    weights = {"lexical": 0.30, "patterns": 0.32, "rhythm": 0.18, "fingerprint": 0.10, "texture": 0.10}
    if short:
        weights = {"lexical": 0.42, "patterns": 0.45, "rhythm": 0.0, "fingerprint": 0.13, "texture": 0.0}
    norms = {"lexical": n_lex, "patterns": n_pat, "rhythm": n_rhythm, "fingerprint": n_fp, "texture": n_tex}
    weighted = sum(weights[k] * norms[k] for k in weights)
    score = 100 * (0.7 * weighted + 0.3 * max(n_lex, n_pat))
    if n_strong >= 1:
        score = max(score, 15 + min(n_strong, 4) * 2)
    if n_strong >= 3 and len(strong_ids) >= 2:
        score = max(score, 35 + min(n_strong - 3, 8) * 2)
    score = int(round(min(score, 100)))
    verdict = next(v for cut, v in VERDICTS if score < cut)

    signals = {k: {"normalized": round(norms[k], 3), "weight": weights[k], "points": round(100 * 0.7 * weights[k] * norms[k], 1)} for k in weights}
    signals["lexical"]["detail"] = f"{len(vocab['tier1'])} strong words, {len(vocab['tier2'])} cluster words, {len(vocab['phrases'])} stock phrases"
    signals["patterns"]["detail"] = f"{len(pat_hits)} pattern hits ({n_strong} strong)"
    signals["rhythm"]["detail"] = ("sentence variation " + (f"{cv:.2f}" if cv is not None else "n/a") +
                                   ", paragraph variation " + (f"{pcv:.2f}" if pcv is not None else "n/a"))
    signals["fingerprint"]["detail"] = f"{len(dashes)} dashes, {len(invisible)} invisible chars, {curly} curly quotes, {len(bolds)} bold spans"
    signals["texture"]["detail"] = f"{stats['specificity_per_100']} concrete markers per 100 words"

    overshoot = _overshoot(clean, sents, sent_words, n_words, mode, lang)
    report = {
        "score": score, "verdict": verdict, "lang": lang, "mode": mode, "words": n_words, "short_sample": short,
        "signals": signals, "hits": hits, "stats": stats, "overshoot": overshoot,
        "strong_tells": n_strong, "mode_detected": detected,
    }
    report["recommendation"] = _recommend(report)
    report["fix_first"] = _fix_first(report, vocab)
    return report


def _required_cf(text: str, i: int, lang: str) -> bool:
    """Is the format character at i doing real work (Persian ZWNJ, emoji ZWJ, flag tags)?"""
    ch = text[i]
    prev = text[i - 1] if i > 0 else ""
    nxt = text[i + 1] if i + 1 < len(text) else ""
    if ch in ("\u200c", "\u200d"):
        for c in (prev, nxt):
            if c and T.char_script(c) in ("Arabic", "Syriac", "Devanagari", "Bengali", "Gurmukhi", "Gujarati", "Oriya", "Tamil", "Telugu", "Kannada", "Malayalam", "Sinhala"):
                return True
    if ch == "\u200d" and (_EMOJI.match(prev or " ") or _EMOJI.match(nxt or " ") or prev == "\ufe0f" or 0x1F3FB <= ord(prev or " ") <= 0x1F3FF):
        return True
    if 0xE0020 <= ord(ch) <= 0xE007F:
        j = i
        while j > 0 and 0xE0020 <= ord(text[j - 1]) <= 0xE007F:
            j -= 1
        return j > 0 and text[j - 1] == "\U0001F3F4"
    if ch in "\u200e\u200f\u061c\u2066\u2067\u2068\u2069\u202a\u202b\u202c\u202d\u202e" and lang in ("fa", "ar"):
        return True
    return False


def _vocab_cluster(clean: str, vocab: Dict[str, List[Any]]) -> bool:
    spans = sorted([(s, e) for s, e, *_ in vocab["tier1"] + vocab["tier2"]])
    for _, para in T.paragraphs(clean):
        pass
    for k in range(len(spans) - 2):
        if spans[k + 2][0] - spans[k][0] < 400:
            return True
    return False


def _dedupe(hits: List[Dict[str, Any]]) -> List[Dict[str, Any]]:
    out: List[Dict[str, Any]] = []
    for h in hits:
        if any(o["id"] == h["id"] and o["start"] <= h["start"] < o["end"] for o in out[-6:]):
            continue
        out.append(h)
    return out


def _overshoot(clean: str, sents: List[Tuple[int, int, str]], sent_words: List[int], n_words: int, mode: str, lang: str) -> List[str]:
    out: List[str] = []
    if mode in ("social", "informal"):
        return out
    nz = [n for n in sent_words if n > 0]
    if len(nz) >= 6 and lang not in ("zh", "ja"):
        mean = statistics.mean(nz)
        if mean < 9 and mode not in ("ux",):
            out.append(f"Choppy: sentences average {mean:.1f} words. Real prose in this genre runs longer; merge some.")
        frag = sum(1 for n in nz if n <= 4) / len(nz)
        if frag > 0.3:
            out.append(f"Fragments: {frag:.0%} of sentences have four words or fewer.")
    if lang == "en" and n_words >= 60:
        if mode in FORMAL:
            c = len(_CONTRACTION.findall(clean)) * 100 / n_words
            if c > 1.5:
                out.append(f"Contractions in {mode} text ({c:.1f} per 100 words): formal registers rarely use them.")
        if _SLANG.search(clean) and mode not in ("creative",):
            out.append("Slang (" + ", ".join(sorted(set(m.lower() for m in _SLANG.findall(clean))))[:60] + ") in a non-casual text.")
        excl = clean.count("!") * 100 / n_words
        if excl > 1.0:
            out.append(f"Exclamation marks: {excl:.1f} per 100 words.")
        q = len(_QUESTION.findall(clean)) * 100 / n_words
        if q > 1.2 and mode != "email":
            out.append(f"Rhetorical questions: {q:.1f} per 100 words.")
    return out


def _recommend(r: Dict[str, Any]) -> str:
    if r["verdict"] == "Clean":
        return "no-edit" if r["words"] >= 100 else "check-by-eye"
    if r["verdict"] == "Light":
        return "light-touch"
    return "rewrite"


def _fix_first(r: Dict[str, Any], vocab: Dict[str, List[Any]]) -> List[str]:
    items: List[Tuple[float, str]] = []
    sig = r["signals"]
    by_id: Dict[int, List[Dict[str, Any]]] = {}
    for h in r["hits"]:
        by_id.setdefault(h["id"], []).append(h)
    if sig["patterns"]["points"] >= 1:
        ranked = sorted((i for i in by_id if i not in (10, 20, 40, 23)),
                        key=lambda i: -sum(STRENGTH_W[h["strength"]] for h in by_id[i]))[:3]
        if ranked:
            parts = [f"§{i} {NAMES[i].lower()} (\"{by_id[i][0]['match'][:40]}\", line {by_id[i][0]['line']})" for i in ranked]
            items.append((sig["patterns"]["points"], "Fix the patterns: " + "; ".join(parts) + "."))
    if sig["lexical"]["points"] >= 1:
        found = [w for _, _, w in vocab["tier1"]] + [p[2] for p in vocab["phrases"]] + [w for _, _, w in vocab["tier2"]]
        uniq = list(dict.fromkeys(f.lower() for f in found))[:6]
        items.append((sig["lexical"]["points"], f"Cut the stock words: {len(found)} found (" + ", ".join(f'"{u}"' for u in uniq) + ")."))
    if sig["rhythm"]["points"] >= 1:
        st = r["stats"]
        items.append((sig["rhythm"]["points"], f"Vary the rhythm: sentences run {st['shortest_sentence']} to {st['longest_sentence']} words (mean {st['mean_sentence_words']}). Merge two short ones or split a long one where the content asks for it."))
    if sig["fingerprint"]["points"] >= 1:
        items.append((sig["fingerprint"]["points"], "Fix the typography: " + sig["fingerprint"]["detail"] + ". `hz clean` does the safe part."))
    if sig["texture"]["points"] >= 2 and not r["short_sample"]:
        items.append((sig["texture"]["points"], "Add real anchors from the source (names, numbers, dates). If the source has none, ask the writer; never invent them."))
    items.sort(key=lambda x: -x[0])
    out = [t for _, t in items[:3]]
    for o in r["overshoot"][:2]:
        out.append("Overshoot: " + o)
    return out


def audit(text: str, mode: str = "general", lang: Optional[str] = None) -> Dict[str, Any]:
    r = analyze(text, mode, lang)
    order = {"strong": 0, "medium": 1, "weak": 2}
    findings = sorted(r["hits"], key=lambda h: (order[h["strength"]], h["line"], h["id"]))
    return {"score": r["score"], "verdict": r["verdict"], "lang": r["lang"], "mode": r["mode"], "mode_detected": r.get("mode_detected"),
            "findings": findings, "overshoot": r["overshoot"], "recommendation": r["recommendation"]}


# ------------------------------------------------------------------ rendering

def _bar(x: float, width: int = 20) -> str:
    n = int(round(_clamp(x) * width))
    return "#" * n + "." * (width - n)


def render(r: Dict[str, Any], label: str = "") -> str:
    lines = []
    title = f"{label}  " if label else ""
    lines.append(f"{title}Score: {r['score']}/100  ({r['verdict']})   lower is cleaner")
    mode_txt = r["mode"] + (f" (auto: {', '.join(r['mode_detected']['reasons'][:2]) or 'no strong genre signal'})" if r.get("mode_detected") else "")
    lines.append(f"Language: {r['lang']}   Mode: {mode_txt}   Words: {r['words']}" + ("   (short sample: statistics skipped)" if r["short_sample"] else ""))
    lines.append("")
    for k, s in r["signals"].items():
        if s["weight"] == 0:
            continue
        lines.append(f"  {k:<12} {_bar(s['normalized'])} {s['points']:5.1f} pts   {s.get('detail', '')}")
    lines.append("")
    rec = {"no-edit": "Reads as human already. Recommended: leave it unchanged.",
           "check-by-eye": "Too short to score reliably. Judge it by its tells.",
           "light-touch": "A few tells. Recommended: a light edit of the lines below.",
           "rewrite": "Clear AI patterns. Recommended: rewrite with the skill, then run `hz compare`."}[r["recommendation"]]
    lines.append(rec)
    if r["fix_first"]:
        lines.append("")
        lines.append("Fix first:")
        for i, f in enumerate(r["fix_first"], 1):
            lines.append(f"  {i}. {f}")
    return "\n".join(lines)


def render_audit(a: Dict[str, Any]) -> str:
    lines = [f"Score: {a['score']}/100 ({a['verdict']})   {len(a['findings'])} findings", ""]
    current = None
    for f in a["findings"]:
        if f["strength"] != current:
            current = f["strength"]
            lines.append(current.upper())
        lines.append(f"  line {f['line']:<4} §{f['id']:<3} {f['name']}: \"{f['match'][:70]}\"")
        lines.append(f"            {f['fix']}")
    if a["overshoot"]:
        lines.append("REGISTER (too far from the genre)")
        for o in a["overshoot"]:
            lines.append("  " + o)
    return "\n".join(lines)
