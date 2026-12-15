"""Cross-platform OpenAI Codex binary discovery and local defaults reader."""

from __future__ import annotations

import glob
import json
import os
from pathlib import Path
import re
import shutil
import subprocess
import sys
import tomllib
from typing import Any


_WINDOWS_APPX_RE = re.compile(
    r"([A-Za-z]:[\\/]+Program Files[\\/]+WindowsApps[\\/]+OpenAI\.Codex_[^\\/\"']+)",
    re.IGNORECASE,
)
_MCP_SERVER_NAME_RE = re.compile(r"[A-Za-z0-9_-]+")
_VERSION_RE = re.compile(r"(\d+(?:\.\d+)+)")


def _parse_version_tuple(text: str) -> tuple[int, ...]:
    match = _VERSION_RE.search(text)
    if not match:
        return (0,)
    return tuple(int(part) for part in match.group(1).split("."))


def _query_appx_install_location() -> str | None:
    try:
        proc = subprocess.run(
            [
                "powershell",
                "-NoProfile",
                "-NonInteractive",
                "-Command",
                "(Get-AppxPackage OpenAI.Codex).InstallLocation",
            ],
            capture_output=True,
            text=True,
            timeout=5,
            check=False,
        )
    except (OSError, subprocess.SubprocessError):
        return None
    if proc.returncode != 0:
        return None
    location = proc.stdout.strip()
    return location or None


def _extract_windowsapps_root_from_config(config_path: Path) -> str | None:
    if not config_path.is_file():
        return None
    try:
        raw = config_path.read_text(encoding="utf-8", errors="ignore")
    except OSError:
        return None
    match = _WINDOWS_APPX_RE.search(raw)
    if not match:
        return None
    return os.path.normpath(match.group(1))


def _resolve_codex_home() -> Path:
    home = Path.home() / ".codex"
    if sys.platform == "win32" and not (home / "config.toml").is_file():
        drive = os.environ.get("HOMEDRIVE")
        path = os.environ.get("HOMEPATH")
        if drive and path:
            fallback = Path(drive + path) / ".codex"
            if (fallback / "config.toml").is_file():
                return fallback
    return home


def find_codex_exe(
    explicit_path: str | None = None,
    *,
    config_path: Path | None = None,
    appx_location_fn: Any = _query_appx_install_location,
) -> str:
    """Resolve the best available local official OpenAI Codex binary."""
    candidates: list[str] = []

    if explicit_path:
        candidates.append(explicit_path)

    env_bin = os.environ.get("CODEX_BIN", "").strip()
    if env_bin:
        candidates.append(env_bin)

    if sys.platform == "win32":
        codex_home = _resolve_codex_home()
        cfg_file = config_path or (codex_home / "config.toml")
        cfg_root = _extract_windowsapps_root_from_config(cfg_file)
        if cfg_root:
            candidates.append(str(Path(cfg_root) / "app" / "resources" / "codex.exe"))

        appx_root = appx_location_fn()
        if appx_root:
            candidates.append(str(Path(appx_root) / "app" / "resources" / "codex.exe"))

        glob_hits = glob.glob(r"C:\Program Files\WindowsApps\OpenAI.Codex_*\app\resources\codex.exe")
        candidates.extend(sorted(glob_hits, key=_parse_version_tuple, reverse=True))
        candidates.append(str(codex_home / ".sandbox-bin" / "codex.exe"))

    which_bin = shutil.which("codex")
    if which_bin:
        candidates.append(which_bin)
    if sys.platform == "darwin":
        candidates.extend((
            "/Applications/Codex.app/Contents/Resources/codex",
            "/opt/homebrew/bin/codex",
            "/usr/local/bin/codex",
        ))
    elif sys.platform.startswith("linux"):
        candidates.extend((str(Path.home() / ".local" / "bin" / "codex"), "/usr/local/bin/codex"))

    for candidate in candidates:
        if candidate and os.path.isfile(candidate):
            return os.path.normpath(candidate)

    raise FileNotFoundError(
        "Unable to locate Codex. Set CODEX_BIN or install OpenAI Codex."
    )


def _merge_catalog_models(cached_models: dict[str, Any], catalog_path: Path) -> None:
    try:
        data = json.loads(catalog_path.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return
    entries = (data.get("models") or data.get("data")) if isinstance(data, dict) else data
    if not isinstance(entries, list):
        return
    for item in entries:
        if not isinstance(item, dict):
            continue
        slug = item.get("slug") or item.get("id") or item.get("model")
        if not isinstance(slug, str) or not slug:
            continue
        levels = (
            item.get("supported_reasoning_levels") or item.get("supportedReasoningEfforts")
            or item.get("supported_reasoning_efforts")
        )
        supported = []
        for level in levels if isinstance(levels, list) else []:
            effort = (level.get("effort") or level.get("reasoningEffort")) if isinstance(level, dict) else level
            if isinstance(effort, str) and effort:
                supported.append(effort)
        cached_models[slug] = {
            "slug": slug,
            "display_name": item.get("display_name") or item.get("displayName") or slug,
            "description": item.get("description") or "",
            "default_reasoning_level": item.get("default_reasoning_level") or item.get("defaultReasoningEffort"),
            "supported_reasoning_levels": supported,
            "visibility": item.get("visibility", "list"),
            "priority": item.get("priority", 999),
        }


def read_codex_defaults(codex_home: Path | None = None) -> dict[str, Any]:
    """Read default model, reasoning effort, and cached model metadata from ~/.codex."""
    base = codex_home or _resolve_codex_home()
    config_path = base / "config.toml"

    defaults: dict[str, Any] = {
        "default_model": None,
        "default_reasoning_effort": None,
        "service_tier": None,
        "cached_models": {},
        "mcp_server_names": [],
    }
    _merge_catalog_models(defaults["cached_models"], base / "models_cache.json")

    if config_path.is_file():
        try:
            parsed = tomllib.loads(config_path.read_text(encoding="utf-8"))
            defaults["default_model"] = parsed.get("model")
            defaults["default_reasoning_effort"] = parsed.get("model_reasoning_effort")
            defaults["service_tier"] = parsed.get("service_tier")
            servers = parsed.get("mcp_servers")
            if isinstance(servers, dict):
                defaults["mcp_server_names"] = sorted(
                    name for name, server in servers.items()
                    if isinstance(server, dict) and _MCP_SERVER_NAME_RE.fullmatch(name)
                )
            raw_catalog = parsed.get("model_catalog_json")
            if isinstance(raw_catalog, str) and raw_catalog.strip():
                catalog_path = Path(raw_catalog).expanduser()
                _merge_catalog_models(defaults["cached_models"], base / catalog_path)
        except (OSError, ValueError, RuntimeError):
            pass

    return defaults
