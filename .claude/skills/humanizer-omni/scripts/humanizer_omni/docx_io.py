"""Word (.docx) support.

Reading works with no dependencies (the XML is unzipped directly). Rewriting needs
python-docx (`pip install python-docx`) and keeps formatting safe: a paragraph is
rewritten only when all its runs share one format and it holds no links, fields
or images. Mixed-format paragraphs are left alone and reported, so bold and italic
inside a sentence are never lost.
"""
from __future__ import annotations

import re
import zipfile
from typing import Any, Dict, List, Tuple
from xml.etree import ElementTree as ET

W = "{http://schemas.openxmlformats.org/wordprocessingml/2006/main}"


def read_text(path: str) -> str:
    """Plain text of a .docx, one paragraph per line, no dependencies."""
    with zipfile.ZipFile(path) as z:
        xml = z.read("word/document.xml")
    root = ET.fromstring(xml)
    paras = []
    for p in root.iter(W + "p"):
        texts = []
        for node in p.iter():
            if node.tag == W + "t" and node.text:
                texts.append(node.text)
            elif node.tag == W + "tab":
                texts.append("\t")
            elif node.tag in (W + "br", W + "cr"):
                texts.append("\n")
        style = p.find(f"{W}pPr/{W}pStyle")
        prefix = ""
        if style is not None and re.match(r"(?i)heading\s?(\d)", style.get(W + "val", "")):
            level = int(re.match(r"(?i)heading\s?(\d)", style.get(W + "val", "")).group(1))
            prefix = "#" * level + " "
        paras.append(prefix + "".join(texts))
    return "\n\n".join(p for p in paras if p.strip())


def _run_format(run: Any) -> Tuple[Any, ...]:
    f = run.font
    return (run.style.name if run.style is not None else None, f.bold, f.italic, f.underline, f.strike, f.name, f.size,
            f.superscript, f.subscript, f.highlight_color, str(f.color.rgb) if f.color is not None and f.color.type is not None else None)


def editable_paragraphs(doc: Any) -> List[Tuple[Any, str, str]]:
    """(paragraph, text, reason) for body and table paragraphs; reason is '' when editable."""
    out = []

    def visit(paragraphs: Any) -> None:
        for p in paragraphs:
            text = p.text
            if not text.strip():
                continue
            style = p.style.name if p.style is not None else ""
            runs = p.runs
            reason = ""
            if style.lower().startswith(("heading", "title", "caption", "toc")):
                reason = "heading"
            elif "".join(r.text for r in runs) != text:
                reason = "contains links or fields"
            elif any(r._element.xpath(".//w:drawing|.//w:pict|.//w:fldChar|.//w:instrText|.//w:footnoteReference|.//w:endnoteReference") for r in runs):
                reason = "contains images, fields or notes"
            elif len({_run_format(r) for r in runs if r.text}) > 1:
                reason = "mixed formatting"
            elif len(text.split()) < 4:
                reason = "too short"
            out.append((p, text, reason))

    visit(doc.paragraphs)
    for table in doc.tables:
        for row in table.rows:
            for cell in row.cells:
                visit(cell.paragraphs)
    return out


def set_paragraph_text(p: Any, text: str) -> None:
    runs = [r for r in p.runs if r.text]
    if not runs:
        return
    runs[0].text = text
    for r in runs[1:]:
        r.text = ""


def rewrite_docx(src: str, dst: str, rewrite_blocks: Any, log: Any = print) -> Dict[str, Any]:
    """rewrite_blocks(list_of_texts, section_title) -> list_of_texts (same length)."""
    try:
        import docx  # type: ignore
    except ImportError:
        raise RuntimeError("Rewriting .docx needs python-docx: pip install python-docx. Scoring works without it.")
    doc = docx.Document(src)
    items = editable_paragraphs(doc)
    skipped = [(t[:60], r) for _, t, r in items if r and r != "too short"]
    groups: List[Tuple[str, List[Tuple[Any, str]]]] = []
    title = "(start)"
    current: List[Tuple[Any, str]] = []
    for p, t, reason in items:
        if reason == "heading":
            if current:
                groups.append((title, current))
            title, current = t[:80], []
            continue
        if not reason:
            current.append((p, t))
            if sum(len(x[1].split()) for x in current) > 700:
                groups.append((title, current))
                current = []
    if current:
        groups.append((title, current))
    changed = 0
    for title, group in groups:
        new = rewrite_blocks([t for _, t in group], title)
        if not new or len(new) != len(group):
            continue
        for (p, old), nt in zip(group, new):
            if nt.strip() and nt != old:
                set_paragraph_text(p, nt.strip())
                changed += 1
    doc.save(dst)
    return {"paragraphs_changed": changed, "skipped": skipped}
