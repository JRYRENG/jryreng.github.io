"""The rewrite pipeline.

For each section of a document:
  1. skip it if it already reads clean (the no-edit gate), unless forced;
  2. mask protected spans (code, URLs, math, citations, pinned phrases);
  3. send the prose blocks to the model with the assembled system prompt;
  4. check that every protected token came back and every block is present;
  5. run the fact-lock check against the original; on failure, ask the model to
     repair just those problems, and keep the original section if it still fails;
  6. optionally run a second "find the survivors" pass;
  7. check the length budget.
Frozen blocks (headings, code fences, tables, front matter, math environments)
never reach the model, so they come back byte-for-byte.
"""
from __future__ import annotations

import re
from dataclasses import dataclass, field
from typing import Any, Callable, Dict, List, Optional, Sequence, Tuple

from . import detect, facts, prompts
from . import text as T
from .protect import Block, Masked, compare_structure, guess_format, join_blocks, mask, parse_document
from .providers import CallOptions, ProviderError, complete


@dataclass
class Options:
    mode: str = "auto"
    lang: Optional[str] = None
    voice: Optional[str] = None
    sample: Optional[str] = None
    keep: Sequence[str] = ()
    volume: str = "auto"  # free | careful | minimal | auto
    length: Optional[str] = None  # "0.8-1.1" ratio or "200-300" words
    passes: int = 1
    force: bool = False
    max_chunk_words: int = 900
    repairs: int = 2
    dry_run: bool = False
    call: CallOptions = field(default_factory=CallOptions)
    log: Callable[[str], None] = lambda s: None


@dataclass
class Unit:
    index: List[int]  # block indexes
    section: str


def _sections(blocks: List[Block], max_words: int) -> List[Unit]:
    units: List[Unit] = []
    current: List[int] = []
    title = "(start)"
    words = 0

    def push() -> None:
        nonlocal current, words
        if current:
            units.append(Unit(current, title))
        current, words = [], 0

    for i, b in enumerate(blocks):
        if b.kind == "heading":
            push()
            title = b.text.strip().split("\n")[0].lstrip("#").strip()[:80] or title
            continue
        if b.frozen:
            continue
        n = len(T.words(b.text))
        if current and words + n > max_words:
            push()
        current.append(i)
        words += n
    push()
    return units


def _parse_length(spec: Optional[str], original_words: int) -> Optional[Tuple[int, int]]:
    if not spec:
        return None
    m = re.match(r"^\s*([\d.]+)\s*-\s*([\d.]+)\s*$", spec)
    if not m:
        return None
    a, b = float(m.group(1)), float(m.group(2))
    if b <= 3:  # ratio
        return int(original_words * a), int(original_words * b + 0.999)
    return int(a), int(b)


def _check(original: str, new: str, masked: List[Masked], new_masked: List[str], lang: str) -> List[str]:
    problems: List[str] = []
    for mk, nm in zip(masked, new_masked):
        miss = mk.missing(nm)
        if miss:
            problems.append("Protected tokens missing or duplicated: " + ", ".join(miss[:10]) + ". Copy each ⟦Pn⟧ token exactly once.")
    fc = facts.compare(original, new, lang)
    for e in fc["errors"]:
        if "lost" in e:
            problems.append(f"Lost {e['kind']}: " + ", ".join(e["lost"][:10]) + ". Put them back.")
        if "added" in e:
            problems.append(f"New {e['kind']} not in the original: " + ", ".join(e["added"][:10]) + ". Remove them; never invent facts.")
    return problems


def rewrite_text(text: str, opts: Options, fmt: Optional[str] = None, path: Optional[str] = None) -> Dict[str, Any]:
    fmt = fmt or guess_format(path, text)
    lang = opts.lang or T.detect_lang(text)
    from .context import resolve_mode
    opts.mode, detected = resolve_mode(opts.mode, text, lang)
    blocks = parse_document(text, fmt)
    units = _sections(blocks, opts.max_chunk_words)
    total_words = T.word_count(text, lang)
    long_doc = total_words >= 1500 or sum(1 for b in blocks if b.kind == "heading") >= 2
    volume = opts.volume if opts.volume != "auto" else ("careful" if long_doc else "free")
    system = prompts.build_system(opts.mode, lang, opts.voice, opts.sample, structural=total_words >= 400 and opts.mode not in ("technical", "legal", "ux"))
    before = detect.analyze(text, opts.mode, lang)
    report: Dict[str, Any] = {"format": fmt, "lang": lang, "mode": opts.mode, "mode_detected": detected, "volume": volume, "sections": [], "before": _brief(before),
                              "provider": opts.call.provider, "model": opts.call.model, "system_prompt_chars": len(system)}
    new_blocks = [Block(b.kind, b.text, b.frozen) for b in blocks]
    for u in units:
        orig_texts = [blocks[i].text for i in u.index]
        new_texts, sec = process_unit(orig_texts, u.section, opts, lang, system, volume, latex=fmt == "latex")
        if new_texts:
            for i, t in zip(u.index, new_texts):
                new_blocks[i].text = t
        report["sections"].append(sec)
    result = join_blocks(new_blocks, fmt)
    if opts.dry_run:
        return {"text": result, "report": report}
    after_all = detect.analyze(result, opts.mode, lang)
    report["after"] = _brief(after_all)
    report["facts"] = facts.compare(text, result, lang)
    report["structure"] = compare_structure(text, result, fmt) if fmt != "plain" else []
    report["changed_sentences"] = _changed_ratio(text, result)
    return {"text": result, "report": report}



def process_unit(orig_texts: List[str], title: str, opts: Options, lang: str, system: str, volume: str,
                 latex: bool = False) -> Tuple[Optional[List[str]], Dict[str, Any]]:
    """Rewrite one section's prose blocks. Returns (new texts or None, section report)."""
    joined = "\n\n".join(orig_texts)
    sec: Dict[str, Any] = {"section": title, "blocks": len(orig_texts), "words": T.word_count(joined, lang)}
    verdict = detect.analyze(joined, opts.mode, lang)
    sec["score_before"] = verdict["score"]
    if not opts.force and verdict["verdict"] == "Clean" and sec["words"] >= 40:
        sec["status"] = "skipped (already clean)"
        opts.log(f"  skip  {title[:50]}  ({verdict['score']}/100, clean)")
        return None, sec
    if not opts.force and opts.mode == "informal" and verdict["recommendation"] != "rewrite":
        sec["status"] = "skipped (informal, no clear tells)"
        return None, sec
    masked: List[Masked] = []
    counter = 1
    for t in orig_texts:
        mk = mask(t, keep=opts.keep, latex=latex, start=counter)
        counter += len(mk.table)
        masked.append(mk)
    bounds = _parse_length(opts.length, sec["words"]) if opts.length else None
    length_txt = f"{bounds[0]} to {bounds[1]} words" if bounds else None
    user = prompts.build_user([m.text for m in masked], opts.mode, lang, keep=(), length=length_txt, volume=volume, force=opts.force)
    if opts.dry_run:
        sec["status"] = "would rewrite"
        sec["user_prompt_chars"] = len(user)
        opts.log(f"  plan  {title[:50]}  ({verdict['score']}/100, {sec['words']} words)")
        return None, sec
    opts.log(f"  edit  {title[:50]}  ({verdict['score']}/100, {sec['words']} words)")

    def wrap(items: List[str]) -> str:
        return "\n\n".join(f'<block id="{i}">{p}</block>' for i, p in enumerate(items, 1)) if len(items) > 1 else items[0]

    try:
        reply = complete(system, user, opts.call)
        parts, notes = prompts.parse_reply(reply, len(masked))
        if parts is None:
            reply = complete(system, user + "\n\nYour last reply did not follow the output format. Follow it exactly.", opts.call)
            parts, notes = prompts.parse_reply(reply, len(masked))
        if parts is None:
            raise ProviderError("The model did not return the blocks in the required format.")
        draft_masked = parts
        new_texts = [mk.unmask(p) for mk, p in zip(masked, parts)]
        problems = _check(joined, "\n\n".join(new_texts), masked, draft_masked, lang)
        tries = 0
        while problems and tries < opts.repairs:
            tries += 1
            opts.log(f"        repair {tries}: " + problems[0][:90])
            reply = complete(system, prompts.build_repair(wrap([m.text for m in masked]), wrap(draft_masked), problems, len(masked)), opts.call)
            parts2, notes2 = prompts.parse_reply(reply, len(masked))
            if parts2 is None:
                continue
            draft_masked, notes = parts2, notes2 or notes
            new_texts = [mk.unmask(p) for mk, p in zip(masked, draft_masked)]
            problems = _check(joined, "\n\n".join(new_texts), masked, draft_masked, lang)
        if problems:
            sec["status"] = "kept original (fact check failed)"
            sec["problems"] = problems
            opts.log("        kept original: " + problems[0][:90])
            return None, sec
        if opts.passes >= 2:
            reply = complete(system, prompts.build_audit_pass(wrap([m.text for m in masked]), wrap(draft_masked), len(masked)), opts.call)
            parts3, notes3 = prompts.parse_reply(reply, len(masked))
            if parts3 is not None:
                cand = [mk.unmask(p) for mk, p in zip(masked, parts3)]
                if not _check(joined, "\n\n".join(cand), masked, parts3, lang):
                    new_texts, notes = cand, (notes + "\n" + notes3).strip()
        if bounds:
            n_new = T.word_count("\n\n".join(new_texts), lang)
            sec["length"] = f"{n_new} words (target {bounds[0]} to {bounds[1]})"
        after = detect.analyze("\n\n".join(new_texts), opts.mode, lang)
        sec.update({"status": "rewritten", "score_after": after["score"], "notes": notes, "overshoot": after["overshoot"]})
        return new_texts, sec
    except ProviderError as e:
        sec["status"] = f"kept original (provider error: {e})"
        opts.log("        " + sec["status"][:120])
        return None, sec


def rewrite_docx_file(src: str, dst: str, opts: Options) -> Dict[str, Any]:
    from . import docx_io
    text = docx_io.read_text(src)
    lang = opts.lang or T.detect_lang(text)
    from .context import resolve_mode
    opts.mode, _detected = resolve_mode(opts.mode, text, lang)
    volume = opts.volume if opts.volume != "auto" else "careful"
    system = prompts.build_system(opts.mode, lang, opts.voice, opts.sample, structural=False)
    sections: List[Dict[str, Any]] = []

    def rw(texts: List[str], title: str) -> Optional[List[str]]:
        new, sec = process_unit(texts, title, opts, lang, system, volume)
        sections.append(sec)
        return new

    before = detect.analyze(text, opts.mode, lang)
    if opts.dry_run:
        from . import docx_io as d
        import docx  # type: ignore
        items = d.editable_paragraphs(docx.Document(src))
        return {"report": {"format": "docx", "lang": lang, "mode": opts.mode, "volume": volume, "before": _brief(before),
                           "sections": [], "editable_paragraphs": sum(1 for *_, r in items if not r),
                           "skipped": [(t[:60], r) for _, t, r in items if r and r != "too short"]}}
    res = docx_io.rewrite_docx(src, dst, rw)
    after_text = docx_io.read_text(dst)
    after = detect.analyze(after_text, opts.mode, lang)
    report = {"format": "docx", "lang": lang, "mode": opts.mode, "volume": volume, "sections": sections, "before": _brief(before),
              "after": _brief(after), "facts": facts.compare(text, after_text, lang), "skipped_paragraphs": res["skipped"],
              "paragraphs_changed": res["paragraphs_changed"], "changed_sentences": _changed_ratio(text, after_text)}
    return {"report": report}

def _brief(r: Dict[str, Any]) -> Dict[str, Any]:
    return {"score": r["score"], "verdict": r["verdict"], "strong_tells": r["strong_tells"], "fix_first": r["fix_first"][:3]}


def _changed_ratio(a: str, b: str) -> float:
    sa = {s for _, _, s in T.sentences(a)}
    sb = {s for _, _, s in T.sentences(b)}
    if not sa:
        return 0.0
    return round(1 - len(sa & sb) / len(sa), 3)


def render_report(r: Dict[str, Any]) -> str:
    auto = " (detected automatically)" if r.get("mode_detected") else ""
    lines = [f"Format: {r['format']}   Language: {r['lang']}   Mode: {r['mode']}{auto}   Length budget: {r['volume']}"]
    if "after" in r:
        lines.append(f"Score: {r['before']['score']} ({r['before']['verdict']}) -> {r['after']['score']} ({r['after']['verdict']})")
    for s in r["sections"]:
        extra = f" -> {s['score_after']}" if "score_after" in s else ""
        lines.append(f"  [{s['status']}] {s['section'][:60]}  ({s['score_before']}{extra}, {s['words']} words)")
        for p in s.get("problems", [])[:3]:
            lines.append(f"      problem: {p[:110]}")
        for o in s.get("overshoot", [])[:2]:
            lines.append(f"      overshoot: {o[:110]}")
        if s.get("length"):
            lines.append(f"      length: {s['length']}")
    if "facts" in r:
        lines.append(facts.render_compare(r["facts"]))
    if r.get("structure"):
        lines.append("Structure changed: " + "; ".join(r["structure"][:5]))
    if "changed_sentences" in r:
        lines.append(f"About {round(r['changed_sentences'] * 100)}% of sentences changed.")
    return "\n".join(lines)
