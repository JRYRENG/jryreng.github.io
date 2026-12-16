"""Local web app and JSON API: `hz serve`.

Binds to 127.0.0.1 by default. API keys stay in the server's environment and never
reach the browser. Requests from other origins and other Host names are refused,
which blocks DNS-rebinding and drive-by requests from web pages.
"""
from __future__ import annotations

import json
import webbrowser
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from typing import Any, Dict
from urllib.parse import urlparse

from . import __version__, clean as C, detect, facts, prompts
from . import text as T
from .providers import CallOptions, ProviderError, auto_provider, list_providers

WEB = Path(__file__).resolve().parent / "web" / "index.html"
MAX_BODY = 4 * 1024 * 1024


def _slim(r: Dict[str, Any]) -> Dict[str, Any]:
    out = {k: v for k, v in r.items() if k != "hits"}
    out["hits"] = [{k: h[k] for k in ("id", "name", "strength", "line", "start", "end", "match", "fix")} for h in r["hits"]]
    return out


def api(path: str, body: Dict[str, Any]) -> Dict[str, Any]:
    mode = body.get("mode") or "auto"
    lang = body.get("lang") or None
    if path == "/api/score":
        return _slim(detect.analyze(body["text"], mode, lang))
    if path == "/api/audit":
        return detect.audit(body["text"], mode, lang)
    if path == "/api/clean":
        out, rep = C.clean(body["text"], lang, swap_words=bool(body.get("swap_words")), dash=body.get("dash") or "auto")
        return {"text": out, "report": rep, "summary": C.render_report(rep)}
    if path == "/api/facts":
        lg = lang or T.detect_lang(body["original"])
        r = facts.compare(body["original"], body["rewrite"], lg)
        return {**r, "summary": facts.render_compare(r)}
    if path == "/api/context":
        from .context import detect_mode
        lg = lang or T.detect_lang(body["text"])
        return {"lang": lg, **detect_mode(body["text"], lg)}
    if path == "/api/prompt":
        from .context import resolve_mode
        mode, _ = resolve_mode(mode, body.get("text") or "", lang)
        mode = "general" if mode == "auto" else mode
        return {"prompt": prompts.build_system(mode, lang or "en", body.get("voice"), body.get("sample"),
                                               structural=bool(body.get("structural")), compact=bool(body.get("compact")))}
    if path == "/api/rewrite":
        from .pipeline import Options, render_report, rewrite_text
        provider = body.get("provider") or auto_provider()
        if not provider:
            raise ProviderError("No provider key in the server environment. Set ANTHROPIC_API_KEY, OPENAI_API_KEY, GEMINI_API_KEY or another, then restart `hz serve`.")
        opts = Options(mode=mode, lang=lang, voice=body.get("voice"), sample=body.get("sample"), keep=body.get("keep") or [],
                       passes=int(body.get("passes") or 1), force=bool(body.get("force")), length=body.get("length"),
                       call=CallOptions(provider=provider, model=body.get("model") or None, base_url=body.get("base_url") or None))
        res = rewrite_text(body["text"], opts)
        return {"text": res["text"], "report": res["report"], "summary": render_report(res["report"])}
    raise KeyError(path)


class Handler(BaseHTTPRequestHandler):
    server_version = "humanizer-omni/" + __version__

    def _allowed(self) -> bool:
        host = (self.headers.get("Host") or "").split(":")[0]
        if host not in ("127.0.0.1", "localhost", "[::1]", self.server.server_address[0]):
            return False
        origin = self.headers.get("Origin")
        if origin and urlparse(origin).hostname not in ("127.0.0.1", "localhost", "::1", self.server.server_address[0]):
            return False
        return True

    def _send(self, code: int, body: bytes, ctype: str) -> None:
        self.send_response(code)
        self.send_header("Content-Type", ctype)
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.send_header("X-Content-Type-Options", "nosniff")
        self.end_headers()
        self.wfile.write(body)

    def _json(self, code: int, obj: Any) -> None:
        self._send(code, json.dumps(obj, ensure_ascii=False, default=str).encode("utf-8"), "application/json; charset=utf-8")

    def do_GET(self) -> None:  # noqa: N802
        if not self._allowed():
            return self._json(403, {"error": "forbidden"})
        path = urlparse(self.path).path
        if path in ("/", "/index.html", "/signal.html", "/signal"):
            page = WEB if path in ("/", "/index.html") else WEB.with_name("signal.html")
            html = page.read_bytes() if page.exists() else b"<p>page is missing</p>"
            return self._send(200, html, "text/html; charset=utf-8")
        if path == "/api/health":
            return self._json(200, {"version": __version__, "server": True, "auto_provider": auto_provider(),
                                    "providers": [{k: p[k] for k in ("name", "default_model", "key_set", "note")} for p in list_providers()]})
        self._json(404, {"error": "not found"})

    def do_POST(self) -> None:  # noqa: N802
        if not self._allowed():
            return self._json(403, {"error": "forbidden"})
        n = int(self.headers.get("Content-Length") or 0)
        if n > MAX_BODY:
            return self._json(413, {"error": "too large"})
        try:
            body = json.loads(self.rfile.read(n).decode("utf-8") or "{}")
            self._json(200, api(urlparse(self.path).path, body))
        except KeyError as e:
            self._json(400, {"error": f"missing or unknown field: {e}"})
        except ProviderError as e:
            self._json(502, {"error": str(e)})
        except Exception as e:
            self._json(500, {"error": str(e)})

    def log_message(self, fmt: str, *args: Any) -> None:
        pass


def run(host: str = "127.0.0.1", port: int = 8765, open_browser: bool = False) -> None:
    srv = ThreadingHTTPServer((host, port), Handler)
    url = f"http://{'127.0.0.1' if host in ('0.0.0.0', '') else host}:{port}/"
    print(f"Humanizer Omni {__version__} at {url}  (3D Human Signal: {url}signal.html)  Ctrl+C to stop")
    print(f"Provider for rewrites: {auto_provider() or 'none (set an API key to enable rewriting)'}")
    if open_browser:
        webbrowser.open(url)
    try:
        srv.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        srv.server_close()
