"""Lightweight loopback HTTP bridge inside run_server.py for native DOM-injected views."""

from __future__ import annotations

from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
import os
from pathlib import Path
import re
import secrets
import threading
import time
from typing import Any, Callable
from urllib.parse import parse_qs, urlparse


DEFAULT_BRIDGE_FILE = (
    Path.home()
    / ".gemini"
    / "antigravity"
    / "plugin_data"
    / "antigravity-codex-hub"
    / "bridge.json"
)


POWERTOOLS_THEME_CSS = """
<style id="codex-hub-powertools-theme">
  html, body {
    background: transparent !important;
    margin: 0 !important;
    padding: 0 !important;
    overflow-x: hidden !important;
  }
  .monitor {
    --bg: transparent !important;
    --paper: rgba(255, 255, 255, 0.035) !important;
    --edge: rgba(255, 255, 255, 0.085) !important;
    --ink: rgba(244, 244, 248, 0.94) !important;
    --muted: rgba(180, 184, 204, 0.68) !important;
    --accent: #a78bfa !important;
    --wash: rgba(167, 139, 250, 0.16) !important;
    --lift: none !important;
    background: transparent !important;
    max-width: 1020px !important;
    margin: 0 auto !important;
    padding: 18px 28px 44px !important;
    box-sizing: border-box !important;
  }
  [data-theme="light"] .monitor, .monitor.light {
    --paper: rgba(0, 0, 0, 0.025) !important;
    --edge: rgba(0, 0, 0, 0.08) !important;
    --ink: #18181b !important;
    --muted: #71717a !important;
    --accent: #6d28d9 !important;
    --wash: rgba(109, 40, 217, 0.1) !important;
  }
  .monitor:not(.shell) {
    display: flex !important;
    flex-direction: column !important;
    grid-template-columns: none !important;
    gap: 14px !important;
  }
  .monitor .monitor-nav {
    position: sticky !important;
    top: 0 !important;
    z-index: 20 !important;
    height: auto !important;
    display: flex !important;
    align-items: center !important;
    justify-content: space-between !important;
    gap: 16px !important;
    padding: 10px 0 12px !important;
    background: transparent !important;
    border-right: 0 !important;
    border-bottom: 1px solid var(--edge) !important;
    overflow: visible !important;
  }
  .monitor-brand {
    display: flex !important;
    align-items: center !important;
    gap: 9px !important;
    margin: 0 !important;
    padding: 0 !important;
    font-size: 15px !important;
    font-weight: 600 !important;
    letter-spacing: -0.01em !important;
    flex-shrink: 0 !important;
  }
  .orbit-logo {
    width: 24px !important;
    height: 24px !important;
    border-radius: 7px !important;
  }
  .nav-tabs {
    display: flex !important;
    flex-wrap: wrap !important;
    align-items: center !important;
    gap: 4px !important;
  }
  .nav-tab {
    display: inline-flex !important;
    align-items: center !important;
    gap: 6px !important;
    padding: 5px 11px !important;
    border-radius: 7px !important;
    font-size: 12.5px !important;
    font-weight: 500 !important;
    color: var(--muted) !important;
    background: transparent !important;
    border: 1px solid transparent !important;
    transition: background-color 140ms ease, color 140ms ease, border-color 140ms ease !important;
  }
  .nav-tab svg {
    width: 14px !important;
    height: 14px !important;
    opacity: 0.78 !important;
  }
  .nav-tab:hover {
    background: rgba(255, 255, 255, 0.06) !important;
    color: var(--ink) !important;
  }
  .nav-tab[aria-selected="true"] {
    background: rgba(255, 255, 255, 0.09) !important;
    border-color: rgba(255, 255, 255, 0.12) !important;
    color: var(--ink) !important;
    font-weight: 600 !important;
  }
  .tab-badge {
    padding: 0 5px !important;
    border-radius: 999px !important;
    background: rgba(167, 139, 250, 0.2) !important;
    color: var(--accent) !important;
    font-size: 10.5px !important;
    margin-left: 2px !important;
  }
  .monitor .dash-wrap, .monitor.shell main, .monitor .dash {
    background: transparent !important;
    padding: 0 !important;
    margin: 0 !important;
  }
  .monitor-head {
    background: transparent !important;
    border-bottom: 0 !important;
    margin: 0 0 12px 0 !important;
    padding: 2px 0 !important;
  }
  .monitor .monitor-panel,
  .monitor .monitor-banner,
  .monitor .kpi-card,
  .monitor .provider-card,
  .monitor .quota-card,
  .monitor article,
  .monitor section[class*="card"] {
    background: var(--paper) !important;
    border: 1px solid var(--edge) !important;
    border-radius: 12px !important;
    box-shadow: none !important;
    backdrop-filter: blur(8px) !important;
  }
  ::-webkit-scrollbar { width: 6px; height: 6px; }
  ::-webkit-scrollbar-thumb { background: rgba(255,255,255,0.14); border-radius: 999px; }
  ::-webkit-scrollbar-track { background: transparent; }
</style>
"""


SAFE_CONV_ID_RE = re.compile(r"^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$")
THREAD_TEXT_RE = re.compile(r"Thread:\s*([0-9a-zA-Z_-]{8,})")
THREAD_JSON_RE = re.compile(r'\\?"thread_id\\?"\s*:\s*\\?"([0-9a-zA-Z_-]{8,})\\?"')
JOB_JSON_RE = re.compile(r'\\?"job_id\\?"\s*:\s*\\?"([0-9a-zA-Z_-]{6,})\\?"')
SESSION_KEY_RE = re.compile(r'\\?"session_key\\?"\s*:\s*\\?"([^"\\]{1,120})\\?"')
PROMPT_JSON_RE = re.compile(r'\\?"prompt\\?"\s*:\s*\\?"([^"\\]{6,180})')

_transcript_cache: dict[str, tuple[float, dict[str, set[str]]]] = {}


def _extract_conversation_codex_scope(conv_id: str) -> dict[str, set[str]]:
    empty: dict[str, set[str]] = {
        "thread_ids": set(),
        "job_ids": set(),
        "session_keys": set(),
        "prompt_prefixes": set(),
    }
    if not conv_id or not SAFE_CONV_ID_RE.match(conv_id):
        return empty
    transcript_path = (
        Path.home()
        / ".gemini"
        / "antigravity"
        / "brain"
        / conv_id
        / ".system_generated"
        / "logs"
        / "transcript.jsonl"
    )
    if not transcript_path.is_file():
        return empty
    try:
        mtime = transcript_path.stat().st_mtime
    except OSError:
        return empty
    cached = _transcript_cache.get(conv_id)
    if cached and cached[0] == mtime:
        return cached[1]

    scope: dict[str, set[str]] = {
        "thread_ids": set(),
        "job_ids": set(),
        "session_keys": set(),
        "prompt_prefixes": set(),
    }
    try:
        with transcript_path.open("r", encoding="utf-8", errors="ignore") as f:
            for line in f:
                if "antigravity-codex-hub_hub" not in line and "codex_ask" not in line and "codex_run_task" not in line and "codex_start_task" not in line and "Thread:" not in line:
                    continue
                for m in THREAD_TEXT_RE.finditer(line):
                    scope["thread_ids"].add(m.group(1))
                for m in THREAD_JSON_RE.finditer(line):
                    scope["thread_ids"].add(m.group(1))
                for m in JOB_JSON_RE.finditer(line):
                    scope["job_ids"].add(m.group(1))
                if "antigravity-codex-hub_hub" in line or "codex_ask" in line or "codex_run_task" in line or "codex_start_task" in line:
                    for m in SESSION_KEY_RE.finditer(line):
                        scope["session_keys"].add(m.group(1))
                    for m in PROMPT_JSON_RE.finditer(line):
                        raw_p = m.group(1).strip()
                        if len(raw_p) >= 6:
                            scope["prompt_prefixes"].add(raw_p[:48])
                    try:
                        obj = json.loads(line)
                        _collect_prompts_from_obj(obj, scope)
                    except Exception:
                        pass
    except OSError:
        return empty

    if len(_transcript_cache) > 32:
        _transcript_cache.clear()
    _transcript_cache[conv_id] = (mtime, scope)
    return scope


def _collect_prompts_from_obj(obj: Any, scope: dict[str, set[str]]) -> None:
    if isinstance(obj, dict):
        tool_name = obj.get("ToolName") or obj.get("tool_name") or obj.get("name")
        if tool_name in ("codex_ask", "codex_run_task", "codex_start_task"):
            args = obj.get("Arguments") or obj.get("arguments") or {}
            if isinstance(args, dict):
                p = args.get("prompt")
                if isinstance(p, str) and len(p.strip()) >= 6:
                    scope["prompt_prefixes"].add(p.strip()[:48])
                sk = args.get("session_key")
                if isinstance(sk, str) and sk.strip():
                    scope["session_keys"].add(sk.strip())
                tid = args.get("thread_id")
                if isinstance(tid, str) and tid.strip():
                    scope["thread_ids"].add(tid.strip())
        for v in obj.values():
            if isinstance(v, (dict, list)):
                _collect_prompts_from_obj(v, scope)
    elif isinstance(obj, list):
        for item in obj:
            if isinstance(item, (dict, list)):
                _collect_prompts_from_obj(item, scope)


def _record_matches_scope(rec: dict[str, Any], scope: dict[str, set[str]]) -> bool:
    tid = rec.get("thread_id")
    if isinstance(tid, str) and tid in scope["thread_ids"]:
        return True
    jid = rec.get("job_id")
    if isinstance(jid, str) and jid in scope["job_ids"]:
        return True
    p = (rec.get("prompt_preview") or "").strip()
    if p and len(p) >= 6:
        p48 = p[:48]
        for pref in scope["prompt_prefixes"]:
            if p48.startswith(pref) or pref.startswith(p48):
                return True
    return False


def _group_subthreads(active_calls: list[dict[str, Any]], history: list[dict[str, Any]]) -> list[dict[str, Any]]:
    groups: dict[str, dict[str, Any]] = {}
    order: list[str] = []

    def upsert(rec: dict[str, Any], is_active: bool) -> None:
        key = str(rec.get("thread_id") or rec.get("job_id") or rec.get("call_id") or id(rec))
        status = "running" if is_active else str(rec.get("status") or "completed")
        tok_obj = rec.get("token_usage") or {}
        tokens = int(tok_obj.get("total_tokens") or 0) if isinstance(tok_obj, dict) else 0
        dur = int(rec.get("duration_ms") or rec.get("elapsed_ms") or 0)
        prompt = str(rec.get("prompt_preview") or "").strip()
        summary = str(rec.get("summary_preview") or "").strip()
        err = str(rec.get("error") or "").strip()
        step = str(rec.get("current_step") or rec.get("progress_note") or "").strip()
        changed = rec.get("changed_files") or []
        changed_names = [
            (c.get("path") if isinstance(c, dict) else str(c))
            for c in changed[:6]
        ]

        if key not in groups:
            title = summary or prompt or str(rec.get("tool") or "codex")
            groups[key] = {
                "id": key,
                "thread_id": rec.get("thread_id") or "",
                "tool": rec.get("tool") or "codex_ask",
                "status": status,
                "model": rec.get("model") or "codex",
                "title": title[:80],
                "turns": 1,
                "duration_ms": dur,
                "total_tokens": tokens,
                "timestamp": rec.get("timestamp") or "",
                "prompt_preview": prompt[:200],
                "summary_preview": summary[:240],
                "current_step": step[:120],
                "error": err[:220],
                "changed_files": changed_names,
            }
            order.append(key)
        else:
            g = groups[key]
            g["turns"] += 1
            g["duration_ms"] += dur
            g["total_tokens"] += tokens
            if is_active:
                g["status"] = "running"
                if step:
                    g["current_step"] = step[:120]

    for c in active_calls:
        upsert(c, True)
    for h in history:
        upsert(h, False)

    items = [groups[k] for k in order]
    items.sort(key=lambda x: (0 if x["status"] == "running" else 1, x["timestamp"]), reverse=False)
    # Keep running first, then newest completed first
    running = [x for x in items if x["status"] == "running"]
    done = [x for x in items if x["status"] != "running"]
    done.sort(key=lambda x: x["timestamp"], reverse=True)
    return running + done


def _bridge_file_path() -> Path:
    raw = os.environ.get("CODEX_BRIDGE_FILE", "").strip()
    return Path(raw).expanduser() if raw else DEFAULT_BRIDGE_FILE


def _atomic_write_json(path: Path, payload: dict[str, Any]) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_suffix(f".tmp.{os.getpid()}")
    tmp.write_text(json.dumps(payload, ensure_ascii=False, indent=2), encoding="utf-8")
    os.replace(tmp, path)


def start_local_bridge(
    client: Any,
    handle_message: Callable[..., Any],
    dashboard_path: Path,
) -> tuple[ThreadingHTTPServer, dict[str, Any]]:
    token = secrets.token_hex(16)
    quota_cache: dict[str, Any] = {"at": 0.0, "data": None}
    quota_lock = threading.Lock()

    def get_cached_quota() -> Any:
        now = time.monotonic()
        with quota_lock:
            if quota_cache["data"] is not None and now - quota_cache["at"] < 45.0:
                return quota_cache["data"]
        try:
            data = client.get_rate_limits(force=False)
        except Exception:
            data = None
        with quota_lock:
            quota_cache["at"] = time.monotonic()
            quota_cache["data"] = data
        return data

    class BridgeHandler(BaseHTTPRequestHandler):
        protocol_version = "HTTP/1.1"

        def log_message(self, format: str, *args: Any) -> None:  # noqa: A002
            return

        def _send_cors_headers(self) -> None:
            self.send_header("Access-Control-Allow-Origin", "*")
            self.send_header("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
            self.send_header("Access-Control-Allow-Headers", "Content-Type, X-Codex-Hub-Token")
            self.send_header("Cache-Control", "no-store")

        def _authorized(self, query: dict[str, list[str]]) -> bool:
            q_tok = (query.get("token") or [""])[0]
            h_tok = self.headers.get("X-Codex-Hub-Token", "")
            provided = h_tok or q_tok
            return bool(provided) and secrets.compare_digest(provided, token)

        def _send_json(self, status: int, body: dict[str, Any]) -> None:
            raw = json.dumps(body, ensure_ascii=False).encode("utf-8")
            self.send_response(status)
            self._send_cors_headers()
            self.send_header("Content-Type", "application/json; charset=utf-8")
            self.send_header("Content-Length", str(len(raw)))
            self.end_headers()
            self.wfile.write(raw)

        def do_OPTIONS(self) -> None:
            self.send_response(204)
            self._send_cors_headers()
            self.send_header("Content-Length", "0")
            self.end_headers()

        def do_GET(self) -> None:
            parsed = urlparse(self.path)
            query = parse_qs(parsed.query)
            if not self._authorized(query):
                self._send_json(403, {"error": "unauthorized"})
                return

            if parsed.path == "/health":
                self._send_json(200, {"ok": True, "pid": os.getpid()})
                return

            if parsed.path == "/dashboard.html":
                try:
                    html_text = dashboard_path.read_text(encoding="utf-8")
                except OSError as exc:
                    self._send_json(500, {"error": str(exc)})
                    return
                if "</head>" in html_text:
                    html_text = html_text.replace("</head>", POWERTOOLS_THEME_CSS + "\n</head>", 1)
                else:
                    html_text = POWERTOOLS_THEME_CSS + html_text
                html_bytes = html_text.encode("utf-8")
                self.send_response(200)
                self._send_cors_headers()
                self.send_header("Content-Type", "text/html; charset=utf-8")
                self.send_header("Content-Length", str(len(html_bytes)))
                self.end_headers()
                self.wfile.write(html_bytes)
                return

            if parsed.path == "/api/overview":
                conv_id = (query.get("conversation_id") or [""])[0].strip()
                try:
                    snap = client.get_telemetry(limit=60)
                except Exception as exc:
                    self._send_json(500, {"error": str(exc)})
                    return
                quota = get_cached_quota()
                scope = _extract_conversation_codex_scope(conv_id) if conv_id else None
                raw_active = snap.get("active_calls") or []
                raw_history = snap.get("history") or []
                if scope is not None:
                    matched_active = [c for c in raw_active if _record_matches_scope(c, scope)]
                    matched_history = [h for h in raw_history if _record_matches_scope(h, scope)]
                else:
                    matched_active = []
                    matched_history = []
                threads = _group_subthreads(matched_active, matched_history)
                payload = {
                    "ok": True,
                    "conversation_id": conv_id,
                    "revision": snap.get("revision"),
                    "threads": threads,
                    "running_count": sum(1 for t in threads if t["status"] == "running"),
                    "quota": quota,
                }
                self._send_json(200, payload)
                return

            if parsed.path == "/api/thread":
                target_id = (query.get("id") or [""])[0].strip()
                if not target_id:
                    self._send_json(400, {"error": "missing_id"})
                    return
                try:
                    snap = client.get_telemetry(limit=120)
                except Exception as exc:
                    self._send_json(500, {"error": str(exc)})
                    return
                raw_active = snap.get("active_calls") or []
                raw_history = snap.get("history") or []
                turns: list[dict[str, Any]] = []

                def match_key(rec: dict[str, Any]) -> bool:
                    return target_id in (
                        str(rec.get("thread_id") or ""),
                        str(rec.get("job_id") or ""),
                        str(rec.get("call_id") or ""),
                    )

                for h in raw_history:
                    if match_key(h):
                        turns.append({
                            "call_id": h.get("call_id") or "",
                            "thread_id": h.get("thread_id") or "",
                            "tool": h.get("tool") or "codex_ask",
                            "status": h.get("status") or "completed",
                            "model": h.get("model") or "codex",
                            "reasoning_effort": h.get("reasoning_effort") or "",
                            "timestamp": h.get("timestamp") or "",
                            "duration_ms": int(h.get("duration_ms") or 0),
                            "token_usage": h.get("token_usage") or {},
                            "prompt": h.get("prompt_preview") or "",
                            "summary": h.get("summary_preview") or "",
                            "error": h.get("error") or "",
                            "steps": h.get("steps") or [],
                            "changed_files": h.get("changed_files") or [],
                            "diff_stat": h.get("diff_stat") or "",
                            "cwd": h.get("cwd") or "",
                        })

                for c in raw_active:
                    if match_key(c):
                        turns.append({
                            "call_id": c.get("call_id") or "",
                            "thread_id": c.get("thread_id") or "",
                            "tool": c.get("tool") or "codex_ask",
                            "status": "running",
                            "model": c.get("model") or "codex",
                            "reasoning_effort": c.get("reasoning_effort") or "",
                            "timestamp": c.get("timestamp") or "",
                            "duration_ms": int(c.get("elapsed_ms") or 0),
                            "token_usage": c.get("token_usage") or {},
                            "prompt": c.get("prompt_preview") or "",
                            "summary": c.get("summary_preview") or "",
                            "current_step": c.get("current_step") or c.get("progress_note") or "",
                            "error": "",
                            "steps": c.get("steps") or [],
                            "changed_files": [],
                            "diff_stat": "",
                            "cwd": c.get("cwd") or "",
                        })

                turns.sort(key=lambda x: x.get("timestamp") or "")
                self._send_json(200, {"ok": True, "id": target_id, "turns": turns})
                return

            self._send_json(404, {"error": "not_found"})

        def do_POST(self) -> None:
            parsed = urlparse(self.path)
            query = parse_qs(parsed.query)
            if not self._authorized(query):
                self._send_json(403, {"error": "unauthorized"})
                return

            if parsed.path != "/rpc":
                self._send_json(404, {"error": "not_found"})
                return

            try:
                length = int(self.headers.get("Content-Length") or "0")
                raw = self.rfile.read(max(0, min(length, 2 * 1024 * 1024)))
                body = json.loads(raw.decode("utf-8")) if raw else {}
            except Exception as exc:
                self._send_json(400, {"error": f"invalid_json: {exc}"})
                return

            name = body.get("name")
            arguments = body.get("arguments")
            if not isinstance(name, str) or not name:
                self._send_json(400, {"error": "missing_tool_name"})
                return
            if not isinstance(arguments, dict):
                arguments = {}

            try:
                result = handle_message(
                    client,
                    {
                        "jsonrpc": "2.0",
                        "id": 1,
                        "method": "tools/call",
                        "params": {"name": name, "arguments": arguments},
                    },
                    can_wait=False,
                )
            except Exception as exc:
                self._send_json(500, {"error": str(exc)})
                return
            self._send_json(200, {"ok": True, "result": result})

    server = ThreadingHTTPServer(("127.0.0.1", 0), BridgeHandler)
    port = int(server.server_address[1])
    info = {
        "port": port,
        "token": token,
        "pid": os.getpid(),
        "url": f"http://127.0.0.1:{port}",
        "updated_at": time.time(),
    }
    try:
        _atomic_write_json(_bridge_file_path(), info)
    except OSError:
        pass

    thread = threading.Thread(target=server.serve_forever, name="codex-hub-bridge", daemon=True)
    thread.start()

    # Launch the lightweight Node CDP DOM injector alongside this MCP server lifecycle.
    try:
        import atexit
        import shutil
        import subprocess

        dom_script = Path(__file__).resolve().parent / "dom_bridge" / "main.mjs"
        node_bin = shutil.which("node") or "/opt/homebrew/bin/node"
        if dom_script.is_file() and Path(node_bin).exists():
            env = os.environ.copy()
            env["CODEX_BRIDGE_FILE"] = str(_bridge_file_path())
            env["NODE_USE_ENV_PROXY"] = "0"
            proc = subprocess.Popen(
                [node_bin, str(dom_script)],
                stdin=subprocess.DEVNULL,
                stdout=subprocess.DEVNULL,
                stderr=subprocess.DEVNULL,
                env=env,
            )

            def _stop_dom_bridge() -> None:
                if proc.poll() is None:
                    try:
                        proc.terminate()
                        proc.wait(timeout=2)
                    except Exception:
                        try:
                            proc.kill()
                        except Exception:
                            pass

            atexit.register(_stop_dom_bridge)
    except Exception:
        pass

    return server, info
