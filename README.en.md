<div align="center">

# Antigravity Codex MCP (`antigravity-codex-mcp`)

**Seamlessly delegate coding, refactoring, testing, and code review from Google Antigravity (Orchestrator) to your local official OpenAI Codex — with a right-pane Frosted Graphite MCP App Monitor, 3D constellation particle orb, and ZH/EN bilingual switching.**

[简体中文](./README.md) · **English**

[![CI](https://github.com/poliucode/antigravity-codex-mcp/actions/workflows/ci.yml/badge.svg)](https://github.com/poliucode/antigravity-codex-mcp/actions/workflows/ci.yml)
[![Python](https://img.shields.io/badge/Python-3.11%2B%20(Zero%20Deps)-3776ab?style=flat-square)](https://www.python.org/)
[![Protocol](https://img.shields.io/badge/Protocol-Official%20codex%20app--server-10b981?style=flat-square)](https://openai.com/codex/)
[![MCP Apps](https://img.shields.io/badge/MCP-Tools%20%2B%20SEP--1865%20Apps-6366f1?style=flat-square)](https://modelcontextprotocol.io/)
[![License: MIT](https://img.shields.io/badge/License-MIT-10b981?style=flat-square)](./LICENSE)

</div>

---

## Model workbench

Open `codex_open_monitor` after restarting the MCP service. Connections supports Codex and OpenAI-compatible APIs. Give each account a distinct ID. Search or favorite models and select separate defaults for questions and coding tasks. Changes apply to future requests. The quota center displays subscription windows, official DeepSeek wallets, OpenRouter credits and local usage for other gateways.

The Codex connection uses the local app-server. External requests may send prompts and tool results to configured services. Use trusted endpoints and prefer environment references for keys.

Pass the same unique `session_key` to execution tools and `codex_open_status`. When the host cannot signal chat switches, bind a session manually. Session overrides last until restart. Explicit threads, forced defaults and explicit request models take precedence. A change of provider starts or resumes that provider's own context.

### Sidebar (earlier screenshot)
![Codex Monitor Right Sidebar](./docs/images/dashboard-sidebar.png)

### Official 5-Hour & Weekly Codex Quota (Live Official RPC · Zero LLM Tokens)

Reads live subscription rate limits directly from OpenAI's official local `codex app-server --stdio` RPC (`account/rateLimits/read`, 60s cache, zero reverse-engineering) via the app-only tool `codex_app_quota`:
- **5-Hour Window & Weekly (7d) Limit**: Remaining/used percentages, color-coded threshold bars (`<70%` blue, `>=70%` amber, `>=90%` coral), and exact reset countdowns/timestamps.
- **Plan & Reset Credits**: Shows active plan tier (`PLUS` / `PRO` / `TEAM`) and available free reset credits; gracefully notes pay-as-you-go status when `CODEX_ALLOW_API_KEY=1` is enabled.

![Official Codex Quota](./docs/images/quota-overview.png)

### Global Dashboard — Light Theme
![Codex Monitor Light](./docs/images/dashboard-light.png)

### Global Dashboard — Dark Theme
![Codex Monitor Dark](./docs/images/dashboard-dark.png)

### Third-Party / Relay Providers, UI Default Routing & DeepSeek Support (v3.0–v3.4)

Run **DeepSeek Official** (`https://api.deepseek.com`, `deepseek-reasoner` & `deepseek-chat`) or any OpenAI-compatible relay alongside Official Codex in strict isolation without modifying `~/.codex/config.toml`—now supporting **both read-only inspection (`codex_ask`) and full `workspace-write` coding tasks (`codex_run_task` / `codex_start_task`)** plus interactive UI model routing:

- **UI Dual-Slot Default Model & Effort Routing (v3.4+)**: Pick independent default models and reasoning efforts directly in `Codex Monitor` (Models tab & System model cards) for **Ask (`codex_ask`)** and **Coding Tasks (`codex_run_task` / `codex_start_task`)** across Official Codex and enabled third-party providers, with **Fallback** (when caller omits `model`) vs **Force** (lock new sessions to your UI choice) policies stored safely in `~/.gemini/config/codex-mcp-settings.json` without touching `~/.codex/config.toml`.
- **Zero-Dependency SSE Engine & Local Tool-Calling Loop (`codex_mcp/providers.py`, `codex_mcp/agent_tools.py`)**: Streams `/v1/chat/completions` (with automatic non-SSE JSON fallback), preserves DeepSeek `reasoning_content` across tool turns, compacts older tool outputs, and provides sandboxed workspace tools (`list_dir`, `read_file`, `search_files`, `write_file`, `edit_file`, `delete_file`, cancellable `run_command`) with `.git/` write protection, dangerous-command blocking, and Git change auditing.
- **Key Isolation & Granular Tool Policies**: Stored locally in `~/.gemini/config/codex-mcp-providers.json` (raw keys or `env:VAR_NAME`), managed exclusively via `codex_app_providers` so main LLMs never see secrets. Configure per-provider `tool_mode` (`auto`, `write_no_cmd`, `read_only`, `disabled`) and `max_tool_rounds` in Monitor UI, plus global workspace-write / shell toggles via `codex_app_settings`.
- **Autonomous Routing & Session Hygiene**: Enabled provider models appear in `codex_list_models` under `<provider_id>/<model_id>` and route across `codex_ask`, `codex_run_task`, and `codex_start_task`. MCP threads default to `ephemeral: true` (set `CODEX_PERSIST_THREADS=1` to persist) while `session_key`, project filtering, tool-call counters, and "By Thread" timeline grouping keep multi-turn work organized.

![Codex Monitor Providers](./docs/images/dashboard-providers.png)

### Real-World Usage in Google Antigravity

Live split-pane view during an active multi-phase Antigravity Orchestrator workflow:

- **Antigravity Orchestrator + `Codex Status` Right Sidebar**: Keeps the main chat clean while the right pane tracks the 16-state particle orb, provider/model badges, `#session_key` tag, and step checklist:

![Real Usage Sidebar](./docs/images/real-usage-sidebar.jpg)

- **`Codex Monitor` Live Overview**: Shows active task streaming, live step timeline, official 5h/weekly quota gauges, and 7-day usage metrics:

![Real Usage Monitor](./docs/images/real-usage-monitor.jpg)

---

## Quick Start

### 1. Prerequisites
- **Python 3.11+** (3.13 recommended, zero external packages needed)
- **Official OpenAI Codex** installed and signed in locally (`codex login` or Codex Desktop app)

### 2. Clone & Register MCP Server

```powershell
git clone https://github.com/poliucode/antigravity-codex-mcp.git
```

Add `"codex"` to your Antigravity MCP config `~/.gemini/config/mcp_config.json` (see [examples/mcp_config.json](./examples/mcp_config.json)) and verify your setup:

```powershell
python run_server.py --doctor
```

### 3. Enable Autonomous Orchestrator Delegation (Recommended)
Copy the bundled Rule and Skill into your Antigravity global config directory:
- Rule: [examples/rules/codex-orchestrator.md](./examples/rules/codex-orchestrator.md) → `~/.gemini/config/rules/codex-orchestrator.md`
- Skill: [examples/skills/codex-orchestration/SKILL.md](./examples/skills/codex-orchestration/SKILL.md) → `~/.gemini/config/skills/codex-orchestration/SKILL.md`

### 4. Troubleshooting: `tool codex_* is not enabled for server codex`
- **Fixed in `v3.4.1+`**: Some Antigravity permission/sandbox presets filter out MCP tools annotated with `openWorldHint: true`. Starting in `v3.4.1`, all 17 tools explicitly declare `"openWorldHint": false` by default (set `CODEX_OPEN_WORLD_HINT=1` to restore `true` on `codex_ask`, `codex_run_task`, `codex_start_task`, and `codex_app_providers` if needed).
- **Restart & Open a New Conversation**: After upgrading, click **MCP Servers → `codex` → ⋮ → Restart** in Antigravity (or `/mcp` → `Restart` in Antigravity CLI) and start a fresh conversation so cached `tools/list` annotations reload.
- **Inspect Config & Permissions**: Run `python run_server.py --doctor` and check `warnings` for accidental `disabled: true`, `disabledTools`, or restrictive `enabledTools` overrides in `~/.gemini/config/mcp_config.json` or `.agents/mcp_config.json`. Add `mcp(codex/*)` to your allow rules for seamless unattended execution.

---

## Development & Testing

- **Timeout Protection**: Defaults to generous idle timeouts (`codex_ask`: 600s, `codex_run_task`: 900s, `codex_start_task`: 1800s; override via `CODEX_DEFAULT_TIMEOUT_SEC`) that automatically extend whenever Codex emits active progress events so long-thinking runs are never cut short.

```powershell
python -m unittest discover -s tests -v
cd ui && npm install && npm run build
```

See [CHANGELOG.md](./CHANGELOG.md) for release history.

## Task and data boundaries

Write tasks serialize by canonical Git root within one server process. Reused threads explicitly apply the requested cwd, sandboxPolicy and approval policy at turn/start. Other processes must coordinate their own writes.

Up to 16 unfinished async tasks are accepted; about 200 finished records are retained in `codex-mcp-jobs.json` beside telemetry. After restart, unfinished tasks become `interrupted` with unknown execution outcome and are never automatically retried. Cancellation remains `cancelling` until execution stops; a task that finishes first remains `completed`.

Telemetry contains prompt/answer previews, steps and paths. Set `CODEX_TELEMETRY=0` to disable history writes or `CODEX_TELEMETRY_CONTENT=0` to omit prompt/answer/step content. Existing records are not deleted. Async job results are stored separately and are not removed by these switches.

Git audit compares endpoint state and HEAD, including committed paths. It is not a complete operation log; diff_stat excludes untracked content and may include pre-existing changes on affected paths.
