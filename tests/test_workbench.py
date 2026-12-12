"""Offline regression tests for model routing, quota snapshots and sidebar updates."""
import io
import json
from pathlib import Path
import sys
import tempfile
import threading
import time
import unittest
from unittest.mock import patch

from codex_mcp.client import CodexAppServerClient
from codex_mcp.providers import ProviderManager, ProviderStore, command_kind
from codex_mcp.settings import SettingsStore
from codex_mcp.telemetry import TelemetryStore


class WorkbenchTest(unittest.TestCase):
    def setUp(self):
        self.root = Path(self.enterContext(tempfile.TemporaryDirectory()))
        self.client = c = CodexAppServerClient(sys.executable)
        self.addCleanup(c.shutdown)
        c.settings = SettingsStore(self.root / "settings")
        c.telemetry = TelemetryStore(self.root / "telemetry")
        c.providers = ProviderManager(store=ProviderStore(self.root / "accounts"))
        self.w = c.workbench
        c.settings.update({"show_codex_quota": False})
        self.addCleanup(self.w.pool.shutdown)

    def account(self, key, endpoint="https://api.deepseek.com", **kwargs):
        return self.client.providers.store.upsert({
            "id": key, "api_key": "private-key", "base_url": endpoint,
            "models": ["vendor/model"], **kwargs,
        })

    def settle(self):
        for _ in range(200):
            cards = self.w.quotas()["accounts"]
            if not any(a.get("refreshing") for a in cards):
                return {a["id"]: a for a in cards}
            time.sleep(.005)
        self.fail("Wallet worker did not finish")

    def test_blocked_catalog_does_not_hide_other_sources(self):
        self.account("relay", "https://example.org", tool_mode="read_only")
        ready = threading.Event()
        with patch.object(self.client, "_official_catalog", side_effect=lambda: ready.wait(2) and {"models":[]}) as read:
            try:
                data = self.w.catalog()
                self.assertTrue(data["refreshing"])
                self.assertEqual(data["models"][0]["raw_id"], "vendor/model")
                self.assertFalse(data["models"][0]["can_write"])
                self.w.catalog(True)
            finally:
                ready.set()
                self.w.pool.shutdown()
            self.assertEqual(read.call_count, 1)
        with patch.object(self.client, "ensure_started", side_effect=FileNotFoundError()):
            self.assertEqual(self.client.list_models()["models"][0]["provider"], "relay")

    def test_wallet_isolation_and_credential_rotation(self):
        self.account("one")
        self.account("two")
        self.account("deepseek-proxy", "https://api.deepseek.com.example.org")
        def read(p):
            return {"available": True, "balances": [{"currency": "CNY", "total_balance": p["id"]}]}
        with patch.object(self.client.providers, "get_deepseek_balance", side_effect=read) as reader:
            cards = self.settle()
            self.assertEqual(cards["one"]["balances"][0]["total_balance"], "one")
            self.assertEqual(cards["two"]["balances"][0]["total_balance"], "two")
            self.assertEqual(cards["deepseek-proxy"]["kind"], "local")
            self.assertEqual(reader.call_count, 2)
            reader.side_effect = OSError()
            self.w.quotas(True, "one")
            self.assertTrue(self.settle()["one"]["stale"])
            self.assertEqual(reader.call_count, 3)
            self.account("one", api_key="changed")
            cards = self.settle()
            self.assertNotIn("balances", cards["one"])
            self.assertNotIn("private-key", json.dumps(cards))

    def test_openrouter_credits_zero(self):
        self.account("router", "https://openrouter.ai/api/v1")
        stream = io.BytesIO(b'{"data":{"total_credits":10,"total_usage":10}}')
        with patch("urllib.request.urlopen", return_value=stream) as get:
            self.assertEqual(self.settle()["router"]["balances"][0]["total_balance"], "0")
            self.assertEqual(get.call_args.args[0].full_url, "https://openrouter.ai/api/v1/credits")

    def test_session_and_connection_ownership(self):
        self.account("one")
        self.account("two")
        values = {"session_key": "s", "workspace_id": self.client.workspace_id(str(self.root)), "slot": "ask"}
        with patch.object(self.client, "_official_catalog", return_value={"models": []}):
            self.w.session_route(dict(values, model="one/vendor/model"))
            self.assertEqual(self.w.session_route(dict(values, model=None))["model"], "one/vendor/model")
            self.w.pool.shutdown()
        def resolve(key, slot="ask"):
            return self.client._resolve_effective_request(
                cwd=str(self.root), session_key=key, slot=slot, model=None, reasoning_effort=None, thread_id=None
            )[0]
        self.assertEqual(resolve("s"), "one/vendor/model")
        self.assertIsNone(resolve("other"))
        self.assertIsNone(resolve("s", "task"))
        self.client.providers._threads["ext-x"] = {"provider": "one", "raw_model": "vendor/model"}
        for model, thread in [("two/vendor/model", "ext-x"), ("one/vendor/model", "official"), ("gpt", "ext-x")]:
            with self.assertRaises(ValueError):
                self.client.providers.resolve_route(model, thread)

    def test_scoped_snapshot_and_cancellation(self):
        store = self.client.telemetry
        store.enabled = True
        for workspace in ("a", "b"):
            call = store.start_call(tool="codex_ask", model="m", reasoning_effort=None, sandbox="read-only",
                                    cwd="project", session_key="s", prompt="private")
            store.update_call(call, workspace_id=workspace)
        store.action(call, "read", "start", "1")
        store.action(call, "fileChange", "start", "2")
        store.action(call, "fileChange", "end", "2")
        snap = store.sidebar(None, "b", "s")
        self.assertEqual(len(snap["active_calls"]), 1)
        self.assertEqual(snap["active_calls"][0]["phase"], "read")
        self.assertTrue(store.sidebar(snap["revision"], "b", "s")["unchanged"])
        store.finish_call(call, status="cancelled")
        self.assertEqual(store.sidebar(None, "b", "s")["history"][0]["status"], "cancelled")
        stats = store.get_snapshot()["stats"]
        self.assertEqual((stats["failed_count"], stats["cancelled_count"]), (0, 1))
        self.assertEqual(command_kind("echo pytest"), "commandExecution")
        self.assertEqual(command_kind("npm test"), "testing")
