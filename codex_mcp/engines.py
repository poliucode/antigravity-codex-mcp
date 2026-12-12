"""Execution boundary shared by the built-in app-server and HTTP adapters."""
from __future__ import annotations

from dataclasses import dataclass, replace
from typing import Any, Callable


@dataclass(frozen=True)
class Turn:
    prompt: str
    cwd: str
    sandbox: str
    model: str | None
    reasoning_effort: str | None
    thread_id: str | None
    session_key: str | None
    timeout_sec: float
    project: str
    enable_tools: bool
    external: tuple[dict[str, Any], str] | None

    def fresh(self) -> Turn:
        return replace(self, thread_id=None)


@dataclass(frozen=True)
class Events:
    progress: Callable
    milestone: Callable
    cancelled: Callable[[], bool]


class Engines:
    """Register trusted protocol adapters here, never import code from user settings."""

    def __init__(self, client):
        self.client = client
        self.adapters = {"official": self.official, "compatible": self.compatible}

    def execute(self, turn: Turn, events: Events):
        protocol = "official" if turn.external is None else "compatible"
        return self.adapters[protocol](turn, events)

    def official(self, turn: Turn, events: Events):
        return self.client._execute_turn(
            prompt=turn.prompt, cwd=turn.cwd, sandbox=turn.sandbox, model=turn.model,
            reasoning_effort=turn.reasoning_effort, thread_id=turn.thread_id,
            session_key=turn.session_key, timeout_sec=turn.timeout_sec,
            progress_cb=events.progress, milestone_cb=events.milestone, cancel_check=events.cancelled,
        )

    def compatible(self, turn: Turn, events: Events):
        provider, raw_id = turn.external
        c = self.client
        if turn.sandbox == "workspace-write" and not c.settings.get_bool("allow_external_workspace_write", True):
            raise ValueError("Third-party workspace-write is disabled in Settings.")
        return c.providers.execute_ask(
            provider=provider, model_id=raw_id, prompt=turn.prompt, thread_id=turn.thread_id,
            cwd=turn.cwd, project=turn.project, session_key=turn.session_key,
            sandbox=turn.sandbox, enable_tools=turn.enable_tools,
            allow_run_command=c.settings.get_bool("allow_external_run_command", True),
            action_cb=events.milestone, timeout_sec=turn.timeout_sec,
            progress_cb=events.progress, milestone_cb=events.milestone, cancel_check=events.cancelled,
        )
