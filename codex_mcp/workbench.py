"""Independent, bounded snapshot refresh for the two MCP apps."""
from __future__ import annotations

import threading
import time
from concurrent.futures import ThreadPoolExecutor
from dataclasses import dataclass
from typing import Any, Callable

from .providers import connection_identity, resolve_api_key


@dataclass
class Snapshot:
    data: dict | None = None
    refreshing: bool = False
    expires: float = 0
    error: str = ""


class Workbench:
    def __init__(self, client: Any):
        self.client = client
        self.lock = threading.Lock()
        self.pool = ThreadPoolExecutor(max_workers=3, thread_name_prefix="catalog")
        self.entries: dict[str, Snapshot] = {}
        self.routes: dict[tuple[str, str, str], str] = {}
        # Only declared billing endpoints can opt into remote refresh.
        self.wallet_readers = {
            "https://api.deepseek.com": self._deepseek,
            "https://api.deepseek.com/v1": self._deepseek,
            "https://openrouter.ai/api/v1": lambda p: self.client.providers.get_openrouter_balance(p),
        }

    def _deepseek(self, account):
        return self.client.providers.get_deepseek_balance(dict(account, base_url="https://api.deepseek.com"))

    def read(self, key: str, loader: Callable, force=False, ttl=60):
        with self.lock:
            entry = self.entries.setdefault(key, Snapshot())
            if not entry.refreshing and (force or time.monotonic() >= entry.expires):
                entry.refreshing = True
                self.pool.submit(self._refresh, entry, loader, ttl)
            return {**(entry.data or {}), "refreshing": entry.refreshing,
                    "error": entry.error, "stale": bool(entry.error and entry.data and entry.data.get("available"))}

    def _refresh(self, entry, loader, ttl):
        try:
            result = loader()
            error = ""
            if result.get("available") is False and result.get("mode") != "api_key":
                error = result.get("reason") or "Unavailable"
        except Exception:
            result, error = {}, "Connection failed"
        with self.lock:
            if not error or not (entry.data or {}).get("available"):
                entry.data = result
            entry.error = error
            entry.expires = time.monotonic() + ttl
            entry.refreshing = False

    def catalog(self, force=False):
        official = self.read("catalog", lambda: self.client._official_catalog(), force, 300)
        return self.client._merge_catalog(official)

    def quotas(self, force=False, target=None, *, wallets_only=False):
        c = self.client
        cards = []
        keys = {"catalog", "codex"}
        if not wallets_only and c.settings.get_bool("show_codex_quota", True):
            def subscription():
                return c.get_cached_rate_limits() if c._allow_api_key() else c._fetch_rate_limits_live()
            cards.append({"id": "codex", "name": "Codex", "kind": "subscription",
                          **self.read("codex", subscription, force and target in (None, "codex"))})
        for p in c.providers.store.list_raw():
            if not p.get("enabled", True):
                continue
            pid = p["id"]
            card = {"id": pid, "name": p.get("name") or pid, "kind": "local", "models": p.get("models", [])}
            url = p.get("base_url", "").rstrip("/")
            reader = self.wallet_readers.get(url)
            if reader:
                if wallets_only and reader != self._deepseek:
                    continue
                if reader == self._deepseek and not c.settings.get_bool("show_deepseek_balance", True):
                    continue
                card["kind"] = "wallet"
                try:
                    account = dict(p, api_key=resolve_api_key(p.get("api_key")))
                    key = "wallet:" + connection_identity(account)
                except ValueError:
                    card.update(error="Missing credential", available=False)
                else:
                    keys.add(key)
                    card.update(self.read(key, lambda a=account, read=reader: read(a),
                                          force and target in (None, pid)))
            cards.append(card)
        with self.lock:
            for key in (() if wallets_only else set(self.entries) - keys):
                del self.entries[key]
        return {"accounts": cards}

    def session_route(self, values):
        if not isinstance(values, dict):
            raise ValueError("Invalid session settings")
        workspace, session, slot = (values.get(k) for k in ("workspace_id", "session_key", "slot"))
        if not all(isinstance(x, str) and x for x in (workspace, session)) or slot not in ("ask", "task"):
            raise ValueError("Missing session or task type")
        key = workspace, session.strip(), slot
        if values.get("model") is not None:
            model = values["model"]
            if not isinstance(model, str):
                raise ValueError("Invalid model")
            if model:
                candidates = self.catalog()["models"]
                if not any(m["id"] == model and (slot == "ask" or m["can_write"]) for m in candidates):
                    raise ValueError("Model unavailable or read-only")
            with self.lock:
                if model:
                    self.routes[key] = model
                else:
                    self.routes.pop(key, None)
        with self.lock:
            return {"action": "session", "model": self.routes.get(key, "")}
