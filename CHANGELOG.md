# 更新日志（Changelog）

本文件记录 `antigravity-codex-mcp` 的所有重要版本变更。
<!-- 请统一使用简体中文编写更新日志，GitHub Release 工作流会自动提取对应 `## [x.y.z]` 章节作为发布说明 -->

## [5.0.2] - 2026-12-15

- 修复 Issue #10。官方 Codex 模型 ID 含斜杠时，支持显式指定模型、设为工作台默认模型及继续官方会话，并保留推理等级。
- 支持读取 `model_catalog_json` 指定的本地目录，以便离线识别官方模型。删除不存在的第三方连接时，保留同前缀的模型默认值和会话路由。

## [5.0.1] - 2026-12-14

- 限制遥测预览和步骤长度。每条持久化记录最多保留 50 个改动文件，列表快照最多返回 30 个，并保留文件总数。读取超限旧记录时自动压缩并原子替换 JSONL 文件。
- 大盘通过修订号跳过未变化快照的聚合。MCP 文本响应仅返回摘要，完整数据由结构化响应承载。结构化响应超出 512 KB 时逐级精简历史详情、淘汰最旧记录，并强制执行字节上限。
- 大盘和侧栏改用串行轮询，空闲时分别退避至 20 秒和 8 秒。页面隐藏或窗口失焦时暂停后台轮询和计时器刷新。改动文件列表用 `+N` 显示省略项数量。
- 补充遥测裁剪、旧数据压缩、修订号及响应大小上限测试，更新冒烟测试以读取结构化遥测，并将 Python 与 UI 版本同步升级至 5.0.1。

## [5.0.0] - 2026-12-14

### 品牌升级与架构里程碑

- **正式更名为 Antigravity Model Hub**：
  - 将 MCP UI 全局大盘入口升级为 **`Model Hub`**，右侧实时辅助面板入口升级为 **`Task Status`**，并将插件定位拓展为统一调度本机 Codex、DeepSeek 与兼容模型的智能编排中枢（完整保持 `codex_*` MCP 工具名称与 `~/.gemini/config/codex-mcp-*.json` 配置向后兼容，无迁移成本）。

### Model Hub 全局工作台与额度中心重构

- **1480px 宽屏卡片层级（`ui/src/monitor.css`）**：
  - 放弃原本大面积留白加细分割线的扁平布局，采用柔和浅灰画布 `--bg` 搭配独立圆角白卡 `--paper` 与轻阴影，全面统一「概览」KPI 四卡、双栏趋势与分布图、最近调用列表（新增状态胶囊与悬停底色）、协议健康区块以及「模型选择 / 模型接入 / 调用历史」全部标签页的视觉规范（同步适配深色主题）。
- **额度中心 `.wallet-card` 账号卡片重构（`ui/src/workbench.ts`、`ui/src/monitor.css`）**：
  - 为 `DeepSeek 官方`、`OpenRouter` 与自定义网关重构结构化账号钱包卡片：配备 `DS` / `OR` 专属徽标头像、状态小圆点与时间戳、醒目货币余额主数字与「充值 / 赠送」细分胶囊，以及圆角模型目录芯片，与上方官方 Codex 额度卡视觉完全一致。

### Task Status 右侧面板终极精修

- **顶栏、按钮与动效卡片比例全面瘦身（`ui/src/session.css`、`ui/src/sidebar.ts`）**：
  - 使用 `.session-view.sb-card` 高优先级样式消除全局 `controls.css` 的大按钮撑高问题，将 `Thread` / `EN` / `复制` 按钮统一精简至 `21px` 高度；将粒子球缩小为 `30px`，顶部状态卡与内嵌 5h 进度条更加纤薄精致。
- **底部三列微指标卡 & DeepSeek 执行过程中文化（`ui/src/sidebar.ts`、`ui/src/session.css`）**：
  - 底部状态区告别零散等宽折行，改为与多轮芯片呼应的微卡片容器（耗时与权限/工具胶囊 + 三列对齐 `总 Token` / `缓存命中率` / `输出` 网格 + 单行省略工作区路径，悬停即显示完整五项明细）。
  - 扩展 `localizeStepLabel()` 覆写 `Connected`、`Started/Completed read_file`、`edit_file`、`write_file`、`run_command` 等第三方/工具过程文案，实现 Codex 与 DeepSeek 双引擎时间线全中文一致展示。

### 文档与视觉资产

- 更新中文 [README.md](./README.md) 与英文 [README.en.md](./README.en.md) 介绍，并使用基于 `v5.0.0` 生产构建直出的全套 2x 高清截图（[docs/images/](./docs/images)）替换旧版图片。

## [4.0.3] - 2026-12-14

### 优化与新增

- **低调会话切换触发器与不越界自定义下拉浮层（`ui/src/sidebar.ts`、`ui/src/session.css`）**：
  - 移除顶部独立的 `<select>` 选择栏，将会话切换融合进「当前会话」副标题行（`#sb-session-trigger`），静止状态下仅为低调灰字与微弱下箭头，悬停才浮现微底色。
  - 点击后在 `document.body` 弹出自定义 Frosted Graphite 浮层菜单（`#sb-session-menu`），宽度严格限制在侧栏内部（`left: 10px; right: 10px` 永不溢出屏幕），支持实时搜索筛选、「自动跟随最新」置顶及状态圆点与模型标签展示；手动锁定旧会话时仅在右侧呈现紧凑 `● 新会话` 胶囊。
- **「执行结果」文件胶囊化、一键复制与折叠渐隐卡（`ui/src/markdown.ts`、`ui/src/sidebar.ts`、`ui/src/session.css`）**：
  - 升级轻量 Markdown 解析器，自动将 `[文本](本地路径)` 解析为行内可点击文件胶囊（`.md-file-pill`：隐藏冗长绝对路径，悬停触发防闪烁悬浮卡显示完整路径，点击可在 Antigravity 中打开文件），并支持紧凑 Markdown 表格与安全外链渲染。
  - 卡片右上角新增一键复制，结果区默认折叠至 `128px` 配合柔和底部渐隐与「展开全部 ▾ / 收起 ▴」开关，避免长结果挤占「变更文件」和底部统计。
- **执行过程中文化与整体紧凑排版（`ui/src/sidebar.ts`、`ui/src/session.css`）**：
  - 中文模式下自动将 `Started/Completed command execution`、`reasoning`、`agent message`、`file changes`、`web search` 等执行过程步骤本地化为规范中文（如「开始执行命令」「完成思考推理」），切换到 `EN` 时保持英文。
  - 全局收紧侧栏卡片间距、时间线行高与图标尺寸，显著提升首屏有效信息密度。

## [4.0.2] - 2026-12-14

### 优化与改版

- **右侧 `Codex Status` 顶部状态卡片整合与 5 小时用量进度条（`ui/src/sidebar.ts`、`ui/src/session.css`）**：
  - 将原独立模型选择卡片内的模型名称与推理等级胶囊（如 `gpt-6.2-sol` + `medium`）直接整合到顶部动态状态卡片内部（位于执行阶段标题下方），并保持旋转粒子球与 12 股流动波浪背景动效完整展示。
  - 移除侧栏冗余的临时模型选择卡片（`#sb-model` / `#sb-quick`），释放垂直空间让执行时间线更靠前展示；模型切换与账号管理统一收口至监控大盘。
  - 在动效状态卡片底部内嵌 5 小时用量进度条（方案 A 一体式）：实时显示已用百分比（含 `< 75%` 主题色、`>= 75%` 琥珀色预警、`>= 90%` 红色警示）与重置倒计时，复用 `codex_app_quota` SWR 缓存静默刷新并受 `show_codex_quota` 设置开关控制。

## [4.0.1] - 2026-12-14

### 优化与新增

- **精简 Codex 子代理运行时提速（`codex_mcp/settings.py`、`codex_mcp/discovery.py`、`codex_mcp/client.py`）**：
  - 新增 `slim_codex_runtime`（默认开启）设置：启动子代理 `codex app-server` 时通过 `-c` / `--disable` 参数按次关闭冗余桌面端 MCP 服务器、插件与记忆读写，并注入 `model_verbosity=low` 降低冗余输出；完全不修改用户桌面端 `~/.codex/config.toml`。
  - 增加启动失败自动降级回退（重试标准 `--stdio` 命令），以及在空闲切换设置时自动平滑重启应用配置；在 Windows 下通过 `HOMEDRIVE` + `HOMEPATH` 兜底定位真实 `.codex/config.toml`。
- **右侧 `Codex Status` 会话切换与精确追踪（`ui/src/sidebar.ts`、`ui/src/session.css`）**：
  - 顶部新增紧凑会话切换栏（`#sb-session-select` 与 `回到最新会话` 快捷胶囊）：支持「自动跟随最新」与手动锁定特定会话，并修复短时已完成任务被漏跟及 `ontoolresult` 焦点抢占的问题；支持按 `project` 持续追踪当前项目最新进度，同时在规则/技能模板补充 `codex_open_status` 主动绑定引导。
- **单行步骤省略与防闪烁悬浮详情卡（`codex_mcp/telemetry.py`、`codex_mcp/client.py`、`ui/src/sidebar.ts`、`ui/src/session.css`）**：
  - 后端单行归一化 `step.label`（最多 160 字符）并保留完整 `step.detail`（最多 1200 字符）；右侧时间线步骤统一居中单行省略展示，鼠标悬停即在 `document.body` 挂载独立的 Frosted Graphite 悬浮卡 `#sb-step-tip`（1 秒轮询刷新不闪烁，支持内部滚动与一键复制）。

### 修复与构建

- **跨平台构建一致性与测试隔离（`ui/build.mjs`、`tests/test_codex_mcp.py`）**：
  - `ui/build.mjs` 在打包 CSS/JS 前统一将 CRLF 归一化为 LF，消除 Windows 与 Linux CI 间 `ui/dist` 换行差异。
  - 隔离 `TestAppServerClient` 测试的扩展线程持久化目录，并新增精简启动与步骤详情防回归单测。

## [4.0.0] - 2026-12-12

### 多模型工作台

- 在「模型选择」中分别设置问答与编码任务的默认模型和推理等级，按模型或账户搜索、收藏，查看写入权限和可用额度。变更只影响后续请求。
- 「额度中心」分账户展示 Codex 订阅窗口、DeepSeek 官方余额和 OpenRouter 官方额度。其他网关显示本机记录的调用和 Token 用量。目录与额度独立缓存、后台刷新。
- 监控大盘新增七天趋势曲线、模型调用分布和最近调用列表。重新设计下拉菜单、开关、筛选与窄屏布局，支持浅色和深色主题。

### 会话面板

- 右侧面板自动跟随当前会话。小型粒子球旁仅显示执行阶段，步骤、结果和文件分区展示。宿主无法提供会话时，在当前聊天中用与执行请求相同的 `session_key` 调用 `codex_open_status`。
- 可按工作区和会话设置临时模型。重启服务后该选择失效，已有线程保持原引擎。

### 安装、升级与构建

- 源码包和 wheel 均含预构建的 MCP 界面。需要 Python 3.11 或更高版本。源码用户运行 `python run_server.py --doctor`，wheel 用户安装后运行 `python -m run_server --doctor`。
- 升级前等在途任务完成，保留原有设置与账户文件。升级后重启 MCP 服务并重新打开面板。第三方服务会收到请求内容和获准读取的工具结果，请只配置可信端点。
- 使用 Node.js 22 在项目根目录运行 `npm --prefix ui ci` 和 `npm --prefix ui run build`。支持 `--target`、`--outdir` 和 `--no-minify`。[查看构建参数与使用说明](https://github.com/poliucode/antigravity-codex-mcp/blob/v4.0.0/README.md)。

## [3.4.1] - 2026-12-10

### 修复
- **Antigravity 受限策略下核心工具报 `not enabled` 兼容问题（`run_server.py`，关闭 [#9](https://github.com/poliucode/antigravity-codex-mcp/issues/9)）**：
  - 将 `codex_ask`、`codex_run_task`、`codex_start_task` 与 UI 专用工具 `codex_app_providers` 的 MCP `annotations.openWorldHint` 默认值显式设为 `False`（全量 17 个工具默认均显式声明 `"openWorldHint": False`），解决 Antigravity 默认/沙箱策略拦截开放域注解工具导致即便 UI 全勾选仍报错 `tool codex_* is not enabled for server codex` 的问题（保留 `CODEX_OPEN_WORLD_HINT=1` 环境变量按需恢复）。

### 新增与优化
- **`--doctor` 新增 Antigravity `mcp_config.json` 配置冲突体检（`codex_mcp/client.py`）**：
  - 在只读零密钥接触前提下检测 `~/.gemini/config/mcp_config.json` 与当前目录 `.agents/mcp_config.json` 中 `codex` 条目的 `disabled: true`、`disabledTools` 屏蔽或 `enabledTools` 遗漏核心工具情况，并在 `warnings` 字段输出可操作提示。
- **配置模板、Plan Mode 编排规范与排障文档升级**：
  - 更新 [examples/mcp_config.json](./examples/mcp_config.json) 对齐 Antigravity 最新官方配置字段（`disabled` / `timeoutSeconds`）；在 [SKILL.md](./examples/skills/codex-orchestration/SKILL.md) 与 [codex-orchestrator.md](./examples/rules/codex-orchestrator.md) 中明确 Plan Mode 只读阶段与 Execution Mode 写入阶段的调用边界；在 [README.md](./README.md) 与 [README.en.md](./README.en.md) 补充重启刷新缓存、`mcp(codex/*)` 放行及 `not enabled` 排查指引。
- **防回归单元测试（`tests/test_codex_mcp.py`）**：
  - 新增 `test_all_mcp_tools_explicitly_declare_closed_world_hint_by_default` 与 `test_doctor_warns_on_mcp_config_disabled_or_filtered_codex_tools`。

## [3.4.0] - 2026-12-09

### 修复
- **沙箱环境下确认弹窗失效问题（`ui/src/dashboard.ts`、`ui/src/i18n.ts`，关闭 [#7](https://github.com/poliucode/antigravity-codex-mcp/issues/7)）**：
  - 将「删除模型源」、「清空历史」与「重置进程」三处原本调用浏览器原生 `window.confirm()` 的交互（在无 `allow-modals` 的 Antigravity 沙箱 iframe 中会被静默拦截返回 `false`）全部替换为遵循 Frosted Graphite 视觉规范的自定义 DOM 确认弹窗 `openConfirmModal()`（支持遮罩点击、`Esc` 取消、焦点隔离与 `×` 关闭）。
  - 为上述三个高危操作补齐按钮防连点锁定、`try/catch` 异常捕获与 `isError` Toast 错误提示，并在前端单元测试中加入静态扫描断言，禁止 `ui/src/*.ts` 引入原生 `window.confirm` / `window.alert` / `window.prompt`。

### 新增
- **UI 双通道默认模型与推理等级选择（`codex_mcp/settings.py`、`codex_mcp/client.py`、`ui/src/dashboard.ts`，关闭 [#8](https://github.com/poliucode/antigravity-codex-mcp/issues/8)）**：
  - 扩展 `SettingsStore`（`codex-mcp-settings.json`）支持字符串与枚举配置，在完全不改写 `~/.codex/config.toml` 的前提下新增**问答（`codex_ask`）**与**编码任务（`codex_run_task` / `codex_start_task`）**两套独立默认模型与推理强度选择，以及 `model_override_mode` 策略切换（`缺省时使用 fallback` / `强制使用 force`，已有 `thread_id` 多轮续聊始终保持原线程引擎归属不被打断）。
  - 概览页新增「默认模型路由（Default Model Routing）」双向控制卡片，模型列表按「官方 Codex」与「第三方 / 中转站」分组展示，推理等级下拉框按所选模型动态适配并在编码槽位自动限制只读中转站；「系统与线程 → 本地模型矩阵」卡片同步支持一键「设为问答默认 / 设为编码默认」。
  - 补齐 `list_models()` 跨引擎默认标识（`is_ask_default`、`is_task_default`）与 `supported_reasoning_efforts` 兜底展示，并在禁用/删除第三方模型源时提供失效自愈回退与自动清理机制。

## [3.3.0] - 2026-12-08

### 新增
- **跨引擎逻辑会话合并与重启持久化（`ui/src/shared.ts`、`codex_mcp/providers.py`、`codex_mcp/client.py`）**：
  - 将「官方 Codex 编码 → DeepSeek 审校 → Codex 返工」同一项目与 `session_key` 的跨引擎多轮调用合并为同一逻辑会话；轮次芯片自动标出来源（如 `#1 Codex ✓`、`#2 DS ✓`）。
  - 持久化最近 24 小时内的外部模型源 `ext-*` 会话消息（`codex-mcp-ext-sessions.json`）与 `session_key` 会话映射（`codex-mcp-sessions.json`），刷新 MCP 服务后多轮续聊不断线；若旧官方线程不可恢复则自动透明重建新线程。
- **右侧监控面板体验全面升级（`ui/src/sidebar.ts`）**：
  - 修复活跃任务按耗时倒序导致的界面卡死问题（`TelemetryStore` 改为按 `last_activity_mono` 活跃排序），新增 `codex_open_status` 可选 `thread_id`/`session_key`/`project` 聚焦参数与多轮切换条（`#sb-turn-strip`）。
  - 实现**粘性自动跟随**（防止多任务并发时视图来回横跳）、多项目下拉筛选、自适应轮询（运行中 1000ms 高刷 / 空闲 3500ms 节能），以及提示词/轻 Markdown 摘要的点击展开与收起。
- **大盘 Hero 卡片与分组时间线齐平（`ui/src/dashboard.ts`）**：
  - 概览页顶部 Hero 实时卡片补齐模型源徽标、模型/推理强度、项目、 `#session_key`、轮次统计与工具次数，并新增直达**中断**按钮。
  - 时间线「按会话」视图接入同一套跨引擎逻辑会话分组，支持在分组卡片内同时展现实时运行轮次与混合引擎徽标。

### 优化
- **Windows CRLF/LF 编辑容错与流式进度反馈（`codex_mcp/agent_tools.py`、`codex_mcp/providers.py`）**：
  - `_edit_file` 在精确匹配未命中时自动执行 LF 归一化匹配并保留原文件换行风格写回，消除 Windows 仓库编辑失败重试。
  - 流式思考与生成阶段定期推送累计输出字符数到进度条（每 0.6s 节流更新）。

## [3.2.0] - 2026-12-05

### 新增
- **第三方/中转站本地 Tool-Calling Agent 完整读写编码闭环（`codex_mcp/agent_tools.py`、`codex_mcp/providers.py`、`codex_mcp/client.py`）**：
  - 正式放行 `codex_run_task` 与 `codex_start_task` 路由至 `<provider_id>/<model_id>`（如 DeepSeek、中转站 GLM/Claude/GPT）；`codex_ask` 显式传入 `cwd` 时同步自动开放只读工作区检索工具。
  - 零外部依赖实现 7 个本地工作区工具：只读集（`list_dir`、`read_file`、`search_files`）与读写集（`write_file`、`edit_file`、`delete_file`、`run_command`），直接复用工作区互斥锁（`_workspace_lock`）、Git 变更审计（`changed_files` / `diff_stat`）与 7 态粒子球里程碑动画。
- **第三方 Agent 安全护栏与可中断子进程执行（`codex_mcp/agent_tools.py`）**：
  - 新增 `.git/` 内部文件写保护（`write_file`/`edit_file`/`delete_file` 禁止触碰 `.git`）、二进制与路径逃逸拦截，以及高危终端命令（跨盘符删除、`mkfs`/`format`、强制 `git push --force`、管道执行远端脚本、`Invoke-Expression` 等）拦截。
  - `_run_command` 改用 `subprocess.Popen` 异步轮询 `cancel_check()` 与双线程读管道，侧边栏点击「中断」时立即终止整个子进程树并抛出 `InterruptedError`（`execute_workspace_tool` 显式放行透传）。
- **中转站网关兼容与长对话优化（`codex_mcp/providers.py`）**：
  - 新增非流式 `application/json` 响应兜底解析（兼容部分中转站在携带 `tools` 时返回完整 JSON），并在 DeepSeek 思考模型跨轮次调工具时完整保留 `reasoning_content`。
  - 新增 `_compact_tool_history()` 自动折叠较早轮次超过 800 字符的工具大输出，防止多轮读文件与命令输出撑爆上下文窗口。
  - 若模型返回不支持 `tools` 的 HTTP 400 错误，`read-only` 模式自动降级为纯文本问答，`workspace-write` 模式返回明确错误提示。
- **前端 UI 权限控制与调用次数展示（`codex_mcp/settings.py`、`codex_mcp/telemetry.py`、`ui/src/dashboard.ts`、`ui/src/sidebar.ts`）**：
  - 新增全局安全总开关：`allow_external_workspace_write`（允许第三方修改工作区代码）与 `allow_external_run_command`（允许第三方执行终端命令）。
  - 在「模型源 / Providers」编辑弹窗新增单模型源工具权限模式 `tool_mode`（`auto` 读写+命令 / `write_no_cmd` 仅读写 / `read_only` 仅只读 / `disabled` 纯文本）与最大轮次 `max_tool_rounds`（1–60），卡片同步展示权限徽标。
  - 在 `TelemetryStore`、右侧边栏及调用历史中记录并展示每次调用的 `tool_calls_count`（`N 次工具`）。

### 文档
- 更新 [README.md](./README.md)、[README.en.md](./README.en.md) 与内置编排 Rule/Skill，说明第三方模型源现已支持完整的只读检索与工作区读写编码任务及安全护栏机制。

## [3.1.1] - 2026-12-05

### 修复
- **概览页 Hero 卡片横向溢出问题（`ui/src/dashboard.ts`）**：为 `.dash`、`.dashboard-tab`、`.section`、`.orb-hero`、`.orb-head-info` 与 `.orb-step-list` 显式约束 `grid-template-columns: minmax(0, 1fr)`；将 `.orb-sub` 改为支持断词换行的最多 2 行截断（悬停 `title` 保留全文），`.orb-step-label` 改为最多 3 行自动换行截断，并固定 `.orb-step-ts`（`flex: none; white-space: nowrap`），避免超长提示词或步骤内容撑破卡片边界。

### 文档
- **补充实景使用效果图（`docs/images/real-usage-sidebar.jpg`、`docs/images/real-usage-monitor.jpg`）**：在 [README.md](./README.md) 与 [README.en.md](./README.en.md) 中加入 Google Antigravity Orchestrator 真实编排期间的分屏（`Codex Status`）与 `Codex Monitor` 实时监控效果图。

## [3.1.0] - 2026-12-05

### 新增
- **会话规范与分类管理（`codex_mcp/client.py`、`ui/src/dashboard.ts`）**：MCP `thread/start` 默认启用 `ephemeral: true`（可通过 `CODEX_PERSIST_THREADS=1` 或开关恢复持久化），避免频繁刷屏 Codex 桌面端侧边栏；新增工作区同任务 `session_key` 自动复用、`codex_manage_threads` 的 `close_project` 按项目清理能力、调用历史按项目筛选与按会话分组（`By Thread`）折叠视图，以及线程面板的项目分组管理。
- **自定义中转站远端 `/models` 拉取与勾选（`codex_mcp/providers.py`、`ui/src/dashboard.ts`）**：在 `codex_app_providers` 新增 `fetch_models` 动作，支持在编辑中转站弹窗内一键拉取 `/models` 接口列表并多选添加模型，报错信息自动执行密钥脱敏。
- **企业/内网中转站 SSL 兼容性修复（`codex_mcp/providers.py`）**：新增 `_build_ssl_context()`，默认清除 Python 3.13 严格校验证书扩展导致的 `VERIFY_X509_STRICT` 限制（仍完整保留 `CERT_REQUIRED`、CA 链、有效期与域名校验），并支持按模型源单独开启 `insecure_skip_verify` 适配内网自签名网关。
- **通用可扩展功能开关中心（`codex_mcp/settings.py`、`codex_app_settings`）**：新增声明式特性开关模块，配置持久化于 `~/.gemini/config/codex-mcp-settings.json`（支持 `CODEX_SETTINGS_FILE` 覆盖），首期内置 `show_codex_quota`、`show_deepseek_balance`、`fresh_quota_on_open` 与 `ephemeral_threads`。
- **首屏实时刷新额度与 DeepSeek 官方余额**：新增 `fresh_quota_on_open` 控制打开 Codex Monitor 时等待实时额度返回而不展示旧缓存；并在额度卡片内并排展示 DeepSeek 官方 `GET /user/balance` 账户余额、充值与赠送金额。
- **GitHub Release 自动化与 CI 测试稳定性修复（`.github/workflows/release.yml`、`codex_mcp/client.py`、`tests/test_task_safety.py`）**：新增基于 `v*` Tag 触发的自动化 Release 工作流（校验测试 + UI 构建 + 自动提取本文件对应版本中文说明并发布）；在 `shutdown()` 中等待后台工作线程退出后再清理临时目录，彻底消除 Windows `WinError 32` 文件占用与 Python 3.11 CI 偶发竞争失败。

### 优化
- **右侧边栏自动换行与上下文展示增强（`ui/src/sidebar.ts`）**：修复窄边栏下网格文本横向截断溢出的问题，改为整齐的多行自适应展示，补充模型源标签、模型/推理强度、项目名、`#session_key`、任务摘要及 Token 明细。

## [3.0.0] - 2026-12-05

### 新增
- **双引擎第三方 API / 自定义中转站与 DeepSeek 支持（`codex_mcp/providers.py`）**：在完全不修改 `~/.codex/config.toml`、不干扰官方 Codex 通道的前提下，新增零外部依赖标准库 OpenAI 兼容 HTTP/SSE 引擎，内置 **DeepSeek 官方**（`deepseek-reasoner`、`deepseek-chat`）、**OpenRouter** 与 **自定义中转站** 预设。
- **严格密钥隔离（`codex_app_providers`）**：第三方模型源配置独立保存在 `~/.gemini/config/codex-mcp-providers.json`（支持 `CODEX_PROVIDERS_FILE` 覆盖），兼容 `env:VAR_NAME` 环境变量引用与脱敏返回（`sk-****xxxx`），明文 API Key 永不暴露给主对话大模型。
- **命名空间自主路由与多轮上下文**：`codex_list_models` 自动合并已启用模型源并生成 `<provider_id>/<model_id>`（如 `deepseek/deepseek-reasoner`）；`codex_ask` 按前缀或 `ext-*` 会话 ID 自动分流执行，解析 DeepSeek `reasoning_content` 推理链与 `usage` Token，并接入 `codex_manage_threads`。
- **监控面板「模型源 / Providers」页签与来源标识（`ui/src/dashboard.ts`）**：新增模型源管理页签（含受保护的官方 Codex 卡片、DeepSeek/中转站卡片、启停开关、连通性测试、新增/编辑弹窗与标签编辑器），并在概览、调用历史与系统页签增加来源徽标与筛选器。

## [2.2.0] - 2026-12-02

### 新增
- **7 态阶段感知变形粒子球（36px 侧栏 / 40px 大盘）**：收紧球体尺寸并针对各执行阶段配置专属物理动效——`idle`（慢旋星轨呼吸环）、`connecting`（声呐脉冲波纹）、`thinking`（3D 神经星网与突触闪光）、`coding`（双轨螺旋粒子流）、`executing`（动能核心与琥珀火花）、`completed`（弹性收敛为虚线点环 + 动态描边 `✓`）与 `failed`（阻尼微震珊瑚红环 + `×`），页面不可见时通过 `visibilitychange` 自动休眠降耗。
- **统一线性图标体系与微交互（`ui/src/icons.ts`）**：为导航页签、KPI 卡片、操作按钮与按 `step.kind` 分类的步骤列表配备统一 `1.5px` 线性 SVG 图标，配合刷新 360° 旋动、复制成功弹性变绿 `✓`、玻璃流光进度条与卡片微浮反馈。
- **额度环形微仪表与 7 天趋势图升级**：为官方 5 小时/周额度卡片增加 28px SVG 环形微仪表；为近 7 天柱状图补充水平虚线网格、纵向微渐变及自定义毛玻璃悬浮 Tooltip。
- **基于活跃事件的空闲超时续期**：提升默认超时上限（`ask=600s`、`run=900s`、`start=1800s`，支持 `CODEX_DEFAULT_TIMEOUT_SEC` 覆盖），并在 Codex 持续输出事件时自动顺延空闲计时器，避免长思考任务被误中断。

### 优化
- **零闪烁 DOM 签名增量更新与骨架屏**：引入内容签名比对更新，防止 3 秒轮询打断鼠标悬停或动画状态；新增骨架屏加载态与深色模式零首帧白闪初始化。
- **入参校验加固**：在 `run_server.py` 中对字符串、`timeout_sec` 与 `limit` 参数补充严格合法性校验。

## [2.1.0] - 2026-11-30

### 新增
- **独立执行态右侧边栏（`codex_open_status` / `ui://codex/sidebar.html`）**：与全局监控大盘彻底解耦，仅专注展示当前/最近一次任务进度、4 态变形粒子球、步骤清单与改动文件标签。
- **Codex 官方 5 小时额度与周额度监控（`codex_app_quota`）**：通过 OpenAI 官方 `account/rateLimits/read` 本地 RPC 实时读取订阅配额（60 秒缓存，零逆向、零抓包），展示剩余百分比、重置倒计时及免费重置券数量。
- **4 态变形粒子球**：实现 `running`（3D 斐波那契星座旋转球）、`completed`（虚线点环 + 动态 `✓`）、`idle`（静息点环）与 `failed`（红环 + `×`）之间的平滑形态过渡，任务结束后自动暂停渲染循环。

## [2.0.0] - 2026-11-30

### 新增
- **Frosted Graphite UI v2.0**：极简磨砂质感重构，支持跟随宿主深浅色主题自动同步，并通过 CSS Container Query 自动适配窄边栏（`< 560px`）与宽屏 Bento 布局。
- **全界面中英文实时切换**：支持在调用卡与监控面板内一键切换简体中文 / English，偏好通过 `localStorage` 持久化并自动检测语言环境。
- **官方协议健康卡（`codex_app_health`）**：新增 `app`-only 工具，实时汇报 `codex app-server --stdio` 协议连通状态、官方认证模式（ChatGPT 官方会话 / 官方 API Key）、二进制路径、零外部代理声明与 UI 构建包状态。
- **模块化 `codex_mcp/` 包重构**：将原 `codex_client.py` 拆分为 `discovery.py`、`git_audit.py`、`telemetry.py`、`client.py` 与 `__version__.py`，同时保持向后兼容导入与零外部 Python 依赖。
- **卡片与时间线体验升级**：修复文件标签状态徽标（`M`/`A`/`D`）及目录/文件名分离展示，支持轻量 Markdown 摘要渲染、异步运行卡实时步骤条、`Calls / Tokens` 7 天趋势切换、“仅看有文件改动”筛选及 JSON 导出。
- **GitHub 工程化规范完善**：完善双语 README、GitHub Actions 多平台（Ubuntu / Windows / macOS × Python 3.11 / 3.13）CI 矩阵、`pyproject.toml` 与 Issue 模板。

### 优化
- **遥测缓存与容量扩展**：为 `TelemetryStore` 新增基于 `(mtime_ns, size)` 的内存缓存，并将历史保留上限提升至 2,000 条。
- **统一版本号管理**：`__version__` 作为单一版本来源，同时用于 MCP `serverInfo`、Codex `clientInfo` 与 `--doctor` 自检输出。
- **优雅退出清理**：退出时自动清理临时 `codex-mcp-ask-*` 工作目录。

## [1.2.0] - 2026-11-29
- 服务端架构加固（非阻塞 stdio 线程池、按线程互斥锁、60 行 stderr 环形缓冲区、脏工作区 Git 指纹审计）与 `--doctor` 命令行自检。
- 初版 MCP App 调用卡与全局监控面板发布。
