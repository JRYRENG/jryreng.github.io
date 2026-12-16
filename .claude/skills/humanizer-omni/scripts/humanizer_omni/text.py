"""Text utilities: script and language detection, sentence and word splitting,
and offset-preserving masking of code, URLs and markup.

Everything here is pure string work with the standard library.
"""
from __future__ import annotations

import re
import statistics
from typing import Dict, List, Tuple

# --------------------------------------------------------------------------- scripts

_RANGES: List[Tuple[int, int, str]] = [
    (0x0041, 0x024F, "Latin"), (0x1E00, 0x1EFF, "Latin"),
    (0x0370, 0x03FF, "Greek"),
    (0x0400, 0x052F, "Cyrillic"),
    (0x0590, 0x05FF, "Hebrew"),
    (0x0600, 0x06FF, "Arabic"), (0x0750, 0x077F, "Arabic"), (0x08A0, 0x08FF, "Arabic"),
    (0xFB50, 0xFDFF, "Arabic"), (0xFE70, 0xFEFF, "Arabic"),
    (0x0700, 0x074F, "Syriac"),
    (0x0900, 0x097F, "Devanagari"), (0x0980, 0x09FF, "Bengali"), (0x0A00, 0x0A7F, "Gurmukhi"),
    (0x0A80, 0x0AFF, "Gujarati"), (0x0B00, 0x0B7F, "Oriya"), (0x0B80, 0x0BFF, "Tamil"),
    (0x0C00, 0x0C7F, "Telugu"), (0x0C80, 0x0CFF, "Kannada"), (0x0D00, 0x0D7F, "Malayalam"),
    (0x0D80, 0x0DFF, "Sinhala"), (0x0E00, 0x0E7F, "Thai"),
    (0x1100, 0x11FF, "Hangul"), (0x3130, 0x318F, "Hangul"), (0xAC00, 0xD7AF, "Hangul"),
    (0x3040, 0x309F, "Hiragana"), (0x30A0, 0x30FF, "Katakana"),
    (0x4E00, 0x9FFF, "Han"), (0x3400, 0x4DBF, "Han"), (0xF900, 0xFAFF, "Han"), (0x20000, 0x2A6DF, "Han"),
]

PERSIAN_ONLY = set("پچژگ")  # letters Arabic does not use
PERSIAN_YEH_KEHEH = set("یک")  # U+06CC, U+06A9
ARABIC_YEH_KAF = set("يك")  # U+064A, U+0643
_FA_WORDS = set("را است این آن که از با برای های ها هستند هست می نمی شد شود کرد کند بود اما یک ما من شما او".split())
_AR_WORDS = set("في من على إلى الى أن التي الذي هذا هذه كان كانت عن مع هو هي لم لا ما قد".split())


def char_script(ch: str) -> str:
    cp = ord(ch)
    if cp < 0x41:
        return ""
    for lo, hi, name in _RANGES:
        if lo <= cp <= hi:
            return name
    return ""


def script_counts(text: str) -> Dict[str, int]:
    counts: Dict[str, int] = {}
    for ch in text:
        if ch.isalpha():
            s = char_script(ch)
            if s:
                counts[s] = counts.get(s, 0) + 1
    return counts


def dominant_script(text: str) -> str:
    c = script_counts(text)
    if not c:
        return "Latin"
    # Japanese text mixes Han and kana; any kana makes it Japanese.
    kana = c.get("Hiragana", 0) + c.get("Katakana", 0)
    if kana and kana * 10 >= sum(c.values()):
        return "Japanese"
    return max(c, key=c.get)


_STOP = {
    "en": "the and of to is in that it for with as was on are be this by not you have",
    "es": "el la los las de que y en un una es por con para no se del al lo como",
    "fr": "le la les des et est un une que qui dans pour pas sur au avec ce sont du",
    "de": "der die das und ist nicht ein eine zu den mit von sich auf für dem des im",
    "pt": "o a os as de que e em um uma é não para com por do da dos das se",
    "it": "il lo la gli le di che e è un una per non con del della dei sono si",
    "tr": "ve bir bu da de için ile çok gibi ama daha olarak olan ne mi değil",
}
_STOPSETS = {k: set(v.split()) for k, v in _STOP.items()}


def detect_lang(text: str) -> str:
    """Best-effort language code for the 13 supported languages."""
    s = dominant_script(text)
    if s == "Japanese":
        return "ja"
    if s == "Han":
        return "zh"
    if s == "Hangul":
        return "ko"
    if s == "Cyrillic":
        return "ru"
    if s == "Arabic":
        toks = re.findall(r"[\u0600-\u06ff\u200c]+", text)
        tokset = [t.replace("\u200c", "").replace("\u064a", "\u06cc").replace("\u0643", "\u06a9") for t in toks]
        fa = sum(1 for ch in text if ch in PERSIAN_ONLY) * 2 + text.count("\u200c") * 2
        fa += 3 * sum(1 for t in tokset if t in _FA_WORDS)
        ar = text.count("\u0629") + 3 * sum(1 for t in toks if t in _AR_WORDS)
        ar += sum(1 for t in toks if t.startswith("\u0627\u0644") and len(t) > 3) // 2
        return "fa" if fa >= ar else "ar"
    if s != "Latin":
        return "en"
    toks = re.findall(r"[a-zà-ÿğışçöü]+", text.lower())[:4000]
    if not toks:
        return "en"
    scores = {k: sum(1 for t in toks if t in st) for k, st in _STOPSETS.items()}
    # Turkish letters are a strong hint.
    if re.search(r"[ğış]", text.lower()):
        scores["tr"] += len(toks) // 20 + 2
    best = max(scores, key=scores.get)
    return best if scores[best] > 0 else "en"


def is_cjk(lang: str) -> bool:
    return lang in ("zh", "ja")


# ------------------------------------------------------------------- masking

_FRONT_MATTER = re.compile(r"\A---\n.*?\n(---|\.\.\.)\n", re.S)
_FENCE = re.compile(r"(^|\n)(```|~~~)[^\n]*\n.*?(\n\2[^\n]*(?=\n|$)|\Z)", re.S)
_INDENTED_CODE = re.compile(r"(?:(?<=\n\n)|\A)((?: {4}|\t)[^\n]*(?:\n(?: {4}|\t)[^\n]*)*)")
_INLINE_CODE = re.compile(r"`[^`\n]+`")
_URL = re.compile(r"https?://[^\s<>\"'`)\]]+|www\.[^\s<>\"'`)\]]+")
_EMAIL = re.compile(r"\b[\w.+-]+@[\w-]+\.[\w.-]+\b")
_LINK_TARGET = re.compile(r"(?<=\])\([^)\n]*\)")
_HTML_TAG = re.compile(r"</?[a-zA-Z][^>\n]*>|<!--.*?-->", re.S)
_TABLE_ROW = re.compile(r"(?m)^\s*\|.*\|\s*$")


def _blank(m: "re.Match[str]") -> str:
    return re.sub(r"[^\n]", " ", m.group(0))


_BLOCKQUOTE = re.compile(r"(?m)^\s{0,3}>.*$")


def blank_noise(text: str, tables: bool = True, quotes: bool = True) -> str:
    """Same-length copy of text with code, URLs, markup and tables blanked out.

    Offsets in the result map one-to-one onto the original, so findings can be
    reported with real line numbers.
    """
    t = _FRONT_MATTER.sub(_blank, text)
    t = _FENCE.sub(_blank, t)
    t = _INLINE_CODE.sub(_blank, t)
    t = _LINK_TARGET.sub(_blank, t)
    t = _URL.sub(_blank, t)
    t = _EMAIL.sub(_blank, t)
    t = _HTML_TAG.sub(_blank, t)
    if tables:
        t = _TABLE_ROW.sub(_blank, t)
    if quotes:
        t = _BLOCKQUOTE.sub(_blank, t)
    return t


def line_of(text: str, offset: int) -> int:
    return text.count("\n", 0, offset) + 1


# ------------------------------------------------------------------ splitting

_ABBREV = re.compile(
    r"\b(e\.g|i\.e|etc|vs|Dr|Mr|Mrs|Ms|Prof|Sr|Jr|St|No|Fig|Eq|al|approx|cf|U\.S|U\.K)\.$", re.I
)
_SENT_END = re.compile(r"([.!?。！？؟۔।]+[\"'”’)\]」』»]*)(\s+|$)")
_HEADING = re.compile(r"^\s{0,3}#{1,6}\s")
_LIST_ITEM = re.compile(r"^\s*([-*+•]|\d+[.)])\s+")


def sentences(text: str) -> List[Tuple[int, int, str]]:
    """Split into sentences. Returns (start, end, sentence) with offsets into text.

    Headings, list items and line breaks inside a paragraph end a sentence, because
    they never continue one in practice.
    """
    out: List[Tuple[int, int, str]] = []
    pos = 0
    for line_m in re.finditer(r"[^\n]+", text):
        line = line_m.group(0)
        base = line_m.start()
        if not line.strip() or _HEADING.match(line):
            continue
        body_start = 0
        lm = _LIST_ITEM.match(line)
        if lm:
            body_start = lm.end()
        start = body_start
        for m in _SENT_END.finditer(line, body_start):
            chunk = line[start:m.end(1)]
            if _ABBREV.search(chunk.rstrip()) and m.end() < len(line):
                continue
            if chunk.strip():
                s = start + (len(chunk) - len(chunk.lstrip()))
                out.append((base + s, base + m.end(1), chunk.strip()))
            start = m.end()
        if start < len(line) and line[start:].strip():
            rest = line[start:]
            s = start + (len(rest) - len(rest.lstrip()))
            out.append((base + s, base + len(line.rstrip()), rest.strip()))
        pos = base + len(line)
    return out


_WORD = re.compile(r"[^\W_]+(?:['’\-][^\W_]+)*", re.U)
_CJK_CHAR = re.compile(r"[぀-ヿ㐀-䶿一-鿿豈-﫿가-힯]")


def words(text: str) -> List[str]:
    """Word tokens. CJK characters count one token each; Hangul syllable blocks too."""
    toks = []
    for w in _WORD.findall(text):
        if _CJK_CHAR.search(w):
            toks.extend(ch for ch in w if not ch.isspace())
        else:
            toks.append(w)
    return toks


def word_count(text: str, lang: str = "en") -> int:
    """Word-equivalent count. For Chinese and Japanese, about 1.6 characters per word."""
    toks = words(text)
    if is_cjk(lang):
        cjk = sum(1 for t in toks if _CJK_CHAR.match(t))
        return int(cjk / 1.6) + (len(toks) - cjk)
    return len(toks)


def paragraphs(text: str) -> List[Tuple[int, str]]:
    """(offset, paragraph) for prose paragraphs; headings and blank blocks skipped."""
    out = []
    for m in re.finditer(r"(?:[^\n]+\n?)+", text):
        block = m.group(0).strip("\n")
        if not block.strip():
            continue
        lines = [ln for ln in block.split("\n") if ln.strip()]
        if all(_HEADING.match(ln) for ln in lines):
            continue
        out.append((m.start(), block))
    return out


def cov(xs: List[float]) -> float:
    if len(xs) < 2:
        return 0.0
    m = statistics.mean(xs)
    return statistics.pstdev(xs) / m if m else 0.0


def mattr(tokens: List[str], window: int = 50) -> float:
    toks = [t.lower() for t in tokens]
    if not toks:
        return 0.0
    if len(toks) <= window:
        return len(set(toks)) / len(toks)
    total = 0.0
    n = 0
    for i in range(0, len(toks) - window + 1):
        total += len(set(toks[i:i + window])) / window
        n += 1
    return total / n


_DIGIT_MAP = str.maketrans("۰۱۲۳۴۵۶۷۸۹٠١٢٣٤٥٦٧٨٩", "01234567890123456789")


def ascii_digits(text: str) -> str:
    """Map Persian and Arabic-Indic digits to ASCII, and their separators."""
    return text.translate(_DIGIT_MAP).replace("٫", ".").replace("٬", ",")
