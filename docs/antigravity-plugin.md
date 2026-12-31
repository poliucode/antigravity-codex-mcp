# Antigravity Plugin & Optional Native Sidebar Integration

This repository can also be installed directly as a local Antigravity plugin (`~/.gemini/config/plugins/antigravity-codex-hub/`) with an **opt-in** native DOM bridge (`CODEX_DOM_BRIDGE=1`).

## Default Behavior (Zero Impact)

By default (`CODEX_DOM_BRIDGE` unset or `0`), `run_server.py` runs with the standard zero-injection MCP App entrypoints (`global` and `aux_pane`) and **does not** start `local_bridge.py` or touch Antigravity's DOM.

## Opt-in Native Sidebar Mode (`CODEX_DOM_BRIDGE=1`)

When `CODEX_DOM_BRIDGE=1` is set (enabled in `mcp_config.json` for local plugin installs) and Antigravity is running with a local Chromium DevTools port (`DevToolsActivePort`):

- **Left sidebar**: injects a dedicated **Model Hub** entry directly below **Plugins** (coexisting cleanly with other sidebar plugins without layout jitter).
- **Right Overview panel**: injects a conversation-scoped **Codex Sub-threads** section (filtered to the active conversation via `transcript.jsonl`) with a compact quota percentage indicator.
- **Docked detail drawer**: clicking any Codex sub-thread opens a resizable 4th-column docked drawer (`[data-testid="aux-pane-split"]`) displaying Markdown responses, collapsible reasoning/tool execution steps, changed-file pills, and an inline follow-up composer.
- **Loopback-only bridge**: `local_bridge.py` binds exclusively to `127.0.0.1` on an ephemeral port and shuts down cleanly with the MCP server.

## Quick Local Plugin Install

```bash
git clone https://github.com/poliucode/antigravity-codex-mcp.git ~/.gemini/config/plugins/antigravity-codex-hub
```

Then enable **Codex Model Hub** in Antigravity's Plugins Manager and reload. To disable the DOM bridge and fall back to standard MCP App entrypoints, set `"CODEX_DOM_BRIDGE": "0"` in `mcp_config.json`.
