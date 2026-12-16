"""Deterministic, meaning-safe cleanup.

Passes, in order:
1. invisible characters: deleted or turned into spaces, except where a script
   needs them (Persian ZWNJ, emoji ZWJ sequences, flag tags, French spacing);
2. letterforms: Arabic ي ك ى become Persian ی ک ی in Persian text;
3. typography: dashes per policy, curly to straight quotes, the ellipsis character;
4. word swaps (only with swap_words=True): stock words to plain ones, reported.

Code, URLs, link targets and other protected spans are never touched.
Structural tells are not rewritten here: changing a sentence's shape needs judgment.
"""
from __future__ import annotations

import re
import unicodedata
from typing import Any, Dict, List, Optional, Tuple

from . import text as T
from .detect import _required_cf, load_lexicon
from .protect import mask

DASH_KEEP_LANGS = {"ru", "de", "fr", "es", "zh", "ja", "uk", "pt", "it"}


def _cp_ranges(spec: str) -> Tuple[int, int]:
    if "-" in spec:
        a, b = spec.split("-")
        return int(a[2:], 16), int(b[2:], 16)
    v = int(spec[2:], 16)
    return v, v


def pass_invisible(text: str, lang: str) -> Tuple[str, List[Dict[str, Any]]]:
    lex = load_lexicon()
    table = []
    for e in lex["invisible"]:
        lo, hi = _cp_ranges(e["cp"])
        table.append((lo, hi, e))
    counts: Dict[str, Dict[str, Any]] = {}
    out = []
    for i, ch in enumerate(text):
        cp = ord(ch)
        entry = next((e for lo, hi, e in table if lo <= cp <= hi), None)
        if entry is None and unicodedata.category(ch) == "Cf" and ch not in "‎‏؜":
            entry = {"cp": f"U+{cp:04X}", "name": unicodedata.name(ch, "FORMAT CHARACTER"), "action": "delete"}
        if entry is None:
            out.append(ch)
            continue
        keep = False
        if lang in entry.get("keep_langs", []):
            nxt = text[i + 1] if i + 1 < len(text) else ""
            prev = text[i - 1] if i else ""
            keep = nxt in ";:!?»%" or prev == "«" or (prev.isdigit() and nxt.isdigit())
        if not keep and unicodedata.category(ch) == "Cf":
            keep = _required_cf(text, i, lang)
        if keep:
            out.append(ch)
            continue
        key = f"U+{cp:04X} {entry['name']}"
        c = counts.setdefault(key, {"name": key, "count": 0, "action": entry["action"]})
        c["count"] += 1
        out.append(" " if entry["action"] == "space" else "")
    return "".join(out), list(counts.values())


def pass_letterforms(text: str, lang: str) -> Tuple[str, List[Dict[str, Any]]]:
    if lang != "fa":
        return text, []
    report = []
    for src, dst, name in (("ي", "ی", "Arabic yeh ي -> Persian ی"), ("ك", "ک", "Arabic kaf ك -> Persian ک"),
                           ("ى", "ی", "alef maksura ى -> Persian ی")):
        n = text.count(src)
        if n:
            text = text.replace(src, dst)
            report.append({"name": name, "count": n})
    return text, report


def pass_typography(text: str, lang: str, dash: str = "auto", quotes: str = "auto") -> Tuple[str, List[Dict[str, Any]]]:
    report: List[Dict[str, Any]] = []
    if dash == "auto":
        dash = "keep" if lang in DASH_KEEP_LANGS else "comma"
    if dash != "keep":
        n_before = len(re.findall(r"—|\s–\s|\s--\s", text))
        if n_before:
            # Paired asides first: "X — aside — Y" -> "X, aside, Y" (or parentheses).
            def paired(m: "re.Match[str]") -> str:
                inner = m.group(2).strip()
                if dash == "paren":
                    return f"{m.group(1)} ({inner}) "
                return f"{m.group(1)}, {inner}, "
            text = re.sub(r"(\S)\s*(?:—|\s–\s|\s--\s)\s*([^—–\n.!?]{1,90}?)\s*(?:—|\s–\s|\s--\s)\s*", paired, text)
            if dash == "period":
                text = re.sub(r"\s*(?:—|\s–\s|\s--\s)\s*(\w)", lambda m: ". " + m.group(1).upper(), text)
            elif dash == "colon":
                text = re.sub(r"\s*(?:—|\s–\s|\s--\s)\s*", ": ", text)
            else:
                text = re.sub(r"\s*(?:—|\s–\s|\s--\s)\s*", ", ", text)
            report.append({"name": f"dashes -> {dash}", "count": n_before})
    if quotes == "auto":
        quotes = "keep" if T.is_cjk(lang) or lang in ("ru", "de", "fr", "fa", "ar") else "straight"
    if quotes == "straight":
        n = sum(text.count(c) for c in "“”‘’")
        if n:
            text = text.replace("“", '"').replace("”", '"').replace("‘", "'").replace("’", "'")
            report.append({"name": "curly quotes -> straight", "count": n})
    if not T.is_cjk(lang):
        n = text.count("…")
        if n:
            text = text.replace("…", "...")
            report.append({"name": "ellipsis character -> ...", "count": n})
    # Tidy punctuation left behind.
    text = re.sub(r",\s*([,.;:!?])", r"\1", text)
    text = re.sub(r",\s*\n", "\n", text)
    text = re.sub(r"(?<=\S) {2,}(?=\S)", " ", text)
    return text, report


def _match_case(src: str, repl: str) -> str:
    if not repl:
        return repl
    if src.isupper() and len(src) > 1:
        return repl.upper()
    if src[0].isupper():
        return repl[0].upper() + repl[1:]
    return repl


def pass_swaps(text: str, lang: str) -> Tuple[str, List[Dict[str, Any]]]:
    if lang != "en":
        return text, []
    en = load_lexicon()["english"]
    entries = [(p["find"], p["replace"]) for p in en["phrases"] if "replace" in p] + [(s["find"], s["replace"]) for s in en["swaps"]]
    entries.sort(key=lambda e: -len(e[0]))
    report = []
    for find, repl in entries:
        rx = re.compile(r"(?<![\w-])" + re.escape(find).replace("'", "['’]").replace(r"\ ", r"\s+") + r"(?![\w-])", re.I)
        found = rx.findall(text)
        if not found:
            continue
        text = rx.sub(lambda m: _match_case(m.group(0), repl), text)
        report.append({"find": find, "replace": repl or "(deleted)", "count": len(found)})
    if report:
        text = re.sub(r"(?m)^[ \t]*[,;:]+[ \t]*", "", text)
        text = re.sub(r"\s+([,.;:!?])", r"\1", text)
        text = re.sub(r"([.!?]\s+)([a-z])", lambda m: m.group(1) + m.group(2).upper(), text)
        text = re.sub(r"(?m)^([a-z])", lambda m: m.group(1).upper(), text)
        text = re.sub(r"(?<=\S) {2,}(?=\S)", " ", text)
    return text, report


def clean(text: str, lang: Optional[str] = None, swap_words: bool = False, dash: str = "auto", quotes: str = "auto") -> Tuple[str, Dict[str, Any]]:
    """Run the safe passes. Returns (cleaned_text, report)."""
    lang = lang or T.detect_lang(text)
    t, inv = pass_invisible(text, lang)
    t, letters = pass_letterforms(t, lang)
    m = mask(t, citations=False)
    body, typo = pass_typography(m.text, lang, dash=dash, quotes=quotes)
    swaps: List[Dict[str, Any]] = []
    if swap_words:
        body, swaps = pass_swaps(body, lang)
    t = m.unmask(body)
    # Protected code fences are masked line-by-line by mask(); restore fences verbatim.
    t = _restore_fences(text, t)
    return t, {"lang": lang, "invisible": inv, "letterforms": letters, "typography": typo, "swaps": swaps}


_FENCE = re.compile(r"(?ms)^(```|~~~)[^\n]*\n.*?^\1[^\n]*$")


def _restore_fences(original: str, cleaned: str) -> str:
    """Put fenced code blocks back exactly as they were."""
    orig = _FENCE.findall(original)
    if not orig:
        return cleaned
    blocks_o = [m.group(0) for m in _FENCE.finditer(original)]
    blocks_c = [m.group(0) for m in _FENCE.finditer(cleaned)]
    if len(blocks_o) != len(blocks_c):
        return cleaned
    it = iter(blocks_o)
    return _FENCE.sub(lambda m: next(it), cleaned)


def render_report(r: Dict[str, Any]) -> str:
    lines = []
    total = sum(x["count"] for k in ("invisible", "letterforms", "typography", "swaps") for x in r[k])
    lines.append(f"{total} mechanical fixes (language: {r['lang']})")
    for title, key in (("Invisible characters", "invisible"), ("Letterforms", "letterforms"), ("Typography", "typography")):
        if r[key]:
            lines.append(title + ":")
            for x in r[key]:
                lines.append(f"  {x['count']:>4}x  {x['name']}")
    if r["swaps"]:
        lines.append("Word swaps (review each one, a swap can change meaning):")
        for x in r["swaps"]:
            lines.append(f"  {x['count']:>4}x  {x['find']} -> {x['replace']}")
    if total == 0:
        lines.append("Nothing to fix.")
    lines.append("Structural tells are not auto-fixed. Run `hz audit` to list them.")
    return "\n".join(lines)
