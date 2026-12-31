"""Unit tests for CodexMCP discovery, config parsing, telemetry, git delta, and MCP App framing."""

from __future__ import annotations

from concurrent.futures import ThreadPoolExecutor
import json
from contextlib import contextmanager, redirect_stdout
from datetime import datetime, timedelta
from io import StringIO
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import threading
import time
import unittest
from unittest import mock

MCP_DIR = Path(__file__).resolve().parents[1]
if str(MCP_DIR) not in sys.path:
    sys.path.insert(0, str(MCP_DIR))

import codex_client
import codex_mcp.client as codex_mcp_client
from codex_mcp.providers import ProviderManager, ProviderStore
from codex_mcp.settings import SettingsStore
import run_server


class TestSettingsStore(unittest.TestCase):
    def test_settings_store_string_and_enum_validation_and_persistence(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / "settings.json"
            store = SettingsStore(path)
            values = {
                "default_ask_model": "official-ask",
                "default_task_model": "relay/vendor/task",
                "default_ask_reasoning_effort": "high",
                "default_task_reasoning_effort": "ultra",
                "model_override_mode": "force",
            }
            store.update({key: f" {value} " for key, value in values.items()})
            reloaded = SettingsStore(path)
            for key, value in values.items():
                self.assertEqual(store.get_str(key), value)
                self.assertEqual(reloaded.get_str(key), value)
            self.assertEqual(reloaded.get_str("show_codex_quota", "fallback"), "fallback")
            self.assertEqual(reloaded.get_str("missing", "fallback"), "fallback")
            self.assertTrue(reloaded.get_bool("default_ask_model", True))

            invalid = [
                ("default_ask_reasoning_effort", "extreme"),
                ("default_task_reasoning_effort", True),
                ("model_override_mode", "auto"),
                ("model_override_mode", None),
                ("default_ask_model", 17),
                ("default_ask_model", "model\n"),
                ("default_task_model", "two\rlines"),
                ("default_task_model", "x" * 201),
                ("show_codex_quota", 0),
            ]
            for key, value in invalid:
                with self.subTest(key=key, value=value), self.assertRaises(ValueError):
                    store.update({"allow_external_run_command": False, key: value})
            self.assertTrue(store.get_bool("allow_external_run_command"))
            self.assertTrue(SettingsStore(path).get_bool("allow_external_run_command"))

            clearable = tuple(key for key in values if key != "model_override_mode")
            store.update(dict.fromkeys(clearable))
            self.assertEqual(SettingsStore(path).get_str("model_override_mode"), "force")
            for key in clearable:
                self.assertEqual(SettingsStore(path).get_str(key), "")

            path.write_text(json.dumps({"values": {
                "show_codex_quota": "false",
                "ephemeral_threads": False,
                "default_ask_model": "bad\nmodel",
                "default_task_model": " retained ",
                "default_ask_reasoning_effort": " max ",
                "default_task_reasoning_effort": "unknown",
                "model_override_mode": "unknown",
            }}), encoding="utf-8")
            loaded = SettingsStore(path)
            self.assertEqual(loaded.get_str("default_ask_model"), "")
            self.assertEqual(loaded.get_str("default_task_model"), "retained")
            self.assertEqual(loaded.get_str("default_ask_reasoning_effort"), "max")
            self.assertEqual(loaded.get_str("default_task_reasoning_effort"), "")
            self.assertEqual(loaded.get_str("model_override_mode"), "fallback")
            self.assertTrue(loaded.get_bool("show_codex_quota"))
            self.assertFalse(loaded.get_bool("ephemeral_threads"))


class TestCodexDiscoveryAndConfig(unittest.TestCase):
    def test_find_codex_exe_prefers_explicit_and_env(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            explicit = Path(tmp) / "explicit.exe"
            env_exe = Path(tmp) / "env.exe"
            explicit.write_text("", encoding="utf-8")
            env_exe.write_text("", encoding="utf-8")

            self.assertEqual(
                codex_client.find_codex_exe(str(explicit), appx_location_fn=lambda: None),
                os.path.normpath(str(explicit)),
            )
            with mock.patch.dict(os.environ, {"CODEX_BIN": str(env_exe)}):
                self.assertEqual(
                    codex_client.find_codex_exe(None, appx_location_fn=lambda: None),
                    os.path.normpath(str(env_exe)),
                )

    def test_find_codex_exe_prefers_config_windowsapps_over_glob(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            fake_root = r"C:\Program Files\WindowsApps\OpenAI.Codex_26.1120.6357.0_x64__abc"
            expected_exe = str(Path(os.path.normpath(fake_root.replace(chr(92), chr(92) * 2))) / "app" / "resources" / "codex.exe")

            cfg_file = Path(tmp) / "config.toml"
            cfg_file.write_text(
                f'notify = ["{fake_root.replace(chr(92), chr(92) * 2)}\\\\app\\\\tool.exe"]',
                encoding="utf-8",
            )

            with (
                mock.patch.dict(os.environ, {"CODEX_BIN": ""}),
                mock.patch("codex_mcp.discovery.sys.platform", "win32"),
                mock.patch("codex_mcp.discovery.shutil.which", return_value=None),
                mock.patch("codex_mcp.discovery.os.path.isfile", side_effect=lambda p: os.path.normpath(p) == expected_exe),
            ):
                resolved = codex_client.find_codex_exe(
                    None,
                    config_path=cfg_file,
                    appx_location_fn=lambda: None,
                )
            self.assertEqual(resolved, expected_exe)

    def test_find_codex_exe_uses_platform_fallbacks(self) -> None:
        cases = (
            ("darwin", "/Applications/Codex.app/Contents/Resources/codex"),
            ("darwin", "/opt/homebrew/bin/codex"),
            ("linux", str(Path.home() / ".local" / "bin" / "codex")),
            ("linux", "/usr/local/bin/codex"),
        )
        for platform, expected in cases:
            with (
                self.subTest(platform=platform, expected=expected),
                mock.patch("codex_mcp.discovery.sys.platform", platform),
                mock.patch.dict(os.environ, {"CODEX_BIN": ""}),
                mock.patch("codex_mcp.discovery.shutil.which", return_value=None),
                mock.patch("codex_mcp.discovery.os.path.isfile", side_effect=lambda path: path == expected),
            ):
                appx_location_fn = mock.Mock()
                actual = codex_client.find_codex_exe(appx_location_fn=appx_location_fn)
                self.assertEqual(actual, os.path.normpath(expected))
                appx_location_fn.assert_not_called()

    def test_read_codex_defaults_parses_toml_and_cache(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            base = Path(tmp)
            (base / "config.toml").write_text(
                'model = "gpt-6.2-sol"\nmodel_reasoning_effort = "medium"\nservice_tier = "default"\n'
                '[mcp_servers.zeta]\ncommand = "local"\n'
                '[mcp_servers.alpha.env]\nTOKEN = "example-token"\n'
                '[mcp_servers."unsafe.name"]\ncommand = "local"\n',
                encoding="utf-8",
            )
            (base / "models_cache.json").write_text(
                json.dumps(
                    {
                        "models": [
                            {
                                "slug": "gpt-6.2-sol",
                                "display_name": "GPT-6.2-Sol",
                                "default_reasoning_level": "low",
                                "supported_reasoning_levels": [{"effort": "low"}, {"effort": "high"}],
                                "visibility": "list",
                            }
                        ]
                    }
                ),
                encoding="utf-8",
            )
            defaults = codex_client.read_codex_defaults(base)
            self.assertEqual(defaults["default_model"], "gpt-6.2-sol")
            self.assertEqual(defaults["default_reasoning_effort"], "medium")
            self.assertEqual(defaults["mcp_server_names"], ["alpha", "zeta"])
            self.assertNotIn("example-token", repr(defaults))
            self.assertIn("gpt-6.2-sol", defaults["cached_models"])
            self.assertEqual(
                defaults["cached_models"]["gpt-6.2-sol"]["supported_reasoning_levels"],
                ["low", "high"],
            )

    def test_read_codex_defaults_merges_custom_model_catalog(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            base = Path(tmp)
            catalog_path = base / "catalog.json"
            (base / "models_cache.json").write_text(json.dumps({"models": [
                {"slug": "vendor-a/model-1", "display_name": "Cached name"},
                {"slug": "cache-only"},
            ]}), encoding="utf-8")
            entries = [
                {"id": "vendor-a/model-1", "displayName": "Official model", "defaultReasoningEffort": "high",
                 "supportedReasoningEfforts": ["low", {"reasoningEffort": "high"}]},
                {"model": "vendor-b/model-2", "supported_reasoning_efforts": [{"effort": "medium"}]},
            ]
            for path in (catalog_path.name, catalog_path.as_posix()):
                for catalog in ({"models": entries}, {"data": entries}, entries):
                    with self.subTest(path=path, catalog_type=type(catalog)):
                        (base / "config.toml").write_text(
                            f"model_catalog_json = {json.dumps(path)}\n", encoding="utf-8",
                        )
                        catalog_path.write_text(json.dumps(catalog), encoding="utf-8")
                        cached = codex_client.read_codex_defaults(base)["cached_models"]
                        self.assertEqual(set(cached), {"cache-only", "vendor-a/model-1", "vendor-b/model-2"})
                        self.assertEqual(cached["vendor-a/model-1"]["display_name"], "Official model")
                        self.assertEqual(cached["vendor-a/model-1"]["default_reasoning_level"], "high")
                        self.assertEqual(cached["vendor-a/model-1"]["supported_reasoning_levels"], ["low", "high"])
                        self.assertEqual(cached["vendor-b/model-2"]["supported_reasoning_levels"], ["medium"])

    def test_git_delta_reports_non_git_gracefully(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            self.assertIsNone(codex_client.get_git_status_map(tmp))
            delta = codex_client.compute_git_delta(tmp, None)
            self.assertEqual(delta, {"is_git_repo": False, "changed_files": [], "diff_stat": ""})

    def test_git_audit_does_not_inherit_mcp_stdin(self) -> None:
        not_a_repo = subprocess.CompletedProcess(["git"], 128, stdout="", stderr="")
        with mock.patch("codex_mcp.git_audit.subprocess.run", return_value=not_a_repo) as run_git:
            self.assertIsNone(codex_client.get_git_status_map("."))
        self.assertEqual(run_git.call_args.kwargs.get("stdin"), subprocess.DEVNULL)

    def test_git_delta_detects_edits_to_already_dirty_files(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)

            def git(*args: str) -> None:
                subprocess.run(["git", "-C", tmp, *args], check=True, capture_output=True)

            git("init")
            git("config", "core.autocrlf", "false")
            git("config", "commit.gpgsign", "false")
            git("config", "user.email", "test@example.com")
            git("config", "user.name", "CodexMCP Test")
            subdir = root / "workspace"
            subdir.mkdir()
            touched = subdir / "dirty file.txt"
            untouched = root / "previously-dirty.txt"
            for path in (touched, untouched):
                path.write_bytes(b"clean\n")
            git("add", ".")
            git("commit", "-m", "Initial commit")

            touched.write_bytes(b"dirty\n")
            untouched.write_bytes(b"user edits\n")
            untracked = root / "untracked.txt"
            untracked.write_bytes(b"first\n")
            before = codex_client.get_git_status_map(str(subdir))
            self.assertEqual(codex_client.compute_git_delta(str(subdir), before)["diff_stat"], "")

            old_stat = touched.stat()
            touched.write_bytes(b"codex\n")
            os.utime(touched, ns=(old_stat.st_atime_ns, old_stat.st_mtime_ns))
            untracked.write_bytes(b"second\n")
            (root / "new.txt").write_bytes(b"new\n")
            delta = codex_client.compute_git_delta(str(subdir), before)
            self.assertEqual(delta["changed_files"], [
                {"path": "new.txt", "status": "??"},
                {"path": "untracked.txt", "status": "??"},
                {"path": "workspace/dirty file.txt", "status": "M"},
            ])
            self.assertIn("workspace/dirty file.txt", delta["diff_stat"])
            self.assertNotIn("previously-dirty.txt", delta["diff_stat"])


class TestTelemetryStore(unittest.TestCase):
    def test_finish_call_bounds_files_and_projects_history(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / "telemetry.jsonl"
            store = codex_client.TelemetryStore(path)
            store.enabled = True
            files = [{"path": f"file-{i}", "status": "M"} for i in range(90)]
            record = store.finish_call("call", status="completed", changed_files=files, diff_stat="a" * 2000)
            self.assertEqual(record["changed_files"], files[:50])
            self.assertEqual(record["changed_files_total"], 90)
            self.assertEqual(json.loads(path.read_text(encoding="utf-8")), record)
            for snapshot in (store.get_snapshot(), store.sidebar()):
                projected = snapshot["history"][0]
                self.assertEqual(projected["changed_files"], files[:30])
                self.assertEqual(projected["changed_files_total"], 90)
                self.assertEqual(len(projected["diff_stat"]), 600)

    def test_legacy_history_compacts_atomically(self) -> None:
        for trigger in ("bytes", "files"):
            with self.subTest(trigger=trigger), tempfile.TemporaryDirectory() as tmp:
                path = Path(tmp) / "telemetry.jsonl"
                store = codex_client.TelemetryStore(path)
                store.enabled = True
                files = [{"path": f"file-{i}", "status": "M"} for i in range(75 if trigger == "files" else 5)]
                legacy = {
                    "call_id": "legacy", "changed_files": files, "changed_files_total": 100,
                    "summary_preview": "\u5b57" * (12000 if trigger == "bytes" else 1000),
                    "prompt_preview": "p" * 700, "diff_stat": "d" * 2000, "error": "e" * 1500,
                    "steps": [{"seq": i, "label": "l" * 300, "detail": "d" * 500} for i in range(10)],
                }
                path.write_text(json.dumps({"call_id": "older"}) + "\n"
                                + json.dumps(legacy, ensure_ascii=False) + "\n", encoding="utf-8")
                with mock.patch("codex_mcp.telemetry.os.replace", wraps=os.replace) as replace:
                    snapshot = store.get_snapshot()
                replace.assert_called_once()
                source, target = replace.call_args.args
                self.assertEqual((source.parent, source.suffix, target), (path.parent, ".tmp", path))
                self.assertFalse(source.exists())
                rows = [json.loads(line) for line in path.read_text(encoding="utf-8").splitlines()]
                self.assertEqual([row["call_id"] for row in rows], ["older", "legacy"])
                record = rows[1]
                self.assertEqual(record["changed_files"], files[:50])
                self.assertEqual(record["changed_files_total"], 100)
                for field, limit in (("summary_preview", 600), ("prompt_preview", 500),
                                     ("diff_stat", 1500), ("error", 1000)):
                    self.assertEqual(len(record[field]), limit)
                self.assertEqual([step["seq"] for step in record["steps"]], list(range(2, 10)))
                self.assertEqual(len(record["steps"][0]["label"]), 240)
                self.assertEqual(len(record["steps"][0]["detail"]), 400)
                self.assertEqual(store._cached_sig, (path.stat().st_mtime_ns, path.stat().st_size))
                self.assertEqual(store.get_snapshot(revision=snapshot["revision"]),
                                 {"unchanged": True, "revision": snapshot["revision"]})

    def test_snapshot_revision_tracks_active_state_and_finished_calls(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            store = codex_client.TelemetryStore(Path(tmp) / "telemetry.jsonl")
            store.enabled = True
            initial = store.get_snapshot()
            call_id = store.start_call(tool="codex_ask", model=None, reasoning_effort=None,
                                       sandbox="read-only", cwd=tmp, prompt="test")
            active = store.get_snapshot(revision=initial["revision"])
            self.assertNotEqual(initial["revision"], active["revision"])
            self.assertEqual(active["active_calls"][0]["call_id"], call_id)
            with (
                mock.patch.object(store, "_read_records_locked", side_effect=AssertionError("read on unchanged")),
                mock.patch("codex_mcp.telemetry.time.monotonic", return_value=time.monotonic() + 10),
            ):
                self.assertEqual(store.get_snapshot(revision=active["revision"]),
                                 {"unchanged": True, "revision": active["revision"]})
            store.record_step(call_id, "info", "progress")
            changed = store.get_snapshot(revision=active["revision"])
            self.assertNotEqual(changed["revision"], active["revision"])
            store.finish_call(call_id, status="completed")
            finished = store.get_snapshot(revision=changed["revision"])
            self.assertNotEqual(finished["revision"], changed["revision"])
            self.assertEqual(finished["active_calls"], [])
            self.assertEqual(finished["stats"]["total_calls"], 1)

    def test_daily_trend_and_p95_use_all_history(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / "telemetry.jsonl"
            store = codex_client.TelemetryStore(path=path)
            today = datetime.now().astimezone().date()
            days = [(today - timedelta(days=i)).isoformat() for i in range(6, -1, -1)]
            self.assertEqual(store.get_snapshot()["stats"]["p95_duration_ms"], 0)
            records = [
                {"date": days[-1], "duration_ms": i, "status": "completed", "token_usage": {"total_tokens": 2}}
                for i in range(1, 19)
            ]
            records.extend([
                {"date": days[-1], "duration_ms": 19, "status": "failed"},
                {"date": (today - timedelta(days=7)).isoformat(), "duration_ms": 200, "status": "completed"},
            ])
            path.write_text("\n".join(map(json.dumps, records)), encoding="utf-8")

            snapshot = store.get_snapshot(limit=1)
            stats = snapshot["stats"]
            self.assertEqual(len(snapshot["history"]), 1)
            self.assertEqual(stats["p95_duration_ms"], 19)
            self.assertEqual([day["date"] for day in stats["daily_7d"]], days)
            self.assertEqual(stats["daily_7d"][0], {
                "date": days[0], "label": days[0][5:], "calls": 0, "tokens": 0, "failed": 0,
            })
            self.assertEqual(stats["daily_7d"][-1], {
                "date": days[-1], "label": days[-1][5:], "calls": 19, "tokens": 36, "failed": 1,
            })

    def test_record_active_complete_aggregate_and_clear(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            store = codex_client.TelemetryStore(path=Path(tmp) / "telemetry.jsonl")
            cid = store.start_call(
                tool="codex_ask",
                model="gpt-6.1-sol",
                reasoning_effort="low",
                sandbox="read-only",
                cwd=tmp,
                prompt="Explain X",
            )
            snap_live = store.get_snapshot(limit=10)
            self.assertEqual(len(snap_live["active_calls"]), 1)
            self.assertEqual(snap_live["active_calls"][0]["model"], "gpt-6.1-sol")

            store.finish_call(
                cid,
                status="completed",
                model="gpt-6.1-sol",
                reasoning_effort="low",
                sandbox="readOnly",
                cwd=tmp,
                thread_id="th-1",
                duration_ms=1200,
                token_usage={
                    "input_tokens": 1000,
                    "cached_input_tokens": 400,
                    "output_tokens": 150,
                    "reasoning_output_tokens": 20,
                    "total_tokens": 1150,
                },
                summary_preview="Done",
            )

            snap = store.get_snapshot(limit=10)
            self.assertEqual(len(snap["active_calls"]), 0)
            self.assertEqual(snap["stats"]["total_calls"], 1)
            self.assertEqual(snap["stats"]["success_count"], 1)
            self.assertEqual(snap["stats"]["total_tokens"], 1150)
            self.assertEqual(snap["stats"]["cache_hit_rate"], 40.0)
            self.assertEqual(snap["stats"]["by_model"][0]["model"], "gpt-6.1-sol")
            self.assertEqual(snap["history"][0]["thread_id"], "th-1")

            store.clear()
            snap_cleared = store.get_snapshot(limit=10)
            self.assertEqual(snap_cleared["stats"]["total_calls"], 0)
            self.assertEqual(snap_cleared["history"], [])


class TestAppServerClient(unittest.TestCase):
    def test_dashboard_poll_forwards_revision_and_skips_quota_when_unchanged(self) -> None:
        initial = run_server._call_tool(self.client, "codex_get_telemetry", {"limit": 10})
        with mock.patch.object(self.client, "get_cached_rate_limits") as quota:
            unchanged = run_server._call_tool(
                self.client, "codex_get_telemetry", {"limit": 10, "revision": initial["revision"]},
            )
        self.assertEqual(unchanged, {"unchanged": True, "revision": initial["revision"]})
        quota.assert_not_called()

    def setUp(self) -> None:
        self.tmp = self.enterContext(tempfile.TemporaryDirectory())
        self.client = codex_client.CodexAppServerClient(sys.executable)
        self.client.telemetry = codex_client.TelemetryStore(Path(self.tmp) / "telemetry.jsonl")
        self.client.settings = SettingsStore(Path(self.tmp) / "settings.json")
        self.client.providers = ProviderManager(
            store=ProviderStore(Path(self.tmp) / "providers.json"),
            sessions_path=Path(self.tmp) / "ext-sessions.json",
            telemetry=self.client.telemetry,
        )
        self.client._jobs_path = Path(self.tmp) / "jobs.json"
        self.client._jobs.clear()
        self.client._finished_jobs.clear()
        self.client._job_events.clear()
        threads = []

        def track_thread(*args, **kwargs):
            thread = threading.Thread(*args, **kwargs)
            threads.append(thread)
            return thread

        def join_threads():
            for thread in threads:
                if thread.ident is not None:
                    thread.join(timeout=3)
                    self.assertFalse(thread.is_alive())

        client_threading = mock.Mock(wraps=threading)
        client_threading.Thread.side_effect = track_thread
        self.enterContext(mock.patch.object(codex_mcp_client, "threading", client_threading))
        self.addCleanup(join_threads)
        self.addCleanup(self.client.shutdown)

    def test_official_slash_models_route_and_remain_valid_defaults(self) -> None:
        ask_model, task_model = "vendor-a/model-1", "vendor-b/model-2"
        self.client.manage_providers("save", provider={
            "id": "relay", "base_url": "https://relay.example", "api_key": "test-key", "models": ["relay-model"],
        })
        self.client.providers._threads["ext-existing"] = {"provider": "relay", "raw_model": "relay-model"}
        self.client.manage_settings("update", values={
            "default_ask_model": ask_model, "default_ask_reasoning_effort": "high",
            "default_task_model": task_model, "default_task_reasoning_effort": "medium",
        })
        live = {"data": [{"id": ask_model}, {"id": task_model}]}

        def launch(**kwargs):
            return ({
                "job_id": "test", "model": kwargs["model"],
                "reasoning_effort": kwargs["reasoning_effort"], "thread_id": kwargs["thread_id"],
            }, None, None)

        with (
            mock.patch.object(codex_mcp_client, "read_codex_defaults", return_value={}),
            mock.patch.object(self.client, "ensure_started"),
            mock.patch.object(self.client, "_request", return_value=live) as request_catalog,
            mock.patch.object(self.client, "_launch_job", side_effect=launch) as launched,
            mock.patch.object(self.client, "_wait_for_job"),
        ):
            def call(tool, **kwargs):
                return run_server._call_tool(self.client, tool, {"prompt": "Test", "cwd": self.tmp, **kwargs})

            def check_route(tool, model, effort, expected_effort, **kwargs):
                call(tool, model=model, reasoning_effort=effort, **kwargs)
                params = launched.call_args.kwargs
                self.assertEqual(params["model"], model)
                self.assertEqual(params["reasoning_effort"], expected_effort)
                self.assertIsNone(params["external_route"])

            for mode in ("fallback", "force"):
                self.client.manage_settings("update", values={"model_override_mode": mode})
                for tool, model, default_effort in (
                    ("codex_ask", ask_model, "high"),
                    ("codex_run_task", task_model, "medium"),
                    ("codex_start_task", task_model, "medium"),
                ):
                    with self.subTest(mode=mode, tool=tool):
                        check_route(tool, model, "low", "low" if mode == "fallback" else default_effort)
            request_catalog.assert_called_once_with("model/list", {}, timeout_sec=15.0)

            catalog = self.client.list_models()
            models = {model["id"]: model for model in catalog["models"]}
            for slot, model, effort in (("ask", ask_model, "high"), ("task", task_model, "medium")):
                self.assertFalse(catalog[f"{slot}_model_stale"])
                self.assertEqual(catalog[f"configured_{slot}_model"], model)
                self.assertEqual(catalog[f"configured_{slot}_reasoning_effort"], effort)
                self.assertTrue(models[model][f"is_{slot}_default"])
            self.assertFalse(models[ask_model]["is_task_default"])
            self.assertFalse(models[task_model]["is_ask_default"])

            check_route("codex_ask", ask_model, "low", "low", thread_id="official-existing")
            with self.assertRaisesRegex(ValueError, "Model and thread belong to different connections"):
                call("codex_ask", model=ask_model, thread_id="ext-existing")
            self.client.manage_settings("update", values={"default_ask_model": "missing/model"})
            for thread_id in (None, "official-existing"):
                with self.subTest(thread_id=thread_id):
                    with self.assertRaisesRegex(ValueError, "^Unknown model connection$"):
                        call("codex_ask", model="missing/model", thread_id=thread_id)
            self.assertTrue(self.client.list_models()["ask_model_stale"])

    def test_deleting_missing_provider_preserves_official_slash_model_routes(self) -> None:
        model = "vendor-a/model-1"
        self.client.manage_settings("update", values={
            "default_ask_model": model, "default_ask_reasoning_effort": "high",
        })
        routes = {(self.tmp, "session", "ask"): model}
        self.client.workbench.routes = routes.copy()
        result = self.client.manage_providers("delete", provider_id="vendor-a")
        self.assertIs(result["deleted"], False)
        self.assertEqual(self.client.settings.get_str("default_ask_model"), model)
        self.assertEqual(self.client.settings.get_str("default_ask_reasoning_effort"), "high")
        self.assertEqual(self.client.workbench.routes, routes)

    def test_dual_slot_model_routing_fallback_force_and_stale_recovery(self) -> None:
        self.client.settings = SettingsStore(Path(self.tmp) / "settings.json")
        self.client.providers = ProviderManager(store=ProviderStore(Path(self.tmp) / "providers.json"))
        self.client.manage_providers("save", provider={
            "id": "relay", "base_url": "https://relay.example", "api_key": "test-key",
            "models": ["vendor/model"],
        })
        self.client.manage_settings("update", values={
            "default_ask_model": "ask-model", "default_ask_reasoning_effort": "high",
            "default_task_model": "relay/vendor/model", "default_task_reasoning_effort": "xhigh",
        })
        self.client.providers._threads["ext-existing"] = {"provider": "relay", "raw_model": "vendor/model"}
        defaults = {
            "default_model": "cli-model", "default_reasoning_effort": "medium",
            "cached_models": {"caller-model": {"supported_reasoning_levels": ["low", "medium"]}},
        }
        live_models = {"data": [
            {"id": "ask-model"},
            {"id": "caller-model", "supportedReasoningEfforts": [
                {"effort": "medium"}, {"reasoningEffort": "max"}, "ultra", None,
            ]},
            {"id": "cli-model", "isDefault": True, "supported_reasoning_efforts": ["high"]},
        ]}

        def launch(**kwargs):
            return ({
                "job_id": "job-test", "model": kwargs["model"],
                "reasoning_effort": kwargs["reasoning_effort"], "thread_id": kwargs["thread_id"],
            }, None, None)

        with (
            mock.patch.object(codex_mcp_client, "read_codex_defaults", return_value=defaults),
            mock.patch.object(self.client, "ensure_started"),
            mock.patch.object(self.client, "_request", return_value=live_models),
            mock.patch.object(self.client, "_launch_job", side_effect=launch) as launched,
            mock.patch.object(self.client, "_wait_for_job"),
        ):
            def check_route(method, expected_model, expected_effort, expected_provider=None, **kwargs):
                method(prompt="Test", cwd=self.tmp, **kwargs)
                request = launched.call_args.kwargs
                self.assertEqual(request["model"], expected_model)
                self.assertEqual(request["reasoning_effort"], expected_effort)
                self.assertEqual(request["thread_id"], kwargs.get("thread_id"))
                route = request["external_route"]
                if expected_provider is None:
                    self.assertIsNone(route)
                else:
                    self.assertEqual((route[0]["id"], route[1]), (expected_provider, "vendor/model"))

            check_route(self.client.ask, "ask-model", "high")
            check_route(self.client.run_task, "relay/vendor/model", None, "relay", reasoning_effort="max")
            check_route(self.client.start_task, "relay/vendor/model", None, "relay")
            check_route(self.client.ask, "caller-model", "low", model=" caller-model ", reasoning_effort=" low ")
            check_route(self.client.run_task, "caller-model", None, model="caller-model")
            check_route(self.client.ask, None, None, "relay", thread_id="ext-existing")

            catalog = self.client.list_models()
            models = {model["id"]: model for model in catalog["models"]}
            self.assertEqual(catalog["configured_ask_model"], "ask-model")
            self.assertEqual(catalog["configured_ask_reasoning_effort"], "high")
            self.assertEqual(catalog["configured_task_model"], "relay/vendor/model")
            self.assertIsNone(catalog["configured_task_reasoning_effort"])
            self.assertEqual(catalog["ui_default_task_reasoning_effort"], "xhigh")
            self.assertEqual(catalog["configured_default_model"], "relay/vendor/model")
            self.assertEqual(catalog["configured_default_reasoning_effort"], "high")
            self.assertEqual(catalog["codex_config_default_model"], "cli-model")
            self.assertEqual(catalog["codex_config_default_reasoning_effort"], "medium")
            self.assertEqual(catalog["model_override_mode"], "fallback")
            self.assertTrue(models["ask-model"]["is_ask_default"])
            self.assertFalse(models["ask-model"]["is_task_default"])
            self.assertTrue(models["relay/vendor/model"]["is_task_default"])
            self.assertTrue(models["relay/vendor/model"]["is_configured_default"])
            self.assertFalse(models["cli-model"]["is_configured_default"])
            self.assertEqual(models["ask-model"]["supported_reasoning_efforts"], ["low", "medium", "high", "xhigh"])
            self.assertEqual(models["caller-model"]["supported_reasoning_efforts"], ["low", "medium", "max", "ultra"])
            self.assertEqual(models["cli-model"]["supported_reasoning_efforts"], ["high"])
            telemetry = self.client.get_telemetry()["defaults"]
            self.assertEqual(telemetry["default_model"], "relay/vendor/model")
            self.assertEqual(telemetry["default_ask_model"], "ask-model")
            self.assertEqual(telemetry["default_task_model"], "relay/vendor/model")

            self.client.manage_settings("update", values={"model_override_mode": "force"})
            check_route(self.client.ask, "ask-model", "high", model="caller-model", reasoning_effort="low")
            check_route(self.client.start_task, "relay/vendor/model", None, "relay", model="caller-model")
            check_route(self.client.run_task, "caller-model", "low", model="caller-model",
                        reasoning_effort="low", thread_id="official-existing")
            check_route(self.client.ask, None, None, "relay", thread_id="ext-existing")
            self.client.manage_settings("update", values={"default_ask_reasoning_effort": ""})
            check_route(self.client.ask, "ask-model", None, model="caller-model", reasoning_effort="max")
            check_route(self.client.ask, "ask-model", "max", model="ask-model", reasoning_effort="max")
            self.client.manage_settings("update", values={
                "default_ask_model": "relay/vendor/model", "default_ask_reasoning_effort": "high",
                "default_task_model": "caller-model",
            })
            check_route(self.client.ask, "relay/vendor/model", None, "relay")
            check_route(self.client.start_task, "caller-model", "xhigh")

            self.client.manage_providers("toggle", provider_id="relay", enabled=False)
            check_route(self.client.ask, None, None)
            check_route(self.client.ask, "caller-model", "low", model="caller-model", reasoning_effort="low")
            stale = self.client.list_models()
            self.assertTrue(stale["ask_model_stale"])
            self.assertEqual(stale["ui_default_ask_model"], "relay/vendor/model")
            self.assertEqual(stale["configured_ask_model"], "cli-model")
            self.assertEqual(stale["configured_ask_reasoning_effort"], "medium")
            self.assertTrue(next(m for m in stale["models"] if m["id"] == "cli-model")["is_ask_default"])
            self.client.manage_providers("toggle", provider_id="relay", enabled=True)
            check_route(self.client.ask, "relay/vendor/model", None, "relay")

            self.client.manage_settings("update", values={"default_task_model": "relay/vendor/model"})
            self.client.manage_providers("delete", provider_id=" RELAY ")
            self.assertEqual(self.client.manage_providers("list")["providers"], [])
            check_route(self.client.ask, None, None)
            check_route(self.client.start_task, None, None)
            cleaned = self.client.list_models()
            for slot in ("ask", "task"):
                self.assertEqual(cleaned[f"ui_default_{slot}_model"], "")
                self.assertEqual(cleaned[f"ui_default_{slot}_reasoning_effort"], "")
                self.assertEqual(cleaned[f"configured_{slot}_model"], "cli-model")
                self.assertFalse(cleaned[f"{slot}_model_stale"])

            self.client.manage_settings("update", values={
                "default_task_model": "missing/model", "default_task_reasoning_effort": "high",
            })
            check_route(self.client.run_task, None, None)
            self.assertTrue(self.client.list_models()["task_model_stale"])
            self.client.manage_settings("update", values={
                "default_task_model": "", "default_task_reasoning_effort": "high",
            })
            check_route(self.client.start_task, "caller-model", "high", model="caller-model", reasoning_effort="low")

    def test_turn_notifications_update_live_steps_and_keep_final_message(self) -> None:
        snapshots = []
        def request(method, params, *, timeout_sec):
            if method == "thread/start":
                return {"thread": {"id": "th-1"}}
            self.assertEqual(method, "turn/start")
            events = self.client._thread_queues["th-1"]
            for kind in ("commandExecution", "fileChange", "reasoning", "mcpToolCall", "plan", "agentMessage"):
                item = {"type": kind, "phase": "final_answer", "text": "Final answer"}
                if kind == "commandExecution":
                    item.update(command="python --version")
                for state in ("started", "completed"):
                    if kind == "commandExecution":
                        item = {**item, "status": state}
                    events.put({"method": f"item/{state}", "params": {"turnId": "turn-1", "item": item}})
            events.put({"method": "turn/completed", "params": {"turn": {"id": "turn-1", "status": "completed"}}})
            return {"turn": {"id": "turn-1"}}

        telemetry = self.client.telemetry
        record_step = telemetry.record_step

        def on_step(call_id, **kwargs):
            step = record_step(call_id, **kwargs)
            snapshots.append(telemetry.get_snapshot()["active_calls"][0])
            return step

        with (
            mock.patch.object(self.client, "ensure_started"),
            mock.patch.object(self.client, "_request", side_effect=request),
            mock.patch.object(telemetry, "record_step", side_effect=on_step),
        ):
            result = self.client.ask(prompt="Test", cwd=self.tmp)

        self.assertEqual(result["text"], "Final answer")
        self.assertEqual(snapshots[0]["progress_note"], "$ python --version")
        self.assertEqual(snapshots[1]["steps"][-1]["detail"], "completed\n$ python --version")
        self.assertEqual(len(snapshots[0]["steps"]), 1)
        self.assertEqual(len(snapshots[-1]["steps"]), 12)
        self.assertEqual(snapshots[-1]["steps"][-1]["label"], "Final answer")
        self.assertEqual(snapshots[-1]["steps"][-1]["kind"], "agentMessage")
        self.assertIn("ts", snapshots[-1]["steps"][-1])

    def test_record_step_preserves_single_line_label_and_full_detail(self) -> None:
        store = self.client.telemetry
        call_id = store.start_call(tool="codex_ask", model=None, reasoning_effort=None,
                                   sandbox="read-only", cwd=self.tmp, prompt="Test")
        raw_label = "  First line\n  " + "text " * 60
        store.record_step(call_id, label=raw_label)
        store.record_step(call_id, label="Short\n label", detail="Full\n detail", state="running", ts=0)
        store.record_step(call_id, label="Plain label")
        first, second, third = store.get_snapshot()["active_calls"][0]["steps"]
        self.assertLessEqual(len(first["label"]), 160)
        self.assertTrue(first["label"].startswith("First line text"))
        self.assertTrue(first["label"].endswith("..."))
        self.assertNotIn("\n", first["label"])
        self.assertEqual(first["detail"], raw_label.strip())
        self.assertEqual(second["label"], "Short label")
        self.assertEqual(second["detail"], "Full\n detail")
        self.assertEqual(second["state"], "running")
        self.assertNotIn("detail", third)

    def test_step_history_is_bounded(self) -> None:
        store = self.client.telemetry
        call_id = store.start_call(tool="codex_ask", model=None, reasoning_effort=None,
                                   sandbox="read-only", cwd=self.tmp, prompt="Test")
        for i in range(14):
            store.record_step(call_id, "reasoning", str(i))
        active = store.get_snapshot()["active_calls"][0]
        self.assertEqual([step["label"] for step in active["steps"]], list(map(str, range(2, 14))))
        self.assertEqual(active["progress_note"], "13")

    def test_sync_jobs_preserve_results_errors_and_execution_modes(self) -> None:
        result = {"status": "completed", "text": "answer"}
        error = RuntimeError("original turn error")
        audit_calls = []

        def baseline(cwd):
            self.assertTrue(self.client._thread_locks["thread"].locked())
            audit_calls.append(cwd)
            return {"before": "state"}

        def delta(cwd, before):
            self.assertTrue(self.client._thread_locks["thread"].locked())
            self.assertEqual(before, {"before": "state"})
            audit_calls.append(cwd)
            return {"diff_stat": "1 file changed"}

        with (
            mock.patch.dict(os.environ, {"CODEX_DEFAULT_TIMEOUT_SEC": ""}),
            mock.patch.object(self.client, "_get_ask_cwd", return_value=self.tmp) as ask_cwd,
            mock.patch.object(self.client, "_execute_turn", return_value=result) as execute,
            mock.patch.object(codex_mcp_client, "get_git_status_map", side_effect=baseline),
            mock.patch.object(codex_mcp_client, "compute_git_delta", side_effect=delta),
        ):
            self.assertIs(self.client.ask(prompt="read", sync_wait_sec=2), result)
            ask_cwd.assert_called_once_with()
            self.assertEqual(execute.call_args.kwargs["cwd"], self.tmp)
            self.assertEqual(execute.call_args.kwargs["sandbox"], "read-only")
            self.assertEqual(execute.call_args.kwargs["timeout_sec"], 600.0)
            self.assertEqual(audit_calls, [])

            self.assertIs(self.client.run_task(prompt="write", cwd=self.tmp, thread_id="thread", sync_wait_sec=2), result)
            self.assertEqual(result["diff_stat"], "1 file changed")
            self.assertEqual(execute.call_args.kwargs["sandbox"], "workspace-write")
            self.assertEqual(execute.call_args.kwargs["timeout_sec"], 900.0)
            self.assertEqual(audit_calls, [self.tmp, self.tmp])

            execute.side_effect = error
            for call, kwargs in (
                (self.client.ask, {}),
                (self.client.run_task, {"cwd": self.tmp, "thread_id": "thread"}),
            ):
                with self.subTest(tool=call.__name__), self.assertRaises(RuntimeError) as raised:
                    call(prompt="fail", sync_wait_sec=2, **kwargs)
                self.assertIs(raised.exception, error)
                response = run_server.handle_message(self.client, {
                    "method": "tools/call",
                    "params": {"name": f"codex_{call.__name__}", "arguments": {"prompt": "fail", "sync_wait_sec": 2, **kwargs}},
                })
                self.assertTrue(response["isError"])
                self.assertEqual(response["content"][0]["text"], str(error))

    def test_sync_handoff_then_status_wait_returns_result_and_one_telemetry_record(self) -> None:
        for tool in ("ask", "run_task"):
            with self.subTest(tool=tool):
                result = {"status": "completed", "text": tool}
                release = threading.Event()
                waiting = threading.Event()
                telemetry_written = threading.Event()
                sync_progress = mock.Mock()
                status_progress = mock.Mock()
                finish = self.client.telemetry.finish_call

                def finish_call(**payload):
                    finish(**payload)
                    telemetry_written.set()

                def execute(**kwargs):
                    self.assertTrue(release.wait(3))
                    kwargs["progress_cb"]("thread", "turn", "model", "low", "inProgress", "finalizing")
                    return result

                with (
                    mock.patch.object(self.client, "_execute_turn", side_effect=execute),
                    mock.patch.object(codex_mcp_client, "get_git_status_map"),
                    mock.patch.object(codex_mcp_client, "compute_git_delta", return_value={}),
                    mock.patch.object(self.client, "_try_interrupt") as interrupt,
                    mock.patch.object(self.client.telemetry, "finish_call", side_effect=finish_call),
                    ThreadPoolExecutor(max_workers=1) as pool,
                ):
                    handoff = getattr(self.client, tool)(
                        prompt=tool, cwd=self.tmp, sync_wait_sec=0.05, progress_hook=sync_progress,
                    )
                    self.assertEqual(handoff["status"], "running")
                    self.assertIs(handoff["handoff"], True)
                    job_id = handoff["job_id"]
                    self.assertEqual(handoff["tool"], f"codex_{tool}")
                    self.assertIn(job_id, handoff["next_action"])
                    event = self.client._job_events[job_id]
                    wait = event.wait

                    def observe_wait(timeout):
                        waiting.set()
                        return wait(timeout)

                    with mock.patch.object(event, "wait", side_effect=observe_wait):
                        future = pool.submit(self.client.task_status, job_id, wait_sec=2.0, progress_hook=status_progress)
                        try:
                            self.assertTrue(waiting.wait(1))
                            self.assertFalse(future.done())
                        finally:
                            release.set()
                        snapshot = future.result(timeout=1)
                    interrupt.assert_not_called()
                    self.assertTrue(telemetry_written.wait(1))
                self.assertEqual(snapshot["status"], "completed")
                self.assertIs(snapshot["result"], result)
                self.assertEqual(snapshot["turn_id"], "turn")
                sync_progress.assert_not_called()
                status_progress.assert_called_once_with("finalizing")
                self.assertNotIn(job_id, self.client._job_progress_sinks)
                records = self.client.telemetry.get_snapshot()["history"]
                self.assertEqual(
                    [(record["tool"], record["status"]) for record in records if record["job_id"] == job_id],
                    [(f"codex_{tool}", "completed")],
                )

    def test_sync_wait_reads_terminal_state_even_if_event_wait_reports_timeout(self) -> None:
        release = threading.Event()
        result = {"status": "completed", "text": "deadline result"}
        launch = self.client._launch_job

        def launch_at_deadline(**kwargs):
            job, event, sink = launch(**kwargs)
            wait = event.wait

            def timeout_at_completion(timeout):
                self.assertGreaterEqual(timeout, 0)
                self.assertLessEqual(timeout, 0.05)
                release.set()
                self.assertTrue(wait(1))
                return False

            event.wait = timeout_at_completion
            return job, event, sink

        def execute(**kwargs):
            self.assertTrue(release.wait(2))
            return result

        with (
            mock.patch.object(self.client, "_execute_turn", side_effect=execute),
            mock.patch.object(self.client, "_launch_job", side_effect=launch_at_deadline),
        ):
            self.assertIs(self.client.ask(prompt="race", cwd=self.tmp, sync_wait_sec=0.05), result)

    def test_status_wait_wakes_on_failure(self) -> None:
        release = threading.Event()
        waiting = threading.Event()

        def execute(**kwargs):
            self.assertTrue(release.wait(3))
            raise RuntimeError("turn failed")

        with mock.patch.object(self.client, "_execute_turn", side_effect=execute), ThreadPoolExecutor(1) as pool:
            job_id = self.client.ask(prompt="fail", cwd=self.tmp, sync_wait_sec=0)["job_id"]
            event = self.client._job_events[job_id]
            wait = event.wait

            def observe_wait(timeout):
                waiting.set()
                return wait(timeout)

            with mock.patch.object(event, "wait", side_effect=observe_wait):
                future = pool.submit(self.client.task_status, job_id, wait_sec=2.0)
                try:
                    self.assertTrue(waiting.wait(1))
                    self.assertFalse(future.done())
                finally:
                    release.set()
                status = future.result(timeout=1)
        self.assertEqual(status["status"], "failed")
        self.assertEqual(status["error"], "turn failed")
        self.assertIsNone(status["result"])

    def test_cancel_queued_job_skips_turn_and_completed_job_skips_interrupt(self) -> None:
        waiting = threading.Event()
        worker_exited = threading.Event()
        real_lock = self.client._thread_turn_lock

        @contextmanager
        def observe_lock(thread_id):
            waiting.set()
            try:
                with real_lock(thread_id):
                    yield
            finally:
                worker_exited.set()

        with (
            mock.patch.object(self.client, "_thread_turn_lock", side_effect=observe_lock),
            mock.patch.object(self.client, "_execute_turn", return_value={"thread_id": "thread", "turn_id": "turn"}) as execute,
            mock.patch.object(self.client, "_try_interrupt") as interrupt,
        ):
            with real_lock("thread"):
                queued = self.client.ask(prompt="queued", cwd=self.tmp, thread_id="thread", sync_wait_sec=0)
                self.assertTrue(waiting.wait(1))
                job_id = queued["job_id"]
                self.assertEqual(self.client.cancel_task(job_id)["status"], "cancelling")
                self.assertFalse(self.client._job_events[job_id].is_set())
                self.assertEqual(self.client.task_status(job_id)["status"], "cancelling")
            self.assertTrue(worker_exited.wait(1))
            self.assertEqual(self.client.task_status(job_id, wait_sec=2)["status"], "cancelled")
            execute.assert_not_called()

            self.client.ask(prompt="finish", cwd=self.tmp, sync_wait_sec=2)
            completed_id = next(reversed(self.client._jobs))
            self.assertEqual(self.client.cancel_task(completed_id)["status"], "completed")
            interrupt.assert_not_called()

    def test_cancel_before_turn_id_interrupts_when_turn_id_is_published(self) -> None:
        release = threading.Event()
        reached_turn_start = threading.Event()
        interrupted = threading.Event()

        def execute(**kwargs):
            progress = kwargs["progress_cb"]
            progress("thread", None, None, None, "inProgress", "thread ready")
            reached_turn_start.set()
            self.assertTrue(release.wait(2))
            progress("thread", "turn", None, None, "inProgress", "running")
            progress("thread", "turn", None, None, "inProgress", "second event")
            return {"thread_id": "thread", "turn_id": "turn"}

        with (
            mock.patch.object(self.client, "_execute_turn", side_effect=execute),
            mock.patch.object(self.client, "_try_interrupt", side_effect=lambda *_: interrupted.set()) as interrupt,
        ):
            job_id = self.client.ask(prompt="cancel", cwd=self.tmp, sync_wait_sec=0)["job_id"]
            try:
                self.assertTrue(reached_turn_start.wait(1))
                self.assertEqual(self.client.cancel_task(job_id)["status"], "cancelling")
                interrupt.assert_not_called()
            finally:
                release.set()
            self.assertTrue(interrupted.wait(1))
            self.assertEqual(self.client.task_status(job_id, wait_sec=2)["status"], "completed")
            interrupt.assert_called_once_with("thread", "turn")

    def test_start_task_allows_omitted_cwd_for_read_only(self) -> None:
        telemetry_written = threading.Event()
        finish = self.client.telemetry.finish_call

        def finish_call(**payload):
            finish(**payload)
            telemetry_written.set()

        with (
            mock.patch.dict(os.environ, {"CODEX_DEFAULT_TIMEOUT_SEC": ""}),
            mock.patch.object(self.client, "_get_ask_cwd", return_value=self.tmp) as get_cwd,
            mock.patch.object(self.client, "_execute_turn", return_value={"text": "done"}) as execute,
            mock.patch.object(codex_mcp_client, "get_git_status_map"),
            mock.patch.object(codex_mcp_client, "compute_git_delta", return_value={}),
            mock.patch.object(self.client.telemetry, "finish_call", side_effect=finish_call),
        ):
            response = run_server.handle_message(self.client, {
                "method": "tools/call", "params": {"name": "codex_start_task", "arguments": {
                    "prompt": "read", "sandbox": "read-only",
                }},
            })
            started = response["structuredContent"]
            self.assertEqual(started["cwd"], self.tmp)
            self.assertEqual(self.client.task_status(started["job_id"], wait_sec=2)["status"], "completed")
            get_cwd.assert_called_once_with()
            self.assertEqual(execute.call_args.kwargs["timeout_sec"], 1800.0)
            self.assertTrue(telemetry_written.wait(1))
            self.assertEqual(self.client.telemetry.get_snapshot()["history"][0]["tool"], "codex_start_task")
            with self.assertRaisesRegex(ValueError, "cwd is required when sandbox is 'workspace-write'"):
                self.client.start_task(prompt="write", sandbox="workspace-write")

    def test_wait_budgets_validate_values_and_read_environment(self) -> None:
        resolve = codex_mcp_client._resolve_sync_wait
        with mock.patch.dict(os.environ, {"CODEX_MCP_SYNC_WAIT_SEC": ""}):
            self.assertEqual(resolve(None), 120.0)
        with mock.patch.dict(os.environ, {"CODEX_MCP_SYNC_WAIT_SEC": "42.5"}):
            self.assertEqual(resolve(None), 42.5)
            self.assertEqual(resolve(0), 0.0)
            self.assertEqual(resolve(150), 150.0)
        for value in (True, -1, 151, float("nan"), float("inf"), "2"):
            with self.subTest(value=value):
                with self.assertRaises(ValueError):
                    resolve(value)
                with self.assertRaisesRegex(ValueError, "wait_sec"):
                    self.client.task_status("unused", wait_sec=value)

    def test_followup_turn_uses_requested_sandbox_on_shared_thread(self) -> None:
        self.client._threads["shared"] = {"sandbox": "workspaceWrite", "cwd": self.tmp}

        def start_turn(method, params, *, timeout_sec):
            self.assertEqual(method, "turn/start")
            events = self.client._thread_queues["shared"]
            events.put({"method": "item/completed", "params": {"item": {"type": "agentMessage", "text": "done"}}})
            events.put({"method": "turn/completed", "params": {"turn": {"id": "turn", "status": "completed"}}})
            return {"turn": {"id": "turn"}}

        with (
            mock.patch.object(self.client, "ensure_started"),
            mock.patch.object(self.client, "_request", side_effect=start_turn) as request,
            mock.patch.object(codex_mcp_client, "get_git_status_map"),
            mock.patch.object(codex_mcp_client, "compute_git_delta", return_value={}),
        ):
            answer = self.client.ask(prompt="read", cwd=self.tmp, thread_id="shared", sync_wait_sec=2)
            self.assertEqual(answer["sandbox"], "readOnly")
            self.assertEqual(request.call_args.args[1]["sandboxPolicy"], {"type": "readOnly", "networkAccess": False})
            task = self.client.run_task(prompt="write", cwd=self.tmp, thread_id="shared", sync_wait_sec=2)
            self.assertEqual(task["sandbox"], "workspaceWrite")
            self.assertEqual(request.call_args.args[1]["sandboxPolicy"]["type"], "workspaceWrite")

    def test_workspace_write_followup_updates_cwd_and_reapplies_policy(self) -> None:
        new_cwd = Path(self.tmp) / "new"
        new_cwd.mkdir()
        self.client._threads["shared"] = {"sandbox": "workspaceWrite", "cwd": self.tmp}

        def start_turn(method, params, *, timeout_sec):
            self.assertEqual(method, "turn/start")
            events = self.client._thread_queues["shared"]
            events.put({"method": "item/completed", "params": {"item": {"type": "agentMessage", "text": "done"}}})
            events.put({"method": "turn/completed", "params": {"turn": {"id": "turn", "status": "completed"}}})
            return {"turn": {"id": "turn"}}

        with (
            mock.patch.object(self.client, "ensure_started"),
            mock.patch.object(self.client, "_request", side_effect=start_turn) as request,
            mock.patch.object(codex_mcp_client, "get_git_status_map"),
            mock.patch.object(codex_mcp_client, "compute_git_delta", return_value={}),
        ):
            for _ in range(2):
                result = self.client.run_task(prompt="write", cwd=str(new_cwd), thread_id="shared", sync_wait_sec=2)
                self.assertEqual(result["cwd"], str(new_cwd))
                params = request.call_args.args[1]
                self.assertEqual(params["cwd"], str(new_cwd))
                self.assertEqual(params["approvalPolicy"], "never")
                self.assertEqual(params["sandboxPolicy"], {
                    "type": "workspaceWrite", "networkAccess": False, "writableRoots": [],
                    "excludeTmpdirEnvVar": False, "excludeSlashTmp": False,
                })
                self.assertEqual(self.client._threads["shared"]["cwd"], str(new_cwd))
                self.assertEqual(self.client._threads["shared"]["sandbox"], "workspaceWrite")

    def test_cancel_during_initialization_or_resume_does_not_start_turn(self) -> None:
        for phase in ("ensure_started", "_start_or_resume_thread"):
            with self.subTest(phase=phase):
                entered = threading.Event()
                release = threading.Event()
                exited = threading.Event()
                release_lock = self.client._thread_turn_lock

                def pause():
                    entered.set()
                    self.assertTrue(release.wait(3))

                @contextmanager
                def observe_lock(thread_id):
                    with release_lock(thread_id):
                        try:
                            yield
                        finally:
                            exited.set()

                def resume(**kwargs):
                    if phase == "_start_or_resume_thread":
                        pause()
                    return "shared", {"sandbox": "readOnly", "cwd": self.tmp}

                with (
                    mock.patch.object(self.client, "_thread_turn_lock", side_effect=observe_lock),
                    mock.patch.object(self.client, "ensure_started", side_effect=pause if phase == "ensure_started" else None),
                    mock.patch.object(self.client, "_start_or_resume_thread", side_effect=resume) as start_thread,
                    mock.patch.object(self.client, "_request") as request,
                    mock.patch.object(self.client.telemetry, "finish_call", wraps=self.client.telemetry.finish_call) as finish,
                ):
                    job_id = self.client.ask(prompt="cancel", cwd=self.tmp, thread_id="shared", sync_wait_sec=0)["job_id"]
                    try:
                        self.assertTrue(entered.wait(1))
                        self.assertEqual(self.client.cancel_task(job_id)["status"], "cancelling")
                    finally:
                        release.set()
                    self.assertTrue(exited.wait(1))
                    self.assertEqual(self.client.task_status(job_id, wait_sec=2)["status"], "cancelled")
                    request.assert_not_called()
                    self.assertEqual(start_thread.call_count, int(phase == "_start_or_resume_thread"))
                    finish.assert_called_once()
                    self.assertEqual(finish.call_args.kwargs["status"], "cancelled")

    def test_telemetry_failure_does_not_delay_terminal_state_or_eviction(self) -> None:
        turn_release = threading.Event()
        waiting = threading.Event()
        flush_entered = threading.Event()
        flush_release = threading.Event()
        flush_exited = threading.Event()

        def execute(*, prompt, **kwargs):
            if prompt == "second":
                self.assertTrue(turn_release.wait(3))
            return {"status": "completed", "text": prompt}

        def broken_finish(**payload):
            if payload["summary_preview"] == "second":
                flush_entered.set()
                self.assertTrue(flush_release.wait(3))
                raise UnicodeEncodeError("utf-8", "\ud800", 0, 1, "unpaired surrogate")

        flush = self.client._flush_telemetry_finish

        def observe_flush(payload):
            flush(payload)
            if payload["summary_preview"] == "second":
                flush_exited.set()

        with (
            mock.patch.object(codex_mcp_client, "MAX_FINISHED_JOBS", 1),
            mock.patch.object(self.client, "_execute_turn", side_effect=execute),
            mock.patch.object(self.client, "_flush_telemetry_finish", side_effect=observe_flush),
            mock.patch.object(self.client.telemetry, "finish_call", side_effect=broken_finish),
            ThreadPoolExecutor(1) as pool,
        ):
            self.client.ask(prompt="first", cwd=self.tmp, sync_wait_sec=2)
            first_id = next(reversed(self.client._jobs))
            second_id = self.client.ask(prompt="second", cwd=self.tmp, sync_wait_sec=0)["job_id"]
            event = self.client._job_events[second_id]
            wait = event.wait

            def observe_wait(timeout):
                waiting.set()
                return wait(timeout)

            with mock.patch.object(event, "wait", side_effect=observe_wait):
                future = pool.submit(self.client.task_status, second_id, wait_sec=2)
                try:
                    self.assertTrue(waiting.wait(1))
                    turn_release.set()
                    self.assertTrue(flush_entered.wait(1))
                    snapshot = future.result(timeout=1)
                    self.assertEqual(snapshot["status"], "completed")
                    self.assertEqual(snapshot["result"]["text"], "second")
                    self.assertTrue(event.is_set())
                    self.assertEqual(list(self.client._finished_jobs), [second_id])
                    self.assertNotIn(first_id, self.client._jobs)
                    self.assertNotIn(first_id, self.client._job_events)
                    self.assertNotIn(second_id, self.client._job_progress_sinks)
                finally:
                    turn_release.set()
                    flush_release.set()
                self.assertTrue(flush_exited.wait(1))

    def test_concurrent_default_ask_cwd_is_created_once(self) -> None:
        creating = threading.Event()
        release = threading.Event()
        second_entered = threading.Event()

        def create(**kwargs):
            creating.set()
            self.assertTrue(release.wait(3))
            return self.tmp

        def second():
            second_entered.set()
            return self.client._get_ask_cwd()

        with (
            mock.patch.object(codex_mcp_client.tempfile, "mkdtemp", side_effect=create) as mkdtemp,
            ThreadPoolExecutor(2) as pool,
        ):
            first = pool.submit(self.client._get_ask_cwd)
            try:
                self.assertTrue(creating.wait(1))
                self.assertTrue(self.client._state_lock.locked())
                other = pool.submit(second)
                self.assertTrue(second_entered.wait(1))
            finally:
                release.set()
            self.assertEqual(first.result(timeout=1), self.tmp)
            self.assertEqual(other.result(timeout=1), self.tmp)
            mkdtemp.assert_called_once_with(prefix="codex-mcp-ask-")
            self.client._ask_cwd = None

    def test_terminal_job_retention_uses_completion_order(self) -> None:
        release = threading.Event()

        def execute(*, prompt, **kwargs):
            if prompt == "slow":
                self.assertTrue(release.wait(3))
            return {"status": "completed", "text": prompt}

        with (
            mock.patch.object(codex_mcp_client, "MAX_FINISHED_JOBS", 2),
            mock.patch.object(self.client, "_execute_turn", side_effect=execute),
        ):
            slow_id = self.client.ask(prompt="slow", cwd=self.tmp, sync_wait_sec=0)["job_id"]
            try:
                for prompt in ("first finished", "second finished"):
                    self.client.ask(prompt=prompt, cwd=self.tmp, sync_wait_sec=2, progress_hook=mock.Mock())
                    if prompt == "first finished":
                        first_id = next(reversed(self.client._jobs))
                self.assertEqual(self.client.task_status(slow_id)["status"], "running")
                self.assertIn(first_id, self.client._job_events)
            finally:
                release.set()
            self.assertEqual(self.client.task_status(slow_id, wait_sec=2)["status"], "completed")
            self.assertEqual(len(self.client._jobs), 2)
            self.assertNotIn(first_id, self.client._jobs)
            self.assertNotIn(first_id, self.client._job_events)
            self.assertEqual(self.client._job_progress_sinks, {})

    def test_followup_turns_serialize_and_close_and_reset_release_idle_locks(self) -> None:
        entered = threading.Event()
        release = threading.Event()
        waiting = threading.Event()
        second_entered = threading.Event()

        def execute(*, prompt, thread_id, **kwargs):
            if prompt == "first":
                entered.set()
                if not release.wait(5):
                    raise RuntimeError("Test did not release the first turn")
            else:
                second_entered.set()
            return {"thread_id": thread_id}

        start_call = self.client.telemetry.start_call

        def track_call(**kwargs):
            call_id = start_call(**kwargs)
            if kwargs["prompt"] == "second":
                waiting.set()
            return call_id

        with (
            mock.patch.object(self.client, "_execute_turn", side_effect=execute),
            mock.patch.object(self.client.telemetry, "start_call", side_effect=track_call),
            ThreadPoolExecutor(max_workers=2) as pool,
        ):
            self.client._threads["th-1"] = {"thread_id": "th-1"}
            first = pool.submit(self.client.ask, prompt="first", cwd=self.tmp, thread_id="th-1")
            try:
                self.assertTrue(entered.wait(5))
                second = pool.submit(self.client.ask, prompt="second", cwd=self.tmp, thread_id="th-1")
                self.assertTrue(waiting.wait(5))
                self.assertFalse(second_entered.wait(0.1))
            finally:
                release.set()
            first.result(timeout=5)
            second.result(timeout=5)
        self.assertTrue(second_entered.is_set())
        self.assertTrue(self.client.manage_threads("close", "th-1")["closed"])
        self.assertEqual(self.client._thread_locks, {})
        self.client._threads["th-2"] = {"thread_id": "th-2"}
        with self.client._thread_turn_lock("th-2"):
            pass
        self.assertEqual(self.client.manage_threads("reset")["cleared_threads"], 1)
        self.assertEqual(self.client._thread_locks, {})

    def test_slim_codex_runtime_args_and_fallback(self) -> None:
        names = {"mcp_server_names": ["safe-name", "also_OK", "unsafe.name", "bad\n", 42]}
        script = """import json, sys
for line in sys.stdin:
    msg = json.loads(line)
    if "id" in msg:
        result = {"account": {"type": "chatgpt"}} if msg["method"] == "account/read" else {}
        print(json.dumps({"id": msg["id"], "result": result}), flush=True)
"""
        popen = subprocess.Popen

        def launch(args, **kwargs):
            if "--disable" in args:
                raise OSError("Unsupported options")
            return popen([sys.executable, "-c", script], **kwargs)

        with (
            mock.patch.object(codex_mcp_client, "find_codex_exe", return_value=sys.executable),
            mock.patch.object(codex_mcp_client, "read_codex_defaults", return_value=names),
            mock.patch.object(codex_mcp_client.subprocess, "Popen", side_effect=launch) as started,
            self.assertLogs(codex_mcp_client.__name__, level="WARNING"),
        ):
            self.client.ensure_started()
            self.client.ensure_started()
            fallback = self.client._proc
            self.client.settings.update({"slim_codex_runtime": False})
            self.client._active_app_calls = 1
            self.client.ensure_started()
            self.assertIs(self.client._proc, fallback)
            self.client._active_app_calls = 0
            self.client.ensure_started()
            self.assertIsNot(self.client._proc, fallback)
        self.assertEqual([call.args[0] for call in started.call_args_list], [
            [self.client.codex_exe, "app-server", "-c", "model_verbosity=low",
             "-c", "memories.generate_memories=false", "-c", "memories.use_memories=false",
             "--disable", "memories", "--disable", "plugins",
             "-c", "mcp_servers.safe-name.enabled=false", "-c", "mcp_servers.also_OK.enabled=false", "--stdio"],
            [self.client.codex_exe, "app-server", "--stdio"],
            [self.client.codex_exe, "app-server", "--stdio"],
        ])
        self.assertFalse(self.client._started_slim_runtime)

    def test_failed_start_reports_last_60_stderr_lines_and_clears_stale_threads(self) -> None:
        popen = subprocess.Popen
        script = "import sys\nfor i in range(80): print(f'diagnostic {i:02}', file=sys.stderr)"
        self.client._threads["stale"] = {"thread_id": "stale"}
        with mock.patch.object(codex_mcp_client.subprocess, "Popen",
                               side_effect=lambda args, **kwargs: popen([sys.executable, "-c", script], **kwargs)):
            with self.assertRaises(RuntimeError) as error:
                self.client.ensure_started()
        self.assertEqual(self.client.manage_threads("list")["count"], 0)
        lines = str(error.exception).splitlines()
        self.assertEqual(lines[-60:], [f"diagnostic {i:02}" for i in range(20, 80)])
        self.assertNotIn("diagnostic 19", lines)

    def test_doctor_reports_bundle_health_and_model_metadata(self) -> None:
        dist = Path(self.tmp) / "ui" / "dist"
        dist.mkdir(parents=True)
        (dist / "sidebar.html").write_bytes(b"side")
        models = {
            "user_agent": "codex/test", "account": {"type": "chatgpt"},
            "configured_default_model": "test-model", "configured_default_reasoning_effort": "high",
            "models": [{"id": "test-model"}],
        }
        with (
            mock.patch.object(codex_mcp_client, "_PROJECT_ROOT", Path(self.tmp)),
            mock.patch.object(self.client, "ensure_started") as ensure_started,
            mock.patch.object(self.client, "list_models", return_value=models) as list_models,
        ):
            missing = self.client.run_doctor()
            self.assertFalse(missing["ok"])
            self.assertFalse(missing["ui_bundles"]["dashboard"]["exists"])
            (dist / "dashboard.html").write_bytes(b"dashboard")
            report = self.client.run_doctor()

        self.assertEqual(ensure_started.call_count, 2)
        self.assertEqual(list_models.call_count, 2)
        self.assertTrue(report["ok"])
        self.assertEqual(report["python_version"], sys.version.split()[0])
        self.assertEqual(report["codex_exe"], os.path.normpath(sys.executable))
        self.assertEqual(report["account"], {"type": "chatgpt"})
        self.assertEqual(report["user_agent"], "codex/test")
        self.assertEqual(report["configured_default_model"], "test-model")
        self.assertEqual(report["configured_default_reasoning_effort"], "high")
        self.assertEqual(report["model_count"], 1)
        self.assertEqual(report["ui_bundles"]["sidebar"]["size_bytes"], 4)
        self.assertEqual(report["ui_bundles"]["dashboard"]["size_bytes"], 9)
        self.assertEqual(report["protocol"], "codex app-server --stdio")
        self.assertTrue(report["official_binary"])
        self.assertFalse(report["external_proxy"])
        self.assertEqual(report["auth_mode"], "chatgpt_official")

    def test_doctor_warns_on_mcp_config_disabled_or_filtered_codex_tools(self) -> None:
        root = Path(self.tmp)
        dist = root / "ui" / "dist"
        dist.mkdir(parents=True)
        for name in ("sidebar", "dashboard"):
            (dist / f"{name}.html").write_bytes(b"bundle")
        blocked_path = root / "global" / "mcp_config.json"
        omitted_path = root / "project" / "mcp_config.json"
        for path, entry in (
            (blocked_path, {"disabledTools": ["codex_start_task"], "env": {"SECRET_TOKEN": "topsecret"}}),
            (omitted_path, {"disabled": True, "enabledTools": ["codex_list_models"]}),
        ):
            path.parent.mkdir()
            path.write_text(json.dumps({"mcpServers": {"codex": entry, "other": {"disabled": True}}}), encoding="utf-8")

        models = {
            "user_agent": "codex/test", "account": {"type": "chatgpt"},
            "configured_default_model": None, "configured_default_reasoning_effort": None,
            "models": [],
        }
        with (
            mock.patch.object(codex_mcp_client, "_PROJECT_ROOT", root),
            mock.patch.object(self.client, "ensure_started"),
            mock.patch.object(self.client, "list_models", return_value=models),
        ):
            report = self.client.run_doctor(mcp_config_paths=[blocked_path, omitted_path, blocked_path])
            clean_report = self.client.run_doctor(mcp_config_paths=[root / "missing.json"])

        self.assertTrue(report["ok"])
        blocked, disabled, omitted = report["warnings"]
        self.assertIn(str(blocked_path.resolve()), blocked)
        self.assertIn("disabledTools blocks codex_start_task", blocked)
        self.assertIn(str(omitted_path.resolve()), disabled)
        self.assertIn("disabled: true", disabled)
        self.assertIn(str(omitted_path.resolve()), omitted)
        self.assertIn("enabledTools omits codex_ask, codex_run_task, codex_start_task", omitted)
        self.assertNotIn("topsecret", json.dumps(report))
        self.assertTrue(clean_report["ok"])
        self.assertEqual(clean_report["warnings"], [])

    def test_idle_timeout_extends_on_activity_and_reports_thread_id(self) -> None:
        from codex_mcp.client import _resolve_timeout

        with mock.patch.dict(os.environ, {"CODEX_DEFAULT_TIMEOUT_SEC": "1200"}):
            self.assertEqual(_resolve_timeout(None, 600.0), 1200.0)
            self.assertEqual(_resolve_timeout(45.0, 600.0), 45.0)
        with mock.patch.dict(os.environ, {"CODEX_DEFAULT_TIMEOUT_SEC": ""}):
            self.assertEqual(_resolve_timeout(None, 600.0), 600.0)

        # Advance a virtual clock on queue reads, independent of CI thread scheduling.
        now = 0.0
        events = iter([
            (8, {"method": "item/started", "params": {"turnId": "t1", "item": {"type": "reasoning"}}}),
            (8, {"method": "item/completed", "params": {"turnId": "t1", "item": {
                "type": "agentMessage", "phase": "final_answer", "text": "done",
            }}}),
            (0, {"method": "turn/completed", "params": {"turnId": "t1", "turn": {"id": "t1", "status": "completed"}}}),
        ])

        def read_event(timeout: float) -> dict:
            nonlocal now
            # Each progress event must renew the entire idle window.
            self.assertEqual(timeout, 12.0)
            event = next(events, None)
            if event is None:
                now += timeout
                raise codex_mcp_client.Empty
            delay, message = event
            now += delay
            return message

        with (
            mock.patch.object(self.client, "_request", return_value={"turn": {"id": "t1"}}),
            mock.patch.object(codex_mcp_client, "time", wraps=time) as clock,
            mock.patch.object(codex_mcp_client, "Queue") as queue,
        ):
            clock.monotonic.side_effect = lambda: now
            queue.return_value.get.side_effect = read_event
            res = self.client._run_turn(
                "th-idle",
                {"model": "gpt-6.2-astra", "reasoning_effort": "high", "sandbox": "readOnly"},
                "prompt",
                self.tmp,
                "read-only",
                "gpt-6.2-astra",
                "high",
                12.0,
                now,
                None,
                None,
            )
            self.assertEqual(res["text"], "done")
            self.assertEqual(res["duration_ms"], 16000)

            # Now simulate no events at all -> idle timeout error must include thread_id & last_step.
            with mock.patch.object(self.client, "_request", return_value={"turn": {"id": "t2"}}):
                with self.assertRaises(RuntimeError) as ctx:
                    self.client._run_turn(
                        "th-stuck",
                        {"model": "gpt-6.2-astra", "reasoning_effort": "high", "sandbox": "readOnly"},
                        "prompt",
                        self.tmp,
                        "read-only",
                        "gpt-6.2-astra",
                        "high",
                        12.0,
                        now,
                        None,
                        None,
                    )
            self.assertIn("th-stuck", str(ctx.exception))
            self.assertIn("without progress", str(ctx.exception))
            self.assertIn("last_step=running", str(ctx.exception))

    def test_quota_disk_cache_and_swr_instant_return(self) -> None:
        cache_path = Path(self.tmp) / "codex-mcp-quota-cache.json"
        cached = {
            "available": True,
            "mode": "chatgpt_official",
            "plan_type": "plus",
            "primary": {"used_percent": 10, "remaining_percent": 90, "window_minutes": 300, "resets_at": 1800000000},
            "secondary": {"used_percent": 40, "remaining_percent": 60, "window_minutes": 10080, "resets_at": 1800500000},
            "reset_credits_available": 1,
            "fetched_at": int(time.time()) - 10,
        }
        cache_path.write_text(json.dumps(cached), encoding="utf-8")
        self.client._quota_cache_path = cache_path
        self.client._quota_cache = None
        self.client._load_quota_disk_cache()

        # Fresh disk cache returns immediately without calling live RPC.
        with mock.patch.object(self.client, "_fetch_rate_limits_live") as live_fetch:
            q = self.client.get_rate_limits(force=False)
            self.assertEqual(q["primary"]["remaining_percent"], 90)
            self.assertEqual(q["secondary"]["remaining_percent"], 60)
            live_fetch.assert_not_called()

        # Telemetry snapshot includes cached quota for zero-CLS instant rendering.
        snap = self.client.get_telemetry(limit=5)
        self.assertEqual(snap["quota"]["primary"]["remaining_percent"], 90)


class TestMcpFramingAndApps(unittest.TestCase):
    def test_all_mcp_tools_explicitly_declare_closed_world_hint_by_default(self) -> None:
        self.assertEqual(len(run_server.TOOLS), 17)
        for tool in run_server.TOOLS:
            with self.subTest(tool=tool["name"]):
                annotations = tool["annotations"]
                self.assertIsInstance(annotations, dict)
                self.assertIn("openWorldHint", annotations)
                self.assertIs(annotations["openWorldHint"], False)

        open_world_tools = {"codex_ask", "codex_run_task", "codex_start_task", "codex_app_providers"}
        client = mock.Mock(spec=codex_mcp_client.CodexAppServerClient)
        with mock.patch.dict(os.environ, {"CODEX_OPEN_WORLD_HINT": "1"}):
            tools = run_server.handle_message(client, {"method": "tools/list"})["tools"]

        self.assertEqual(len(tools), 17)
        self.assertEqual({tool["name"] for tool in tools if tool["annotations"]["openWorldHint"] is True}, open_world_tools)
        for tool in tools:
            with self.subTest(tool=tool["name"]):
                self.assertIs(tool["annotations"]["openWorldHint"], tool["name"] in open_world_tools)

    def test_ui_sources_forbid_native_modal_dialogs(self) -> None:
        sources = sorted((MCP_DIR / "ui" / "src").glob("*.ts"))
        self.assertTrue(sources)
        for path in sources:
            with self.subTest(path=path.name):
                self.assertNotRegex(path.read_text(encoding="utf-8"), r"\bwindow\s*\.\s*(confirm|alert|prompt)\b")

    @staticmethod
    def tool_request(request_id, name, arguments):
        return {"jsonrpc": "2.0", "id": request_id, "method": "tools/call", "params": {
            "name": name, "arguments": arguments,
        }}

    def test_nested_result_truncation_preserves_source_and_metadata(self) -> None:
        result = {"text": "a" * 9000, "diff_stat": "b" * 4001, "thread_id": "thread"}
        data = {"status": "completed", "result": result}
        self.assertEqual(run_server._bound_structured_content(data), data)
        # Multibyte characters put the entire response over the byte threshold.
        data["other"] = "字" * (run_server.MAX_STRUCTURED_BYTES // 3)
        bounded = run_server._bound_structured_content(data)
        self.assertEqual(bounded["result"], {
            "text": "a" * 8000 + "\n...[truncated for UI]",
            "diff_stat": "b" * 4000 + "\n...[truncated]",
            "thread_id": "thread",
        })
        self.assertEqual(len(result["text"]), 9000)
        self.assertEqual(len(result["diff_stat"]), 4001)

    def test_telemetry_text_contains_only_compact_metadata(self) -> None:
        data = {
            "revision": "test", "active_calls": [{"prompt_preview": "a" * 10000}],
            "history": [{"summary_preview": "b" * 10000}],
            "stats": {"today_calls": 1, "total_calls": 2, "total_tokens": 3, "by_model": ["c" * 10000]},
            "focus": {"session_key": "test-session"},
        }
        for tool in ("codex_get_telemetry", "codex_open_monitor", "codex_open_status"):
            with self.subTest(tool=tool):
                full = run_server._format_tool_output(tool, data)
                self.assertLess(len(full.encode("utf-8")), 512)
                self.assertEqual(json.loads(full.split("\n", 1)[1]), {
                    "revision": "test", "active_calls_count": 1, "history_count": 1,
                    "stats": {"today_calls": 1, "total_calls": 2, "total_tokens": 3},
                    "focus": {"session_key": "test-session"},
                })
                unchanged = run_server._format_tool_output(tool, dict(data, unchanged=True))
                self.assertLess(len(unchanged.encode("utf-8")), 512)
                self.assertEqual(unchanged, '[Model Hub | Unchanged]\n{"unchanged":true,"revision":"test"}')

    def test_structured_telemetry_trims_fields_then_drops_oldest_rows(self) -> None:
        def size(value):
            return len(json.dumps(value, ensure_ascii=False).encode("utf-8"))

        budget = run_server.MAX_STRUCTURED_BYTES
        row = {
            "changed_files": [{"path": "\u5b57" * 10000, "status": "M"}] * 50,
            "changed_files_total": 60, "steps": [{"label": "step"}] * 8,
            "diff_stat": "d" * 600, "summary_preview": "s" * 600, "prompt_preview": "p" * 500,
        }
        stage_one = run_server._bound_structured_content({"history": [row]})
        self.assertLessEqual(size(stage_one), budget)
        projected = stage_one["history"][0]
        self.assertEqual(len(projected["changed_files"]), 10)
        self.assertEqual(projected["changed_files_total"], 60)
        self.assertEqual(len(projected["steps"]), 3)
        self.assertNotIn("diff_stat", projected)
        self.assertEqual(len(projected["summary_preview"]), 200)
        self.assertEqual(len(projected["prompt_preview"]), 200)
        rows = [dict(row, call_id=i, extra="\u5b57" * 80000) for i in range(4)]
        bounded = run_server._bound_structured_content({"history": rows})
        self.assertLessEqual(size(bounded), budget)
        self.assertTrue(bounded["history_truncated"])
        self.assertEqual([item["call_id"] for item in bounded["history"]], [0, 1])
        self.assertNotIn("changed_files", bounded["history"][0])
        self.assertNotIn("steps", bounded["history"][0])
        self.assertEqual(len(row["changed_files"]), 50)
        self.assertLessEqual(size(run_server._bound_structured_content({"history": [], "extra": "x" * budget})),
                             budget)

    def test_progress_notifications_are_throttled_and_stop_before_response(self) -> None:
        messages = []
        saved_hook = None

        def ask(*, progress_hook, **kwargs):
            nonlocal saved_hook
            saved_hook = progress_hook
            progress_hook("first update")
            progress_hook("throttled update")
            return {"status": "running", "job_id": "pending", "next_action": "poll pending", "handoff": True}

        def write(message):
            messages.append(message)
            if "id" in message:
                saved_hook("too late")

        request = self.tool_request(7, "codex_ask", {"prompt": "progress"})
        request["params"]["_meta"] = {"progressToken": 0}
        client = mock.Mock()
        client.ask.side_effect = ask
        with (
            mock.patch.object(run_server, "_write_stdout", side_effect=write),
            mock.patch.object(run_server.time, "monotonic", side_effect=[10, 10.1, 12]),
        ):
            run_server._dispatch_request(client, request)

        self.assertEqual(len(messages), 2)
        self.assertEqual(messages[0], {
            "jsonrpc": "2.0", "method": "notifications/progress",
            "params": {"progressToken": 0, "progress": 1, "message": "first update"},
        })
        self.assertEqual(messages[1]["id"], 7)
        header, compact = messages[1]["result"]["content"][0]["text"].splitlines()
        for value in ("job_id=pending", "status=running", "next_action=poll pending"):
            self.assertIn(value, header)
        self.assertEqual(json.loads(compact)["next_action"], "poll pending")

    def test_request_deadline_includes_queue_and_job_launch_time(self) -> None:
        client = mock.Mock()
        client.ask.return_value = client.task_status.return_value = {"status": "completed"}
        ask = self.tool_request(1, "codex_ask", {"prompt": "queued", "sync_wait_sec": 150})
        status = self.tool_request(2, "codex_task_status", {"job_id": "queued", "wait_sec": 2})
        run_server.handle_message(client, ask, received_at=91)
        run_server.handle_message(client, status, received_at=91)
        self.assertEqual(client.ask.call_args.kwargs["deadline"], 241.0)
        self.assertEqual(client.task_status.call_args.kwargs["deadline"], 93.0)

        real_client = codex_mcp_client.CodexAppServerClient()
        self.addCleanup(real_client.shutdown)
        event = mock.Mock()
        result = {"status": "completed"}
        clock = mock.Mock()
        clock.monotonic.return_value = 100

        def launch(**kwargs):
            clock.monotonic.return_value = 105
            return {"job_id": "queued", "status": "completed", "result": result}, event, object()

        with (
            mock.patch.object(real_client, "_get_ask_cwd", return_value=str(MCP_DIR)),
            mock.patch.object(real_client, "_launch_job", side_effect=launch),
            mock.patch.object(codex_mcp_client, "time", clock),
        ):
            response = run_server.handle_message(real_client, ask, received_at=91)
            self.assertEqual(response["structuredContent"], result)
            event.wait.assert_called_once_with(timeout=136.0)

    def test_explicit_null_wait_fields_are_tool_errors(self) -> None:
        client = mock.Mock()
        for name, args, key in (
            ("codex_ask", {"prompt": "read"}, "sync_wait_sec"),
            ("codex_run_task", {"prompt": "write", "cwd": str(MCP_DIR)}, "sync_wait_sec"),
            ("codex_task_status", {"job_id": "job"}, "wait_sec"),
        ):
            with self.subTest(tool=name):
                args[key] = json.loads("null")
                with self.assertRaisesRegex(ValueError, key):
                    run_server._call_tool(client, name, args, can_wait=False)
                result = run_server.handle_message(client, self.tool_request(1, name, args))
                self.assertTrue(result["isError"])
                self.assertIn(key, result["content"][0]["text"])
        self.assertEqual(client.mock_calls, [])

    def test_saturated_wait_slots_degrade_and_leave_control_requests_responsive(self) -> None:
        release = threading.Event()
        entered = [threading.Event() for _ in range(run_server.MAX_CONCURRENT_WAITS)]
        extra_threads_entered = [threading.Event() for _ in range(8 - len(entered))]
        slot_released = threading.Event()
        fast_ids = ("cancel", "poll", "default-poll", "overflow-ask", "overflow-status", "zero-ask", "zero-run", "start")
        replies_ready = {request_id: threading.Event() for request_id in fast_ids}
        replies = {}
        client = mock.Mock()

        def task_status(*, job_id, wait_sec, **kwargs):
            if job_id == "restored":
                self.assertGreater(wait_sec, 0.0)
                self.assertTrue(threading.current_thread().name.startswith("mcp-wait"))
            elif job_id.isdecimal():
                if wait_sec <= 0:
                    raise AssertionError("Expected a reserved wait slot")
                entered[int(job_id)].set()
                if not release.wait(5):
                    raise AssertionError("Test did not release waiting calls")
            else:
                self.assertEqual(wait_sec, 0.0)
                self.assertTrue(threading.current_thread().name.startswith("mcp-ctrl"))
            return {"job_id": job_id, "status": "running", "next_action": "poll"}

        def ask(*, sync_wait_sec, **kwargs):
            self.assertEqual(sync_wait_sec, 0.0)
            self.assertTrue(threading.current_thread().name.startswith("mcp-ctrl"))
            return {"job_id": "new", "status": "running", "handoff": True, "next_action": "poll"}

        def cancel_task(*, job_id):
            self.assertTrue(threading.current_thread().name.startswith("mcp-ctrl"))
            return {"job_id": job_id, "status": "cancelled"}

        def start_task(**kwargs):
            self.assertTrue(threading.current_thread().name.startswith("mcp-ctrl"))
            return {"job_id": "started", "status": "running"}

        def block_worker(event):
            event.set()
            return release.wait(5)

        dispatch = run_server._dispatch_request

        def dispatch_and_observe_release(client, message, **kwargs):
            dispatch(client, message, **kwargs)
            if message["id"] == 0:
                slot_released.set()

        def make_pool(*, max_workers, thread_name_prefix):
            pool = ThreadPoolExecutor(max_workers=max_workers, thread_name_prefix=thread_name_prefix)
            if thread_name_prefix == "mcp-wait":
                for event in extra_threads_entered:
                    pool.submit(block_worker, event)
            return pool

        def write(reply):
            replies[reply["id"]] = reply
            if reply["id"] in replies_ready:
                replies_ready[reply["id"]].set()

        def input_lines():
            requests = (
                ("cancel", "codex_cancel_task", {"job_id": "existing"}),
                ("poll", "codex_task_status", {"job_id": "existing", "wait_sec": 0}),
                ("default-poll", "codex_task_status", {"job_id": "existing"}),
                ("overflow-ask", "codex_ask", {"prompt": "next", "sync_wait_sec": 120}),
                ("overflow-status", "codex_task_status", {"job_id": "overflow", "wait_sec": 120}),
                ("zero-ask", "codex_ask", {"prompt": "next", "sync_wait_sec": 0}),
                ("zero-run", "codex_run_task", {"prompt": "next", "cwd": str(MCP_DIR), "sync_wait_sec": 0}),
                ("start", "codex_start_task", {"prompt": "next", "sandbox": "read-only"}),
            )
            try:
                for index in range(len(entered)):
                    yield json.dumps(self.tool_request(index, "codex_task_status", {
                        "job_id": str(index), "wait_sec": 120,
                    })).encode()
                for event in entered + extra_threads_entered:
                    self.assertTrue(event.wait(2))
                for request in requests:
                    yield json.dumps(self.tool_request(*request)).encode()
                for event in replies_ready.values():
                    self.assertTrue(event.wait(2))
                self.assertEqual(set(replies), set(fast_ids))
            finally:
                release.set()
            self.assertTrue(slot_released.wait(2))
            yield json.dumps(self.tool_request("restored", "codex_task_status", {
                "job_id": "restored", "wait_sec": 120,
            })).encode()

        client.task_status.side_effect = task_status
        client.ask.side_effect = ask
        client.run_task.side_effect = ask
        client.start_task.side_effect = start_task
        client.cancel_task.side_effect = cancel_task
        with (
            mock.patch.object(sys, "stdin", mock.Mock(buffer=input_lines())),
            mock.patch.object(run_server, "CodexAppServerClient", return_value=client),
            mock.patch.object(run_server, "_write_stdout", side_effect=write),
            mock.patch.object(run_server, "ThreadPoolExecutor", side_effect=make_pool),
            mock.patch.object(run_server, "_dispatch_request", side_effect=dispatch_and_observe_release),
        ):
            self.assertEqual(run_server.main([]), 0)
        fast_results = {request_id: replies[request_id]["result"]["structuredContent"] for request_id in fast_ids}
        self.assertEqual(fast_results["cancel"]["status"], "cancelled")
        self.assertEqual(fast_results["poll"]["status"], "running")
        self.assertTrue(fast_results["overflow-ask"]["handoff"])
        self.assertEqual(fast_results["overflow-status"]["status"], "running")
        self.assertEqual(fast_results["start"]["job_id"], "started")
        self.assertEqual(replies["restored"]["result"]["structuredContent"]["job_id"], "restored")

    def test_wait_slot_is_released_if_pool_submission_fails(self) -> None:
        request = self.tool_request(1, "codex_task_status", {"job_id": "job", "wait_sec": 120})
        slots = threading.BoundedSemaphore(1)
        wait_pool = mock.MagicMock()
        wait_pool.__enter__.return_value = wait_pool
        wait_pool.submit.side_effect = RuntimeError("submission rejected")
        with (
            mock.patch.object(sys, "stdin", mock.Mock(buffer=[json.dumps(request).encode()])),
            mock.patch.object(run_server, "CodexAppServerClient"),
            mock.patch.object(run_server, "ThreadPoolExecutor", side_effect=[mock.MagicMock(), wait_pool]),
            mock.patch.object(run_server.threading, "BoundedSemaphore", return_value=slots),
        ):
            with self.assertRaisesRegex(RuntimeError, "submission rejected"):
                run_server.main([])
        self.assertTrue(slots.acquire(blocking=False))

    def test_initialize_tools_and_resources(self) -> None:
        dummy_client = mock.MagicMock()
        init_res = run_server.handle_message(
            dummy_client,
            {"jsonrpc": "2.0", "id": 1, "method": "initialize", "params": {"protocolVersion": "2025-03-26"}},
        )
        self.assertEqual(init_res["protocolVersion"], "2025-03-26")
        self.assertEqual(init_res["serverInfo"]["version"], codex_client.__version__)
        self.assertEqual(init_res["capabilities"], {"tools": {}, "resources": {}})

        tools_res = run_server.handle_message(
            dummy_client,
            {"jsonrpc": "2.0", "id": 2, "method": "tools/list", "params": {}},
        )
        by_name = {tool["name"]: tool for tool in tools_res["tools"]}
        self.assertEqual(
            list(by_name),
            [
                "codex_list_models",
                "codex_ask",
                "codex_run_task",
                "codex_start_task",
                "codex_task_status",
                "codex_cancel_task",
                "codex_manage_threads",
                "codex_open_monitor",
                "codex_open_status",
                "codex_get_telemetry",
                "codex_clear_telemetry",
                "codex_app_health",
                "codex_app_quota",
                "codex_app_providers",
                "codex_app_settings",
                "codex_app_models",
                "codex_app_threads",
            ],
        )
        self.assertNotIn("_meta", by_name["codex_ask"])
        self.assertNotIn("_meta", by_name["codex_run_task"])
        self.assertNotIn("_meta", by_name["codex_start_task"])
        self.assertNotIn("_meta", by_name["codex_task_status"])
        self.assertEqual(by_name["codex_open_monitor"]["_meta"]["ui"]["resourceUri"], run_server.DASHBOARD_URI)
        self.assertEqual(
            [ep["type"] for ep in by_name["codex_open_monitor"]["_meta"]["com.google.antigravity/ui"]["entrypoints"]],
            ["global"],
        )
        self.assertEqual(by_name["codex_open_status"]["_meta"]["ui"]["resourceUri"], run_server.SIDEBAR_URI)
        self.assertEqual(
            [ep["type"] for ep in by_name["codex_open_status"]["_meta"]["com.google.antigravity/ui"]["entrypoints"]],
            ["aux_pane"],
        )
        self.assertEqual(by_name["codex_get_telemetry"]["_meta"]["ui"]["visibility"], ["app"])
        self.assertEqual(by_name["codex_clear_telemetry"]["_meta"]["ui"]["visibility"], ["app"])
        self.assertEqual(by_name["codex_app_quota"]["_meta"]["ui"]["visibility"], ["app"])
        self.assertEqual(by_name["codex_app_providers"]["_meta"]["ui"]["visibility"], ["app"])
        self.assertEqual(by_name["codex_app_settings"]["_meta"]["ui"]["visibility"], ["app"])
        for app_name, public_name in (("codex_app_models", "codex_list_models"), ("codex_app_threads", "codex_manage_threads")):
            self.assertEqual(by_name[app_name]["_meta"]["ui"]["visibility"], ["app"])
            self.assertEqual(by_name[app_name]["inputSchema"], by_name[public_name]["inputSchema"])

        res_list = run_server.handle_message(
            dummy_client,
            {"jsonrpc": "2.0", "id": 3, "method": "resources/list", "params": {}},
        )
        uris = [r["uri"] for r in res_list["resources"]]
        self.assertEqual(uris, [run_server.SIDEBAR_URI, run_server.DASHBOARD_URI])

    def test_app_tools_dispatch_and_format_output(self) -> None:
        client = mock.Mock()
        client.list_models.return_value = {"models": [], "configured_default_model": "test-model"}
        client.manage_threads.return_value = {"action": "close", "closed": True}
        client.run_doctor.return_value = {"ok": True, "protocol": "codex app-server --stdio", "auth_mode": "chatgpt_official"}
        client.get_rate_limits.return_value = {
            "available": True,
            "primary": {"remaining_percent": 95, "used_percent": 5, "window_minutes": 300},
            "secondary": {"remaining_percent": 66, "used_percent": 34, "window_minutes": 10080},
        }
        client.manage_providers.return_value = {
            "action": "list",
            "config_path": "providers.json",
            "presets": {},
            "providers": [{"id": "deepseek", "api_key_masked": "sk-1****5678"}],
        }
        client.manage_settings.return_value = {
            "action": "get",
            "config_path": "settings.json",
            "values": {"show_codex_quota": True},
            "definitions": [],
        }
        for name, arguments, data, header in (
            ("codex_app_models", {}, client.list_models.return_value, "[Codex Default Model: test-model"),
            ("codex_app_threads", {"action": "close", "thread_id": "th-1"}, client.manage_threads.return_value,
             "[Codex Threads Action: close]"),
            ("codex_app_health", {}, client.run_doctor.return_value, "[Codex Health: OK | Protocol: codex app-server --stdio"),
            ("codex_app_quota", {"force": True}, client.get_rate_limits.return_value, "[Codex Quota | 5h Remaining: 95% | Weekly Remaining: 66%]"),
            ("codex_app_providers", {"action": "list"}, client.manage_providers.return_value, "[Codex Providers Action: list | Count: 1]"),
            ("codex_app_settings", {"action": "get"}, client.manage_settings.return_value, "[Codex Settings Action: get]"),
        ):
            with self.subTest(name=name):
                result = run_server.handle_message(client, {
                    "method": "tools/call", "params": {"name": name, "arguments": arguments},
                })
                self.assertEqual(result["structuredContent"], data)
                self.assertTrue(result["content"][0]["text"].startswith(header))
        client.list_models.assert_called_once_with()
        client.manage_threads.assert_called_once_with(action="close", thread_id="th-1")
        client.run_doctor.assert_called_once_with()
        client.get_rate_limits.assert_called_once_with(force=True)
        client.manage_providers.assert_called_once_with(action="list", provider_id=None, enabled=None, provider=None)
        client.manage_settings.assert_called_once_with(action="get", values=None)

    def test_quota_header_labels_windows_by_duration(self) -> None:
        cases = (
            (
                {
                    "primary": {"remaining_percent": 68, "used_percent": 32, "window_minutes": 10080},
                    "secondary": None,
                },
                "[Codex Quota | Weekly Remaining: 68%]",
            ),
            (
                {
                    "primary": {"remaining_percent": 95, "used_percent": 5, "window_minutes": 300},
                    "secondary": {"remaining_percent": 66, "used_percent": 34, "window_minutes": 10080},
                },
                "[Codex Quota | 5h Remaining: 95% | Weekly Remaining: 66%]",
            ),
            (
                {
                    "primary": {"remaining_percent": 80, "used_percent": 20, "window_minutes": 1440},
                    "secondary": {"remaining_percent": 50, "used_percent": 50, "window_minutes": 180},
                },
                "[Codex Quota | 1d Remaining: 80% | 3h Remaining: 50%]",
            ),
            (
                {
                    "primary": {"remaining_percent": 75, "used_percent": 25, "window_minutes": 90},
                    "secondary": None,
                },
                "[Codex Quota | 90m Remaining: 75%]",
            ),
            (
                {
                    "primary": {"remaining_percent": 90, "used_percent": 10, "window_minutes": 0},
                    "secondary": {"remaining_percent": 60, "used_percent": 40},
                },
                "[Codex Quota | 5h Remaining: 90% | Weekly Remaining: 60%]",
            ),
            (
                {"primary": None, "secondary": None},
                "[Codex Quota | Unavailable]",
            ),
        )
        for data, expected_header in cases:
            with self.subTest(expected=expected_header):
                rendered = run_server._format_tool_output("codex_app_quota", data)
                self.assertEqual(rendered.splitlines()[0], expected_header)

    def test_active_calls_sorted_by_latest_activity_and_status_focus(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            store = codex_client.TelemetryStore(Path(tmp) / "telemetry.jsonl")
            cid_a = store.start_call(
                tool="codex_run_task", model="gpt-6.2-sol", reasoning_effort="medium",
                sandbox="workspace-write", cwd=tmp, prompt="Task A", session_key="sess-a",
            )
            time.sleep(0.015)
            cid_b = store.start_call(
                tool="codex_ask", model="deepseek/deepseek-reasoner", reasoning_effort="reasoning",
                sandbox="read-only", cwd=tmp, prompt="Task B", session_key="sess-b",
            )
            snap1 = store.get_snapshot(limit=10)
            self.assertEqual([c["call_id"] for c in snap1["active_calls"]], [cid_b, cid_a])

            time.sleep(0.015)
            store.record_step(cid_a, "fileChange", "edit src/app.py")
            snap2 = store.get_snapshot(limit=10)
            self.assertEqual([c["call_id"] for c in snap2["active_calls"]], [cid_a, cid_b])

            dummy_client = mock.Mock()
            dummy_client.get_telemetry.return_value = snap2
            res_empty = run_server.handle_message(
                dummy_client,
                {"method": "tools/call", "params": {"name": "codex_open_status", "arguments": {}}},
            )
            self.assertNotIn("focus", res_empty["structuredContent"])

            res_focused = run_server.handle_message(
                dummy_client,
                {"method": "tools/call", "params": {"name": "codex_open_status", "arguments": {"session_key": "phase1", "project": "WXBot"}}},
            )
            self.assertEqual(res_focused["structuredContent"]["focus"], {"session_key": "phase1", "project": "WXBot"})

    def test_doctor_cli_prints_json_and_returns_health_status(self) -> None:
        for ok in (True, False):
            with (
                self.subTest(ok=ok),
                mock.patch.object(sys, "argv", ["run_server.py", "--doctor"]),
                mock.patch.object(run_server, "CodexAppServerClient") as client_class,
                redirect_stdout(StringIO()) as output,
            ):
                report = {"ok": ok, "model_count": int(ok)}
                client_class.return_value.run_doctor.return_value = report
                self.assertEqual(run_server.main(), 0 if ok else 1)
                self.assertEqual(json.loads(output.getvalue()), report)
                client_class.return_value.run_doctor.assert_called_once_with()

    def test_resources_read_and_structured_content(self) -> None:
        dummy_client = mock.MagicMock()
        dummy_client.ask.return_value = {
            "status": "completed",
            "thread_id": "th-9",
            "model": "gpt-6.1-sol",
            "reasoning_effort": "low",
            "sandbox": "readOnly",
            "text": "OK",
        }

        call_res = run_server.handle_message(
            dummy_client,
            {"jsonrpc": "2.0", "id": 4, "method": "tools/call", "params": {"name": "codex_ask", "arguments": {"prompt": "hi"}}},
        )
        self.assertIn("structuredContent", call_res)
        self.assertEqual(call_res["structuredContent"]["model"], "gpt-6.1-sol")
        self.assertIn("gpt-6.1-sol", call_res["content"][0]["text"].splitlines()[0])

        card_read = run_server.handle_message(
            dummy_client,
            {"jsonrpc": "2.0", "id": 5, "method": "resources/read", "params": {"uri": run_server.CARD_URI}},
        )
        self.assertEqual(card_read["contents"][0]["mimeType"], run_server.MIME_MCP_APP)
        self.assertIn("<!doctype html>", card_read["contents"][0]["text"].lower())


class TestThirdPartyProvidersAndDeepSeek(unittest.TestCase):
    def test_provider_store_crud_key_masking_and_env_resolution(self) -> None:
        from codex_mcp.providers import ProviderStore, mask_api_key, resolve_api_key

        with tempfile.TemporaryDirectory() as tmp:
            store_path = Path(tmp) / "providers.json"
            store = ProviderStore(store_path)
            saved = store.upsert(
                {
                    "id": "deepseek",
                    "name": "DeepSeek 官方",
                    "base_url": "https://api.deepseek.com/",
                    "api_key": "sk-ds-1234567890abcdef",
                    "models": ["deepseek-reasoner", "deepseek-chat", "deepseek-chat"],
                }
            )
            self.assertEqual(saved["id"], "deepseek")
            self.assertEqual(saved["kind"], "deepseek")
            self.assertEqual(saved["base_url"], "https://api.deepseek.com")
            self.assertEqual(saved["models"], ["deepseek-reasoner", "deepseek-chat"])
            self.assertEqual(saved["api_key_masked"], "sk-d****cdef")
            self.assertNotIn("api_key", saved)
            self.assertNotIn("1234567890ab", json.dumps(saved))

            # Updating without changing key preserves the stored secret.
            updated = store.upsert(
                {
                    "id": "deepseek",
                    "name": "DeepSeek V3/R1",
                    "base_url": "https://api.deepseek.com",
                    "api_key": mask_api_key("sk-ds-1234567890abcdef"),
                    "models": ["deepseek-reasoner"],
                }
            )
            self.assertEqual(updated["name"], "DeepSeek V3/R1")
            self.assertEqual(store.get_raw("deepseek")["api_key"], "sk-ds-1234567890abcdef")

            with self.assertRaises(ValueError):
                store.upsert({"id": "codex", "base_url": "https://example.com", "api_key": "sk-123", "models": ["x"]})

            with mock.patch.dict(os.environ, {"TEST_DS_KEY": "sk-env-secret-9999"}):
                self.assertEqual(resolve_api_key("env:TEST_DS_KEY"), "sk-env-secret-9999")
                self.assertEqual(mask_api_key("env:TEST_DS_KEY"), "env:TEST_DS_KEY")

            store.toggle("deepseek", False)
            self.assertFalse(store.list_public()[0]["enabled"])
            self.assertTrue(store.delete("deepseek"))
            self.assertEqual(store.list_public(), [])

    def test_deepseek_sse_streaming_routing_and_followup_threads(self) -> None:
        from codex_mcp.providers import ProviderManager, ProviderStore

        class FakeSSEResponse:
            def __init__(self, lines: list[bytes]) -> None:
                self._lines = lines
                self.status = 200

            def __iter__(self):
                return iter(self._lines)

            def __enter__(self):
                return self

            def __exit__(self, *args):
                return False

        with tempfile.TemporaryDirectory() as tmp:
            store = ProviderStore(Path(tmp) / "providers.json")
            store.upsert(
                {
                    "id": "deepseek",
                    "name": "DeepSeek 官方",
                    "base_url": "https://api.deepseek.com",
                    "api_key": "sk-secret-key-for-unit-test",
                    "models": ["deepseek-reasoner", "deepseek-chat"],
                }
            )
            client = codex_client.CodexAppServerClient()
            client._jobs_path = Path(tmp) / "jobs.json"
            client._jobs.clear()
            client._finished_jobs.clear()
            client._job_events.clear()
            client.telemetry = codex_client.TelemetryStore(Path(tmp) / "telemetry.jsonl")
            client.providers = ProviderManager(store=store, telemetry=client.telemetry)

            # list_models merges official Codex + DeepSeek models
            with (
                mock.patch.object(client, "ensure_started"),
                mock.patch.object(client, "_request", return_value={"data": [{"id": "gpt-6.2-sol", "isDefault": True}]}),
                mock.patch.object(codex_mcp_client, "read_codex_defaults", return_value={"default_model": "gpt-6.2-sol"}),
                mock.patch.object(codex_client.CodexAppServerClient, "codex_exe", new_callable=mock.PropertyMock, return_value="codex.exe"),
            ):
                listed = client.list_models()
            ids = [m["id"] for m in listed["models"]]
            self.assertIn("gpt-6.2-sol", ids)
            self.assertIn("deepseek/deepseek-reasoner", ids)
            self.assertIn("deepseek/deepseek-chat", ids)

            turn1_sse = [
                b'data: {"choices":[{"delta":{"reasoning_content":"Let me analyze step 1."}}]}\n',
                b'data: {"choices":[{"delta":{"content":"DeepSeek "}}]}\n',
                b'data: {"choices":[{"delta":{"content":"conclusion."}}],"usage":{"prompt_tokens":120,"completion_tokens":45,"prompt_cache_hit_tokens":60,"completion_tokens_details":{"reasoning_tokens":30},"total_tokens":165}}\n',
                b"data: [DONE]\n",
            ]
            turn2_sse = [
                b'data: {"choices":[{"delta":{"content":"Follow-up answer."}}],"usage":{"prompt_tokens":180,"completion_tokens":20,"total_tokens":200}}\n',
                b"data: [DONE]\n",
            ]
            seen_payloads: list[dict] = []

            def fake_urlopen(req, timeout=None, context=None):
                seen_payloads.append(json.loads(req.data.decode("utf-8")))
                return FakeSSEResponse(turn1_sse if len(seen_payloads) == 1 else turn2_sse)

            with mock.patch("codex_mcp.providers.urllib.request.urlopen", side_effect=fake_urlopen):
                res1 = client.ask(prompt="Compare architectures", model="deepseek/deepseek-reasoner")
                self.assertEqual(res1["status"], "completed")
                self.assertEqual(res1["provider"], "deepseek")
                self.assertEqual(res1["model"], "deepseek/deepseek-reasoner")
                self.assertEqual(res1["reasoning_effort"], "reasoning")
                self.assertEqual(res1["text"], "DeepSeek conclusion.")
                self.assertEqual(res1["token_usage"]["reasoning_output_tokens"], 30)
                self.assertTrue(res1["thread_id"].startswith("ext-deepseek-"))

                # Follow-up turn routes via thread_id even without repeating model
                res2 = client.ask(prompt="Elaborate point 2", thread_id=res1["thread_id"])
                self.assertEqual(res2["text"], "Follow-up answer.")
                self.assertEqual(len(seen_payloads[1]["messages"]), 3)
                self.assertEqual(seen_payloads[1]["messages"][1]["content"], "DeepSeek conclusion.")

            threads = client.manage_threads("list")
            self.assertEqual(threads["count"], 1)
            self.assertEqual(threads["threads"][0]["provider"], "deepseek")
            self.assertEqual(threads["threads"][0]["turn_count"], 2)

            closed = client.manage_threads("close", thread_id=res1["thread_id"])
            self.assertTrue(closed["closed"])
            self.assertEqual(client.manage_threads("list")["count"], 0)

            deadline = time.monotonic() + 2.0
            snap = client.telemetry.get_snapshot()
            while (snap["stats"]["total_calls"] < 2 or snap["active_calls"]) and time.monotonic() < deadline:
                time.sleep(0.01)
                snap = client.telemetry.get_snapshot()
            self.assertEqual(snap["stats"]["total_calls"], 2)
            self.assertEqual(snap["history"][0]["provider"], "deepseek")
            client.shutdown()

    def test_ephemeral_default_session_key_reuse_and_close_project(self) -> None:
        from codex_mcp.providers import ProviderManager, ProviderStore

        with tempfile.TemporaryDirectory() as tmp:
            proj_a = Path(tmp) / "alpha-app"
            proj_b = Path(tmp) / "beta-app"
            proj_a.mkdir()
            proj_b.mkdir()

            client = codex_client.CodexAppServerClient()
            client._jobs_path = Path(tmp) / "jobs.json"
            client._jobs.clear()
            client._finished_jobs.clear()
            client._job_events.clear()
            client.telemetry = codex_client.TelemetryStore(Path(tmp) / "telemetry.jsonl")

            store = ProviderStore(Path(tmp) / "providers.json")
            store.upsert(
                {
                    "id": "deepseek",
                    "name": "DeepSeek 官方",
                    "base_url": "https://api.deepseek.com",
                    "api_key": "sk-test-session-key-1234",
                    "models": ["deepseek-chat"],
                }
            )
            client.providers = ProviderManager(store=store, telemetry=client.telemetry)

            thread_starts: list[dict] = []
            turn_starts: list[dict] = []
            counter = 0

            def fake_request(method: str, params: dict, timeout_sec: float = 30.0):
                nonlocal counter
                if method == "thread/start":
                    counter += 1
                    tid = f"thr-{counter}"
                    thread_starts.append(params)
                    return {"thread": {"id": tid}, "cwd": params["cwd"], "sandbox": {"type": params["sandbox"]}}
                if method == "turn/start":
                    turn_starts.append(params)
                    tid = params["threadId"]
                    q = client._thread_queues[tid]
                    q.put({"method": "item/completed", "params": {"threadId": tid, "turnId": "t1", "item": {"type": "agentMessage", "phase": "final_answer", "text": f"ok-{tid}"}}})
                    q.put({"method": "turn/completed", "params": {"threadId": tid, "turn": {"id": "t1", "status": "completed"}}})
                    return {"turn": {"id": "t1"}}
                return {}

            with (
                mock.patch.object(client, "ensure_started"),
                mock.patch.object(client, "_request", side_effect=fake_request),
            ):
                # 1. Default ephemeral=True + same session_key in proj_a reuses single thread
                r1 = client.ask(prompt="step 1", cwd=str(proj_a), session_key="design-doc")
                r2 = client.ask(prompt="step 2", cwd=str(proj_a), session_key="design-doc")
                self.assertEqual(r1["thread_id"], "thr-1")
                self.assertEqual(r2["thread_id"], "thr-1")
                self.assertTrue(thread_starts[0]["ephemeral"])

                # 2. Different session_key or different project allocates separate threads
                r3 = client.ask(prompt="other topic", cwd=str(proj_a), session_key="bugfix")
                r4 = client.ask(prompt="beta task", cwd=str(proj_b), session_key="design-doc")
                self.assertEqual(r3["thread_id"], "thr-2")
                self.assertEqual(r4["thread_id"], "thr-3")

                # 3. CODEX_PERSIST_THREADS=1 flips ephemeral to False
                with mock.patch.dict(os.environ, {"CODEX_PERSIST_THREADS": "1"}):
                    r5 = client.ask(prompt="persist", cwd=str(proj_b), session_key="persist-one")
                self.assertEqual(r5["thread_id"], "thr-4")
                self.assertFalse(thread_starts[-1]["ephemeral"])

            # Verify external provider thread also tracks project + session_key
            class FakeSSEResponse:
                status = 200
                def __iter__(self):
                    return iter([
                        b'data: {"choices":[{"delta":{"content":"ds reply"}}]}\n',
                        b"data: [DONE]\n",
                    ])
                def __enter__(self): return self
                def __exit__(self, *args): return False

            with mock.patch("codex_mcp.providers.urllib.request.urlopen", return_value=FakeSSEResponse()):
                ds1 = client.ask(prompt="ds 1", cwd=str(proj_a), model="deepseek/deepseek-chat", session_key="review")
                ds2 = client.ask(prompt="ds 2", cwd=str(proj_a), model="deepseek/deepseek-chat", session_key="review")
            self.assertEqual(ds1["thread_id"], ds2["thread_id"])

            # Verify manage_threads("list") includes project/session_key/ephemeral and close_project removes only proj_a
            listed = client.manage_threads("list")
            self.assertEqual(listed["count"], 5)
            closed_proj = client.manage_threads("close_project", project="alpha-app")
            self.assertEqual(closed_proj["closed_count"], 3)
            remaining = client.manage_threads("list")
            self.assertEqual(remaining["count"], 2)
            self.assertTrue(all(t["project"] == "beta-app" for t in remaining["threads"]))

            # Wait briefly for async telemetry flush before checking and cleanup
            deadline = time.monotonic() + 2.0
            snap = client.telemetry.get_snapshot()
            while (snap["stats"]["total_calls"] < 7 or snap["active_calls"]) and time.monotonic() < deadline:
                time.sleep(0.01)
                snap = client.telemetry.get_snapshot()
            self.assertEqual(snap["stats"]["total_calls"], 7)
            self.assertEqual(snap["history"][0]["project"], "alpha-app")
            self.assertEqual(snap["history"][0]["session_key"], "review")
            client.shutdown()

    def test_fetch_remote_models_parses_dedupes_and_masks_errors(self) -> None:
        from codex_mcp.providers import ProviderManager, ProviderStore

        class FakeModelsResp:
            status = 200
            def read(self):
                return json.dumps({
                    "object": "list",
                    "data": [
                        {"id": "claude-sonnet-4"},
                        {"id": "deepseek-v4-pro"},
                        {"id": "claude-sonnet-4"},
                        {"id": "gpt-5.4"},
                    ],
                }).encode("utf-8")
            def __enter__(self): return self
            def __exit__(self, *args): return False

        with tempfile.TemporaryDirectory() as tmp:
            store = ProviderStore(Path(tmp) / "providers.json")
            mgr = ProviderManager(store=store)
            draft = {
                "id": "haitai",
                "name": "HAITAI",
                "base_url": "https://ht.example.com:3000/v1",
                "api_key": "sk-secret-relay-key-9999",
            }
            with mock.patch("codex_mcp.providers.urllib.request.urlopen", return_value=FakeModelsResp()):
                res = mgr.manage("fetch_models", provider=draft)
            self.assertEqual(res["action"], "fetch_models")
            self.assertTrue(res["ok"])
            self.assertEqual(res["count"], 3)
            self.assertEqual(res["models"], ["claude-sonnet-4", "deepseek-v4-pro", "gpt-5.4"])

            # Error text must mask secret key
            with mock.patch(
                "codex_mcp.providers.urllib.request.urlopen",
                side_effect=RuntimeError("Bearer sk-secret-relay-key-9999 refused"),
            ):
                err_res = mgr.manage("fetch_models", provider=draft)
            self.assertFalse(err_res["ok"])
            self.assertNotIn("sk-secret-relay-key-9999", err_res["message"])
            self.assertIn("sk-s****9999", err_res["message"])

    def test_ssl_context_deepseek_balance_and_extensible_settings(self) -> None:
        import ssl
        from codex_mcp.providers import ProviderManager, ProviderStore, _build_ssl_context
        from codex_mcp.settings import SettingsStore

        default_ctx = _build_ssl_context(insecure_skip_verify=False)
        self.assertEqual(default_ctx.verify_mode, ssl.CERT_REQUIRED)
        strict_flag = getattr(ssl, "VERIFY_X509_STRICT", 0)
        if strict_flag:
            self.assertEqual(default_ctx.verify_flags & strict_flag, 0)

        insecure_ctx = _build_ssl_context(insecure_skip_verify=True)
        self.assertEqual(insecure_ctx.verify_mode, ssl.CERT_NONE)
        self.assertFalse(insecure_ctx.check_hostname)

        class FakeBalanceResp:
            status = 200
            def read(self):
                return json.dumps({
                    "is_available": True,
                    "balance_infos": [
                        {"currency": "CNY", "total_balance": "42.50", "granted_balance": "2.50", "topped_up_balance": "40.00"}
                    ],
                }).encode("utf-8")
            def __enter__(self): return self
            def __exit__(self, *args): return False

        with tempfile.TemporaryDirectory() as tmp:
            pstore = ProviderStore(Path(tmp) / "providers.json")
            pstore.upsert({
                "id": "deepseek",
                "name": "DeepSeek 官方",
                "base_url": "https://api.deepseek.com",
                "api_key": "sk-ds-balance-secret-7777",
                "models": ["deepseek-chat"],
            })
            mgr = ProviderManager(store=pstore)
            with mock.patch("codex_mcp.providers.urllib.request.urlopen", return_value=FakeBalanceResp()):
                bal = mgr.get_deepseek_balance()
            self.assertTrue(bal["available"])
            self.assertEqual(bal["balances"][0]["total_balance"], "42.50")

            sstore = SettingsStore(Path(tmp) / "settings.json")
            self.assertTrue(sstore.get_bool("fresh_quota_on_open"))
            sstore.update({"show_deepseek_balance": False, "ephemeral_threads": False})
            reloaded = SettingsStore(Path(tmp) / "settings.json")
            self.assertFalse(reloaded.get_bool("show_deepseek_balance"))
            self.assertFalse(reloaded.get_bool("ephemeral_threads"))
            with self.assertRaises(ValueError):
                reloaded.update({"unknown_toggle": True})

            client = codex_client.CodexAppServerClient()
            client.settings = reloaded
            with mock.patch.dict(os.environ, {"CODEX_PERSIST_THREADS": ""}):
                self.assertTrue(client._persist_threads())
            client.shutdown()

    def test_agent_tools_sandbox_and_path_boundary(self) -> None:
        from codex_mcp.agent_tools import execute_workspace_tool, get_tool_schemas

        self.assertEqual([t["function"]["name"] for t in get_tool_schemas("read-only")], ["list_dir", "read_file", "search_files"])
        self.assertEqual(
            [t["function"]["name"] for t in get_tool_schemas("workspace-write")],
            ["list_dir", "read_file", "search_files", "write_file", "edit_file", "delete_file", "run_command"],
        )
        self.assertNotIn(
            "run_command",
            [t["function"]["name"] for t in get_tool_schemas("workspace-write", allow_run_command=False)],
        )

        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            (root / "src").mkdir()
            (root / "src" / "app.py").write_text("VALUE = 1\nVALUE_2 = 1\n", encoding="utf-8")
            (root / "blob.bin").write_bytes(b"\x00\x01\x02")
            (root / ".git").mkdir()
            (root / ".git" / "config").write_text("[core]\n", encoding="utf-8")

            listed, kind, _ = execute_workspace_tool("list_dir", {"path": "."}, cwd=tmp, sandbox="read-only")
            self.assertEqual(kind, "plan")
            self.assertIn("src/", listed)

            read_out, _, _ = execute_workspace_tool("read_file", {"path": "src/app.py"}, cwd=tmp, sandbox="read-only")
            self.assertIn("1: VALUE = 1", read_out)

            search_out, skind, _ = execute_workspace_tool("search_files", {"pattern": "VALUE = 1", "glob": "*.py"}, cwd=tmp, sandbox="read-only")
            self.assertEqual(skind, "webSearch")
            self.assertIn("src/app.py:1: VALUE = 1", search_out)

            # Binary file & path escape & .git protection must fail safely
            bin_err, _, _ = execute_workspace_tool("read_file", {"path": "blob.bin"}, cwd=tmp, sandbox="read-only")
            self.assertIn("binary", json.loads(bin_err)["error"].lower())
            esc_err, _, _ = execute_workspace_tool("read_file", {"path": "../outside.txt"}, cwd=tmp, sandbox="read-only")
            self.assertIn("escapes", json.loads(esc_err)["error"].lower())
            git_err, _, _ = execute_workspace_tool("write_file", {"path": ".git/hooks/pre-commit", "content": "echo hi"}, cwd=tmp, sandbox="workspace-write")
            self.assertIn(".git", json.loads(git_err)["error"])

            # Write tools blocked in read-only sandbox
            blocked, bkind, _ = execute_workspace_tool("write_file", {"path": "x.txt", "content": "hi"}, cwd=tmp, sandbox="read-only")
            self.assertEqual(bkind, "fileChange")
            self.assertIn("blocked", json.loads(blocked)["error"].lower())
            self.assertFalse((root / "x.txt").exists())

            # Write, ambiguous vs exact edit, and run_command in workspace-write
            w_out, w_kind, _ = execute_workspace_tool("write_file", {"path": "sub/note.txt", "content": "alpha\nbeta\n"}, cwd=tmp, sandbox="workspace-write")
            self.assertEqual(w_kind, "fileChange")
            self.assertTrue(json.loads(w_out)["ok"])

            ambig_out, _, _ = execute_workspace_tool("edit_file", {"path": "src/app.py", "old_text": "= 1", "new_text": "= 2"}, cwd=tmp, sandbox="workspace-write")
            self.assertIn("matched 2 times", json.loads(ambig_out)["error"])

            ed_out, ed_kind, _ = execute_workspace_tool("edit_file", {"path": "src/app.py", "old_text": "VALUE = 1", "new_text": "VALUE = 42"}, cwd=tmp, sandbox="workspace-write")
            self.assertEqual(ed_kind, "fileChange")
            self.assertTrue(json.loads(ed_out)["ok"])
            self.assertIn("VALUE = 42", (root / "src" / "app.py").read_text(encoding="utf-8"))

            cmd_out, cmd_kind, _ = execute_workspace_tool(
                "run_command",
                {"command": f'"{sys.executable}" -c "import pathlib; print(len(pathlib.Path(\'sub/note.txt\').read_text()))"'},
                cwd=tmp,
                sandbox="workspace-write",
            )
            self.assertEqual(cmd_kind, "commandExecution")
            cmd_json = json.loads(cmd_out)
            self.assertEqual(cmd_json["exit_code"], 0)
            self.assertIn("11", cmd_json["stdout"])

            # delete_file removes files safely and blocks directories
            del_dir_err, _, _ = execute_workspace_tool("delete_file", {"path": "sub"}, cwd=tmp, sandbox="workspace-write")
            self.assertIn("directory", json.loads(del_dir_err)["error"].lower())
            del_ok, _, _ = execute_workspace_tool("delete_file", {"path": "sub/note.txt"}, cwd=tmp, sandbox="workspace-write")
            self.assertTrue(json.loads(del_ok)["deleted"])
            self.assertFalse((root / "sub" / "note.txt").exists())

            # Dangerous commands and allow_run_command=False are blocked
            danger_out, _, _ = execute_workspace_tool("run_command", {"command": "git push --force origin main"}, cwd=tmp, sandbox="workspace-write")
            self.assertIn("blocked", json.loads(danger_out)["error"].lower())
            no_cmd_out, _, _ = execute_workspace_tool("run_command", {"command": "echo hi"}, cwd=tmp, sandbox="workspace-write", allow_run_command=False)
            self.assertIn("disabled", json.loads(no_cmd_out)["error"].lower())

            # Cancellable subprocess aborts quickly when cancel_check flips True
            started = time.monotonic()
            checks = 0
            def flip_cancel():
                nonlocal checks
                checks += 1
                return checks >= 2

            with self.assertRaises(InterruptedError):
                execute_workspace_tool(
                    "run_command",
                    {"command": f'"{sys.executable}" -c "import time; time.sleep(15)"'},
                    cwd=tmp,
                    sandbox="workspace-write",
                    cancel_check=flip_cancel,
                )
            self.assertLess(time.monotonic() - started, 4.0)

    def test_third_party_tool_calling_loop_read_and_write_tasks(self) -> None:
        import io
        import urllib.error
        from codex_mcp.providers import ProviderManager, ProviderStore

        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            repo = root / "repo"
            repo.mkdir()
            subprocess.run(["git", "init"], cwd=repo, check=True, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
            subprocess.run(["git", "config", "user.email", "test@example.com"], cwd=repo, check=True)
            subprocess.run(["git", "config", "user.name", "Test"], cwd=repo, check=True)
            target_file = repo / "calc.py"
            target_file.write_text("def add(a, b):\n    return a - b\n", encoding="utf-8")
            subprocess.run(["git", "add", "."], cwd=repo, check=True)
            subprocess.run(["git", "commit", "-m", "init"], cwd=repo, check=True, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)

            pstore = ProviderStore(root / "providers.json")
            pstore.upsert({
                "id": "deepseek",
                "name": "DeepSeek 官方",
                "base_url": "https://api.deepseek.com",
                "api_key": "sk-ds-tools-test-8888",
                "models": ["deepseek-reasoner", "deepseek-chat"],
            })
            client = codex_client.CodexAppServerClient(sys.executable)
            client.telemetry = codex_client.TelemetryStore(root / "telemetry.jsonl")
            client._jobs_path = root / "jobs.json"
            client._jobs.clear()
            client._finished_jobs.clear()
            client._job_events.clear()
            client.providers = ProviderManager(store=pstore, telemetry=client.telemetry)

            def make_sse(chunks: list[dict]):
                lines = [f"data: {json.dumps(c)}\n".encode("utf-8") for c in chunks]
                lines.append(b"data: [DONE]\n")
                class Resp:
                    def __iter__(self): return iter(lines)
                    def __enter__(self): return self
                    def __exit__(self, *args): return False
                return Resp()

            seen_requests: list[dict] = []

            # 1) Read-only ask with explicit cwd executes read_file tool then answers
            ask_round = 0
            def fake_urlopen_ask(req, timeout=None, context=None):
                nonlocal ask_round
                payload = json.loads(req.data.decode("utf-8"))
                seen_requests.append(payload)
                ask_round += 1
                if ask_round == 1:
                    return make_sse([
                        {"choices": [{"delta": {"reasoning_content": "Inspecting calc.py...", "tool_calls": [{"index": 0, "id": "tc_1", "type": "function", "function": {"name": "read_file", "arguments": "{\"path\": \"calc.py\"}"}}]}}]},
                        {"usage": {"prompt_tokens": 10, "completion_tokens": 8, "total_tokens": 18}},
                    ])
                return make_sse([
                    {"choices": [{"delta": {"content": "calc.py subtracts instead of adding."}}]},
                    {"usage": {"prompt_tokens": 25, "completion_tokens": 7, "total_tokens": 32}},
                ])

            with mock.patch("codex_mcp.providers.urllib.request.urlopen", side_effect=fake_urlopen_ask):
                ask_res = client.ask(prompt="Check calc.py bug", model="deepseek/deepseek-reasoner", cwd=str(repo))
            self.assertEqual(ask_res["sandbox"], "read-only")
            self.assertEqual(ask_res["tool_calls_count"], 1)
            self.assertEqual(ask_res["token_usage"]["total_tokens"], 50)
            self.assertIn("tools", seen_requests[0])
            self.assertEqual([t["function"]["name"] for t in seen_requests[0]["tools"]], ["list_dir", "read_file", "search_files"])
            # DeepSeek thinking mode reasoning_content preserved on assistant tool_call turn
            self.assertEqual(seen_requests[1]["messages"][-2]["reasoning_content"], "Inspecting calc.py...")

            # 2) workspace-write run_task modifies file, runs command, and produces Git audit
            seen_requests.clear()
            task_round = 0
            def fake_urlopen_task(req, timeout=None, context=None):
                nonlocal task_round
                payload = json.loads(req.data.decode("utf-8"))
                seen_requests.append(payload)
                task_round += 1
                if task_round == 1:
                    return make_sse([
                        {"choices": [{"delta": {"tool_calls": [{"index": 0, "id": "tc_edit", "type": "function", "function": {"name": "edit_file", "arguments": json.dumps({"path": "calc.py", "old_text": "return a - b", "new_text": "return a + b"})}}]}}]},
                        {"usage": {"prompt_tokens": 15, "completion_tokens": 12, "total_tokens": 27}},
                    ])
                if task_round == 2:
                    return make_sse([
                        {"choices": [{"delta": {"tool_calls": [{"index": 0, "id": "tc_cmd", "type": "function", "function": {"name": "run_command", "arguments": json.dumps({"command": f'"{sys.executable}" -B -c "import calc; assert calc.add(2, 3) == 5"'})}}]}}]},
                        {"usage": {"prompt_tokens": 30, "completion_tokens": 10, "total_tokens": 40}},
                    ])
                return make_sse([
                    {"choices": [{"delta": {"content": "Fixed calc.add and verified assertion."}}]},
                    {"usage": {"prompt_tokens": 45, "completion_tokens": 9, "total_tokens": 54}},
                ])

            milestones: list[tuple[str, str]] = []
            with mock.patch("codex_mcp.providers.urllib.request.urlopen", side_effect=fake_urlopen_task):
                task_res = client.run_task(
                    prompt="Fix calc.add and test it",
                    cwd=str(repo),
                    model="deepseek/deepseek-chat",
                    session_key="fix-calc",
                    milestone_cb=lambda k, l: milestones.append((k, l)),
                )
            self.assertEqual(task_res["sandbox"], "workspace-write")
            self.assertEqual(task_res["tool_calls_count"], 2)
            self.assertEqual(task_res["token_usage"]["total_tokens"], 121)
            self.assertIn("return a + b", target_file.read_text(encoding="utf-8"))
            self.assertEqual(task_res["changed_files"], [{"path": "calc.py", "status": "M"}])
            self.assertIn("calc.py", task_res["diff_stat"])
            self.assertIn("fileChange", [m[0] for m in milestones])
            self.assertIn("commandExecution", [m[0] for m in milestones])

            # 3) HTTP 400 unsupported tools: read-only degrades gracefully, workspace-write raises clear error
            def fake_400_tools(req, timeout=None, context=None):
                payload = json.loads(req.data.decode("utf-8"))
                if "tools" in payload:
                    raise urllib.error.HTTPError(
                        req.full_url, 400, "Bad Request", {},
                        io.BytesIO(b'{"error":{"message":"tools parameter is not supported by this model"}}'),
                    )
                return make_sse([{"choices": [{"delta": {"content": "Plain fallback answer."}}]}])

            with mock.patch("codex_mcp.providers.urllib.request.urlopen", side_effect=fake_400_tools):
                fallback_res = client.ask(prompt="Review architecture", model="deepseek/deepseek-chat", cwd=str(repo))
                self.assertEqual(fallback_res["text"], "Plain fallback answer.")
                with self.assertRaisesRegex(RuntimeError, "does not support OpenAI 'tools'"):
                    client.run_task(prompt="Modify code", cwd=str(repo), model="deepseek/deepseek-chat")

            client.shutdown()

    def test_v320_non_sse_compaction_tool_mode_and_settings_gates(self) -> None:
        from codex_mcp.providers import ProviderManager, ProviderStore, _compact_tool_history
        from codex_mcp.settings import SettingsStore

        # 1) Old tool output compaction folds large older results while keeping recent ones intact
        msgs = [{"role": "user", "content": "inspect"}]
        for i in range(8):
            msgs.append({"role": "assistant", "content": "", "tool_calls": [{"id": f"c{i}"}]})
            msgs.append({"role": "tool", "tool_call_id": f"c{i}", "content": f"R{i}-" + ("X" * 1000)})
        compacted = _compact_tool_history(msgs, keep_recent_tool_msgs=6, max_old_chars=800)
        tool_msgs = [m for m in compacted if m.get("role") == "tool"]
        self.assertIn("compacted", tool_msgs[0]["content"])
        self.assertIn("compacted", tool_msgs[1]["content"])
        self.assertEqual(len(tool_msgs[2]["content"]), 1003)

        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            repo = root / "ws"
            repo.mkdir()
            (repo / "hello.txt").write_text("world\n", encoding="utf-8")

            pstore = ProviderStore(root / "providers.json")
            saved = pstore.upsert({
                "id": "relayjson",
                "name": "Relay JSON",
                "base_url": "https://relay.example.com/v1",
                "api_key": "sk-relay-json-1111",
                "models": ["model-a"],
                "tool_mode": "write_no_cmd",
                "max_tool_rounds": 12,
            })
            self.assertEqual(saved["tool_mode"], "write_no_cmd")
            self.assertEqual(saved["max_tool_rounds"], 12)

            client = codex_client.CodexAppServerClient(sys.executable)
            client.telemetry = codex_client.TelemetryStore(root / "telemetry.jsonl")
            client.settings = SettingsStore(root / "settings.json")
            client._jobs_path = root / "jobs.json"
            client._jobs.clear()
            client._finished_jobs.clear()
            client._job_events.clear()
            client.providers = ProviderManager(store=pstore, telemetry=client.telemetry)

            # 2) Non-SSE application/json fallback handles tool_calls & verifies write_no_cmd omits run_command
            json_round = 0
            seen_tools: list[list[str]] = []

            class FakeJsonResp:
                def __init__(self, payload: dict):
                    self.headers = {"Content-Type": "application/json; charset=utf-8"}
                    self._raw = json.dumps(payload).encode("utf-8")
                def read(self): return self._raw
                def __enter__(self): return self
                def __exit__(self, *args): return False

            def fake_json_urlopen(req, timeout=None, context=None):
                nonlocal json_round
                body = json.loads(req.data.decode("utf-8"))
                if "tools" in body:
                    seen_tools.append([t["function"]["name"] for t in body["tools"]])
                json_round += 1
                if json_round == 1:
                    return FakeJsonResp({
                        "choices": [{
                            "message": {
                                "role": "assistant",
                                "content": "",
                                "tool_calls": [{
                                    "id": "call_json_1",
                                    "type": "function",
                                    "function": {"name": "write_file", "arguments": json.dumps({"path": "out.txt", "content": "created via json"})},
                                }],
                            }
                        }],
                        "usage": {"prompt_tokens": 12, "completion_tokens": 6, "total_tokens": 18},
                    })
                return FakeJsonResp({
                    "choices": [{"message": {"role": "assistant", "content": "Created out.txt via non-SSE JSON response."}}],
                    "usage": {"prompt_tokens": 20, "completion_tokens": 8, "total_tokens": 28},
                })

            with mock.patch("codex_mcp.providers.urllib.request.urlopen", side_effect=fake_json_urlopen):
                res = client.run_task(prompt="Create out.txt", cwd=str(repo), model="relayjson/model-a")
            self.assertEqual(res["text"], "Created out.txt via non-SSE JSON response.")
            self.assertEqual((repo / "out.txt").read_text(encoding="utf-8"), "created via json")
            self.assertNotIn("run_command", seen_tools[0])
            self.assertIn("delete_file", seen_tools[0])

            # 3) Provider tool_mode read_only / disabled blocks workspace-write cleanly
            pstore.upsert({"id": "relayjson", "name": "Relay JSON", "base_url": "https://relay.example.com/v1", "models": ["model-a"], "tool_mode": "read_only"})
            with self.assertRaisesRegex(RuntimeError, "tool_mode='read_only'"):
                client.run_task(prompt="edit", cwd=str(repo), model="relayjson/model-a")

            pstore.upsert({"id": "relayjson", "name": "Relay JSON", "base_url": "https://relay.example.com/v1", "models": ["model-a"], "tool_mode": "auto"})
            # 4) Global settings gate blocks workspace-write when disabled
            client.settings.update({"allow_external_workspace_write": False})
            with self.assertRaisesRegex(ValueError, "allow_external_workspace_write"):
                client.run_task(prompt="edit", cwd=str(repo), model="relayjson/model-a")

            client.shutdown()

    def test_edit_file_crlf_preservation_and_lf_fallback(self) -> None:
        from codex_mcp.agent_tools import execute_workspace_tool

        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            target = root / "win_sample.py"
            with target.open("w", encoding="utf-8", newline="") as fh:
                fh.write("line1\r\nline2\r\nline3\r\n")

            out, _, _ = execute_workspace_tool(
                "edit_file",
                {"path": "win_sample.py", "old_text": "line1\nline2", "new_text": "line1\nline2_updated"},
                cwd=tmp,
                sandbox="workspace-write",
            )
            self.assertTrue(json.loads(out)["ok"])
            with target.open("rb") as fh:
                raw = fh.read()
            self.assertEqual(raw, b"line1\r\nline2_updated\r\nline3\r\n")

    def test_session_and_ext_thread_persistence_across_restarts(self) -> None:
        from codex_mcp.providers import ProviderManager, ProviderStore
        from codex_mcp.settings import SettingsStore

        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            repo = root / "proj"
            repo.mkdir()

            def build_client() -> codex_client.CodexAppServerClient:
                c = codex_client.CodexAppServerClient(sys.executable)
                c.telemetry = codex_client.TelemetryStore(root / "telemetry.jsonl")
                c.settings = SettingsStore(root / "settings.json")
                c._jobs_path = root / "jobs.json"
                c._jobs.clear()
                c._finished_jobs.clear()
                c._job_events.clear()
                pstore = ProviderStore(root / "providers.json")
                pstore.upsert({
                    "id": "deepseek",
                    "name": "DeepSeek 官方",
                    "base_url": "https://api.deepseek.com",
                    "api_key": "sk-ds-persist-9999",
                    "models": ["deepseek-chat"],
                })
                c.providers = ProviderManager(store=pstore, telemetry=c.telemetry)
                return c

            def fake_sse_reply(text: str):
                lines = [
                    f"data: {json.dumps({'choices': [{'delta': {'content': text}}]})}\n".encode("utf-8"),
                    b"data: [DONE]\n",
                ]
                class Resp:
                    def __iter__(self): return iter(lines)
                    def __enter__(self): return self
                    def __exit__(self, *args): return False
                return Resp()

            c1 = build_client()
            with mock.patch("codex_mcp.providers.urllib.request.urlopen", return_value=fake_sse_reply("Turn 1 answer.")):
                res1 = c1.ask(prompt="Start multi-turn", cwd=str(repo), model="deepseek/deepseek-chat", session_key="persist-demo")
            c1.shutdown()

            # Recreate client/ProviderManager cleanly (simulates MCP server restart)
            c2 = build_client()
            try:
                seen_msgs: list[list[dict]] = []
                def fake_sse_followup(req, timeout=None, context=None):
                    seen_msgs.append(json.loads(req.data.decode("utf-8"))["messages"])
                    return fake_sse_reply("Turn 2 answer.")

                # Resuming via explicit thread_id or session_key works seamlessly after restart
                with mock.patch("codex_mcp.providers.urllib.request.urlopen", side_effect=fake_sse_followup):
                    res2 = c2.ask(prompt="Continue multi-turn", cwd=str(repo), model="deepseek/deepseek-chat", session_key="persist-demo")
                self.assertEqual(res2["thread_id"], res1["thread_id"])
                self.assertEqual(len(seen_msgs[0]), 4)
                self.assertEqual(seen_msgs[0][0]["role"], "system")
                self.assertEqual(seen_msgs[0][2]["content"], "Turn 1 answer.")

                # Persisted official thread mapping recovers transparently if thread/resume reports unresumable
                with c2._state_lock:
                    c2._ensure_sessions_loaded_locked()
                    scope = c2._session_scope_key("codex", str(repo), "official-demo")
                    c2._session_threads[scope] = "stale-official-tid"
                    c2._session_meta[scope] = {"thread_id": "stale-official-tid", "updated_at": time.time(), "ephemeral": False}
                    c2._save_sessions_locked()

                seen_thread_ids: list[str | None] = []
                def fake_exec_turn(*, thread_id=None, **kwargs):
                    seen_thread_ids.append(thread_id)
                    if thread_id == "stale-official-tid":
                        raise RuntimeError("Thread 'stale-official-tid' is not active or could not be resumed: missing")
                    return {"status": "completed", "thread_id": "fresh-official-tid", "turn_id": "t1", "model": "gpt-6.2-sol", "reasoning_effort": "medium", "sandbox": "workspace-write", "cwd": str(repo), "duration_ms": 10, "token_usage": None, "text": "Recovered."}

                with mock.patch.object(c2, "_execute_turn", side_effect=fake_exec_turn):
                    rec_res = c2.run_task(prompt="Work after restart", cwd=str(repo), session_key="official-demo")
                self.assertEqual(seen_thread_ids, ["stale-official-tid", None])
                self.assertEqual(rec_res["thread_id"], "fresh-official-tid")
            finally:
                c2.shutdown()


class TestDomBridgeOptIn(unittest.TestCase):
    def test_dom_bridge_disabled_by_default_preserves_antigravity_entrypoints(self):
        with mock.patch.dict(os.environ, {"CODEX_DOM_BRIDGE": ""}, clear=False):
            tools = {t["name"]: t for t in run_server._build_tools()}
            self.assertIn("com.google.antigravity/ui", tools["codex_open_monitor"]["_meta"])
            self.assertIn("com.google.antigravity/ui", tools["codex_open_status"]["_meta"])

    def test_dom_bridge_enabled_hides_duplicate_entrypoints_and_imports_bridge(self):
        import local_bridge

        with mock.patch.dict(os.environ, {"CODEX_DOM_BRIDGE": "1"}, clear=False):
            tools = {t["name"]: t for t in run_server._build_tools()}
            self.assertNotIn("com.google.antigravity/ui", tools["codex_open_monitor"]["_meta"])
            self.assertNotIn("com.google.antigravity/ui", tools["codex_open_status"]["_meta"])
        self.assertTrue(callable(local_bridge.start_local_bridge))


class TestCoreEnhancements(unittest.TestCase):
    def test_macos_chatgpt_bundled_codex_discovery(self):
        from codex_mcp import discovery

        bundled = "/Applications/ChatGPT.app/Contents/Resources/codex-cli/CodexCLI.app/Contents/MacOS/codex"
        with (
            mock.patch.object(discovery.sys, "platform", "darwin"),
            mock.patch.object(discovery.shutil, "which", return_value=None),
            mock.patch.object(discovery.os.path, "isfile", side_effect=lambda p: p == bundled),
            mock.patch.dict(os.environ, {"CODEX_BIN": ""}, clear=False),
        ):
            self.assertEqual(discovery.find_codex_exe(), os.path.normpath(bundled))

    def test_danger_full_access_option_preserves_workspace_write_default(self):
        from codex_mcp import agent_tools

        tools = {t["name"]: t for t in run_server._build_tools()}
        for name in ("codex_run_task", "codex_start_task"):
            sb = tools[name]["inputSchema"]["properties"]["sandbox"]
            self.assertEqual(sb["default"], "workspace-write")
            self.assertIn("danger-full-access", sb["enum"])
        schemas = agent_tools.get_tool_schemas("danger-full-access")
        tool_names = {s["function"]["name"] for s in schemas}
        self.assertIn("write_file", tool_names)
        self.assertIn("run_command", tool_names)

    def test_telemetry_limits_configurable_via_env(self):
        from codex_mcp.telemetry import TelemetryStore

        with tempfile.TemporaryDirectory() as tmp:
            tpath = Path(tmp) / "telemetry.jsonl"
            env = {
                "CODEX_TELEMETRY_PROMPT_LIMIT": "1000",
                "CODEX_TELEMETRY_SUMMARY_LIMIT": "2000",
                "CODEX_TELEMETRY_STEP_DETAIL_LIMIT": "1800",
                "CODEX_TELEMETRY_MAX_STEPS": "20",
            }
            with mock.patch.dict(os.environ, env, clear=False):
                store = TelemetryStore(path=tpath)
                cid = store.start_call(
                    tool="codex_ask", model="gpt-6.2-sol", reasoning_effort="medium",
                    sandbox="read-only", cwd=tmp, prompt="p" * 800,
                )
                for idx in range(18):
                    store.record_step(cid, "tool", f"step-{idx}", detail="d" * 1500)
                rec = store.finish_call(cid, status="completed", summary_preview="s" * 1500)
            self.assertEqual(len(rec["prompt_preview"]), 800)
            self.assertEqual(len(rec["summary_preview"]), 1500)
            self.assertEqual(len(rec["steps"]), 18)
            self.assertEqual(len(rec["steps"][-1]["detail"]), 1500)


if __name__ == "__main__":
    unittest.main()
