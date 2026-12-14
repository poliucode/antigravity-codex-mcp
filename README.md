<div align="center">

# Antigravity Model Hub (`antigravity-codex-mcp`)

**在 Antigravity 里统一调度本机 Codex、DeepSeek 与兼容模型，按会话跟踪实时任务状态（`Task Status`）、管理多模型路由与账户额度大盘（`Model Hub`）。**

**简体中文** · [English](./README.en.md)

[![CI](https://github.com/poliucode/antigravity-codex-mcp/actions/workflows/ci.yml/badge.svg)](https://github.com/poliucode/antigravity-codex-mcp/actions/workflows/ci.yml)
[![Python](https://img.shields.io/badge/Python-3.11%2B%20(Zero%20Deps)-3776ab?style=flat-square)](https://www.python.org/)
[![Protocol](https://img.shields.io/badge/Protocol-Official%20codex%20app--server-10b981?style=flat-square)](https://openai.com/codex/)
[![MCP Apps](https://img.shields.io/badge/MCP-Tools%20%2B%20SEP--1865%20Apps-6366f1?style=flat-square)](https://modelcontextprotocol.io/)
[![License: MIT](https://img.shields.io/badge/License-MIT-10b981?style=flat-square)](./LICENSE)

</div>

---

## Model Hub 与核心能力

在 Antigravity 中点击全局入口 **`Model Hub`**（或调用 `codex_open_monitor`）打开多模型监控工作台，在右侧辅助窗打开 **`Task Status`**（或调用 `codex_open_status`）实时跟踪当前会话任务。升级后重启 `codex` MCP 服务并重新打开面板即可生效。

1. **多引擎路由与模型选择**：问答（`codex_ask`）与编码任务（`codex_run_task` / `codex_start_task`）支持独立配置默认模型与推理等级，支持搜索、星标收藏、权限过滤以及「缺省时使用 / 强制使用」策略。设置保存在 `~/.gemini/config/codex-mcp-settings.json`，绝不改动 `~/.codex/config.toml`。
2. **精简子代理运行时（`slim_codex_runtime` 默认开启）**：启动子代理 `codex app-server` 时按次通过只读启动参数停用桌面端冗余 MCP 服务器、插件与记忆读写并设置低冗长度，启动失败自动平滑回退标准 `--stdio`，显著降低子代理响应延迟。
3. **模型接入与账户额度中心**：支持本机官方 Codex、`DeepSeek 官方`、OpenRouter 及任意 OpenAI 兼容中转站，一键拉取远端模型列表并自动脱敏密钥；额度中心卡片化呈现 Codex 订阅 5 小时/周窗口、DeepSeek 官方钱包（充值/赠送拆分）、OpenRouter 余额以及自定义网关本机调用统计。
4. **Task Status 轻量执行面板**：
   - 将会话切换融入「当前会话」副标题行，点击打开**不越界自绘搜索下拉浮层**（支持「自动跟随最新」、手动锁定会话与 `● 新会话` 一键跳回），并修复短时任务与多轮焦点追踪。
   - **纤薄一体化状态卡片**：合并显示执行阶段、粒子球、12 股流动波浪动效、当前模型与推理等级胶囊，以及内嵌 **5 小时已用百分比进度条**（含阈值预警色与重置倒计时）。
   - **中文化单行时间线 + 防闪烁悬浮卡**：中文模式下自动本地化 Codex 与 DeepSeek 执行步骤，单行省略显示并在悬停时弹出独立的 `document.body` 悬浮详情卡（轮询不闪烁，支持内部滚动与一键复制）。
   - **「执行结果」文件胶囊与精致底栏**：自动将 Markdown 路径链接解析为行内可点击文件胶囊、支持长文渐隐折叠与一键复制；底部三列微指标卡直观呈现总 Token、缓存命中率、输出量与工作区上下文。

官方连接 100% 通过本机 `codex app-server --stdio` 调用，仅向用户配置并授权的第三方服务发送请求内容与允许读取的工具结果；遥测默认保存在 `~/.gemini/config/codex-mcp-telemetry.jsonl`。

### 5.0 界面一览

> 以下展示使用预置样本数据渲染的 `v5.0.0` 实景截图，包含浅色/深色主题、额度中心、模型选择、模型接入与右侧 `Task Status` 面板：

#### Model Hub 概览（浅色 / 深色）

![Model Hub 浅色概览](./docs/images/dashboard-light.png)

[查看深色主题概览](./docs/images/dashboard-dark.png)

#### 额度中心与多账号余额卡片

![额度中心](./docs/images/quota-overview.png)

#### 模型选择（问答 / 编码双槽）与模型接入

![模型选择](./docs/images/dashboard-models.png)

[查看模型接入与 API 权限配置](./docs/images/dashboard-providers.png)

#### Task Status 右侧会话面板（多轮混合来源 · 文件胶囊 · 微指标底栏）

![Task Status 右侧会话面板](./docs/images/dashboard-sidebar.png)

---

## 架构与 Orchestrator 工作流

```mermaid
flowchart LR
    subgraph AGY["Google Antigravity (Orchestrator)"]
        P["Planner (强推理规划)<br/>读取 codex-orchestrator Rule"]
        E["Executor (轻量执行/验收)<br/>遵循 codex-orchestration Skill"]
        UI["Antigravity Model Hub 界面<br/>Model Hub · Task Status"]
    end

    subgraph MCP["antigravity-codex-mcp (零依赖 Python)"]
        SRV["run_server.py<br/>MCP Tools + MCP Apps"]
        PKG["codex_mcp/ 模块包<br/>client · discovery · git_audit · telemetry"]
    end

    CODEX["本机 OpenAI 官方 Codex<br/>codex app-server --stdio<br/>(官方进程直连，零代理)"]

    API["可选的 OpenAI 兼容服务"]
    PKG <-->|"授权请求与工具结果"| API
    P -->|"拆解并委派复杂编码 / 评审"| E
    E <-->|"MCP stdio (精简 JSON 省 Token)"| SRV
    SRV <--> UI
    SRV <--> PKG
    PKG <-->|"官方本地 JSON-RPC"| CODEX
```

---

## 快速开始

### 1. 前置条件
- Python **3.11+**（推荐 Python 3.13，**零外部依赖**，无需 `pip install`）
- 本机已安装并登录 **OpenAI 官方 Codex**（桌面版或 CLI 均可，确认 `codex login` 状态正常）

### 2. 安装或升级至 5.0.0

下载 [v5.0.0 发布包](https://github.com/poliucode/antigravity-codex-mcp/releases/tag/v5.0.0) 中的源码并解压，或运行以下命令。源码自带构建好的界面，运行服务无需安装 Node.js。

```powershell
git clone --branch v5.0.0 --depth 1 https://github.com/poliucode/antigravity-codex-mcp.git
cd antigravity-codex-mcp
python run_server.py --doctor
```

参考 [MCP 配置示例](./examples/mcp_config.json)，在 `~/.gemini/config/mcp_config.json` 中添加或更新 `codex`，将脚本路径换为解压或克隆后的绝对路径。

```json
{
  "mcpServers": {
    "codex": {
      "command": "python",
      "args": [
        "C:/path/to/antigravity-codex-mcp/run_server.py"
      ],
      "disabled": false,
      "timeoutSeconds": 180
    }
  }
}
```

也可安装发布页提供的 wheel，使用同一个 Python 解释器运行 `python -m run_server --doctor`，并将上面的 `args` 改为 `["-m", "run_server"]`。

从 3.x / 4.x 升级至 `5.0.0` 时，先等待在途任务完成再更新文件；本机账户、供应商配置与设置文件完全兼容保留，升级后在 Antigravity MCP 管理中重启 `codex` 服务并重新打开 **`Model Hub`** 与 **`Task Status`** 面板即可。

### 3. 开启 Orchestrator 自主分派（推荐）
将仓库自带的规则与 Skill 模板复制到你的 Antigravity 全局配置目录：
- Rule：[examples/rules/codex-orchestrator.md](./examples/rules/codex-orchestrator.md) → `~/.gemini/config/rules/codex-orchestrator.md`
- Skill：[examples/skills/codex-orchestration/SKILL.md](./examples/skills/codex-orchestration/SKILL.md) → `~/.gemini/config/skills/codex-orchestration/SKILL.md`

刷新或重启 Antigravity MCP Servers 后即可生效。

### 4. 常见问题排查：`tool codex_* is not enabled for server codex`
- **已于 `v3.4.1+` 默认兼容修复**：部分安全/沙箱预设下的 Antigravity 客户端会拦截标注了 `openWorldHint: true` 的 MCP 工具；`v3.4.1+` 起全部 17 个工具默认显式声明 `"openWorldHint": false`（如需切回开放域标注可设环境变量 `CODEX_OPEN_WORLD_HINT=1`）。
- **升级后请重启 MCP 服务与新开会话**：在 Antigravity **MCP Servers** 面板对 `codex` 点击 **⋮ → Restart**（或 CLI 中执行 `/mcp` → `Restart`）以刷新宿主缓存的 `tools/list` 注解，随后新建对话再试。
- **检查局部过滤与权限规则**：运行 `python run_server.py --doctor` 查看 `warnings`，排查 `~/.gemini/config/mcp_config.json` 或工作区 `.agents/mcp_config.json` 中是否误配了 `disabledTools` / `enabledTools`；若希望免逐次确认自动放行 `codex` 工具调用，可在权限规则中配置 `mcp(codex/*)`。

---

## MCP 工具与资源一览

| 名称 | 类型 | 可见性 | 说明 |
| :--- | :--- | :--- | :--- |
| `codex_list_models` | 只读查询 | Model | 列出本机官方 Codex 可用模型及已启用的第三方/中转模型（`<provider_id>/<model_id>`） |
| `codex_ask` | 只读问答 | Model | 只读技术咨询、架构二审、根因分析与代码评审，支持自动路由至 DeepSeek 等已启用模型源 |
| `codex_run_task` | 同步任务 | Model | 在指定 `cwd` 串行执行编码任务，返回精简 JSON、`changed_files` 与 `diff_stat` |
| `codex_start_task` | 异步任务 | Model | 后台启动长耗时任务并立即返回 `job_id` |
| `codex_task_status` | 状态查询 | Model | 查询异步任务实时进度、模型、耗时与最终结果 |
| `codex_cancel_task` | 任务控制 | Model + App | 中断运行中的异步任务 |
| `codex_manage_threads` | 会话管理 | Model | 查看活跃 `thread_id`（按项目分组）、关闭单个线程或整项目线程（`close_project`），或重置 `app-server` |
| `codex_open_monitor` | Dashboard | Model + 左侧全局 | 打开 **Model Hub** 全局工作台，查看趋势、模型路由、账户额度卡片、连接与线程 |
| `codex_open_status` | Sidebar | Model + 右侧面板 | 打开/锁定 **Task Status** 面板，跟踪当前会话状态、中文步骤、文件胶囊与微指标底栏 |
| `codex_get_telemetry` | 数据拉取 | App-only | 供面板轮询实时在途调用、7 天趋势、统计与历史（零主模型 Token） |
| `codex_clear_telemetry` | 数据清理 | App-only | 清空本地持久化遥测记录 |
| `codex_app_health` | 健康诊断 | App-only | 供面板展示官方协议直连状态、认证模式、二进制路径与 UI 产物健康度 |
| `codex_app_quota` | 官方额度 | App-only | 读取官方订阅窗口，使用 `view=accounts` 查询各账户用量与余额 |
| `codex_app_providers` | 模型源管控 | App-only | 供「模型接入」面板增删改查、启用开关、连通性测试及拉取中转可用模型列表（API Key 自动脱敏且对主模型不可见） |
| `codex_app_settings` | 功能开关 | App-only | 供「系统与线程」面板读写通用可扩展开关配置（如额度显示开关、DeepSeek 余额显示、首屏实时刷新、默认临时会话等） |
| `codex_app_models` | 模型列表 | App-only | 供「系统与线程」面板读取本机 Codex 模型矩阵 |
| `codex_app_threads` | 线程管控 | App-only | 供「系统与线程」面板列出、关闭或重置 `app-server` 线程 |

`codex_ask` 和 `codex_run_task` 的 `sync_wait_sec` 默认是 120 秒，上限 150 秒。设为 `0` 可立即获取结果或后台交接。达到同步等待期限时，服务会在 180 秒 MCP 超时前返回 `status="running"` 和 `job_id`，Codex 继续在后台运行。使用 `codex_task_status(job_id=..., wait_sec=120)` 长轮询直到任务进入终态。省略 `wait_sec` 或设为 `0` 时立即返回当前状态。

---

## 环境变量说明

| 变量名 | 默认值 | 说明 |
| :--- | :--- | :--- |
| `CODEX_BIN` | 自动探测 | 显式指定官方 `codex.exe`（或 `codex`）可执行文件路径 |
| `CODEX_ALLOW_API_KEY` | 未开启 | 设为 `1` / `true` 时使用官方 `OPENAI_API_KEY` / `CODEX_API_KEY` 按量计费 |
| `CODEX_PERSIST_THREADS` | 未开启 | 默认采用 `ephemeral: true` 临时会话避免污染 Codex 客户端历史；设为 `1` 可切回持久化线程 |
| `CODEX_TELEMETRY_FILE` | `~/.gemini/config/codex-mcp-telemetry.jsonl` | 自定义本机遥测历史文件路径 |
| `CODEX_PROVIDERS_FILE` | `~/.gemini/config/codex-mcp-providers.json` | 自定义第三方模型源配置文件路径 |
| `CODEX_SETTINGS_FILE` | `~/.gemini/config/codex-mcp-settings.json` | 自定义通用功能开关配置文件路径 |
| `CODEX_DEFAULT_TIMEOUT_SEC` | `ask=600` / `run=900` / `start=1800` | 全局覆盖默认空闲无响应超时（秒）；Codex 持续输出推理或工具事件时会自动续期，不误杀长思考任务 |
| `CODEX_MCP_SYNC_WAIT_SEC` | `120` | 未传 `sync_wait_sec` 时的同步等待秒数，范围 0–150 |
| `CODEX_OPEN_WORLD_HINT` | `0`（关闭） | 设为 `1` / `true` 时恢复为 `codex_ask`、`codex_run_task`、`codex_start_task` 与 `codex_app_providers` 标注 `openWorldHint: true` |

---

## 构建参数与测试

在仓库根目录执行，推荐 Python 3.13 和 Node.js 22。完整构建将三个单文件 HTML 写入 `ui/dist/`。最后一条命令单独构建调试版侧栏，输出到仓库的 `build/debug/`。

```sh
python -m unittest discover -s tests -v
npm --prefix ui ci
npm --prefix ui test
npm --prefix ui run build
npm --prefix ui run build -- --target sidebar --outdir ../build/debug --no-minify
```

| 参数 | 默认值 | 用途 |
| --- | --- | --- |
| `--target` | `all` | 可选 `dashboard`、`sidebar`、`card`（旧宿主兼容卡片） |
| `--outdir` | `dist` | 相对 `ui/` 的目录或绝对路径，不改变服务读取路径 |
| `--no-minify` | 关闭 | 保留可读的 JavaScript，便于调试 |

在 GitHub Actions 的 **Build UI → Run workflow** 选择 `target` 与 `minify`，完成后在该次运行的 Artifacts 下载 HTML。该操作不会发布新版本。

在完整 UI 构建后，运行 `python -m pip install build` 和 `python -m build`，在根目录 `dist/` 获取源码包和 wheel。生产页面由 MCP 宿主加载。离线交互演示可单独运行 `npm --prefix ui/studio ci` 和 `npm --prefix ui/studio run build`，打开 `ui/studio/dist/dashboard/index.html` 或 `ui/studio/dist/sidebar/index.html`，演示仅使用模拟数据。

版本变更见 [更新日志](./CHANGELOG.md)。

## 任务与数据边界

写任务按规范化后的 Git 根目录在当前 MCP 服务进程内串行；其他进程或编辑器的写入仍需自行协调。复用线程时会在 turn/start 中显式应用本次请求的 cwd、sandboxPolicy 和禁止审批策略，防止继承旧线程的权限与目录。

异步任务最多接收 16 个未完成任务，保留最近约 200 条完成记录；状态持久化在遥测目录旁的 `codex-mcp-jobs.json`。服务重启后未完成任务显示 `interrupted`，不自动重试；先检查工作区。取消先进入 `cancelling`，收到中断结果后才显示 `cancelled`；如果任务抢先完成则显示 `completed`。

遥测默认保存提示词与回答片段、步骤、文件路径。`CODEX_TELEMETRY=0` 禁止写入遥测历史，`CODEX_TELEMETRY_CONTENT=0` 隐藏遥测中的提示词、回答与步骤内容；不会删除既有记录。异步任务记录独立保存任务结果，以上开关不清除它们。

Git 审计比较执行前后状态及 HEAD，覆盖任务期间提交的文件。它不是完整操作日志；未跟踪文件内容不计入 diff_stat，统计可能含同一路径原有改动。
