<div align="center">

# Antigravity Model Hub (`antigravity-codex-mcp`)

**Unified orchestration hub to run local Codex, DeepSeek, and compatible models from Antigravity. Track live sessions (`Task Status`), route requests, and monitor account quotas (`Model Hub`).**

[简体中文](./README.md) · **English**

[![CI](https://github.com/poliucode/antigravity-codex-mcp/actions/workflows/ci.yml/badge.svg)](https://github.com/poliucode/antigravity-codex-mcp/actions/workflows/ci.yml)
[![Python](https://img.shields.io/badge/Python-3.11%2B%20(Zero%20Deps)-3776ab?style=flat-square)](https://www.python.org/)
[![Protocol](https://img.shields.io/badge/Protocol-Official%20codex%20app--server-10b981?style=flat-square)](https://openai.com/codex/)
[![MCP Apps](https://img.shields.io/badge/MCP-Tools%20%2B%20SEP--1865%20Apps-6366f1?style=flat-square)](https://modelcontextprotocol.io/)
[![License: MIT](https://img.shields.io/badge/License-MIT-10b981?style=flat-square)](./LICENSE)

</div>

---

## Model Hub & Core Capabilities

Open the global **`Model Hub`** workbench (via sidebar entry or `codex_open_monitor`) and the live **`Task Status`** right pane (`codex_open_status`). After upgrading, restart the `codex` MCP server in Antigravity and reopen both panels.

1. **Dual-Slot Multi-Engine Routing**: Configure separate defaults and reasoning efforts for Q&A (`codex_ask`) and coding tasks (`codex_run_task` / `codex_start_task`), with search, favorites, permission filtering, and `fallback` / `force` override policies. Preferences persist in `~/.gemini/config/codex-mcp-settings.json` without ever touching `~/.codex/config.toml`.
2. **Slim Codex Subagent Runtime (`slim_codex_runtime`, on by default)**: Starts subagent `codex app-server` sessions with per-invocation CLI flags that disable redundant desktop MCP servers/plugins/memories and set low verbosity (automatically falling back to standard `--stdio` once if startup fails), cutting subagent startup and response latency.
3. **Connections & Overhauled Quota Center**: Connect Official Codex, Official DeepSeek, OpenRouter, and arbitrary OpenAI-compatible gateways (with one-click remote model discovery and masked key storage). The redesigned Quota Center renders Official Codex 5h/weekly windows alongside structured `.wallet-card` cards for DeepSeek (paid vs. granted breakdown), OpenRouter credits, and local gateway telemetry.
4. **Refined `Task Status` Sidebar**:
   - **Discreet Session Popover**: Integrated directly into the subtitle row beneath `Current chat`, opening a strictly viewport-bounded search dropdown (with `Auto-follow latest`, manual locking, and an inline `Live` jump pill).
   - **Compact Animated Hero Card**: Combines the 30px particle orb, 12-strand animated wave, active model + reasoning pill, and an embedded **5-hour used quota bar** with warning thresholds and reset countdown.
   - **Single-Line Steps & Anti-Flicker Popover**: Translates Codex and DeepSeek step labels cleanly (in `zh` mode), ellipsizes long rows, and shows a scrollable, copyable `document.body` Frosted Graphite popover on hover that survives 1s polling without flickering.
   - **File-Pill Result Card & Micro-Metric Footer**: Turns markdown `[label](path)` links into clickable file pills, adds one-click copy and collapsible fade preview, and pairs a 3-column micro-metric footer (`Total` / `Cached %` / `Output`).

Official Codex runs locally via `codex app-server --stdio`. External services receive only configured prompts and authorized tool outputs; telemetry stays local at `~/.gemini/config/codex-mcp-telemetry.jsonl`.

### Version 5.0 in pictures

> Fresh `v5.0.0` screenshots rendered from the production UI bundles with sample data:

![Model Hub Overview (Light)](./docs/images/dashboard-light.png)

[Dark mode overview](./docs/images/dashboard-dark.png) · [Quota Center wallet cards](./docs/images/quota-overview.png) · [Connections & API permissions](./docs/images/dashboard-providers.png)

**Models** lets you search, favorite, and bind distinct defaults for Ask and Coding without editing `~/.codex/config.toml`.

![Model Hub Model Catalog](./docs/images/dashboard-models.png)

**Task Status** tracks each conversation with compact hero stats, 5-hour usage progress, mixed-source turn pills (`Codex` + `DS`), clickable file pills, and the 3-column micro-metric footer.

![Task Status Sidebar](./docs/images/dashboard-sidebar.png)

---

## Quick Start

### 1. Prerequisites
- **Python 3.11+** (3.13 recommended, zero external packages needed)
- **Official OpenAI Codex** installed and signed in locally (`codex login` or Codex Desktop app)

### 2. Install or upgrade to 5.0.0

Extract the source archive from [v5.0.0](https://github.com/poliucode/antigravity-codex-mcp/releases/tag/v5.0.0) or clone the tag. The UI is prebuilt, so running the server requires no Node.js installation.

```powershell
git clone --branch v5.0.0 --depth 1 https://github.com/poliucode/antigravity-codex-mcp.git
cd antigravity-codex-mcp
python run_server.py --doctor
```

Add or update `codex` in `~/.gemini/config/mcp_config.json` using the [example](./examples/mcp_config.json). Replace the script path with the absolute path to your copy. If installing the wheel instead, run `python -m run_server --doctor` and set `args` to `["-m", "run_server"]` with the same Python interpreter.

Before upgrading from 3.x / 4.x to `5.0.0`, let active tasks finish. Your existing accounts and settings files remain 100% compatible; restart the `codex` MCP server and reopen **Model Hub** and **Task Status**.

### 3. Enable Autonomous Orchestrator Delegation (Recommended)
Copy the bundled Rule and Skill into your Antigravity global config directory:
- Rule: [examples/rules/codex-orchestrator.md](./examples/rules/codex-orchestrator.md) → `~/.gemini/config/rules/codex-orchestrator.md`
- Skill: [examples/skills/codex-orchestration/SKILL.md](./examples/skills/codex-orchestration/SKILL.md) → `~/.gemini/config/skills/codex-orchestration/SKILL.md`

### 4. Troubleshooting: `tool codex_* is not enabled for server codex`
- **Fixed in `v3.4.1+`**: Some Antigravity permission/sandbox presets filter out MCP tools annotated with `openWorldHint: true`. Starting in `v3.4.1`, all 17 tools explicitly declare `"openWorldHint": false` by default (set `CODEX_OPEN_WORLD_HINT=1` to restore `true` on `codex_ask`, `codex_run_task`, `codex_start_task`, and `codex_app_providers` if needed).
- **Restart & Open a New Conversation**: After upgrading, click **MCP Servers → `codex` → ⋮ → Restart** in Antigravity (or `/mcp` → `Restart` in Antigravity CLI) and start a fresh conversation so cached `tools/list` annotations reload.
- **Inspect Config & Permissions**: Run `python run_server.py --doctor` and check `warnings` for accidental `disabled: true`, `disabledTools`, or restrictive `enabledTools` overrides in `~/.gemini/config/mcp_config.json` or `.agents/mcp_config.json`. Add `mcp(codex/*)` to your allow rules for seamless unattended execution.

---

## Build options and tests

Run from the repository root with Python 3.13 and Node.js 22. A full build writes standalone HTML files to `ui/dist/`. The last example creates a separate debug sidebar in `build/debug/`.

```sh
python -m unittest discover -s tests -v
npm --prefix ui ci
npm --prefix ui test
npm --prefix ui run build
npm --prefix ui run build -- --target sidebar --outdir ../build/debug --no-minify
```

| Option | Default | Meaning |
| --- | --- | --- |
| `--target` | `all` | Select `dashboard`, `sidebar` or the legacy `card` |
| `--outdir` | `dist` | Absolute path or directory relative to `ui/`. The server still reads `ui/dist/` |
| `--no-minify` | off | Keep JavaScript readable for debugging |

In GitHub Actions, select **Build UI → Run workflow**, choose `target` and `minify`, then download the HTML artifact from the run. This does not publish a release.

After a full UI build, run `python -m pip install build` and `python -m build` to produce the source archive and wheel under `dist/`. Production pages require an MCP host. For an offline demo with mock data, run `npm --prefix ui/studio ci` and `npm --prefix ui/studio run build`. Open `ui/studio/dist/dashboard/index.html` or `ui/studio/dist/sidebar/index.html`.

See the [changelog](./CHANGELOG.md) for release history.

## Task and data boundaries

Write tasks serialize by canonical Git root within one server process. Reused threads explicitly apply the requested cwd, sandboxPolicy and approval policy at turn/start. Other processes must coordinate their own writes.

Up to 16 unfinished async tasks are accepted; about 200 finished records are retained in `codex-mcp-jobs.json` beside telemetry. After restart, unfinished tasks become `interrupted` with unknown execution outcome and are never automatically retried. Cancellation remains `cancelling` until execution stops; a task that finishes first remains `completed`.

Telemetry contains prompt/answer previews, steps and paths. Set `CODEX_TELEMETRY=0` to disable history writes or `CODEX_TELEMETRY_CONTENT=0` to omit prompt/answer/step content. Existing records are not deleted. Async job results are stored separately and are not removed by these switches.

Git audit compares endpoint state and HEAD, including committed paths. It is not a complete operation log; diff_stat excludes untracked content and may include pre-existing changes on affected paths.
