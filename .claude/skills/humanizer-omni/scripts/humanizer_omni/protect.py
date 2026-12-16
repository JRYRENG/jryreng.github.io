"""Protect content a rewrite must not touch, and split documents into blocks.

`mask()` swaps protected spans (code, URLs, math, citations, placeholders, pinned
phrases) for tokens like ⟦P1⟧ before text goes to a model; `unmask()` puts them
back. `parse_document()` splits Markdown, LaTeX or plain text into frozen blocks
(headings, code fences, tables, front matter, math environments) and prose blocks.
"""
from __future__ import annotations

import re
from dataclasses import dataclass, field
from typing import Dict, List, Optional, Sequence, Tuple

TOKEN = "\u27e6P{}\u27e7"  # ⟦P1⟧
TOKEN_RE = re.compile(r"\u27e6P(\d+)\u27e7")

_MASKS_COMMON: List[Tuple[str, "re.Pattern[str]"]] = [
    ("code", re.compile(r"`[^`\n]+`")),
    ("link-target", re.compile(r"(?<=\])\([^)\n]*\)")),
    ("url", re.compile(r"https?://[^\s<>\"'`)\]]+|www\.[^\s<>\"'`)\]]+")),
    ("email", re.compile(r"\b[\w.+-]+@[\w-]+\.[\w.-]+\b")),
    ("html", re.compile(r"</?[a-zA-Z][^>\n]*>|<!--.*?-->", re.S)),
    ("placeholder", re.compile(r"\{\{[^{}\n]+\}\}|\{[A-Za-z_][\w.]*\}|%\([a-z_]+\)[sd]|%[sd@]|\$\{[^}\n]+\}")),
]
_MASKS_LATEX: List[Tuple[str, "re.Pattern[str]"]] = [
    ("math", re.compile(r"\$\$.+?\$\$|\\\[.+?\\\]|\\\(.+?\\\)", re.S)),
    ("math", re.compile(r"(?<![\\$])\$(?!\s)[^$\n]+?(?<!\s)\$(?!\d)")),
    ("latex-ref", re.compile(r"\\(cite[a-zA-Z]*|ref|eqref|autoref|cref|Cref|label|url|href|includegraphics|input|include)\*?(\[[^\]]*\])*\{[^}]*\}")),
    ("latex-cmd", re.compile(r"\\[a-zA-Z]+\*?")),
]
_CITATION = re.compile(r"\[\d+(?:\s*[-,\u2013]\s*\d+)*\]|\[@[\w:.-]+(?:;\s*@[\w:.-]+)*\]")


@dataclass
class Masked:
    text: str
    table: Dict[str, str] = field(default_factory=dict)

    def unmask(self, text: str) -> str:
        return TOKEN_RE.sub(lambda m: self.table.get(m.group(0), m.group(0)), text)

    def missing(self, text: str) -> List[str]:
        found = TOKEN_RE.findall(text)
        out = []
        for tok in self.table:
            n = sum(1 for f in found if TOKEN.format(f) == tok)
            if n != 1:
                out.append(tok)
        return out


def mask(text: str, keep: Sequence[str] = (), latex: bool = False, citations: bool = True,
         start: int = 1) -> Masked:
    """Replace protected spans with ⟦Pn⟧ tokens."""
    table: Dict[str, str] = {}
    counter = [start]

    def stash(m: "re.Match[str]") -> str:
        tok = TOKEN.format(counter[0])
        counter[0] += 1
        table[tok] = m.group(0)
        return tok

    t = text
    for phrase in sorted((k for k in keep if k), key=len, reverse=True):
        t = re.sub(re.escape(phrase), stash, t)
    patterns = list(_MASKS_LATEX if latex else []) + _MASKS_COMMON
    for _name, rx in patterns:
        t = rx.sub(stash, t)
    if citations:
        t = _CITATION.sub(stash, t)
    return Masked(t, table)


# --------------------------------------------------------------- documents

@dataclass
class Block:
    kind: str  # prose | heading | code | table | front-matter | html | blank | latex | list
    text: str
    frozen: bool


_FENCE_OPEN = re.compile(r"^(\s*)(```|~~~)")
_HEADING = re.compile(r"^\s{0,3}#{1,6}\s")
_SETEXT = re.compile(r"^\s{0,3}(=+|-+)\s*$")
_TABLE = re.compile(r"^\s*\|")
_HR = re.compile(r"^\s{0,3}([-*_])(\s*\1){2,}\s*$")
_HTML_BLOCK = re.compile(r"^\s*<(?!https?:)[a-zA-Z!/]")


def parse_markdown(text: str) -> List[Block]:
    lines = text.split("\n")
    blocks: List[Block] = []
    i = 0
    if lines and lines[0].strip() == "---":
        for j in range(1, len(lines)):
            if lines[j].strip() in ("---", "..."):
                blocks.append(Block("front-matter", "\n".join(lines[: j + 1]), True))
                i = j + 1
                break
    para: List[str] = []

    def flush() -> None:
        if para:
            body = "\n".join(para)
            kind = "list" if re.match(r"^\s*([-*+]|\d+[.)])\s+", para[0]) else "prose"
            blocks.append(Block(kind, body, False))
            para.clear()

    while i < len(lines):
        ln = lines[i]
        fm = _FENCE_OPEN.match(ln)
        if fm:
            flush()
            fence = fm.group(2)
            j = i + 1
            while j < len(lines) and not lines[j].strip().startswith(fence):
                j += 1
            blocks.append(Block("code", "\n".join(lines[i: j + 1]), True))
            i = j + 1
            continue
        if not ln.strip():
            flush()
            blocks.append(Block("blank", ln, True))
        elif para and _SETEXT.match(ln) and not re.match(r"^\s*([-*+]|\d+[.)])\s", para[-1]):
            heading = para.pop()
            flush()
            blocks.append(Block("heading", heading + "\n" + ln, True))
        elif _HEADING.match(ln) or _HR.match(ln):
            flush()
            blocks.append(Block("heading" if _HEADING.match(ln) else "rule", ln, True))
        elif _TABLE.match(ln):
            flush()
            j = i
            while j < len(lines) and _TABLE.match(lines[j]):
                j += 1
            blocks.append(Block("table", "\n".join(lines[i:j]), True))
            i = j
            continue
        elif _HTML_BLOCK.match(ln) and not para:
            j = i
            while j < len(lines) and lines[j].strip():
                j += 1
            blocks.append(Block("html", "\n".join(lines[i:j]), True))
            i = j
            continue
        elif ln.startswith("    ") and not para and (not blocks or blocks[-1].kind == "blank"):
            j = i
            while j < len(lines) and (lines[j].startswith("    ") or not lines[j].strip()):
                j += 1
            while j > i and not lines[j - 1].strip():
                j -= 1
            blocks.append(Block("code", "\n".join(lines[i:j]), True))
            i = j
            continue
        else:
            para.append(ln)
        i += 1
    flush()
    return blocks


_LATEX_FROZEN_ENVS = (
    "equation", "equation*", "align", "align*", "gather", "gather*", "multline", "multline*", "eqnarray",
    "figure", "figure*", "table", "table*", "tabular", "verbatim", "lstlisting", "minted", "algorithm",
    "algorithmic", "tikzpicture", "thebibliography", "displaymath", "math", "split", "cases",
)
_LATEX_HEADING = re.compile(r"^\s*\\(part|chapter|section|subsection|subsubsection|paragraph|subparagraph|title|author|date|maketitle|caption|bibliography|bibliographystyle|label|tableofcontents|appendix|newpage|clearpage)\b")


def parse_latex(text: str) -> List[Block]:
    """Line-based, so "\n".join(block texts) rebuilds the file exactly."""
    lines = text.split("\n")
    blocks: List[Block] = []
    i, n = 0, len(lines)
    begin = next((k for k, ln in enumerate(lines) if "\\begin{document}" in ln), -1)
    end = next((k for k, ln in enumerate(lines) if "\\end{document}" in ln), -1)
    if begin >= 0:
        blocks.append(Block("latex", "\n".join(lines[: begin + 1]), True))
        i = begin + 1
    stop = end if end >= 0 else n
    para: List[str] = []

    def flush() -> None:
        if para:
            blocks.append(Block("prose", "\n".join(para), False))
            para.clear()

    while i < stop:
        ln = lines[i]
        env = re.match(r"^\s*\\begin\{([^}]+)\}", ln)
        if env and env.group(1) in _LATEX_FROZEN_ENVS:
            flush()
            name = env.group(1)
            j, depth = i, 0
            while j < stop:
                depth += lines[j].count("\\begin{" + name + "}")
                depth -= lines[j].count("\\end{" + name + "}")
                if depth <= 0:
                    break
                j += 1
            j = min(j, stop - 1)
            blocks.append(Block("latex", "\n".join(lines[i: j + 1]), True))
            i = j + 1
            continue
        if not ln.strip():
            flush()
            blocks.append(Block("blank", ln, True))
        elif ln.lstrip().startswith("%") or _LATEX_HEADING.match(ln) or re.match(r"^\s*\\(begin|end)\{", ln):
            flush()
            blocks.append(Block("heading" if _LATEX_HEADING.match(ln) else "latex", ln, True))
        else:
            para.append(ln)
        i += 1
    flush()
    if end >= 0:
        blocks.append(Block("latex", "\n".join(lines[end:]), True))
    return blocks


def parse_plain(text: str) -> List[Block]:
    """Paragraphs separated by blank lines. Line-based like the others."""
    blocks: List[Block] = []
    para: List[str] = []
    for ln in text.split("\n"):
        if ln.strip():
            para.append(ln)
        else:
            if para:
                blocks.append(Block("prose", "\n".join(para), False))
                para = []
            blocks.append(Block("blank", ln, True))
    if para:
        blocks.append(Block("prose", "\n".join(para), False))
    return blocks


def join_blocks(blocks: List[Block], fmt: str = "") -> str:
    """Every parser is line-based, so joining with newlines restores the document."""
    return "\n".join(b.text for b in blocks)


def parse_document(text: str, fmt: str) -> List[Block]:
    if fmt == "markdown":
        return parse_markdown(text)
    if fmt == "latex":
        return parse_latex(text)
    return parse_plain(text)


def guess_format(path: Optional[str], text: str) -> str:
    if path:
        p = path.lower()
        if p.endswith((".md", ".markdown", ".mdx", ".rmd", ".qmd")):
            return "markdown"
        if p.endswith(".tex"):
            return "latex"
        if p.endswith(".txt"):
            return "markdown" if re.search(r"(?m)^#{1,6}\s|^```", text) else "plain"
    if "\\begin{document}" in text or re.search(r"\\(section|subsection)\{", text):
        return "latex"
    if re.search(r"(?m)^#{1,6}\s|^```|^\s*[-*]\s|\]\(", text):
        return "markdown"
    return "plain"


# ------------------------------------------------------------- structure check

def structure_fingerprint(text: str, fmt: str) -> Dict[str, List[str]]:
    """Things a prose edit must never change: headings, code, tables, link targets, YAML."""
    blocks = parse_document(text, fmt)
    fp: Dict[str, List[str]] = {"frozen": [], "link_targets": [], "inline_code": [], "urls": []}
    for b in blocks:
        if b.frozen and b.kind != "blank":
            fp["frozen"].append(b.text)
    fp["link_targets"] = re.findall(r"\]\(([^)\n]*)\)", text)
    fp["inline_code"] = sorted(re.findall(r"`[^`\n]+`", text))
    fp["urls"] = sorted(re.findall(r"https?://[^\s<>\"'`)\]]+", text))
    return fp


def compare_structure(a: str, b: str, fmt: str) -> List[str]:
    fa, fb = structure_fingerprint(a, fmt), structure_fingerprint(b, fmt)
    problems = []
    if fa["frozen"] != fb["frozen"]:
        sa, sb = set(fa["frozen"]), set(fb["frozen"])
        for x in fa["frozen"]:
            if x not in sb:
                problems.append("changed or removed: " + x.strip().split("\n")[0][:80])
        for x in fb["frozen"]:
            if x not in sa:
                problems.append("added: " + x.strip().split("\n")[0][:80])
        if not problems:
            problems.append("frozen blocks were reordered")
    for key in ("link_targets", "inline_code", "urls"):
        if sorted(fa[key]) != sorted(fb[key]):
            lost = [x for x in fa[key] if x not in fb[key]]
            new = [x for x in fb[key] if x not in fa[key]]
            if lost:
                problems.append(f"{key} lost: " + ", ".join(lost[:5]))
            if new:
                problems.append(f"{key} added: " + ", ".join(new[:5]))
    return problems
