"""Thread-safe active call tracker and cached local JSONL telemetry store."""

from __future__ import annotations

from datetime import datetime, timedelta, timezone
import hashlib
import json
import math
import os
from pathlib import Path
import tempfile
import threading
import time
from typing import Any
import uuid


def _normalize_token_usage(raw: dict[str, Any] | None) -> dict[str, int] | None:
    if not isinstance(raw, dict):
        return None
    input_tokens = int(raw.get("inputTokens") or raw.get("input_tokens") or 0)
    cached_tokens = int(raw.get("cachedInputTokens") or raw.get("cached_input_tokens") or 0)
    output_tokens = int(raw.get("outputTokens") or raw.get("output_tokens") or 0)
    reasoning_tokens = int(raw.get("reasoningOutputTokens") or raw.get("reasoning_output_tokens") or 0)
    total_tokens = int(raw.get("totalTokens") or raw.get("total_tokens") or (input_tokens + output_tokens))
    return {
        "input_tokens": input_tokens,
        "cached_input_tokens": cached_tokens,
        "output_tokens": output_tokens,
        "reasoning_output_tokens": reasoning_tokens,
        "total_tokens": total_tokens,
    }


class TelemetryStore:
    """Thread-safe active call tracker and persistent local JSONL call history store."""

    MAX_RECORDS = 2000
    TRIM_THRESHOLD = 2200
    MAX_CHANGED_FILES = 50
    SNAPSHOT_CHANGED_FILES = 30
    MAX_RECORD_BYTES = 32 * 1024

    @staticmethod
    def _compact_record(
        record: dict[str, Any], *, max_changed_files: int = 50, max_summary: int = 600,
        max_prompt: int = 500, max_diff: int = 1500, max_steps: int = 8,
    ) -> dict[str, Any]:
        compact = dict(record)
        files = record.get("changed_files")
        if isinstance(files, list) and files:
            total = record.get("changed_files_total")
            compact["changed_files"] = files[:max_changed_files]
            compact["changed_files_total"] = max(total if type(total) is int else 0, len(files))
        for key, limit in (("prompt_preview", max_prompt), ("summary_preview", max_summary),
                           ("diff_stat", max_diff), ("error", 1000)):
            value = record.get(key)
            if isinstance(value, str):
                compact[key] = value[:limit]
        steps = record.get("steps")
        if isinstance(steps, list):
            compact["steps"] = []
            for step in steps[max(0, len(steps) - max_steps):]:
                if isinstance(step, dict):
                    step = dict(step)
                    for key, limit in (("label", 240), ("detail", 400)):
                        if isinstance(step.get(key), str):
                            step[key] = step[key][:limit]
                compact["steps"].append(step)
        return compact

    def __init__(self, path: Path | None = None) -> None:
        env_path = os.environ.get("CODEX_TELEMETRY_FILE", "").strip()
        self.path = path or (
            Path(env_path) if env_path else (Path.home() / ".gemini" / "config" / "codex-mcp-telemetry.jsonl")
        )
        self.enabled = os.environ.get("CODEX_TELEMETRY", "1").lower() not in {"0", "false", "no"}
        self.include_content = os.environ.get("CODEX_TELEMETRY_CONTENT", "1").lower() not in {"0", "false", "no"}
        self._lock = threading.Lock()
        self._active: dict[str, dict[str, Any]] = {}
        self._cached_sig: tuple[int, int] | None = None
        self._cached_records: list[dict[str, Any]] = []

    def start_call(
        self,
        *,
        tool: str,
        model: str | None,
        reasoning_effort: str | None,
        sandbox: str,
        cwd: str,
        prompt: str,
        thread_id: str | None = None,
        job_id: str | None = None,
        provider: str = "codex",
        provider_kind: str = "official",
        project: str = "",
        session_key: str | None = None,
    ) -> str:
        call_id = uuid.uuid4().hex[:12]
        now_dt = datetime.now().astimezone()
        now_mono = time.monotonic()
        entry: dict[str, Any] = {
            "call_id": call_id,
            "job_id": job_id,
            "tool": tool,
            "status": "running",
            "timestamp": now_dt.isoformat(timespec="milliseconds"),
            "started_mono": now_mono,
            "last_activity_mono": now_mono,
            "provider": provider or "codex",
            "provider_kind": provider_kind or "official",
            "project": project or "",
            "session_key": session_key or None,
            "model": model,
            "reasoning_effort": reasoning_effort,
            "sandbox": sandbox,
            "cwd": cwd,
            "thread_id": thread_id,
            "prompt_preview": (prompt or "")[:240] if self.include_content else "",
            "progress_note": "initializing",
            "steps": [],
        }
        with self._lock:
            self._active[call_id] = entry
        return call_id

    def update_call(self, call_id: str, **fields: Any) -> None:
        with self._lock:
            entry = self._active.get(call_id)
            if not entry:
                return
            entry["last_activity_mono"] = time.monotonic()
            if not self.include_content:
                fields.pop("progress_note", None)
            for k, v in fields.items():
                if v is not None:
                    entry[k] = v

    def action(self, call_id, kind, event, step_id=None):
        with self._lock:
            entry = self._active.get(call_id)
            if entry is None:
                return
            active = entry.setdefault("actions", {})
            if event == "start":
                active[step_id or "tool"] = kind
            else:
                active.pop(step_id or "tool", None)
            entry["phase"] = next(reversed(active.values()), "processing")
            entry["seq"] = entry.get("seq", 0) + 1
            entry["event"] = event

    def record_step(
        self, call_id: str, kind: str = "info", label: str = "", *,
        state: str = "done", ts: float | None = None, detail: str | None = None,
    ) -> dict[str, Any] | None:
        raw_label = label if self.include_content else kind
        label = " ".join(raw_label.split())
        if len(label) > 160:
            label = label[:157].rstrip() + "..."
        if not self.include_content:
            detail = None
        elif detail is None and (len(raw_label) > 160 or len(raw_label.splitlines()) > 1
                                 or raw_label.endswith(("\n", "\r"))):
            detail = raw_label
        timestamp = datetime.now().astimezone() if ts is None else datetime.fromtimestamp(ts, timezone.utc)
        step = {"ts": timestamp.isoformat(timespec="seconds"),
                "kind": kind, "label": label, "state": state}
        if detail is not None:
            step["detail"] = detail.strip()[:1200]
        with self._lock:
            entry = self._active.get(call_id)
            if entry is None:
                return
            entry["last_activity_mono"] = time.monotonic()
            steps = entry["steps"]
            step.update(event=entry.get("event"), seq=entry.get("seq"))
            steps.append(step)
            del steps[:-12]
            entry["progress_note"] = label
            return dict(step)

    def finish_call(
        self,
        call_id: str,
        *,
        status: str,
        model: str | None = None,
        reasoning_effort: str | None = None,
        sandbox: str | None = None,
        cwd: str | None = None,
        thread_id: str | None = None,
        duration_ms: int = 0,
        token_usage: dict[str, int] | None = None,
        summary_preview: str = "",
        changed_files: list[dict[str, str]] | None = None,
        diff_stat: str = "",
        error: str | None = None,
        provider: str | None = None,
        provider_kind: str | None = None,
        project: str | None = None,
        session_key: str | None = None,
        tool_calls_count: int = 0,
    ) -> dict[str, Any]:
        now_dt = datetime.now().astimezone()
        with self._lock:
            active = self._active.pop(call_id, None) or {}
            record: dict[str, Any] = {
                "call_id": call_id,
                "job_id": active.get("job_id"),
                "workspace_id": active.get("workspace_id"),
                "timestamp": active.get("timestamp") or now_dt.isoformat(timespec="seconds"),
                "date": now_dt.strftime("%Y-%m-%d"),
                "tool": active.get("tool") or "codex_ask",
                "status": status,
                "provider": provider or active.get("provider") or "codex",
                "provider_kind": provider_kind or active.get("provider_kind") or "official",
                "project": project if project is not None else (active.get("project") or ""),
                "session_key": session_key if session_key is not None else active.get("session_key"),
                "model": model or active.get("model") or "unknown",
                "reasoning_effort": reasoning_effort or active.get("reasoning_effort") or "unknown",
                "sandbox": sandbox or active.get("sandbox") or "unknown",
                "cwd": cwd or active.get("cwd") or "",
                "thread_id": thread_id or active.get("thread_id"),
                "duration_ms": int(duration_ms),
                "token_usage": token_usage,
                "tool_calls_count": int(tool_calls_count or 0),
                "prompt_preview": active.get("prompt_preview") or "",
                "summary_preview": (summary_preview or "")[:600] if self.include_content else "",
                "steps": active.get("steps") or [],
                "changed_files": changed_files or [],
                "diff_stat": (diff_stat or "")[:1500],
                "error": error,
            }
            record = self._compact_record(record, max_changed_files=self.MAX_CHANGED_FILES)
            self._append_record_locked(record)
        return record

    def _invalidate_cache_locked(self) -> None:
        self._cached_sig = None
        self._cached_records = []

    def _append_record_locked(self, record: dict[str, Any]) -> None:
        if not self.enabled:
            return
        try:
            self.path.parent.mkdir(parents=True, exist_ok=True)
            with self.path.open("a", encoding="utf-8") as fh:
                fh.write(json.dumps(record, ensure_ascii=False) + "\n")
            lines = self.path.read_text(encoding="utf-8", errors="ignore").splitlines()
            if len(lines) > self.TRIM_THRESHOLD:
                trimmed = lines[-self.MAX_RECORDS :]
                self.path.write_text("\n".join(trimmed) + "\n", encoding="utf-8")
            self._invalidate_cache_locked()
        except OSError:
            pass

    def _read_records_locked(self) -> list[dict[str, Any]]:
        try:
            info = self.path.stat()
        except OSError:
            self._invalidate_cache_locked()
            return []

        sig = (info.st_mtime_ns, info.st_size)
        if self._cached_sig == sig:
            return list(self._cached_records)

        records: list[dict[str, Any]] = []
        needs_compact = False
        try:
            with self.path.open("rb") as fh:
                for line in fh:
                    if not line.strip():
                        continue
                    oversized = len(line.rstrip(b"\r\n")) > self.MAX_RECORD_BYTES
                    try:
                        item = json.loads(line.decode("utf-8", errors="ignore"))
                    except ValueError:
                        item = None
                    if isinstance(item, dict):
                        files = item.get("changed_files")
                        oversized |= isinstance(files, list) and len(files) > self.MAX_CHANGED_FILES
                    if oversized and not needs_compact:
                        needs_compact = True
                        records = [self._compact_record(row, max_changed_files=self.MAX_CHANGED_FILES)
                                   for row in records]
                    if isinstance(item, dict):
                        if needs_compact:
                            item = self._compact_record(item, max_changed_files=self.MAX_CHANGED_FILES)
                        records.append(item)
        except OSError:
            return []

        if needs_compact and self.enabled:
            tmp_path = None
            try:
                with tempfile.NamedTemporaryFile(
                    mode="w", encoding="utf-8", dir=self.path.parent, suffix=".tmp", delete=False,
                ) as fh:
                    tmp_path = Path(fh.name)
                    for row in records:
                        fh.write(json.dumps(row, ensure_ascii=False) + "\n")
                os.replace(tmp_path, self.path)
                info = self.path.stat()
                sig = (info.st_mtime_ns, info.st_size)
            except OSError:
                if tmp_path is not None:
                    try:
                        tmp_path.unlink(missing_ok=True)
                    except OSError:
                        pass

        self._cached_sig = sig
        self._cached_records = records
        return list(records)

    def sidebar(self, revision=None, workspace=None, session=None):
        """Skip dashboard aggregates and clock-only changes on sidebar polls."""
        def matches(row):
            return (not session or row.get("session_key") == session) and (
                not workspace or row.get("workspace_id") == workspace)
        with self._lock:
            rows = self._read_records_locked()
            active = []
            for row in self._active.values():
                if matches(row):
                    item = dict(row)
                    item.pop("actions", None)
                    item["steps"] = list(row["steps"])
                    active.append(item)
            history = []
            for row in reversed(rows):
                if matches(row):
                    history.append(row)
                    if len(history) >= (8 if session else 60):
                        break
        sig = hashlib.sha256(repr((workspace, session, active,
                                   [r.get("call_id") for r in history])).encode()).hexdigest()[:20]
        if revision == sig:
            return {"unchanged": True, "revision": sig}
        active.sort(key=lambda a: a.pop("last_activity_mono"), reverse=True)
        for item in active:
            item["elapsed_ms"] = int((time.monotonic() - item.pop("started_mono")) * 1000)
        return {
            "revision": sig,
            "active_calls": active,
            "history": [self._compact_record(row, max_changed_files=self.SNAPSHOT_CHANGED_FILES, max_diff=600)
                        for row in history],
        }

    def get_snapshot(
        self, *, limit: int = 50, defaults: dict[str, Any] | None = None, revision: str | None = None,
    ) -> dict[str, Any]:
        today = datetime.now().astimezone().date()
        today_str = today.isoformat()
        with self._lock:
            now_mono = time.monotonic()
            active_calls: list[dict[str, Any]] = []
            for entry in self._active.values():
                snap = dict(entry)
                snap.pop("actions", None)
                snap["steps"] = [dict(step) for step in entry["steps"]]
                started = snap.pop("started_mono", now_mono)
                last_act = snap.pop("last_activity_mono", started)
                snap["elapsed_ms"] = max(0, int((now_mono - started) * 1000))
                snap["_sort_key"] = (float(last_act), float(started))
                active_calls.append(snap)
            active_calls.sort(key=lambda row: row.pop("_sort_key"), reverse=True)
            active_sig_rows = [{k: v for k, v in row.items() if k != "elapsed_ms"} for row in active_calls]

            def snapshot_revision(file_sig: tuple[int, int] | None) -> str:
                return hashlib.sha256(
                    repr((today_str, limit, defaults or {}, file_sig, active_sig_rows)).encode("utf-8")
                ).hexdigest()[:20]

            try:
                info = self.path.stat()
                file_sig = (info.st_mtime_ns, info.st_size)
            except OSError:
                file_sig = None
            sig = snapshot_revision(file_sig)
            if revision is not None and revision == sig:
                return {"unchanged": True, "revision": sig}
            records = self._read_records_locked()
            if self._cached_sig != file_sig:
                sig = snapshot_revision(self._cached_sig)

        daily = {}
        for offset in range(6, -1, -1):
            day = today - timedelta(days=offset)
            day_str = day.isoformat()
            daily[day_str] = {"date": day_str, "label": day.strftime("%m-%d"), "calls": 0, "tokens": 0, "failed": 0}
        total_calls = len(records)
        success_count = 0
        failed_count = cancelled_count = 0
        total_duration_ms = 0
        total_tokens = 0
        input_tokens = 0
        cached_input_tokens = 0
        output_tokens = 0
        reasoning_output_tokens = 0
        model_buckets: dict[str, dict[str, Any]] = {}
        durations: list[int] = []

        for rec in records:
            completed = rec.get("status") == "completed"
            if completed:
                success_count += 1
            elif rec.get("status") == "cancelled":
                cancelled_count += 1
            else:
                failed_count += 1
            dur = int(rec.get("duration_ms") or 0)
            total_duration_ms += dur
            durations.append(dur)
            tu = rec.get("token_usage") or {}
            t_tok = int(tu.get("total_tokens") or 0)
            day_bucket = daily.get(rec.get("date"))
            if day_bucket is not None:
                day_bucket["calls"] += 1
                day_bucket["tokens"] += t_tok
                day_bucket["failed"] += int(not completed and rec.get("status") != "cancelled")
            i_tok = int(tu.get("input_tokens") or 0)
            c_tok = int(tu.get("cached_input_tokens") or 0)
            o_tok = int(tu.get("output_tokens") or 0)
            r_tok = int(tu.get("reasoning_output_tokens") or 0)
            total_tokens += t_tok
            input_tokens += i_tok
            cached_input_tokens += c_tok
            output_tokens += o_tok
            reasoning_output_tokens += r_tok

            m_name = rec.get("model") or "unknown"
            bucket = model_buckets.setdefault(
                m_name,
                {
                    "model": m_name,
                    "provider": rec.get("provider") or "codex",
                    "provider_kind": rec.get("provider_kind") or "official",
                    "calls": 0,
                    "completed": 0,
                    "failed": 0,
                    "total_tokens": 0,
                    "total_duration_ms": 0,
                    "efforts": {},
                },
            )
            bucket["calls"] += 1
            if completed:
                bucket["completed"] += 1
            elif rec.get("status") != "cancelled":
                bucket["failed"] += 1
            bucket["total_tokens"] += t_tok
            bucket["total_duration_ms"] += dur
            eff = rec.get("reasoning_effort") or "unknown"
            bucket["efforts"][eff] = bucket["efforts"].get(eff, 0) + 1

        by_model = sorted(model_buckets.values(), key=lambda b: (b["calls"], b["total_tokens"]), reverse=True)
        for b in by_model:
            b["avg_duration_ms"] = int(b["total_duration_ms"] / b["calls"]) if b["calls"] else 0

        cache_hit_rate = round((cached_input_tokens / input_tokens) * 100, 1) if input_tokens > 0 else 0.0
        avg_duration_ms = int(total_duration_ms / total_calls) if total_calls else 0
        p95_duration_ms = sorted(durations)[math.ceil(0.95 * total_calls) - 1] if durations else 0
        history = [
            self._compact_record(rec, max_changed_files=self.SNAPSHOT_CHANGED_FILES, max_diff=600)
            for rec in reversed(records[-max(1, min(int(limit), 200)):])
        ]

        return {
            "revision": sig,
            "active_calls": active_calls,
            "stats": {
                "today_calls": daily[today_str]["calls"],
                "total_calls": total_calls,
                "success_count": success_count,
                "failed_count": failed_count,
                "cancelled_count": cancelled_count,
                "avg_duration_ms": avg_duration_ms,
                "p95_duration_ms": p95_duration_ms,
                "daily_7d": list(daily.values()),
                "total_tokens": total_tokens,
                "input_tokens": input_tokens,
                "cached_input_tokens": cached_input_tokens,
                "output_tokens": output_tokens,
                "reasoning_output_tokens": reasoning_output_tokens,
                "cache_hit_rate": cache_hit_rate,
                "by_model": by_model,
            },
            "history": history,
            "defaults": defaults or {},
        }

    def clear(self) -> dict[str, Any]:
        with self._lock:
            if self.path.is_file():
                try:
                    self.path.write_text("", encoding="utf-8")
                except OSError:
                    pass
            self._invalidate_cache_locked()
        return {"cleared": True}
