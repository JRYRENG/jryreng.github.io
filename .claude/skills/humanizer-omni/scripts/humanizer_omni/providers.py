"""Model providers, standard library only.

Three wire formats cover almost everything:
- Anthropic Messages API (Claude);
- OpenAI Chat Completions, which OpenAI, Azure OpenAI, OpenRouter, Groq, DeepSeek,
  Mistral, xAI, Together, Fireworks, Perplexity, Ollama, LM Studio, llama.cpp,
  vLLM and LiteLLM all speak;
- Google Gemini generateContent.

A fourth kind pipes the prompt through a local command-line agent (Claude Code,
Codex CLI, Gemini CLI), so people with a subscription and no API key can use the
pipeline too.

Model names change often. Every default can be overridden with --model or the
HUMANIZER_MODEL environment variable; `hz providers` lists the defaults.
"""
from __future__ import annotations

import json
import os
import shlex
import subprocess
import time
import urllib.error
import urllib.request
from dataclasses import dataclass, field
from typing import Any, Dict, List, Optional


@dataclass
class Provider:
    name: str
    kind: str  # anthropic | openai | gemini | azure | cmd
    base_url: str
    key_env: List[str]
    model: str
    note: str = ""
    max_tokens_param: str = "max_tokens"
    extra_headers: Dict[str, str] = field(default_factory=dict)
    cmd: str = ""


PROVIDERS: Dict[str, Provider] = {p.name: p for p in [
    Provider("anthropic", "anthropic", "https://api.anthropic.com", ["ANTHROPIC_API_KEY"], "claude-sonnet-5-5",
             "Claude. Also try claude-opus-5-5 for the hardest text, claude-haiku-5-5 for speed."),
    Provider("openai", "openai", "https://api.openai.com/v1", ["OPENAI_API_KEY"], "gpt-6.2-sol",
             "GPT. Reasoning models ignore temperature, so none is sent unless you set one.", "max_completion_tokens"),
    Provider("gemini", "gemini", "https://generativelanguage.googleapis.com/v1beta", ["GEMINI_API_KEY", "GOOGLE_API_KEY"], "gemini-4-argon",
             "Gemini. Recent Gemini models reject sampling parameters, so none are sent unless you set them."),
    Provider("openrouter", "openai", "https://openrouter.ai/api/v1", ["OPENROUTER_API_KEY"], "openrouter/auto",
             "Hundreds of models behind one key: pass --model vendor/model."),
    Provider("azure", "azure", "", ["AZURE_OPENAI_API_KEY"], "",
             "Azure OpenAI v1 API. Set AZURE_OPENAI_ENDPOINT and pass your deployment name as --model."),
    Provider("groq", "openai", "https://api.groq.com/openai/v1", ["GROQ_API_KEY"], "openai/gpt-oss-120b", "Fast open models."),
    Provider("deepseek", "openai", "https://api.deepseek.com/v1", ["DEEPSEEK_API_KEY"], "deepseek-chat", ""),
    Provider("mistral", "openai", "https://api.mistral.ai/v1", ["MISTRAL_API_KEY"], "mistral-large-latest", ""),
    Provider("xai", "openai", "https://api.x.ai/v1", ["XAI_API_KEY"], "grok-4", "Check x.ai docs for the current model name."),
    Provider("together", "openai", "https://api.together.xyz/v1", ["TOGETHER_API_KEY"], "meta-llama/Llama-3.3-70B-Instruct-Turbo", ""),
    Provider("fireworks", "openai", "https://api.fireworks.ai/inference/v1", ["FIREWORKS_API_KEY"], "accounts/fireworks/models/gpt-oss-120b", ""),
    Provider("perplexity", "openai", "https://api.perplexity.ai", ["PERPLEXITY_API_KEY"], "sonar", ""),
    Provider("ollama", "openai", "http://localhost:11434/v1", [], "gpt-oss:20b", "Local. Run `ollama pull <model>` first."),
    Provider("lmstudio", "openai", "http://localhost:1234/v1", [], "local-model", "Local. Uses whichever model LM Studio has loaded."),
    Provider("llamacpp", "openai", "http://localhost:8080/v1", [], "local", "Local llama.cpp server (llama-server)."),
    Provider("vllm", "openai", "http://localhost:8000/v1", ["VLLM_API_KEY"], "", "Local vLLM server; pass --model."),
    Provider("custom", "openai", "", ["HUMANIZER_API_KEY"], "", "Any OpenAI-compatible endpoint: pass --base-url and --model (LiteLLM, Bedrock gateways, corporate proxies)."),
    Provider("claude-cli", "cmd", "", [], "", "Pipes the prompt to Claude Code (`claude -p`). Uses your Claude subscription.", cmd="claude -p"),
    Provider("codex-cli", "cmd", "", [], "", "Pipes the prompt to OpenAI Codex CLI (`codex exec -`).", cmd="codex exec -"),
    Provider("gemini-cli", "cmd", "", [], "", "Pipes the prompt to Gemini CLI (`gemini -p`).", cmd="gemini -p"),
    Provider("cmd", "cmd", "", [], "", "Any command that reads a prompt on stdin and prints the answer: --cmd \"...\"."),
]}


class ProviderError(RuntimeError):
    pass


@dataclass
class CallOptions:
    provider: str = "anthropic"
    model: Optional[str] = None
    base_url: Optional[str] = None
    api_key: Optional[str] = None
    api_key_env: Optional[str] = None
    temperature: Optional[float] = None
    max_tokens: int = 8000
    timeout: float = 300.0
    retries: int = 3
    cmd: Optional[str] = None


def resolve(opts: CallOptions) -> Dict[str, Any]:
    if opts.provider not in PROVIDERS:
        raise ProviderError(f"Unknown provider '{opts.provider}'. Run `hz providers` to list them.")
    p = PROVIDERS[opts.provider]
    model = opts.model or os.environ.get("HUMANIZER_MODEL") or p.model
    base = (opts.base_url or os.environ.get("HUMANIZER_BASE_URL") or p.base_url).rstrip("/")
    if p.kind == "azure" and not base:
        ep = os.environ.get("AZURE_OPENAI_ENDPOINT", "").rstrip("/")
        if not ep:
            raise ProviderError("Set AZURE_OPENAI_ENDPOINT (https://<resource>.openai.azure.com) or pass --base-url.")
        base = ep + "/openai/v1"
    key = opts.api_key
    envs = ([opts.api_key_env] if opts.api_key_env else []) + p.key_env
    if not key:
        for e in envs:
            if os.environ.get(e):
                key = os.environ[e]
                break
    if p.kind != "cmd":
        if not base:
            raise ProviderError(f"Provider '{p.name}' needs --base-url.")
        if not model:
            raise ProviderError(f"Provider '{p.name}' needs --model.")
        if p.key_env and not key and p.name not in ("vllm",):
            raise ProviderError(f"No API key. Set {' or '.join(envs)} (or pass --api-key-env NAME).")
    return {"p": p, "model": model, "base": base, "key": key}


def _post(url: str, payload: Dict[str, Any], headers: Dict[str, str], opts: CallOptions) -> Dict[str, Any]:
    data = json.dumps(payload).encode("utf-8")
    last = ""
    for attempt in range(opts.retries + 1):
        req = urllib.request.Request(url, data=data, method="POST", headers={"Content-Type": "application/json", **headers})
        try:
            with urllib.request.urlopen(req, timeout=opts.timeout) as resp:
                return json.loads(resp.read().decode("utf-8"))
        except urllib.error.HTTPError as e:
            body = e.read().decode("utf-8", "replace")[:800]
            last = f"HTTP {e.code}: {body}"
            if e.code in (408, 409, 429, 500, 502, 503, 504, 529) and attempt < opts.retries:
                retry_after = e.headers.get("retry-after") if e.headers else None
                time.sleep(float(retry_after) if retry_after and retry_after.replace(".", "").isdigit() else min(2 ** attempt * 2, 30))
                continue
            hint = ""
            if e.code == 404 or "model" in body.lower() and e.code == 400:
                hint = " (Check the model name with --model; names change often.)"
            if e.code in (401, 403):
                hint = " (Check the API key.)"
            raise ProviderError(last + hint)
        except urllib.error.URLError as e:
            last = f"connection failed: {e.reason}"
            if attempt < opts.retries:
                time.sleep(min(2 ** attempt * 2, 30))
                continue
            raise ProviderError(last + " (Is the server running and reachable?)")
    raise ProviderError(last)


def complete(system: str, user: str, opts: CallOptions) -> str:
    """Send one system + user message and return the text of the reply."""
    r = resolve(opts)
    p: Provider = r["p"]
    if p.kind == "anthropic":
        payload: Dict[str, Any] = {"model": r["model"], "max_tokens": opts.max_tokens, "system": system,
                                   "messages": [{"role": "user", "content": user}]}
        if opts.temperature is not None:
            payload["temperature"] = opts.temperature
        out = _post(r["base"] + "/v1/messages", payload,
                    {"x-api-key": r["key"], "anthropic-version": "2023-06-01"}, opts)
        text = "".join(b.get("text", "") for b in out.get("content", []) if b.get("type") == "text")
        if not text and out.get("stop_reason") == "refusal":
            raise ProviderError("The model declined this text.")
        return text
    if p.kind in ("openai", "azure"):
        payload = {"model": r["model"], "messages": [{"role": "system", "content": system}, {"role": "user", "content": user}],
                   p.max_tokens_param: opts.max_tokens}
        if opts.temperature is not None:
            payload["temperature"] = opts.temperature
        headers = dict(p.extra_headers)
        if r["key"]:
            if p.kind == "azure":
                headers["api-key"] = r["key"]
            else:
                headers["Authorization"] = "Bearer " + r["key"]
        if p.name == "openrouter":
            headers.setdefault("HTTP-Referer", "https://github.com/humanizer-omni/humanizer-omni")
            headers.setdefault("X-Title", "Humanizer Omni")
        out = _post(r["base"] + "/chat/completions", payload, headers, opts)
        try:
            msg = out["choices"][0]["message"]
        except (KeyError, IndexError):
            raise ProviderError("Unexpected response: " + json.dumps(out)[:400])
        content = msg.get("content")
        if isinstance(content, list):
            content = "".join(c.get("text", "") for c in content if isinstance(c, dict))
        if not content and msg.get("refusal"):
            raise ProviderError("The model declined: " + str(msg["refusal"])[:200])
        return content or ""
    if p.kind == "gemini":
        payload = {"systemInstruction": {"parts": [{"text": system}]},
                   "contents": [{"role": "user", "parts": [{"text": user}]}],
                   "generationConfig": {"maxOutputTokens": opts.max_tokens}}
        if opts.temperature is not None:
            payload["generationConfig"]["temperature"] = opts.temperature
        url = f"{r['base']}/models/{r['model']}:generateContent"
        out = _post(url, payload, {"x-goog-api-key": r["key"]}, opts)
        cands = out.get("candidates") or []
        if not cands:
            raise ProviderError("No candidates returned: " + json.dumps(out.get("promptFeedback", out))[:300])
        parts = cands[0].get("content", {}).get("parts", [])
        return "".join(pt.get("text", "") for pt in parts if not pt.get("thought"))
    if p.kind == "cmd":
        command = opts.cmd or p.cmd
        if not command:
            raise ProviderError("Pass --cmd \"your command\" for the cmd provider.")
        prompt = f"{system}\n\n---\n\n{user}"
        try:
            proc = subprocess.run(shlex.split(command), input=prompt, capture_output=True, text=True, timeout=opts.timeout)
        except FileNotFoundError:
            raise ProviderError(f"Command not found: {command.split()[0]}")
        except subprocess.TimeoutExpired:
            raise ProviderError(f"Command timed out after {opts.timeout:.0f}s")
        if proc.returncode != 0:
            raise ProviderError(f"Command failed ({proc.returncode}): {proc.stderr[:400]}")
        return proc.stdout
    raise ProviderError(f"Unsupported provider kind {p.kind}")


def list_providers() -> List[Dict[str, Any]]:
    out = []
    for p in PROVIDERS.values():
        has_key = any(os.environ.get(e) for e in p.key_env) if p.key_env else None
        out.append({"name": p.name, "kind": p.kind, "default_model": p.model, "base_url": p.base_url or "(set --base-url)",
                    "key_env": p.key_env, "key_set": has_key, "note": p.note})
    return out


def auto_provider() -> Optional[str]:
    """First provider with a key in the environment, in a sensible order."""
    if os.environ.get("HUMANIZER_PROVIDER"):
        return os.environ["HUMANIZER_PROVIDER"]
    for name in ("anthropic", "openai", "gemini", "openrouter", "azure", "groq", "deepseek", "mistral", "xai", "together"):
        p = PROVIDERS[name]
        if any(os.environ.get(e) for e in p.key_env):
            if name == "azure" and not os.environ.get("AZURE_OPENAI_ENDPOINT"):
                continue
            return name
    return None
