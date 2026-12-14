"""Declarative, extensible local settings & feature toggle store for CodexMCP."""

from __future__ import annotations

import json
import os
from pathlib import Path
import threading
from typing import Any


SETTING_DEFINITIONS: list[dict[str, Any]] = [
    {
        "key": "show_codex_quota",
        "type": "bool",
        "default": True,
        "group": "quota",
        "label_zh": "显示 Codex 官方额度（5h / 周额度）",
        "label_en": "Show Official Codex Quota (5h / Weekly)",
        "desc_zh": "在额度中心展示 OpenAI 官方订阅窗口剩余额度与重置倒计时。",
        "desc_en": "Show official 5-hour and weekly rate-limit gauges in the quota center.",
    },
    {
        "key": "show_deepseek_balance",
        "type": "bool",
        "default": True,
        "group": "quota",
        "label_zh": "显示 DeepSeek 官方账户余额",
        "label_en": "Show DeepSeek Official Balance",
        "desc_zh": "通过公开 GET /user/balance 接口在额度区并排展示已启用 DeepSeek 账号余额。",
        "desc_en": "Fetch and display account balance via GET /user/balance for each enabled DeepSeek connection.",
    },
    {
        "key": "fresh_quota_on_open",
        "type": "bool",
        "default": True,
        "group": "quota",
        "label_zh": "打开面板时实时刷新额度（跳过旧缓存）",
        "label_en": "Always Fetch Live Quota on Open",
        "desc_zh": "每次打开监控大盘时强制请求最新额度，避免先显示历史缓存数字。",
        "desc_en": "Force a live quota refresh whenever opening the dashboard instead of showing cached values.",
    },
    {
        "key": "slim_codex_runtime",
        "type": "bool",
        "default": True,
        "group": "session",
        "label_zh": "精简 Codex 子代理运行环境",
        "label_en": "Use Slim Codex Subagent Runtime",
        "desc_zh": "对子代理停用桌面端 MCP 服务器、插件和记忆，并降低输出详细程度以加快执行。无需修改 config.toml。",
        "desc_en": "Disable desktop MCP servers, plugins, and memories and use low verbosity for faster subagent execution without editing config.toml.",
    },
    {
        "key": "ephemeral_threads",
        "type": "bool",
        "default": True,
        "group": "session",
        "label_zh": "MCP 默认使用临时会话（Ephemeral）",
        "label_en": "Use Ephemeral MCP Threads by Default",
        "desc_zh": "避免自动任务写入 Codex 桌面端「最近」会话历史，保持侧栏干净（环境变量 CODEX_PERSIST_THREADS 可覆盖）。",
        "desc_en": "Keep MCP calls out of Codex Desktop's Recent history list (CODEX_PERSIST_THREADS overrides).",
    },
    {
        "key": "allow_external_workspace_write",
        "type": "bool",
        "default": True,
        "group": "providers",
        "label_zh": "允许第三方/中转站模型修改工作区代码",
        "label_en": "Allow Third-Party Workspace Write",
        "desc_zh": "开启后，支持 OpenAI 工具调用的 DeepSeek/中转模型可通过 codex_run_task / codex_start_task 修改代码；关闭则强制全量中转站仅只读。",
        "desc_en": "Allow enabled third-party/relay models supporting tool calling to edit files via codex_run_task / codex_start_task.",
    },
    {
        "key": "allow_external_run_command",
        "type": "bool",
        "default": True,
        "group": "providers",
        "label_zh": "允许第三方/中转站模型执行终端命令",
        "label_en": "Allow Third-Party Shell Commands",
        "desc_zh": "关闭后，第三方模型仍可读写与编辑文件，但禁止调用 run_command 执行本机命令。",
        "desc_en": "When disabled, third-party models can still read/edit files but run_command shell execution is blocked.",
    },
    {
        "key": "default_ask_model",
        "type": "string",
        "default": "",
        "group": "model",
        "label_zh": "问答默认模型（codex_ask）",
        "label_en": "Default Ask Model (codex_ask)",
        "desc_zh": "只读问答、架构评审与代码检索默认模型；留空跟随 ~/.codex/config.toml 或 CLI 默认。",
        "desc_en": "Default model for codex_ask calls; empty follows ~/.codex/config.toml or CLI default.",
    },
    {
        "key": "default_ask_reasoning_effort",
        "type": "enum",
        "default": "",
        "options": ["", "low", "medium", "high", "xhigh", "max", "ultra"],
        "group": "model",
        "label_zh": "问答默认推理等级",
        "label_en": "Default Ask Reasoning Effort",
        "desc_zh": "官方 Codex 问答推理强度；留空跟随模型默认。",
        "desc_en": "Reasoning effort for Official Codex ask calls; empty follows model default.",
    },
    {
        "key": "default_task_model",
        "type": "string",
        "default": "",
        "group": "model",
        "label_zh": "编码任务默认模型（codex_run_task）",
        "label_en": "Default Task Model (codex_run_task)",
        "desc_zh": "修改代码、重构与测试任务默认模型；留空跟随 ~/.codex/config.toml 或 CLI 默认。",
        "desc_en": "Default model for codex_run_task / codex_start_task; empty follows ~/.codex/config.toml or CLI default.",
    },
    {
        "key": "default_task_reasoning_effort",
        "type": "enum",
        "default": "",
        "options": ["", "low", "medium", "high", "xhigh", "max", "ultra"],
        "group": "model",
        "label_zh": "编码任务默认推理等级",
        "label_en": "Default Task Reasoning Effort",
        "desc_zh": "官方 Codex 编码推理强度；留空跟随模型默认。",
        "desc_en": "Reasoning effort for Official Codex coding tasks; empty follows model default.",
    },
    {
        "key": "model_override_mode",
        "type": "enum",
        "default": "fallback",
        "options": ["fallback", "force"],
        "group": "model",
        "label_zh": "UI 模型生效策略",
        "label_en": "UI Model Override Policy",
        "desc_zh": "fallback：未传 model 时使用 UI 默认；force：新会话强制锁定使用 UI 选定模型（覆盖主 Agent 传参）。",
        "desc_en": "fallback: apply when caller omits model; force: enforce UI-selected model on new sessions.",
    },
]

_KNOWN_DEFS: dict[str, dict[str, Any]] = {item["key"]: item for item in SETTING_DEFINITIONS}


class SettingsStore:
    """Thread-safe JSON store for local preferences and feature toggles."""

    def __init__(self, path: Path | None = None) -> None:
        env_path = os.environ.get("CODEX_SETTINGS_FILE", "").strip()
        self.path = path or (
            Path(env_path) if env_path else (Path.home() / ".gemini" / "config" / "codex-mcp-settings.json")
        )
        self._lock = threading.Lock()
        self._values: dict[str, bool | str] = {d["key"]: d["default"] for d in SETTING_DEFINITIONS}
        self._load_locked()

    @staticmethod
    def _validate(key: str, value: Any, *, allow_clear: bool = False) -> bool | str:
        spec = _KNOWN_DEFS[key]
        if spec["type"] == "bool":
            if isinstance(value, bool):
                return value
            raise ValueError(f"Setting '{key}' must be a boolean.")
        if allow_clear and value is None:
            value = ""
        if spec["type"] == "string":
            if isinstance(value, str) and "\r" not in value and "\n" not in value and len(value.strip()) <= 200:
                return value.strip()
            raise ValueError(f"Setting '{key}' must be a single-line string of at most 200 characters.")
        if isinstance(value, str) and value.strip() in spec["options"]:
            return value.strip()
        raise ValueError(f"Setting '{key}' must be one of {spec['options']!r}.")

    def _load_locked(self) -> None:
        if not self.path.is_file():
            return
        try:
            raw = json.loads(self.path.read_text(encoding="utf-8"))
        except (OSError, ValueError):
            return
        vals = raw.get("values") if isinstance(raw, dict) and isinstance(raw.get("values"), dict) else raw
        if not isinstance(vals, dict):
            return
        for key in _KNOWN_DEFS.keys() & vals.keys():
            try:
                self._values[key] = self._validate(key, vals[key])
            except ValueError:
                continue

    def _save_locked(self, values: dict[str, bool | str]) -> None:
        self.path.parent.mkdir(parents=True, exist_ok=True)
        tmp = self.path.with_suffix(".tmp")
        tmp.write_text(
            json.dumps({"version": 1, "values": values}, ensure_ascii=False, indent=2) + "\n",
            encoding="utf-8",
        )
        tmp.replace(self.path)

    def get_bool(self, key: str, default: bool = False) -> bool:
        with self._lock:
            val = self._values.get(key)
        return bool(val) if isinstance(val, bool) else default

    def get_str(self, key: str, default: str = "") -> str:
        with self._lock:
            val = self._values.get(key)
        return val if isinstance(val, str) else default

    def get_all(self) -> dict[str, Any]:
        with self._lock:
            return {
                "config_path": str(self.path),
                "values": dict(self._values),
                "definitions": [dict(d) for d in SETTING_DEFINITIONS],
            }

    def update(self, updates: dict[str, Any]) -> dict[str, Any]:
        if not isinstance(updates, dict):
            raise ValueError("Parameter 'values' must be an object.")
        with self._lock:
            values = dict(self._values)
            for key, val in updates.items():
                if key not in _KNOWN_DEFS:
                    raise ValueError(f"Unknown setting key: {key}")
                values[key] = self._validate(key, val, allow_clear=True)
            self._save_locked(values)
            self._values = values
            return {
                "config_path": str(self.path),
                "values": dict(self._values),
                "definitions": [dict(d) for d in SETTING_DEFINITIONS],
            }
