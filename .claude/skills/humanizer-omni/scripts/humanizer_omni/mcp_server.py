"""MCP server over stdio (JSON-RPC 2.0, one message per line), standard library only.

Works with any MCP client: Claude Desktop, Claude Code, Cursor, VS Code, Windsurf,
ChatGPT developer mode, Gemini CLI and others.

The host model does the rewriting: `humanizer_instructions` hands it the full
editing rules for the mode and language, and the local tools score, audit, clean
and fact-check. No API key is needed. `humanizer_rewrite` is offered too, for
clients that want the server to call a model itself (needs a provider key).
"""
from __future__ import annotations

import json
import sys
from typing import Any, Dict, Optional

from . import __version__, clean as C, detect, facts, prompts
from . import text as T

PROTOCOL = "2025-06-18"

_MODE = {"type": "string", "enum": ["auto"] + detect.MODES, "description": "Genre rules to apply. Default: auto (detected from the text)."}
_LANG = {"type": "string", "enum": prompts.LANGS, "description": "Language code. Default: detected from the text."}

TOOLS = [
    {"name": "humanizer_instructions",
     "description": "Get the full Humanizer Omni editing rules (40 AI-writing patterns, fact-lock, mode and language rules). Call this first, then rewrite the user's text yourself following the rules, then call humanizer_fact_check and humanizer_score on your rewrite.",
     "inputSchema": {"type": "object", "properties": {"mode": _MODE, "lang": _LANG,
                                                      "text": {"type": "string", "description": "Optional: the text you will edit, so the genre and language are detected automatically."},
                                                      "voice": {"type": "string", "enum": prompts.VOICES},
                                                      "sample": {"type": "string", "description": "The writer's own writing, to match their voice."},
                                                      "long_text": {"type": "boolean", "description": "Include the whole-piece structural pass."}}}},
    {"name": "humanizer_score",
     "description": "Score text for AI writing tells, offline. Returns 0-100 (lower is cleaner), a verdict, signal breakdown, a fix-first list and a recommendation (no-edit, light-touch or rewrite).",
     "inputSchema": {"type": "object", "properties": {"text": {"type": "string"}, "mode": _MODE, "lang": _LANG}, "required": ["text"]}},
    {"name": "humanizer_audit",
     "description": "List every AI-writing tell in the text with its pattern number, line, quoted phrase and suggested fix. Diagnose only; does not rewrite.",
     "inputSchema": {"type": "object", "properties": {"text": {"type": "string"}, "mode": _MODE, "lang": _LANG}, "required": ["text"]}},
    {"name": "humanizer_clean",
     "description": "Safe mechanical cleanup: invisible Unicode characters (script-aware, keeps Persian ZWNJ and emoji joiners), dash and quote typography. Optional stock-word swaps.",
     "inputSchema": {"type": "object", "properties": {"text": {"type": "string"}, "lang": _LANG,
                                                      "swap_words": {"type": "boolean"},
                                                      "dash": {"type": "string", "enum": ["auto", "comma", "period", "colon", "paren", "keep"]}},
                     "required": ["text"]}},
    {"name": "humanizer_fact_check",
     "description": "Check a rewrite against the original. Fails if any number, date, URL, citation, version, code span or quote was lost or invented; warns on lost hedges, stronger claims and negation changes.",
     "inputSchema": {"type": "object", "properties": {"original": {"type": "string"}, "rewrite": {"type": "string"}, "lang": _LANG},
                     "required": ["original", "rewrite"]}},
    {"name": "humanizer_rewrite",
     "description": "Rewrite text by calling a model provider from the server (needs an API key in the server's environment, e.g. ANTHROPIC_API_KEY or OPENAI_API_KEY). Prefer humanizer_instructions when you can rewrite yourself.",
     "inputSchema": {"type": "object", "properties": {"text": {"type": "string"}, "mode": _MODE, "lang": _LANG,
                                                      "provider": {"type": "string"}, "model": {"type": "string"},
                                                      "voice": {"type": "string", "enum": prompts.VOICES}},
                     "required": ["text"]}},
]

PROMPTS = [
    {"name": "humanize", "description": "Rewrite text so it reads like a person wrote it, keeping every fact. The genre is detected automatically.",
     "arguments": [{"name": "text", "required": True}, {"name": "mode", "required": False}, {"name": "lang", "required": False}]},
    {"name": "ai-check", "description": "Audit text for AI writing tells without rewriting it.",
     "arguments": [{"name": "text", "required": True}, {"name": "mode", "required": False}]},
]


def _text(obj: Any) -> Dict[str, Any]:
    s = obj if isinstance(obj, str) else json.dumps(obj, ensure_ascii=False, indent=2, default=str)
    return {"content": [{"type": "text", "text": s}]}


def call_tool(name: str, args: Dict[str, Any]) -> Dict[str, Any]:
    from .context import normalize_mode, resolve_mode
    mode = args.get("mode") or "auto"
    lang = args.get("lang")
    if name == "humanizer_instructions":
        sample_text = args.get("text") or ""
        lang = lang or (T.detect_lang(sample_text) if sample_text else "en")
        mode, det = resolve_mode(mode, sample_text, lang) if sample_text else (normalize_mode(mode), None)
        note = ""
        if mode == "auto":
            mode, note = "general", "\n\nNo text was given, so general rules are shown. Detect the genre yourself (academic, professional, technical, social, legal, medical, creative, email, resume, informal) and apply that genre's Keep rules."
        elif det:
            note = f"\n\nDetected genre: {mode} (signals: {', '.join(det['reasons'][:3]) or 'none'}). Language: {lang}."
        sysmsg = prompts.build_system(mode, lang, args.get("voice"), args.get("sample"), structural=bool(args.get("long_text")))
        return _text(sysmsg + note + "\n\nAfter rewriting, call humanizer_fact_check(original, rewrite) and fix anything it reports.")
    if name == "humanizer_score":
        r = detect.analyze(args["text"], mode, lang)
        slim = {k: r[k] for k in ("score", "verdict", "recommendation", "lang", "mode", "words", "strong_tells", "fix_first", "overshoot")}
        if r.get("mode_detected"):
            slim["mode_detected"] = {"mode": r["mode_detected"]["mode"], "signals": r["mode_detected"]["reasons"]}
        slim["signals"] = {k: v.get("detail", "") + f" ({v['points']} pts)" for k, v in r["signals"].items()}
        slim["top_hits"] = [f"line {h['line']} §{h['id']} {h['name']}: {h['match'][:60]}" for h in r["hits"][:15]]
        return _text(slim)
    if name == "humanizer_audit":
        return _text(detect.render_audit(detect.audit(args["text"], mode, lang)))
    if name == "humanizer_clean":
        out, rep = C.clean(args["text"], lang, swap_words=bool(args.get("swap_words")), dash=args.get("dash") or "auto")
        return _text({"text": out, "report": C.render_report(rep)})
    if name == "humanizer_fact_check":
        lang = lang or T.detect_lang(args["original"])
        r = facts.compare(args["original"], args["rewrite"], lang)
        return _text(facts.render_compare(r))
    if name == "humanizer_rewrite":
        from .pipeline import Options, rewrite_text
        from .providers import CallOptions, auto_provider
        provider = args.get("provider") or auto_provider()
        if not provider:
            return {"isError": True, **_text("No provider configured on the server. Set an API key in the MCP server's env, or use humanizer_instructions and rewrite the text yourself.")}
        res = rewrite_text(args["text"], Options(mode=mode, lang=lang, voice=args.get("voice"),
                                                 call=CallOptions(provider=provider, model=args.get("model"))))
        from .pipeline import render_report
        return _text(res["text"] + "\n\n---\n" + render_report(res["report"]))
    return {"isError": True, **_text(f"Unknown tool {name}")}


def get_prompt(name: str, args: Dict[str, Any]) -> Dict[str, Any]:
    from .context import resolve_mode
    text = args.get("text", "")
    lang = args.get("lang") or T.detect_lang(text)
    mode, _ = resolve_mode(args.get("mode") or "auto", text, lang)
    if name == "humanize":
        body = prompts.build_system(mode, lang) + "\n\n" + prompts.build_user([text], mode, lang)
    elif name == "ai-check":
        body = prompts.build_system(mode, lang) + "\n\nAudit only. Do not rewrite. List each finding by severity (strong, medium, weak) with the quoted phrase, its § number and a fix.\n\n<text>\n" + text + "\n</text>"
    else:
        raise KeyError(name)
    return {"description": name, "messages": [{"role": "user", "content": {"type": "text", "text": body}}]}


def handle(msg: Dict[str, Any]) -> Optional[Dict[str, Any]]:
    method = msg.get("method")
    mid = msg.get("id")
    params = msg.get("params") or {}
    if mid is None:  # notification
        return None
    try:
        if method == "initialize":
            version = params.get("protocolVersion") or PROTOCOL
            result: Any = {"protocolVersion": version, "capabilities": {"tools": {"listChanged": False}, "prompts": {"listChanged": False}},
                           "serverInfo": {"name": "humanizer-omni", "version": __version__},
                           "instructions": "Humanizer Omni. To humanize text: call humanizer_instructions, rewrite following them, then humanizer_fact_check. To check text: humanizer_score or humanizer_audit."}
        elif method == "ping":
            result = {}
        elif method == "tools/list":
            result = {"tools": TOOLS}
        elif method == "tools/call":
            result = call_tool(params.get("name", ""), params.get("arguments") or {})
        elif method == "prompts/list":
            result = {"prompts": PROMPTS}
        elif method == "prompts/get":
            result = get_prompt(params.get("name", ""), params.get("arguments") or {})
        elif method in ("resources/list",):
            result = {"resources": []}
        else:
            return {"jsonrpc": "2.0", "id": mid, "error": {"code": -32601, "message": f"Method not found: {method}"}}
        return {"jsonrpc": "2.0", "id": mid, "result": result}
    except KeyError as e:
        return {"jsonrpc": "2.0", "id": mid, "error": {"code": -32602, "message": f"Invalid params: {e}"}}
    except Exception as e:  # report, don't crash the server
        return {"jsonrpc": "2.0", "id": mid, "result": {"isError": True, "content": [{"type": "text", "text": f"Error: {e}"}]}}


def serve() -> None:
    stdin = sys.stdin
    stdout = sys.stdout
    for line in stdin:
        line = line.strip()
        if not line:
            continue
        try:
            msg = json.loads(line)
        except json.JSONDecodeError:
            stdout.write(json.dumps({"jsonrpc": "2.0", "id": None, "error": {"code": -32700, "message": "Parse error"}}) + "\n")
            stdout.flush()
            continue
        batch = msg if isinstance(msg, list) else [msg]
        replies = [r for r in (handle(m) for m in batch) if r is not None]
        if replies:
            out = replies if isinstance(msg, list) else replies[0]
            stdout.write(json.dumps(out, ensure_ascii=False) + "\n")
            stdout.flush()
