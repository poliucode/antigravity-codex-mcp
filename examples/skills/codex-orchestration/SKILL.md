---
name: codex-orchestration
description: Playbook for Antigravity Orchestrator (Planner & Executor) to autonomously delegate coding, refactoring, testing, and second-opinion review tasks to local Codex via CodexMCP while guaranteeing sequential workspace safety and explicit model visibility.
---

# codex-orchestration: Orchestrator 自主分派 Codex 执行规范

本规范用于指导 Antigravity 的 Planner 与 Executor 如何在不打扰用户的前提下，把合适的研发子任务自主分派给本机 Codex，并保证**当前工作区串行安全**与**每次调用的模型透明可见**。

## 1. 先选定本机 Codex 模型与推理等级

首次派发或不确定可用模型时，先调用 `codex_list_models` 获取本机最新可用模型列表与默认配置，按任务复杂度选择 `model` 与 `reasoning_effort`：

- **简单查询 / 常规编码 / 单测 / 清晰改动**：优先使用本机默认主力模型（如 `gpt-6.2-sol`）+ `low`（一般复杂实现可用 `medium`），避免简单问题陷入冗长推理与冗余工具调用。
- **复杂架构 / 疑难 Bug / 跨模块重重构 / 深度评审**：显式指定更强模型或提升推理等级（如 `gpt-6.2-astra` 或 `gpt-6.2-sol` + `medium` / `high` / `xhigh`）。
- **第三方 / 中转模型源路由（如 DeepSeek、自定义中转站）**：若 `codex_list_models` 返回了已启用的 `<provider_id>/<model_id>` 模型（例如 `deepseek/deepseek-reasoner`、`deepseek/deepseek-chat`），不仅可在 **`codex_ask`** 中用于中文深度思考、只读看代码与架构评审（传入 `cwd` 即自动开放只读工作区检索工具），也可在支持 OpenAI Function Calling (`tools`) 时直接用于 **`codex_run_task` / `codex_start_task`** 读写修改工作区文件并运行验证命令（同样复用 `ext-*` `thread_id` 与 Git 审计）。
- **严禁盲猜不存在的模型 ID**：必须使用 `codex_list_models` 返回列表中的 `id`（或省略以使用 `configured_default_model`）。

## 2. Planner 规划契约（Plan Mode 只读边界）

- **Plan Mode（只读规划阶段）**：仅可调用只读工具 `codex_list_models`、`codex_ask`（`readOnlyHint: True`）以及 `codex_task_status`（若 `codex_ask` 超过同步等待转入后台）；**严禁在规划回合调用 `codex_run_task` 或写权限 `codex_start_task`**。
- 当 Planner 判断某步骤适合交给 Codex 执行时，必须在执行计划中显式写明：
  - 调用工具：`codex_run_task`（常规同步编码，默认空闲超时 900s）、`codex_start_task`（复杂长耗时编码或 `gpt-6.2-astra` / `high` 及以上深度只读方案设计，可传 `sandbox="read-only"`，默认空闲超时 1800s）、或 `codex_ask`（常规只读分析/二审，默认空闲超时 600s）。
  - 建议的 `model` 与 `reasoning_effort`（对于复杂架构或预计思考超过 5 分钟的高推理任务，优先使用 `codex_start_task` + `codex_task_status` 异步轮询，彻底规避同步等待超时）。
  - 允许改动的目录/文件范围与禁止越界项。
  - Codex 完成后 Executor 要执行的本地验收命令（如单测、编译、lint）。

## 3. 编写高质量 Task Brief（不要倾倒对话全文）

Codex 可以直接读取 `cwd` 下的代码文件，因此 `prompt` 应简洁结构化：
- **目标**：要实现或修复什么行为。
- **范围**：重点涉及的文件或模块路径，明确不要改动的区域。
- **约束**：遵循项目代码规范、保持现有公共接口兼容。
- **验收**：需要满足的边界条件，以及交付前需自测的命令。

## 4. 串行工作区安全与多轮返工闭环

1. **串行写入原则**：在 `codex_run_task`（或 `codex_start_task` 运行期间）对目标 `cwd` 执行 `workspace-write` 时，Antigravity Executor **不得同时修改同一工作区文件**。
2. **后台任务交接**：`codex_run_task` 返回 `status="running"` 和 `job_id` 后，Codex 仍在后台运行，可能继续写入。同 `codex_start_task` 一样，使用 `codex_task_status(job_id=..., wait_sec=120)` 长轮询，等到 `completed`、`failed` 或 `cancelled` 后再操作同一工作区。
3. **结果审计与本地验收**：
   - 检查返回的 `changed_files` 与 `diff_stat`，确认没有越界修改。
   - 在本地运行计划指定的测试或编译命令验证结果。
4. **会话复用与降噪（`ephemeral` + `session_key` / `thread_id`）及侧栏绑定**：
   - MCP 默认启用临时会话（`ephemeral: True`），不会污染 Codex 客户端侧边栏「最近」列表；若确需持久化可设置 `CODEX_PERSIST_THREADS=1`。
   - 对同一文档分段阅读、同一模块返工或连续评审，**务必传入一致的 `session_key`（如 `"design-doc"`、`"auth-refactor"`）或直接复用上一次返回的 `thread_id`**，减少零散会话并吃满 Prompt Cache。
   - 若用户已打开右侧 `Codex Status` 侧栏监控，在新对话首次委派时可顺带调用一次 `codex_open_status(session_key=..., project=...)`，让侧栏准确绑定当前对话所属会话或项目（避免宿主不传会话 ID 时仍停留在旧对话）。
   - **返工闭环（最多 2 轮）**：若本地测试/编译失败，将关键报错信息通过**同一个 `thread_id` 或 `session_key`** 发回 `codex_run_task` 要求 Codex 修复，无需从头开新会话；连续 2 轮仍未通过则交回 Planner 重新规划。
   - 完成后如需释放某项目全部活跃线程，可调用 `codex_manage_threads(action="close_project", project="<项目名>")`。

## 5. 强制模型可见性汇报格式

每次调用 Codex 完成后，工具输出首行会明确给出：
`[Codex Model: <model> | Reasoning: <reasoning_effort> | Sandbox: <sandbox> | Thread: <thread_id>]`

Executor 和最终回复给用户时，**必须明确标出本次实际使用的来源、模型与推理等级**，例如：
- `已委派本机 Codex（模型：gpt-6.2-sol，推理等级：medium，thread：<id>）完成修改：...`
- `已委派 DeepSeek（模型：deepseek/deepseek-reasoner，推理等级：reasoning，thread：<id>）完成架构二审：...`
- 若同一对话中多次调用了不同来源或模型，需分别列出各步骤对应的来源与模型。
