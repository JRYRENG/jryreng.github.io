"""Fact-lock: what a rewrite may never lose or invent.

`ledger(text)` lists the hard facts in a text. `compare(a, b)` fails when b lost a
fact from a or contains one a never had, and warns when negations or certainty
words changed. Persian and Arabic-Indic digits count as the same number as ASCII
digits, and small number words ("three") count as their digits.
"""
from __future__ import annotations

import re
from typing import Any, Dict, List, Set

from .text import ascii_digits, blank_noise

MONTHS = {m: i for i, m in enumerate("january february march april may june july august september october november december".split(), 1)}
MON_RX = "|".join(MONTHS)
NUM_WORDS = {w: str(i) for i, w in enumerate("zero one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen twenty".split())}
NUM_WORDS.update({"thirty": "30", "forty": "40", "fifty": "50", "hundred": "100", "thousand": "1000", "million": "1000000", "billion": "1000000000", "dozen": "12", "half": "0.5", "twice": "2", "double": "2"})

ACRONYM_STOP = {"OK", "TODO", "FIXME", "NOTE", "TIP", "WARNING", "IMPORTANT", "CAUTION", "AND", "OR", "NOT", "THE", "FOR", "YES", "NO", "I", "A", "AI"}

_NUMW = r"(\d|one|two|three|four|five|six|seven|eight|nine|ten|a (dozen|hundred|thousand|million|third|quarter)|half|twice)"
HEDGES = {
    "en": ["may", "might", "could", "likely", "unlikely", "possibly", "probably", "perhaps", "suggests?", "appears?", "seems?",
           "estimated", "reportedly", "allegedly", "planned", "plans? to", "expected", "preliminary", "if", "unless",
           "some", "most", "often", "sometimes", "usually",
           "approximately " + _NUMW, "about " + _NUMW, "around " + _NUMW, "roughly " + _NUMW, "nearly " + _NUMW,
           "almost " + _NUMW, "up to " + _NUMW, "at least " + _NUMW, "at most " + _NUMW, "more than " + _NUMW,
           "less than " + _NUMW, "fewer than " + _NUMW, "over " + _NUMW, "under " + _NUMW, "only " + _NUMW],
    "zh": ["可能", "或许", "也许", "大约", "约", "左右", "超过", "不到", "至少", "最多", "计划", "预计", "据称", "据报道", "仅", "如果", "除非", "正在"],
    "fa": ["ممکن است", "شاید", "احتمالاً", "حدود", "تقریباً", "بیش از", "کمتر از", "دست‌کم", "حداکثر", "قرار است", "برنامه", "اگر", "مگر", "فقط", "در حال"],
}
STRONG = {
    "en": ["proves?", "proven", "demonstrates?", "establish(es)?", "confirms?", "guarantees?", "always", "never", "definitely", "certainly",
           "clearly", "undoubtedly", "conclusively", "all", "every", "causes?", "ensures?"],
    "zh": ["证明", "必然", "一定", "肯定", "毫无疑问", "所有", "导致"],
    "fa": ["ثابت می‌کند", "قطعاً", "حتماً", "همیشه", "هرگز", "بی‌شک", "باعث"],
}
NEGATIONS = {
    "en": r"\b(not|no|never|none|nothing|nobody|neither|nor|without|cannot|can't|won't|don't|doesn't|didn't|isn't|aren't|wasn't|weren't|hasn't|haven't|hadn't|shouldn't|wouldn't|couldn't)\b",
    "zh": r"[不没未无非别勿]",
    "fa": r"(^|\s)(نه|نمی|ن(?=[\u0600-\u06ff]{2,})|هیچ|بدون)",
}


def _uniq(xs: List[str]) -> List[str]:
    return sorted(set(xs))


def ledger(text: str) -> Dict[str, List[str]]:
    """Extract fact tokens. Each list is sorted and de-duplicated."""
    raw = text
    t = ascii_digits(text)
    out: Dict[str, List[str]] = {}

    out["code"] = _uniq(re.findall(r"`[^`\n]+`", raw))
    t = re.sub(r"`[^`\n]+`", " ", t)
    urls = re.findall(r"https?://[^\s<>\"'`\])]+", t)
    out["urls"] = _uniq([u.rstrip(".,;:!?") for u in urls])
    t = re.sub(r"https?://[^\s<>\"'`\])]+", " ", t)
    out["emails"] = _uniq(re.findall(r"\b[\w.+-]+@[\w-]+\.[\w.-]+\b", t))
    t = re.sub(r"\b[\w.+-]+@[\w-]+\.[\w.-]+\b", " ", t)

    cites = re.findall(r"\\cite[a-zA-Z]*\*?(?:\[[^\]]*\])*\{([^}]*)\}", t)
    keys = [k.strip() for c in cites for k in c.split(",")]
    keys += re.findall(r"\[@([\w:.-]+)", t)
    keys += ["[" + re.sub(r"\s+", "", m) + "]" for m in re.findall(r"\[(\d+(?:\s*[-,\u2013]\s*\d+)*)\]", t)]
    keys += [re.sub(r"\s+", " ", m) for m in re.findall(r"\(([A-Z][A-Za-z'\-]+(?: et al\.)?(?: (?:and|&) [A-Z][A-Za-z'\-]+)?,? \d{4}[a-z]?)\)", t)]
    keys += [re.sub(r"\s+", " ", m) for m in re.findall(r"\b([A-Z][A-Za-z'\-]+ et al\.) \(\d{4}", t)]
    out["citations"] = _uniq(keys)
    out["latex_refs"] = _uniq(re.findall(r"\\(?:ref|eqref|label|autoref|cref)\{([^}]*)\}", t))

    dates = []
    for m in re.finditer(r"\b(\d{4})-(\d{2})-(\d{2})\b", t):
        dates.append(m.group(0))
    for m in re.finditer(r"\b(" + MON_RX + r")\.?\s+(\d{1,2})(?:st|nd|rd|th)?,?\s+(\d{4})\b", t, re.I):
        dates.append(f"{m.group(3)}-{MONTHS[m.group(1).lower()]:02d}-{int(m.group(2)):02d}")
    for m in re.finditer(r"\b(\d{1,2})(?:st|nd|rd|th)?\s+(" + MON_RX + r")\.?,?\s+(\d{4})\b", t, re.I):
        dates.append(f"{m.group(3)}-{MONTHS[m.group(2).lower()]:02d}-{int(m.group(1)):02d}")
    out["dates"] = _uniq(dates)
    t2 = re.sub(r"\b\d{4}-\d{2}-\d{2}\b", " ", t)

    out["percentages"] = _uniq([re.sub(r"\s+", "", m).replace("٪", "%") for m in re.findall(r"\d+(?:\.\d+)?\s?[%٪]", t2)])
    t2 = re.sub(r"\d+(?:\.\d+)?\s?[%٪]", " ", t2)
    out["versions"] = _uniq([m.lstrip("vV") for m in re.findall(r"\b[vV]\d+(?:\.\d+)+\b|\b\d+(?:\.\d+){2,}\b", t2)])
    t2 = re.sub(r"\b[vV]\d+(?:\.\d+)+\b|\b\d+(?:\.\d+){2,}\b", " ", t2)
    nums = [m.replace(",", "") for m in re.findall(r"(?<![\w.])\d{1,3}(?:,\d{3})+(?:\.\d+)?(?![\w])|(?<![\w.])\d+(?:\.\d+)?", t2)]
    out["numbers"] = _uniq([n.rstrip(".") for n in nums if n])
    out["acronyms"] = _uniq([a for a in re.findall(r"\b[A-Z][A-Z0-9]{1,}(?:-[A-Z0-9]+)*\b", t) if a not in ACRONYM_STOP])
    out["handles"] = _uniq(re.findall(r"(?<![\w@])[@#][\w\u0600-\u06ff]+", t))
    quotes = re.findall(r"\"([^\"\n]{12,}?)\"|\u201c([^\u201d\n]{12,}?)\u201d|\u00ab([^\u00bb\n]{12,}?)\u00bb|\u300c([^\u300d\n]{6,}?)\u300d", raw)
    out["quotes"] = _uniq([next(g for g in q if g) for q in quotes])
    out["names"] = _uniq(_names(raw))
    return out


_DAYS = {"Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"}


# "I'd", "We'll", "Don't": a contraction is never a name.
_CONTRACTION = re.compile(r"^[A-Za-z]+['\u2019](?:d|m|ll|re|ve|t)$")
# "It's", "That's", "Let's": the stem is an everyday word, not a name.
_COMMON_S = {"it", "that", "there", "here", "he", "she", "what", "who", "where", "how", "when", "let", "this"}


def _name_token(word: str) -> str:
    """The name inside one capitalized word, or "" when the word is not a name."""
    if _CONTRACTION.match(word):
        return ""
    base = re.sub(r"['\u2019]s$", "", word)
    if base != word and base.lower() in _COMMON_S:
        return ""
    return base


def _names(text: str) -> List[str]:
    """Capitalized words that are not at the start of a sentence: likely names."""
    names = []
    for m in re.finditer(r"(?<=[a-z0-9,;:)] )([A-Z][a-zA-Z'\u2019\-]+(?:[ \t]+(?:of[ \t]+|de[ \t]+|van[ \t]+)?[A-Z][a-zA-Z'\u2019\-]+)*)", blank_noise(text)):
        words = m.group(1).split()
        while words and not _name_token(words[0]):
            words.pop(0)
        if not words:
            continue
        words[-1] = _name_token(words[-1]) or words[-1]
        n = " ".join(words)
        if len(n) > 2 and n.upper() != n and n.split()[0].lower() not in MONTHS and n not in _DAYS:
            names.append(n)
    return names


def _number_words(text: str) -> Set[str]:
    return {NUM_WORDS[w] for w in re.findall(r"[a-z]+", text.lower()) if w in NUM_WORDS}


def _count(rx: str, text: str, flags: int = re.I) -> int:
    return len(re.findall(rx, text, flags))


def compare(a: str, b: str, lang: str = "en") -> Dict[str, Any]:
    """Check that b keeps every fact in a and invents none."""
    la, lb = ledger(a), ledger(b)
    errors: List[Dict[str, Any]] = []
    warnings: List[Dict[str, Any]] = []
    b_digits = ascii_digits(b)
    a_digits = ascii_digits(a)
    words_a, words_b = _number_words(a), _number_words(b)
    hard = ("code", "urls", "emails", "citations", "latex_refs", "dates", "percentages", "versions", "numbers", "handles")
    for kind in hard:
        sa, sb = set(la[kind]), set(lb[kind])
        lost = sorted(sa - sb)
        added = sorted(sb - sa)
        if kind == "numbers":
            lost = [n for n in lost if n not in words_b and not _number_in(n, lb)]
            added = [n for n in added if n not in words_a and not _number_in(n, la)]
        if kind in ("urls", "code", "emails"):
            lost = [x for x in lost if x not in b_digits and x not in b]
        if lost:
            errors.append({"kind": kind, "lost": lost})
        if added:
            errors.append({"kind": kind, "added": added})
    for kind in ("acronyms", "names", "quotes"):
        lost = [x for x in la[kind] if x not in b and x not in b_digits]
        added = [x for x in lb[kind] if x not in a and x not in a_digits]
        if kind == "quotes" and lost:
            errors.append({"kind": "quotes", "lost": lost})
        elif lost:
            warnings.append({"kind": kind, "lost": lost[:12]})
        if added and kind != "quotes":
            warnings.append({"kind": kind, "added": added[:12], "note": "new names can be invented facts"})
    lang_key = lang if lang in HEDGES else "en"
    flags = re.I if lang_key == "en" else 0
    drift = []
    for h in HEDGES[lang_key]:
        rx = (r"\b" + h + ("" if h.endswith(")") else r"\b")) if lang_key == "en" else re.escape(h)
        ca, cb = _count(rx, a, flags), _count(rx, b, flags)
        if cb < ca:
            label = h.split(" (")[0].replace("?", "")
            drift.append(f"{label}{' + number' if '(' in h else ''}: {ca} -> {cb}")
    if drift:
        warnings.append({"kind": "certainty", "lost_hedges": drift, "note": "check that no claim became stronger"})
    up = []
    for s in STRONG[lang_key]:
        rx = r"\b" + s + r"\b" if lang_key == "en" else re.escape(s)
        ca, cb = _count(rx, a, flags), _count(rx, b, flags)
        if cb > ca:
            up.append(f"{s.replace('?', '').replace('(es)', '')}: {ca} -> {cb}")
    if up:
        warnings.append({"kind": "certainty", "stronger_words": up, "note": "a claim may now be stronger than the source"})
    neg_rx = NEGATIONS.get(lang_key, NEGATIONS["en"])
    na, nb = _count(neg_rx, a, flags), _count(neg_rx, b, flags)
    if nb != na:
        warnings.append({"kind": "negation", "count": f"{na} -> {nb}", "note": "fine when a 'not X but Y' setup was removed; otherwise check meaning"})
    return {"ok": not errors, "errors": errors, "warnings": warnings, "ledger_size": sum(len(v) for v in la.values())}


def _number_in(n: str, led: Dict[str, List[str]]) -> bool:
    """A number counts as present if it survives inside a date, version or percentage."""
    for kind in ("dates", "versions", "percentages"):
        for x in led[kind]:
            if re.search(r"(?<![\d.])" + re.escape(n) + r"(?![\d])", x.replace("-", " ")):
                return True
    return False


def render_ledger(led: Dict[str, List[str]]) -> str:
    lines = []
    for k, v in led.items():
        if v:
            shown = ", ".join(v[:30]) + (" ..." if len(v) > 30 else "")
            lines.append(f"{k:<11} ({len(v)}): {shown}")
    return "\n".join(lines) if lines else "No hard facts found."


def render_compare(r: Dict[str, Any]) -> str:
    lines = ["Fact check: OK. Nothing lost, nothing invented." if r["ok"] else "Fact check: FAILED."]
    for e in r["errors"]:
        if "lost" in e:
            lines.append(f"  LOST {e['kind']}: " + ", ".join(e["lost"][:15]))
        if "added" in e:
            lines.append(f"  NEW  {e['kind']} (not in the original, possibly invented): " + ", ".join(e["added"][:15]))
    for w in r["warnings"]:
        detail = w.get("lost") or w.get("added") or w.get("lost_hedges") or w.get("stronger_words") or [w.get("count", "")]
        verb = " lost" if "lost" in w else " new" if "added" in w else ""
        lines.append(f"  check {w['kind']}{verb}: " + ", ".join(map(str, detail[:12])) + (f"  ({w['note']})" if w.get("note") else ""))
    return "\n".join(lines)
