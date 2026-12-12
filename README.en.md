<div align="center">

# Antigravity Codex MCP (`antigravity-codex-mcp`)

**Run local Codex and compatible models from Antigravity. Track each session, route requests and monitor account quotas.**

[简体中文](./README.md) · **English**

[![CI](https://github.com/poliucode/antigravity-codex-mcp/actions/workflows/ci.yml/badge.svg)](https://github.com/poliucode/antigravity-codex-mcp/actions/workflows/ci.yml)
[![Python](https://img.shields.io/badge/Python-3.11%2B%20(Zero%20Deps)-3776ab?style=flat-square)](https://www.python.org/)
[![Protocol](https://img.shields.io/badge/Protocol-Official%20codex%20app--server-10b981?style=flat-square)](https://openai.com/codex/)
[![MCP Apps](https://img.shields.io/badge/MCP-Tools%20%2B%20SEP--1865%20Apps-6366f1?style=flat-square)](https://modelcontextprotocol.io/)
[![License: MIT](https://img.shields.io/badge/License-MIT-10b981?style=flat-square)](./LICENSE)

</div>

---

## Model workbench

Open `codex_open_monitor` after restarting the MCP service. Connections support Codex and OpenAI-compatible APIs. Give each account a distinct ID. Search or favorite models and select separate defaults for questions and coding tasks. Changes apply to future requests. The quota center displays subscription windows, official DeepSeek wallets, OpenRouter credits and local usage for other gateways.

The Codex connection uses the local app-server. External requests may send prompts and tool results to configured services. Use trusted endpoints and prefer environment references for keys.

Pass the same unique `session_key` to execution tools and `codex_open_status`. The sidebar follows the host session and waits when the target is ambiguous. If the host does not signal chat switches, invoke `codex_open_status` again with the current chat’s key. Session overrides last until restart. Explicit threads, forced defaults and explicit request models take precedence. A change of provider starts or resumes that provider's own context.

### Version 4.0 in pictures

The overview brings together active work, usage, seven-day trends, model distribution and recent calls. Switch the chart between calls and tokens. These screenshots use sample data.

![Overview](./docs/images/dashboard-light.png)

[Dark mode](./docs/images/dashboard-dark.png) · [Connections and permissions](./docs/images/dashboard-providers.png) · [Account quotas](./docs/images/quota-overview.png)

In Models, choose a model and reasoning effort separately for Ask and Coding. Fallback respects an explicit model. Force overrides it for new requests. Existing threads retain their engine. Settings are saved to `~/.gemini/config/codex-mcp-settings.json` without changing `~/.codex/config.toml`.

![Model picker](./docs/images/dashboard-models.png)

The sidebar follows the conversation. The orb shows the current phase, with steps, results and files below. Open the model row to inspect quota or set a session override when the host supplies a stable workspace and session key.

![Current session](./docs/images/dashboard-sidebar.png)

---

## Quick Start

### 1. Prerequisites
- **Python 3.11+** (3.13 recommended, zero external packages needed)
- **Official OpenAI Codex** installed and signed in locally (`codex login` or Codex Desktop app)

### 2. Install or upgrade to 4.0

Extract the source archive from [v4.0.0](https://github.com/poliucode/antigravity-codex-mcp/releases/tag/v4.0.0) or clone the tag. The UI is prebuilt, so running the server requires no Node.js installation.

```powershell
git clone --branch v4.0.0 --depth 1 https://github.com/poliucode/antigravity-codex-mcp.git
cd antigravity-codex-mcp
python run_server.py --doctor
```

Add or update `codex` in `~/.gemini/config/mcp_config.json` using the [example](./examples/mcp_config.json). Replace the script path with the absolute path to your copy. If installing the wheel instead, run `python -m run_server --doctor` and set `args` to `["-m", "run_server"]` with the same Python interpreter.

Before upgrading from 3.x, let active tasks finish. Keep your account and settings files, restart the MCP server and reopen both panels.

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
