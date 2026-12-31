"""Zero-dependency Python stdio MCP server bridging Antigravity to local Codex."""

from __future__ import annotations

from collections.abc import Callable
from concurrent.futures import ThreadPoolExecutor
import json
import os
from pathlib import Path
import sys
import threading
import time
from typing import Any

from codex_mcp import CodexAppServerClient, __version__
from codex_mcp.client import DEFAULT_SYNC_WAIT_SEC, MAX_SAFE_WAIT_SEC, _resolve_sync_wait, _validate_wait
from codex_mcp.telemetry import TelemetryStore


SERVER_INFO = {"name": "codex-mcp", "version": __version__}

CARD_URI = "ui://codex/card.html"
SIDEBAR_URI = "ui://codex/sidebar.html"
DASHBOARD_URI = "ui://codex/dashboard.html"
MIME_MCP_APP = "text/html;profile=mcp-app"
UI_DIST_DIR = Path(__file__).resolve().parent / "ui" / "dist"
MAX_STRUCTURED_BYTES = 512 * 1024
MAX_CONCURRENT_WAITS = 6
PROGRESS_INTERVAL_SEC = 1.0
SYNC_WAIT_SCHEMA = {"type": "number", "minimum": 0, "maximum": MAX_SAFE_WAIT_SEC, "default": DEFAULT_SYNC_WAIT_SEC}
SYNC_HANDOFF_DESCRIPTION = (
    " If sync_wait_sec expires, the task continues in the background and returns status=\"running\" "
    "with a job_id before the 180-second MCP timeout."
)

RESOURCES: list[dict[str, Any]] = [
    {
        "uri": SIDEBAR_URI,
        "name": "Task Status",
        "description": "Minimalist right-pane execution monitor showing session-scoped 16-state particle orb, progress, and step checklist.",
        "mimeType": MIME_MCP_APP,
        "_meta": {"ui": {"prefersBorder": False}},
    },
    {
        "uri": DASHBOARD_URI,
        "name": "Model Hub",
        "description": "Antigravity Model Hub workbench for routing, connections, per-account quotas, usage and threads.",
        "mimeType": MIME_MCP_APP,
        "_meta": {"ui": {"prefersBorder": False}},
    },
]

def _open_world_hint_enabled() -> bool:
    return os.environ.get("CODEX_OPEN_WORLD_HINT", "").strip().lower() in {"1", "true", "yes"}


def _dom_bridge_enabled() -> bool:
    return os.environ.get("CODEX_DOM_BRIDGE", "").strip().lower() in {"1", "true", "yes"}


def _build_tools(open_world_hint: bool | None = None) -> list[dict[str, Any]]:
    use_dom_bridge = _dom_bridge_enabled()
    owh = _open_world_hint_enabled() if open_world_hint is None else bool(open_world_hint)
    tools: list[dict[str, Any]] = [
        {
            "name": "codex_list_models",
            "description": (
                "List locally available Official OpenAI Codex models plus enabled third-party/relay "
                "provider models (namespaced as `<provider_id>/<model_id>`, e.g. `deepseek/deepseek-reasoner`), "
                "configured default model/effort, and detected codex.exe path."
            ),
            "inputSchema": {
                "type": "object",
                "properties": {"snapshot": {"type": "boolean"}, "force": {"type":"boolean"}},
                "additionalProperties": False,
            },
            "annotations": {
                "readOnlyHint": True,
                "destructiveHint": False,
                "openWorldHint": False,
            },
        },
        {
            "name": "codex_ask",
            "description": (
                "Ask local Official Codex or an enabled third-party/relay model (via `<provider_id>/<model_id>`, "
                "such as `deepseek/deepseek-reasoner` or `deepseek/deepseek-chat`) a read-only question, "
                "architectural second opinion, root-cause diagnosis, or code review (when `cwd` is provided, "
                "third-party models also get read-only workspace inspection tools). Always returns the exact model "
                "and reasoning effort used, plus thread_id for follow-up turns." + SYNC_HANDOFF_DESCRIPTION
            ),
            "inputSchema": {
                "type": "object",
                "properties": {
                    "prompt": {"type": "string", "minLength": 1},
                    "model": {"type": "string", "description": "Optional Official Codex model id or namespaced third-party model (e.g. gpt-6.2-sol, deepseek/deepseek-reasoner, deepseek/deepseek-chat)."},
                    "reasoning_effort": {
                        "type": "string",
                        "enum": ["low", "medium", "high", "xhigh", "max", "ultra"],
                        "description": "Optional reasoning effort level.",
                    },
                    "thread_id": {"type": "string", "description": "Optional existing thread_id for multi-turn follow-up."},
                    "session_key": {"type": "string", "description": "Optional logical session tag (e.g. 'design-review') to reuse one thread across related calls in the same workspace."},
                    "cwd": {"type": "string", "description": "Optional working directory for read-only inspection."},
                    "timeout_sec": {"type": "number", "minimum": 10, "maximum": 3600, "default": 600, "description": "Idle timeout in seconds (auto-extends while Codex emits progress events)."},
                    "sync_wait_sec": SYNC_WAIT_SCHEMA.copy(),
                },
                "required": ["prompt"],
                "additionalProperties": False,
            },
            "annotations": {
                "readOnlyHint": True,
                "destructiveHint": False,
                "openWorldHint": owh,
            },
        },
        {
            "name": "codex_run_task",
            "description": (
                "Delegate a coding task to local Official Codex or an enabled third-party/relay model "
                "(via `<provider_id>/<model_id>`, using built-in workspace file/command tools) sequentially in the given "
                "workspace cwd (defaults to sandbox='workspace-write'). Returns the exact model and "
                "reasoning effort used, thread_id, summary text, changed_files, and diff_stat." + SYNC_HANDOFF_DESCRIPTION
            ),
            "inputSchema": {
                "type": "object",
                "properties": {
                    "prompt": {"type": "string", "minLength": 1},
                    "cwd": {"type": "string", "minLength": 1, "description": "Target workspace directory path."},
                    "model": {"type": "string", "description": "Optional Official Codex model id or namespaced third-party model (e.g. gpt-6.2-sol, deepseek/deepseek-chat)."},
                    "reasoning_effort": {
                        "type": "string",
                        "enum": ["low", "medium", "high", "xhigh", "max", "ultra"],
                        "description": "Optional reasoning effort level.",
                    },
                    "sandbox": {
                        "type": "string",
                        "enum": ["workspace-write", "read-only", "danger-full-access"],
                        "default": "workspace-write",
                    },
                    "thread_id": {"type": "string", "description": "Optional existing thread_id for rework/follow-up."},
                    "session_key": {"type": "string", "description": "Optional logical session tag (e.g. 'auth-refactor') to reuse one thread across related calls in the same workspace."},
                    "timeout_sec": {"type": "number", "minimum": 10, "maximum": 3600, "default": 900, "description": "Idle timeout in seconds (auto-extends while Codex emits progress events)."},
                    "sync_wait_sec": SYNC_WAIT_SCHEMA.copy(),
                },
                "required": ["prompt", "cwd"],
                "additionalProperties": False,
            },
            "annotations": {
                "readOnlyHint": False,
                "destructiveHint": False,
                "openWorldHint": owh,
            },
        },
        {
            "name": "codex_start_task",
            "description": (
                "Start a long-running local Official Codex or third-party/relay coding task asynchronously in the background. "
                "Returns job_id immediately so progress can be polled via codex_task_status."
            ),
            "inputSchema": {
                "type": "object",
                "properties": {
                    "prompt": {"type": "string", "minLength": 1},
                    "cwd": {"type": "string", "minLength": 1, "description": "Required for workspace-write / danger-full-access. Optional for read-only."},
                    "model": {"type": "string"},
                    "reasoning_effort": {
                        "type": "string",
                        "enum": ["low", "medium", "high", "xhigh", "max", "ultra"],
                    },
                    "sandbox": {
                        "type": "string",
                        "enum": ["workspace-write", "read-only", "danger-full-access"],
                        "default": "workspace-write",
                    },
                    "thread_id": {"type": "string"},
                    "session_key": {"type": "string", "description": "Optional logical session tag to reuse one thread across related calls in the same workspace."},
                    "timeout_sec": {"type": "number", "minimum": 10, "maximum": 7200, "default": 1800, "description": "Idle timeout in seconds (auto-extends while Codex emits progress events)."},
                },
                "required": ["prompt"],
                "additionalProperties": False,
            },
            "annotations": {
                "readOnlyHint": False,
                "destructiveHint": False,
                "openWorldHint": owh,
            },
        },
        {
            "name": "codex_task_status",
            "description": "Check the status, active Codex model/effort, progress, or final result of an async job.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "job_id": {"type": "string", "minLength": 1},
                    "wait_sec": {"type": "number", "minimum": 0, "maximum": MAX_SAFE_WAIT_SEC, "default": 0},
                },
                "required": ["job_id"],
                "additionalProperties": False,
            },
            "annotations": {
                "readOnlyHint": True,
                "destructiveHint": False,
                "openWorldHint": False,
            },
        },
        {
            "name": "codex_cancel_task",
            "description": "Cancel a running async Codex background job.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "job_id": {"type": "string", "minLength": 1},
                },
                "required": ["job_id"],
                "additionalProperties": False,
            },
            "annotations": {
                "readOnlyHint": False,
                "destructiveHint": True,
                "openWorldHint": False,
            },
        },
        {
            "name": "codex_manage_threads",
            "description": "List active Codex/external threads, close a thread or all threads for a project, or reset the persistent app-server process.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "action": {"type": "string", "enum": ["list", "close", "close_project", "reset"]},
                    "thread_id": {"type": "string"},
                    "project": {"type": "string", "description": "Project name used when action is 'close_project'."},
                },
                "required": ["action"],
                "additionalProperties": False,
            },
            "annotations": {
                "readOnlyHint": False,
                "destructiveHint": False,
                "openWorldHint": False,
            },
        },
        {
            "name": "codex_open_monitor",
            "description": "Open the full Antigravity Model Hub dashboard showing 5h/weekly quota, model usage, tokens, 7-day trends, and call history.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "limit": {"type": "integer", "minimum": 1, "maximum": 200, "default": 60},
                },
                "additionalProperties": False,
            },
            "annotations": {
                "readOnlyHint": True,
                "destructiveHint": False,
                "openWorldHint": False,
            },
            "_meta": (
                {"ui": {"resourceUri": DASHBOARD_URI}}
                if use_dom_bridge
                else {
                    "ui": {"resourceUri": DASHBOARD_URI},
                    "com.google.antigravity/ui": {
                        "entrypoints": [
                            {"type": "global", "title": "Model Hub"},
                        ]
                    },
                }
            ),
        },
        {
            "name": "codex_open_status",
            "description": (
                "Open or focus the minimalist right-pane Codex execution status monitor showing live multi-turn "
                "task progress and session history. Optionally pass thread_id, session_key, or project to focus a session."
            ),
            "inputSchema": {
                "type": "object",
                "properties": {
                    "thread_id": {"type": "string", "description": "Optional Codex/external thread_id to focus in the sidebar."},
                    "session_key": {"type": "string", "description": "Optional session_key tag to focus in the sidebar."},
                    "project": {"type": "string", "description": "Optional project name to focus in the sidebar."},
                    "limit": {"type": "integer", "minimum": 1, "maximum": 200, "default": 60},
                },
                "additionalProperties": False,
            },
            "annotations": {
                "readOnlyHint": True,
                "destructiveHint": False,
                "openWorldHint": False,
            },
            "_meta": (
                {"ui": {"resourceUri": SIDEBAR_URI}}
                if use_dom_bridge
                else {
                    "ui": {"resourceUri": SIDEBAR_URI},
                    "com.google.antigravity/ui": {
                        "entrypoints": [
                            {"type": "aux_pane", "title": "Task Status"},
                        ]
                    },
                }
            ),
        },
        {
            "name": "codex_get_telemetry",
            "description": "App-only tool: fetch current Codex active calls, summary stats, and call history.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "sidebar": {"type": "boolean"},
                    "revision": {"type": "string"},
                    "session_key": {"type": "string"},
                    "workspace_id": {"type": "string"},
                    "limit": {"type": "integer", "minimum": 1, "maximum": 200, "default": 60},
                },
                "additionalProperties": False,
            },
            "annotations": {
                "readOnlyHint": True,
                "destructiveHint": False,
                "openWorldHint": False,
            },
            "_meta": {"ui": {"visibility": ["app"]}},
        },
        {
            "name": "codex_clear_telemetry",
            "description": "App-only tool: clear persisted Codex call telemetry history.",
            "inputSchema": {
                "type": "object",
                "properties": {},
                "additionalProperties": False,
            },
            "annotations": {
                "readOnlyHint": False,
                "destructiveHint": True,
                "openWorldHint": False,
            },
            "_meta": {"ui": {"visibility": ["app"]}},
        },
        {
            "name": "codex_app_health",
            "description": "App-only tool: inspect official local Codex protocol health, auth mode, binary path, and UI bundle status.",
            "inputSchema": {
                "type": "object",
                "properties": {},
                "additionalProperties": False,
            },
            "annotations": {
                "readOnlyHint": True,
                "destructiveHint": False,
                "openWorldHint": False,
            },
            "_meta": {"ui": {"visibility": ["app"]}},
        },
        {
            "name": "codex_app_quota",
            "description": "App-only quota snapshots for subscription windows and configured account balances.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "view": {"type": "string", "enum": ["accounts"]},
                    "target": {"type": "string"},
                    "force": {"type": "boolean", "default": False},
                },
                "additionalProperties": False,
            },
            "annotations": {
                "readOnlyHint": True,
                "destructiveHint": False,
                "openWorldHint": False,
            },
            "_meta": {"ui": {"visibility": ["app"]}},
        },
        {
            "name": "codex_app_providers",
            "description": "App-only tool: list, save, toggle, delete, test, or fetch remote models from third-party / relay OpenAI-compatible API providers with masked API keys.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "action": {"type": "string", "enum": ["list", "save", "delete", "toggle", "test", "fetch_models"]},
                    "provider_id": {"type": "string"},
                    "enabled": {"type": "boolean"},
                    "provider": {"type": "object"},
                },
                "required": ["action"],
                "additionalProperties": False,
            },
            "annotations": {
                "readOnlyHint": False,
                "destructiveHint": False,
                "openWorldHint": owh,
            },
            "_meta": {"ui": {"visibility": ["app"]}},
        },
        {
            "name": "codex_app_settings",
            "description": "App-only settings and per-session model selection.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "action": {"type": "string", "enum": ["get", "update", "session"]},
                    "values": {"type": "object"},
                },
                "required": ["action"],
                "additionalProperties": False,
            },
            "annotations": {
                "readOnlyHint": False,
                "destructiveHint": False,
                "openWorldHint": False,
            },
            "_meta": {"ui": {"visibility": ["app"]}},
        },
    ]

    for public_name, app_name in (("codex_list_models", "codex_app_models"), ("codex_manage_threads", "codex_app_threads")):
        public_tool = next(tool for tool in tools if tool["name"] == public_name)
        tools.append({**public_tool, "name": app_name, "_meta": {"ui": {"visibility": ["app"]}}})
    return tools


TOOLS: list[dict[str, Any]] = _build_tools()


_STDOUT_LOCK = threading.Lock()


def _write_stdout(message: dict[str, Any]) -> None:
    payload = (json.dumps(message, ensure_ascii=False) + "\n").encode("utf-8")
    with _STDOUT_LOCK:
        sys.stdout.buffer.write(payload)
        sys.stdout.buffer.flush()


def _bound_structured_content(data: dict[str, Any]) -> dict[str, Any]:
    def encoded_size(value: Any) -> int:
        return len(json.dumps(value, ensure_ascii=False).encode("utf-8"))

    def truncate(record: dict[str, Any]) -> dict[str, Any]:
        bounded = dict(record)
        for key, limit, suffix in (("text", 8000, " for UI"), ("diff_stat", 4000, "")):
            value = record.get(key)
            if isinstance(value, str) and len(value) > limit:
                bounded[key] = value[:limit] + f"\n...[truncated{suffix}]"
        return bounded

    if encoded_size(data) <= MAX_STRUCTURED_BYTES:
        return data
    bounded = truncate(data)
    if isinstance(data.get("result"), dict):
        bounded["result"] = truncate(data["result"])
    history = bounded.get("history")
    if isinstance(history, list) and encoded_size(bounded) > MAX_STRUCTURED_BYTES:
        history = [
            TelemetryStore._compact_record(
                row, max_changed_files=10, max_diff=0, max_summary=200, max_prompt=200, max_steps=3,
            ) if isinstance(row, dict) else row
            for row in history
        ]
        bounded["history"] = history
        for row in history:
            if isinstance(row, dict):
                row.pop("diff_stat", None)
        if encoded_size(bounded) > MAX_STRUCTURED_BYTES:
            bounded["history_truncated"] = True
            for row in history:
                if isinstance(row, dict):
                    row.pop("changed_files", None)
                    row.pop("steps", None)
            size = encoded_size(bounded)
            while history and size > MAX_STRUCTURED_BYTES:
                size -= encoded_size(history.pop()) + (2 if history else 0)
    size = encoded_size(bounded)
    if size > MAX_STRUCTURED_BYTES:
        # Other fields (such as active calls or model stats) can exceed the cap on their own.
        bounded["structured_content_truncated"] = True
        field_sizes = sorted(
            ((encoded_size({key: value}) - 2, key) for key, value in bounded.items()
             if key not in {"structured_content_truncated", "history_truncated"}),
            reverse=True,
        )
        size = encoded_size(bounded)
        for field_size, key in field_sizes:
            if size <= MAX_STRUCTURED_BYTES:
                break
            if key == "active_calls" and isinstance(bounded[key], list):
                bounded[key] = []
            elif key == "stats" and isinstance(bounded[key], dict):
                numeric_stats = (
                    "today_calls", "total_calls", "total_tokens", "success_count", "failed_count",
                    "cancelled_count", "avg_duration_ms", "p95_duration_ms", "cache_hit_rate",
                    "input_tokens", "cached_input_tokens", "output_tokens", "reasoning_output_tokens",
                )
                bounded[key] = {name: bounded[key].get(name, 0) for name in numeric_stats
                                if type(bounded[key].get(name, 0)) in (int, float)}
                bounded[key].update(by_model=[], daily_7d=[])
            else:
                del bounded[key]
            size -= field_size + 2
            if key in bounded:
                size += encoded_size({key: bounded[key]})
    return bounded


def _quota_window_label(win: dict[str, Any], fallback: str) -> str:
    """Derive a human-readable window label from window_minutes."""
    mins = win.get("window_minutes")
    if isinstance(mins, bool) or not isinstance(mins, int) or mins <= 0:
        return fallback
    if mins == 300:
        return "5h"
    if mins == 10080:
        return "Weekly"
    if mins % 1440 == 0:
        return f"{mins // 1440}d"
    if mins % 60 == 0:
        return f"{mins // 60}h"
    return f"{mins}m"


def _format_tool_output(tool_name: str, data: dict[str, Any]) -> str:
    if tool_name in {"codex_list_models", "codex_app_models"}:
        header = (
            f"[Codex Default Model: {data.get('configured_default_model') or 'unknown'} | "
            f"Default Reasoning: {data.get('configured_default_reasoning_effort') or 'unknown'} | "
            f"Binary: {data.get('codex_exe')}]"
        )
    elif tool_name in {"codex_manage_threads", "codex_app_threads"}:
        header = f"[Codex Threads Action: {data.get('action')}]"
    elif tool_name in {"codex_open_monitor", "codex_open_status", "codex_get_telemetry"}:
        if data.get("unchanged"):
            summary = {"unchanged": True, "revision": data.get("revision")}
            return "[Model Hub | Unchanged]\n" + json.dumps(summary, ensure_ascii=False, separators=(",", ":"))
        stats = data.get("stats") or {}
        active = data.get("active_calls") or []
        header = (
            f"[Model Hub | Active: {len(active)} | "
            f"Today: {stats.get('today_calls', 0)} | Total: {stats.get('total_calls', 0)} | "
            f"Tokens: {stats.get('total_tokens', 0)}]"
        )
        summary = {
            "revision": data.get("revision"),
            "active_calls_count": len(active),
            "history_count": len(data.get("history") or []),
            "stats": {key: stats.get(key, 0) for key in ("today_calls", "total_calls", "total_tokens")},
        }
        if "focus" in data:
            summary["focus"] = data["focus"]
        return header + "\n" + json.dumps(summary, ensure_ascii=False, separators=(",", ":"))
    elif tool_name == "codex_clear_telemetry":
        header = "[Codex Telemetry Cleared]"
    elif tool_name == "codex_app_health":
        status = "OK" if data.get("ok") else "DEGRADED"
        header = f"[Codex Health: {status} | Protocol: {data.get('protocol') or 'official'} | Auth: {data.get('auth_mode') or 'unknown'}]"
    elif tool_name == "codex_app_quota":
        parts = [
            f"{_quota_window_label(win, fallback)} Remaining: {win.get('remaining_percent')}%"
            for key, fallback in (("primary", "5h"), ("secondary", "Weekly"))
            if isinstance((win := data.get(key)), dict)
        ]
        header = f"[Codex Quota | {' | '.join(parts)}]" if parts else "[Codex Quota | Unavailable]"
        if "accounts" in data:
            header = f"[Quota center | Accounts: {len(data['accounts'])}]"
    elif tool_name == "codex_app_providers":
        if data.get("action") == "fetch_models":
            header = f"[Codex Providers Action: fetch_models | Models: {data.get('count', len(data.get('models') or []))}]"
        else:
            header = f"[Codex Providers Action: {data.get('action')} | Count: {len(data.get('providers') or [])}]"
    elif tool_name == "codex_app_settings":
        header = f"[Codex Settings Action: {data.get('action')}]"
    else:
        model = data.get("model") or "unknown"
        effort = data.get("reasoning_effort") or "unknown"
        sandbox = data.get("sandbox") or "unknown"
        thread_id = data.get("thread_id") or "pending"
        header = f"[Codex Model: {model} | Reasoning: {effort} | Sandbox: {sandbox} | Thread: {thread_id}]"

    if data.get("status") == "running" or data.get("handoff"):
        header += f" [job_id={data.get('job_id')} | status={data.get('status')} | next_action={data.get('next_action')}]"
    compact = {k: v for k, v in data.items() if k != "steps"}
    return f"{header}\n{json.dumps(compact, ensure_ascii=False, separators=(',', ':'))}"


def _read_ui_resource(uri: str) -> str:
    uri_map = {
        CARD_URI: UI_DIST_DIR / "card.html",
        SIDEBAR_URI: UI_DIST_DIR / "sidebar.html",
        DASHBOARD_URI: UI_DIST_DIR / "dashboard.html",
    }
    target = uri_map.get(uri)
    if target is None:
        raise LookupError(f"Unknown UI resource: {uri}")
    if not target.is_file():
        raise FileNotFoundError(
            f"UI bundle not found at {target}. Run `npm run build` in {UI_DIST_DIR.parent}."
        )
    return target.read_text(encoding="utf-8")


def _require_str(args: dict[str, Any], key: str) -> str:
    val = args.get(key)
    if not isinstance(val, str) or not val.strip():
        raise ValueError(f"Parameter '{key}' must be a non-empty string.")
    return val


def _optional_str(args: dict[str, Any], key: str) -> str | None:
    raw = args.get(key)
    if raw is None:
        return None
    if not isinstance(raw, str):
        raise ValueError(f"Parameter '{key}' must be a string.")
    text = raw.strip()
    return text or None


def _optional_timeout(args: dict[str, Any], maximum: float) -> float | None:
    raw = args.get("timeout_sec")
    if raw is None:
        return None
    if isinstance(raw, bool) or not isinstance(raw, (int, float)):
        raise ValueError("Parameter 'timeout_sec' must be a number.")
    if raw < 10 or raw > maximum:
        raise ValueError(f"Parameter 'timeout_sec' must be between 10 and {int(maximum)}.")
    return float(raw)


def _call_tool(
    client: CodexAppServerClient, name: str, args: dict[str, Any], *,
    received_at: float | None = None, can_wait: bool = True,
    progress_hook: Callable[[str], None] | None = None,
) -> dict[str, Any]:
    def wait_budget(requested: float) -> tuple[float, float | None]:
        if not can_wait:
            return 0.0, None
        # MAX_SAFE_WAIT_SEC leaves 30 seconds for handling and returning the response.
        deadline = received_at + min(requested, MAX_SAFE_WAIT_SEC) if received_at is not None else None
        return requested, deadline

    if name in {"codex_list_models", "codex_app_models"}:
        if args.get("snapshot"):
            return client.workbench.catalog(bool(args.get("force")))
        return client.list_models()
    if name in {"codex_ask", "codex_run_task"}:
        requested = _validate_wait(args["sync_wait_sec"], "sync_wait_sec") if "sync_wait_sec" in args else _resolve_sync_wait(None)
        sync_wait_sec, deadline = wait_budget(requested)
    if name == "codex_ask":
        return client.ask(
            prompt=_require_str(args, "prompt"),
            model=args.get("model"),
            reasoning_effort=args.get("reasoning_effort"),
            thread_id=args.get("thread_id"),
            session_key=args.get("session_key"),
            cwd=args.get("cwd"),
            timeout_sec=_optional_timeout(args, 3600),
            sync_wait_sec=sync_wait_sec,
            deadline=deadline,
            progress_hook=progress_hook,
        )
    if name == "codex_run_task":
        return client.run_task(
            prompt=_require_str(args, "prompt"),
            cwd=_require_str(args, "cwd"),
            model=args.get("model"),
            reasoning_effort=args.get("reasoning_effort"),
            sandbox=args.get("sandbox", "workspace-write"),
            thread_id=args.get("thread_id"),
            session_key=args.get("session_key"),
            timeout_sec=_optional_timeout(args, 3600),
            sync_wait_sec=sync_wait_sec,
            deadline=deadline,
            progress_hook=progress_hook,
        )
    if name == "codex_start_task":
        return client.start_task(
            prompt=_require_str(args, "prompt"),
            cwd=_require_str(args, "cwd") if "cwd" in args else None,
            model=args.get("model"),
            reasoning_effort=args.get("reasoning_effort"),
            sandbox=args.get("sandbox", "workspace-write"),
            thread_id=args.get("thread_id"),
            session_key=args.get("session_key"),
            timeout_sec=_optional_timeout(args, 7200),
        )
    if name == "codex_task_status":
        wait_sec, deadline = wait_budget(_validate_wait(args.get("wait_sec", 0.0), "wait_sec"))
        return client.task_status(
            job_id=_require_str(args, "job_id"), wait_sec=wait_sec, deadline=deadline, progress_hook=progress_hook,
        )
    if name == "codex_cancel_task":
        return client.cancel_task(job_id=_require_str(args, "job_id"))
    if name in {"codex_manage_threads", "codex_app_threads"}:
        kwargs: dict[str, Any] = {
            "action": _require_str(args, "action"),
            "thread_id": args.get("thread_id"),
        }
        if "project" in args:
            kwargs["project"] = args.get("project")
        return client.manage_threads(**kwargs)
    if name in {"codex_open_monitor", "codex_open_status", "codex_get_telemetry"}:
        raw_limit = args.get("limit")
        if raw_limit is None:
            limit = 60
        elif isinstance(raw_limit, bool) or not isinstance(raw_limit, int) or raw_limit < 1 or raw_limit > 200:
            raise ValueError("Parameter 'limit' must be an integer between 1 and 200.")
        else:
            limit = raw_limit
        if name == "codex_get_telemetry" and args.get("sidebar"):
            return client.telemetry.sidebar(args.get("revision"), args.get("workspace_id"), args.get("session_key"))
        if name == "codex_get_telemetry":
            return client.get_telemetry(limit=limit, revision=_optional_str(args, "revision"))
        snapshot = client.get_telemetry(limit=limit)
        if name == "codex_open_status":
            focus = {
                k: v
                for k, v in (
                    ("thread_id", _optional_str(args, "thread_id")),
                    ("session_key", _optional_str(args, "session_key")),
                    ("project", _optional_str(args, "project")),
                )
                if v
            }
            if focus:
                payload = dict(snapshot)
                payload["focus"] = focus
                return payload
        return snapshot
    if name == "codex_clear_telemetry":
        return client.clear_telemetry()
    if name == "codex_app_health":
        return client.run_doctor()
    if name == "codex_app_quota":
        if args.get("view") == "accounts":
            return client.workbench.quotas(bool(args.get("force")), args.get("target"))
        return client.get_rate_limits(force=bool(args.get("force", False)))
    if name == "codex_app_providers":
        return client.manage_providers(
            action=_require_str(args, "action"),
            provider_id=args.get("provider_id"),
            enabled=args.get("enabled"),
            provider=args.get("provider"),
        )
    if name == "codex_app_settings":
        if args.get("action") == "session":
            return client.workbench.session_route(args.get("values") or {})
        return client.manage_settings(
            action=_require_str(args, "action"),
            values=args.get("values"),
        )
    raise LookupError(f"Unknown tool: {name}")


def handle_message(
    client: CodexAppServerClient, message: dict[str, Any], *,
    received_at: float | None = None, can_wait: bool = True,
    progress_hook: Callable[[str], None] | None = None,
) -> dict[str, Any]:
    method = message.get("method")
    params = message.get("params") or {}

    if method == "initialize":
        return {
            "protocolVersion": params.get("protocolVersion", "2025-03-26"),
            "capabilities": {"tools": {}, "resources": {}},
            "serverInfo": SERVER_INFO,
        }
    if method == "ping":
        return {}
    if method == "tools/list":
        return {"tools": _build_tools()}
    if method == "resources/list":
        return {"resources": RESOURCES}
    if method == "resources/read":
        uri = params.get("uri")
        if not isinstance(uri, str) or not uri:
            raise ValueError("Invalid resources/read uri.")
        html = _read_ui_resource(uri)
        return {
            "contents": [
                {
                    "uri": uri,
                    "mimeType": MIME_MCP_APP,
                    "text": html,
                    "_meta": {"ui": {"prefersBorder": False}},
                }
            ]
        }
    if method == "tools/call":
        name = params.get("name")
        args = params.get("arguments") or {}
        if not isinstance(name, str) or not isinstance(args, dict):
            raise ValueError("Invalid tools/call parameters.")
        try:
            data = _call_tool(client, name, args, received_at=received_at, can_wait=can_wait, progress_hook=progress_hook)
            return {
                "content": [{"type": "text", "text": _format_tool_output(name, data)}],
                "structuredContent": _bound_structured_content(data),
            }
        except (RuntimeError, ValueError, FileNotFoundError) as exc:
            return {"isError": True, "content": [{"type": "text", "text": str(exc)}]}

    raise LookupError(f"Unknown MCP method: {method}")


def _dispatch_request(
    client: CodexAppServerClient, message: dict[str, Any], *,
    received_at: float | None = None, can_wait: bool = True, wait_slot: threading.BoundedSemaphore | None = None,
) -> None:
    reply: dict[str, Any] = {"jsonrpc": "2.0", "id": message["id"]}
    params = message.get("params")
    meta = params.get("_meta") if isinstance(params, dict) else None
    token = meta.get("progressToken") if isinstance(meta, dict) else None
    progress_lock = threading.Lock()
    stopped = False
    last_sent = float("-inf")
    progress = 0

    def notify(note: str) -> None:
        nonlocal last_sent, progress
        with progress_lock:
            now = time.monotonic()
            if stopped or now - last_sent < PROGRESS_INTERVAL_SEC:
                return
            last_sent = now
            progress += 1
            _write_stdout({
                "jsonrpc": "2.0",
                "method": "notifications/progress",
                "params": {"progressToken": token, "progress": progress, "message": note},
            })

    try:
        hook = notify if isinstance(token, (int, str)) and not isinstance(token, bool) else None
        reply["result"] = handle_message(client, message, received_at=received_at, can_wait=can_wait, progress_hook=hook)
    except LookupError as exc:
        reply["error"] = {"code": -32601, "message": str(exc)}
    except ValueError as exc:
        reply["error"] = {"code": -32602, "message": str(exc)}
    except Exception as exc:
        reply["error"] = {"code": -32603, "message": f"CodexMCP internal error: {exc}"}
    finally:
        with progress_lock:
            stopped = True
        try:
            _write_stdout(reply)
        finally:
            if wait_slot is not None:
                wait_slot.release()


def main(argv: list[str] | None = None) -> int:
    client = CodexAppServerClient()
    if "--doctor" in (sys.argv[1:] if argv is None else argv):
        report = client.run_doctor()
        print(json.dumps(report, indent=2))
        return 0 if report["ok"] else 1

    if _dom_bridge_enabled():
        try:
            from local_bridge import start_local_bridge
            start_local_bridge(client, handle_message, UI_DIST_DIR / "dashboard.html")
        except Exception:
            pass

    wait_slots = threading.BoundedSemaphore(MAX_CONCURRENT_WAITS)
    with (
        ThreadPoolExecutor(max_workers=4, thread_name_prefix="mcp-ctrl") as control_pool,
        ThreadPoolExecutor(max_workers=8, thread_name_prefix="mcp-wait") as wait_pool,
    ):
        for raw_line in sys.stdin.buffer:
            line = raw_line.strip()
            if not line:
                continue
            try:
                message = json.loads(line.decode("utf-8"))
            except (UnicodeDecodeError, ValueError):
                _write_stdout(
                    {
                        "jsonrpc": "2.0",
                        "id": None,
                        "error": {"code": -32700, "message": "Invalid JSON."},
                    }
                )
                continue

            if not isinstance(message, dict) or "id" not in message:
                continue

            if message.get("method") == "tools/call":
                received_at = time.monotonic()
                params = message.get("params")
                name = params.get("name") if isinstance(params, dict) else None
                args = params.get("arguments") if isinstance(params, dict) else None
                args = args if isinstance(args, dict) else {}
                requested = 0.0
                if name in ("codex_ask", "codex_run_task"):
                    requested = args.get("sync_wait_sec", DEFAULT_SYNC_WAIT_SEC)
                elif name == "codex_task_status":
                    requested = args.get("wait_sec", 0.0)
                can_block = type(requested) in (int, float) and 0 < requested <= MAX_SAFE_WAIT_SEC
                if can_block and wait_slots.acquire(blocking=False):
                    try:
                        wait_pool.submit(
                            _dispatch_request, client, message, received_at=received_at, wait_slot=wait_slots,
                        )
                    except Exception:
                        wait_slots.release()
                        raise
                else:
                    control_pool.submit(_dispatch_request, client, message, received_at=received_at, can_wait=False)
            else:
                _dispatch_request(client, message)
    return 0


if __name__ == "__main__":
    sys.exit(main())
