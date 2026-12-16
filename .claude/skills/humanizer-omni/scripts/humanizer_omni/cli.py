"""Command-line interface: `hz <command>` (also `humanizer <command>`)."""
from __future__ import annotations

import argparse
import difflib
import json
import os
import sys
from pathlib import Path
from typing import List, Optional

from . import __version__, clean as C, detect, facts, pipeline, prompts
from . import text as T
from .providers import CallOptions, ProviderError, auto_provider, list_providers

EPILOG = """examples:
  hz score draft.md                    score a file (lower is cleaner); the genre is detected automatically
  hz context paper.tex                 show which genre rules apply and why
  pbpaste | hz audit -                 list every tell with line numbers
  hz clean post.txt -o post.clean.txt  safe mechanical fixes only
  hz facts original.md rewrite.md      fail if a fact was lost or invented
  hz compare original.md rewrite.md    before/after scores plus the fact check
  hz prompt --text-file draft.md       system prompt for any chat model, tuned to the draft's genre
  hz rewrite essay.md --provider anthropic
  hz rewrite paper.tex --provider openai --mode academic --passes 2
  hz rewrite notes.md --provider ollama --model qwen3:14b
  hz mcp                               run as an MCP server (Claude Desktop, Cursor, VS Code, ChatGPT)
  hz serve                             local web app at http://127.0.0.1:8765
"""


def _read(path: str) -> str:
    if path == "-":
        return sys.stdin.read()
    if path.lower().endswith(".docx"):
        from .docx_io import read_text
        return read_text(path)
    return Path(path).read_text(encoding="utf-8")


def _out(s: str) -> None:
    sys.stdout.write(s if s.endswith("\n") else s + "\n")


MODE_CHOICES = ["auto"] + detect.MODES + sorted(k for k in __import__("humanizer_omni.context", fromlist=["ALIASES"]).ALIASES if k != "auto")
MODE_HELP = "genre rules; default auto (detected from the text). Aliases such as professional, paper, cv, docs work too"


def _common(p: argparse.ArgumentParser) -> None:
    p.add_argument("--mode", default="auto", choices=MODE_CHOICES, metavar="MODE", help=MODE_HELP)
    p.add_argument("--lang", default=None, choices=prompts.LANGS, help="default: detected from the text")
    p.add_argument("--json", action="store_true", help="machine-readable output")


def cmd_score(a: argparse.Namespace) -> int:
    text = _read(a.file)
    r = detect.analyze(text, a.mode, a.lang)
    if a.json:
        slim = {k: v for k, v in r.items() if k != "hits"}
        slim["hits"] = [{k: h[k] for k in ("id", "name", "strength", "line", "match")} for h in r["hits"]]
        _out(json.dumps(slim, ensure_ascii=False, indent=2))
    else:
        _out(detect.render(r, a.file if a.file != "-" else ""))
    if a.fail_above is not None and r["score"] > a.fail_above:
        return 1
    return 0


def cmd_audit(a: argparse.Namespace) -> int:
    au = detect.audit(_read(a.file), a.mode, a.lang)
    if a.json:
        _out(json.dumps(au, ensure_ascii=False, indent=2))
    else:
        _out(detect.render_audit(au))
    return 0


def cmd_clean(a: argparse.Namespace) -> int:
    text = _read(a.file)
    out, rep = C.clean(text, a.lang, swap_words=a.swap_words, dash=a.dash, quotes=a.quotes)
    if a.json:
        _out(json.dumps({"text": out, "report": rep}, ensure_ascii=False, indent=2))
        return 0
    if a.output:
        Path(a.output).write_text(out, encoding="utf-8")
        print(f"wrote {a.output}", file=sys.stderr)
    else:
        sys.stdout.write(out)
    if a.report or a.output:
        print(C.render_report(rep), file=sys.stderr)
    return 0


def cmd_facts(a: argparse.Namespace) -> int:
    ta = _read(a.file)
    if not a.other:
        led = facts.ledger(ta)
        _out(json.dumps(led, ensure_ascii=False, indent=2) if a.json else facts.render_ledger(led))
        return 0
    tb = _read(a.other)
    lang = a.lang or T.detect_lang(ta)
    r = facts.compare(ta, tb, lang)
    _out(json.dumps(r, ensure_ascii=False, indent=2) if a.json else facts.render_compare(r))
    return 0 if r["ok"] else 1


def cmd_compare(a: argparse.Namespace) -> int:
    ta, tb = _read(a.before), _read(a.after)
    lang = a.lang or T.detect_lang(ta)
    from .context import resolve_mode
    mode, _ = resolve_mode(a.mode, ta, lang)
    ra, rb = detect.analyze(ta, mode, lang), detect.analyze(tb, mode, lang)
    fc = facts.compare(ta, tb, lang)
    from .protect import compare_structure, guess_format
    fmt = guess_format(a.before, ta)
    struct = compare_structure(ta, tb, fmt) if fmt != "plain" else []
    if a.json:
        _out(json.dumps({"before": {k: ra[k] for k in ("score", "verdict", "strong_tells")}, "after": {k: rb[k] for k in ("score", "verdict", "strong_tells", "overshoot", "fix_first")},
                         "facts": fc, "structure": struct}, ensure_ascii=False, indent=2))
    else:
        _out(f"Before: {ra['score']}/100 ({ra['verdict']}, {ra['strong_tells']} strong tells)")
        _out(f"After:  {rb['score']}/100 ({rb['verdict']}, {rb['strong_tells']} strong tells)   change {rb['score'] - ra['score']:+d}")
        _out(facts.render_compare(fc))
        if struct:
            _out("Structure changed: " + "; ".join(struct[:6]))
        for o in rb["overshoot"]:
            _out("Overshoot: " + o)
        if rb["fix_first"] and rb["verdict"] not in ("Clean",):
            _out("Still to fix: " + rb["fix_first"][0])
    return 0 if fc["ok"] and not struct else 1


def cmd_prompt(a: argparse.Namespace) -> int:
    from .context import normalize_mode, resolve_mode
    sample = Path(a.sample).read_text(encoding="utf-8") if a.sample else None
    mode, lang = normalize_mode(a.mode), a.lang
    if a.text_file:
        t = _read(a.text_file)
        lang = lang or T.detect_lang(t)
        mode, _ = resolve_mode(mode, t, lang)
    if mode == "auto":
        mode = "general"
    _out(prompts.build_system(mode, lang or "en", a.voice, sample, structural=a.structural, compact=a.compact))
    return 0


def cmd_context(a: argparse.Namespace) -> int:
    from .context import detect_mode
    t = _read(a.file)
    lang = a.lang or T.detect_lang(t)
    d = detect_mode(t, lang)
    if a.json:
        _out(json.dumps({"lang": lang, **d}, ensure_ascii=False, indent=2))
    else:
        _out(f"Mode: {d['mode']} ({d['label']}), confidence {d['confidence']:.0%}")
        _out(f"Language: {lang}")
        if d["reasons"]:
            _out("Signals: " + "; ".join(f'"{x}"' for x in d["reasons"]))
        others = [f"{m} {v}" for m, v in d["scores"].items() if m != d["mode"]][:3]
        if others:
            _out("Runner-up evidence: " + ", ".join(others))
    return 0


def _call_opts(a: argparse.Namespace) -> CallOptions:
    provider = a.provider or auto_provider()
    if not provider:
        raise ProviderError("No provider. Pass --provider (anthropic, openai, gemini, openrouter, ollama, ...) or set an API key "
                            "such as ANTHROPIC_API_KEY or OPENAI_API_KEY. `hz providers` lists them all.")
    return CallOptions(provider=provider, model=a.model, base_url=a.base_url, api_key_env=a.api_key_env, temperature=a.temperature,
                       max_tokens=a.max_tokens, timeout=a.timeout, cmd=a.cmd)


def cmd_rewrite(a: argparse.Namespace) -> int:
    log = (lambda s: print(s, file=sys.stderr)) if not a.quiet else (lambda s: None)
    try:
        call = _call_opts(a) if not a.dry_run else CallOptions(provider=a.provider or auto_provider() or "anthropic", model=a.model)
    except ProviderError as e:
        print(f"error: {e}", file=sys.stderr)
        return 2
    sample = Path(a.sample).read_text(encoding="utf-8") if a.sample else None
    opts = pipeline.Options(mode=a.mode, lang=a.lang, voice=a.voice, sample=sample, keep=a.keep or [], volume=a.volume, length=a.length,
                            passes=a.passes, force=a.force, max_chunk_words=a.max_chunk_words, dry_run=a.dry_run, call=call, log=log)
    log(f"Humanizer Omni {__version__}: provider {call.provider}" + (f", model {call.model}" if call.model else "") + (" (dry run)" if a.dry_run else ""))
    if a.file.lower().endswith(".docx"):
        dst = a.output or (a.file if a.in_place else a.file[:-5] + ".humanized.docx")
        try:
            res = pipeline.rewrite_docx_file(a.file, dst, opts)
        except RuntimeError as e:
            print(f"error: {e}", file=sys.stderr)
            return 2
        rep = res["report"]
        if a.json:
            _out(json.dumps(rep, ensure_ascii=False, indent=2, default=str))
        else:
            print(pipeline.render_report(rep) if "after" in rep else json.dumps(rep, ensure_ascii=False, indent=2, default=str), file=sys.stderr)
            if not a.dry_run:
                print(f"wrote {dst}", file=sys.stderr)
        return 0
    text = _read(a.file)
    res = pipeline.rewrite_text(text, opts, path=None if a.file == "-" else a.file)
    rep = res["report"]
    if a.json:
        _out(json.dumps({"text": res["text"], "report": rep}, ensure_ascii=False, indent=2, default=str))
        return 0 if rep.get("facts", {}).get("ok", True) else 3
    if a.dry_run:
        print(pipeline.render_report(rep), file=sys.stderr)
        print(f"System prompt: {rep['system_prompt_chars']} characters. Nothing was sent.", file=sys.stderr)
        return 0
    if a.diff:
        diff = difflib.unified_diff(text.splitlines(True), res["text"].splitlines(True), "original", "humanized")
        sys.stdout.writelines(diff)
    elif a.file == "-" and not a.output:
        sys.stdout.write(res["text"])
    else:
        dst = a.output or (a.file if a.in_place else _humanized_name(a.file))
        Path(dst).write_text(res["text"], encoding="utf-8")
        print(f"wrote {dst}", file=sys.stderr)
    print(pipeline.render_report(rep), file=sys.stderr)
    return 0 if rep["facts"]["ok"] else 3


def _humanized_name(path: str) -> str:
    p = Path(path)
    return str(p.with_name(p.stem + ".humanized" + p.suffix))


def cmd_providers(a: argparse.Namespace) -> int:
    rows = list_providers()
    if a.json:
        _out(json.dumps(rows, indent=2))
        return 0
    _out(f"{'provider':<12} {'default model':<40} {'key':<8} notes")
    for r in rows:
        key = "-" if r["key_set"] is None else ("set" if r["key_set"] else "missing")
        _out(f"{r['name']:<12} {(r['default_model'] or '(--model)'):<40} {key:<8} {r['note']}")
    _out("\nOverride any default with --model or HUMANIZER_MODEL. Pick a default provider with HUMANIZER_PROVIDER.")
    auto = auto_provider()
    _out(f"Auto-selected provider right now: {auto or 'none (no API key found)'}")
    return 0


def cmd_mcp(a: argparse.Namespace) -> int:
    from .mcp_server import serve
    serve()
    return 0


def cmd_serve(a: argparse.Namespace) -> int:
    from .server import run
    run(a.host, a.port, a.open)
    return 0


def build_parser() -> argparse.ArgumentParser:
    ap = argparse.ArgumentParser(prog="hz", description="Humanizer Omni: find and remove AI writing tells without changing what the text says.",
                                 epilog=EPILOG, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--version", action="version", version=f"humanizer-omni {__version__}")
    sub = ap.add_subparsers(dest="cmd", required=True)

    p = sub.add_parser("score", help="0-100 tell score with a fix-first list")
    p.add_argument("file", nargs="?", default="-")
    _common(p)
    p.add_argument("--fail-above", type=int, default=None, help="exit 1 when the score is higher (for CI and pre-commit)")
    p.set_defaults(func=cmd_score)

    p = sub.add_parser("audit", help="every finding with its § number and line")
    p.add_argument("file", nargs="?", default="-")
    _common(p)
    p.set_defaults(func=cmd_audit)

    p = sub.add_parser("clean", help="safe mechanical fixes (invisible characters, dashes, quotes)")
    p.add_argument("file", nargs="?", default="-")
    p.add_argument("--lang", default=None, choices=prompts.LANGS)
    p.add_argument("--swap-words", action="store_true", help="also swap stock words for plain ones (review the report)")
    p.add_argument("--dash", default="auto", choices=["auto", "comma", "period", "colon", "paren", "keep"])
    p.add_argument("--quotes", default="auto", choices=["auto", "straight", "keep"])
    p.add_argument("-o", "--output")
    p.add_argument("--report", action="store_true", help="print what changed to stderr")
    p.add_argument("--json", action="store_true")
    p.set_defaults(func=cmd_clean)

    p = sub.add_parser("facts", help="list the fact ledger, or check a rewrite against the original")
    p.add_argument("file")
    p.add_argument("other", nargs="?")
    p.add_argument("--lang", default=None, choices=prompts.LANGS)
    p.add_argument("--json", action="store_true")
    p.set_defaults(func=cmd_facts)

    p = sub.add_parser("context", help="detect the genre (mode) and language of a text")
    p.add_argument("file", nargs="?", default="-")
    p.add_argument("--lang", default=None, choices=prompts.LANGS)
    p.add_argument("--json", action="store_true")
    p.set_defaults(func=cmd_context)

    p = sub.add_parser("compare", help="before/after scores, fact check and structure check")
    p.add_argument("before")
    p.add_argument("after")
    _common(p)
    p.set_defaults(func=cmd_compare)

    p = sub.add_parser("prompt", help="print the system prompt for any chat model")
    p.add_argument("--mode", default="auto", choices=MODE_CHOICES, metavar="MODE", help="genre rules; auto uses --text-file to detect, else general")
    p.add_argument("--text-file", help="detect the mode and language from this file")
    p.add_argument("--lang", default=None, choices=prompts.LANGS)
    p.add_argument("--voice", default=None, choices=prompts.VOICES)
    p.add_argument("--sample", help="file with the writer's own writing")
    p.add_argument("--structural", action="store_true", help="include the whole-piece pass (long prose)")
    p.add_argument("--compact", action="store_true", help="short version that fits ChatGPT custom instructions")
    p.set_defaults(func=cmd_prompt)

    p = sub.add_parser("rewrite", help="rewrite with a model API (Claude, GPT, Gemini, local and more)")
    p.add_argument("file", help="file (.md .txt .tex .docx) or - for stdin")
    _common(p)
    p.add_argument("--provider", default=None, help="anthropic, openai, gemini, openrouter, azure, groq, deepseek, mistral, xai, together, fireworks, perplexity, ollama, lmstudio, llamacpp, vllm, custom, claude-cli, codex-cli, gemini-cli, cmd")
    p.add_argument("--model")
    p.add_argument("--base-url")
    p.add_argument("--api-key-env", help="name of the environment variable that holds the key")
    p.add_argument("--cmd", help="command for the cmd provider")
    p.add_argument("--temperature", type=float, default=None)
    p.add_argument("--max-tokens", type=int, default=8000)
    p.add_argument("--timeout", type=float, default=300)
    p.add_argument("--voice", default=None, choices=prompts.VOICES)
    p.add_argument("--sample", help="file with the writer's own writing, to match their voice")
    p.add_argument("--keep", action="append", help="exact text to keep word for word (repeatable)")
    p.add_argument("--volume", default="auto", choices=["auto", "free", "careful", "minimal"])
    p.add_argument("--length", help="target length: ratio like 0.8-1.1 or words like 200-300")
    p.add_argument("--passes", type=int, default=1, choices=[1, 2], help="2 adds a find-the-survivors pass")
    p.add_argument("--force", action="store_true", help="edit sections that already read clean")
    p.add_argument("--max-chunk-words", type=int, default=900)
    p.add_argument("--dry-run", action="store_true", help="show the plan; send nothing")
    p.add_argument("-o", "--output")
    p.add_argument("--in-place", action="store_true")
    p.add_argument("--diff", action="store_true", help="print a unified diff instead of writing a file")
    p.add_argument("--quiet", action="store_true")
    p.set_defaults(func=cmd_rewrite)

    p = sub.add_parser("providers", help="list model providers and which keys are set")
    p.add_argument("--json", action="store_true")
    p.set_defaults(func=cmd_providers)

    p = sub.add_parser("mcp", help="run as an MCP server over stdio")
    p.set_defaults(func=cmd_mcp)

    p = sub.add_parser("serve", help="local web app and JSON API")
    p.add_argument("--host", default="127.0.0.1")
    p.add_argument("--port", type=int, default=8765)
    p.add_argument("--open", action="store_true", help="open a browser")
    p.set_defaults(func=cmd_serve)
    return ap


def main(argv: Optional[List[str]] = None) -> int:
    if hasattr(sys.stdout, "reconfigure"):
        try:
            sys.stdout.reconfigure(encoding="utf-8")
            sys.stderr.reconfigure(encoding="utf-8")
        except Exception:
            pass
    args = build_parser().parse_args(argv)
    try:
        return args.func(args)
    except FileNotFoundError as e:
        print(f"error: {e}", file=sys.stderr)
        return 2
    except ProviderError as e:
        print(f"error: {e}", file=sys.stderr)
        return 2
    except KeyboardInterrupt:
        return 130
