import { version } from "../package.json";
import { tr } from "./workbench.js";
import type { QuotaPayload, SettingsPayload } from "./shared.js";
import { App } from "@modelcontextprotocol/ext-apps";
import { getLang, onLangChange, t, toggleLang } from "./i18n.js";
import { sessionWave } from "./session-wave.js";
import { ICONS, stepKindIcon } from "./icons.js";
import { renderLightMarkdown } from "./markdown.js";
import { phaseColor, phaseBadgeLabel, ParticleOrb, resolveOrbPhase } from "./particle-orb.js";
import {
  applyThemeFromContext,
  buildThreadToSessionMap,
  copyWithFeedback,
  escapeHtml,
  extractStructuredPayload,
  flashCopyButton,
  formatClockTime,
  formatDuration,
  formatTokens,
  FROSTED_BASE_CSS,
  openFileInAuxPane,
  renderFileChips,
  renderLangButton,
  resolveLogicalSessionId,
  resolveRecordProject,
  shortCwd,
  showToast,
  type ChangedFile,
  type TelemetryRecord,
  type TelemetrySnapshot,
} from "./shared.js";

const SIDEBAR_CSS = `
${FROSTED_BASE_CSS}
html, body { width: 100%; max-width: 100%; overflow-x: hidden; }
html, body { background: var(--fg-surface); }
.sb-card {
  display: grid; grid-template-columns: minmax(0, 1fr); gap: 7px;
  padding: 9px 11px; width: 100%; max-width: 100%; overflow-wrap: anywhere;
}
.sb-card > * { min-width: 0; }
.sb-card [hidden], .sb-card > :empty { display: none !important; }
.sb-head { display: flex; align-items: center; justify-content: space-between; flex-wrap: wrap; gap: 6px; }
.sb-head-title { font-size: 12.5px; font-weight: 600; color: var(--fg-muted); }
.sb-head .btn { padding: 0 6px; color: var(--fg-muted); background: transparent; }
.sb-files .file-path {
  min-width: 0; max-width: 100%; white-space: normal; overflow-wrap: anywhere;
  text-align: left; overflow: visible;
}
.sb-files .file-tail { display: inline-block; max-width: 100%; vertical-align: bottom; }
.sb-files, .sb-summary .md-body { grid-template-columns: minmax(0, 1fr); }
.sb-files .file-chip { padding: 7px; background: var(--fg-surface); }
.sb-context { display: flex; flex-wrap: wrap; gap: 2px 8px; font-size: 11px; color: var(--fg-muted); }
.sb-card :focus-visible { outline: 2px solid var(--brand); outline-offset: 2px; }
.sb-turn-strip {
  display: grid; gap: 6px; padding: 7px 9px; border-radius: var(--fg-radius-sm);
  background: var(--fg-surface-2); border: 1px solid var(--fg-border); min-width: 0;
}
.sb-turn-strip[hidden] { display: none; }
.sb-turn-meta {
  display: flex; align-items: center; justify-content: space-between; flex-wrap: wrap; gap: 4px 8px;
  font-size: 11px; color: var(--fg-muted);
}
.sb-turn-chips { display: flex; flex-wrap: wrap; align-items: center; gap: 4px; min-width: 0; }
.sb-turn-chip {
  display: inline-flex; align-items: center; gap: 4px;
  padding: 2px 7px; border-radius: 7px; border: 1px solid var(--fg-border);
  background: var(--fg-surface); color: var(--fg-muted);
  font: 600 11px/1.3 var(--fg-mono); cursor: pointer;
  transition: border-color 140ms ease, background 140ms ease, color 140ms ease;
}
.sb-turn-chip:hover { color: var(--fg-text); border-color: var(--fg-border-strong); }
.sb-turn-chip.is-selected {
  color: var(--fg-accent);
  border-color: color-mix(in srgb, var(--fg-accent) 48%, var(--fg-border));
  background: color-mix(in srgb, var(--fg-accent) 12%, var(--fg-surface));
}
.sb-turn-chip .turn-src { font-family: var(--fg-sans); font-size: 10px; opacity: 0.85; }
.sb-turn-chip .turn-st { font-size: 10px; }
.sb-turn-chip.st-running .turn-st { color: var(--fg-accent); animation: sb-pulse 1.4s ease-in-out infinite; }
.sb-turn-chip.st-ok .turn-st { color: var(--fg-ok); }
.sb-turn-chip.st-err .turn-st { color: var(--fg-err); }

@media (prefers-reduced-motion: no-preference) {
  @keyframes sb-pulse { 0%, 100% { opacity: 1; } 50% { opacity: 0.42; } }
}
.sb-summary .md-body {
  padding: 0; border: 0; background: transparent; font-size: 12px; line-height: 1.55; gap: 4px;
}
.sb-summary .md-body p { margin: 0; }
.sb-summary .md-body ul { margin: 0; padding-left: 14px; display: grid; gap: 3.5px; }
.sb-summary .md-h { font-size: 12.5px; }
.sb-summary .md-code { font-size: 11px; }
.sb-files { display: grid; gap: 5px; padding-top: 2px; min-width: 0; }
.sb-files-title { font-size: 11px; font-weight: 600; color: var(--fg-muted); }
.sb-err {
  padding: 7px 9px; border-radius: var(--fg-radius-sm);
  background: color-mix(in srgb, var(--fg-err) 10%, transparent);
  color: var(--fg-err); font-size: 11.5px; overflow-wrap: anywhere;
}
`;

interface SidebarTurn extends TelemetryRecord {
  _isRunning: boolean;
}

interface SessionGroup {
  id: string;
  project: string;
  sessionKey: string;
  threadId: string;
  isRunning: boolean;
  hasMixedSources: boolean;
  activeRank: number;
  latestIndex: number;
  turns: SidebarTurn[];
  latest: SidebarTurn;
  totalDurationMs: number;
  totalTokens: number;
  allChangedFiles: ChangedFile[];
}

interface FocusHint {
  call_id?: string | null;
  session_id?: string | null;
  workspace_id?: string | null;
  thread_id?: string | null;
  session_key?: string | null;
  project?: string | null;
}

const style = document.createElement("style");
style.textContent = SIDEBAR_CSS;
document.head.prepend(style);

const root = document.getElementById("app") as HTMLDivElement;
const app = new App({ name: "Task Status", version }, {});

let snapshot: TelemetrySnapshot | null = null;
let orb: ParticleOrb | null = null;
let liveStartMono: number | null = null;
let currentCwd = "";
let currentThreadId = "";

let selectedSessionId = "";
let selectedTurnCallId: string | null = null;
let lastFocusedTopCallId = "";
let lastGlobalTopCallId = "";
let manualLockSessionId = "";
let projectFocus: FocusHint | null = null;
let trackedSessionFocus: FocusHint | null = null;

let pendingFocusHint: FocusHint | null = null;
let pollGeneration = 0;
let boundRow: TelemetryRecord | null = null;
let disconnected = false;
let hostBinding = "";
let hasFocusSignal = false;

let pollTimer: number | null = null;
let windowFocused = typeof document.hasFocus === "function" ? document.hasFocus() : true;
let lastRenderSig = "";
let latestSessions: SessionGroup[] = [];
let lastMenuRenderSig = "";
let expandedResultCallId = "";
let currentSummaryText = "";
let quotaData: QuotaPayload | null = null;
let showCodexQuota = true;
let lastQuotaFetchAt = 0;
let quotaInFlight = false;
let lastRenderedRunning = false;

function shortSourceTag(rec: TelemetryRecord): string {
  if (rec.provider_kind === "deepseek" || rec.provider === "deepseek") return "DS";
  if (rec.provider_kind === "relay" || (rec.provider && rec.provider !== "codex")) {
    return (rec.provider || "Relay").slice(0, 6);
  }
  return "Codex";
}

function buildSessionGroups(snap: TelemetrySnapshot): SessionGroup[] {
  const seenCallIds = new Set<string>();
  const combined: { rec: SidebarTurn; activeRank: number; orderIdx: number }[] = [];
  let orderCounter = 0;

  (snap.active_calls || []).forEach((rec, idx) => {
    if (!rec.call_id || seenCallIds.has(rec.call_id)) return;
    seenCallIds.add(rec.call_id);
    combined.push({ rec: { ...rec, _isRunning: true }, activeRank: idx, orderIdx: orderCounter++ });
  });

  (snap.history || []).forEach((rec) => {
    if (!rec.call_id || seenCallIds.has(rec.call_id)) return;
    seenCallIds.add(rec.call_id);
    combined.push({ rec: { ...rec, _isRunning: false }, activeRank: 1_000_000 + orderCounter, orderIdx: orderCounter++ });
  });

  if (!combined.length) return [];

  const threadToSessionMap = buildThreadToSessionMap(combined.map((item) => item.rec));
  const groupMap = new Map<
    string,
    {
      id: string;
      activeRank: number;
      latestIndex: number;
      completedDesc: SidebarTurn[];
      runningAsc: SidebarTurn[];
    }
  >();

  for (const item of combined) {
    const { rec, activeRank, orderIdx } = item;
    const groupId = rec.session_id ? `session:${rec.session_id}` : resolveLogicalSessionId(rec, threadToSessionMap);

    let bucket = groupMap.get(groupId);
    if (!bucket) {
      bucket = {
        id: groupId,
        activeRank,
        latestIndex: orderIdx,
        completedDesc: [],
        runningAsc: [],
      };
      groupMap.set(groupId, bucket);
    } else {
      bucket.activeRank = Math.min(bucket.activeRank, activeRank);
      bucket.latestIndex = Math.min(bucket.latestIndex, orderIdx);
    }

    if (rec._isRunning) {
      bucket.runningAsc.push(rec);
    } else {
      bucket.completedDesc.push(rec);
    }
  }

  const groups: SessionGroup[] = [];
  for (const bucket of groupMap.values()) {
    const completedChron = [...bucket.completedDesc].reverse();
    const runningChron = [...bucket.runningAsc].sort((a, b) => (b.elapsed_ms || 0) - (a.elapsed_ms || 0));
    const turns = [...completedChron, ...runningChron];
    const latest = turns[turns.length - 1];
    const isRunning = runningChron.length > 0;

    let project = "";
    let sessionKey = "";
    let threadId = "";
    let totalDurationMs = 0;
    let totalTokens = 0;
    const fileMap = new Map<string, ChangedFile>();
    const sources = new Set<string>();

    for (const turn of turns) {
      const p = resolveRecordProject(turn);
      if (p) project = p;
      if (turn.session_key) sessionKey = turn.session_key;
      if (turn.thread_id) threadId = turn.thread_id;
      sources.add((turn.provider || "codex").trim() || "codex");
      totalDurationMs += turn._isRunning ? turn.elapsed_ms || 0 : turn.duration_ms || 0;
      totalTokens += turn.token_usage?.total_tokens || 0;
      for (const cf of turn.changed_files || []) {
        fileMap.set(cf.path, cf);
      }
    }

    groups.push({
      id: bucket.id,
      project,
      sessionKey,
      threadId,
      isRunning,
      hasMixedSources: sources.size > 1,
      activeRank: bucket.activeRank,
      latestIndex: bucket.latestIndex,
      turns,
      latest,
      totalDurationMs,
      totalTokens,
      allChangedFiles: [...fileMap.values()],
    });
  }

  groups.sort((a, b) => {
    if (a.isRunning !== b.isRunning) return a.isRunning ? -1 : 1;
    if (a.isRunning && b.isRunning && a.activeRank !== b.activeRank) {
      return a.activeRank - b.activeRank;
    }
    return a.latestIndex - b.latestIndex;
  });
  return groups;
}

function newestCall(sessions: SessionGroup[], matches = (_: SidebarTurn) => true) {
  let newest: { session: SessionGroup; turn: SidebarTurn } | undefined;
  let newestTime = -Infinity;
  for (const session of sessions) {
    for (const turn of [...session.turns].reverse()) {
      const start = Date.parse(turn.timestamp) || 0;
      if (start > newestTime && matches(turn)) {
        newest = { session, turn };
        newestTime = start;
      }
    }
  }
  return newest;
}

function matchFocus(sessions: SessionGroup[], hint: FocusHint) {
  const project = hint.project?.toLowerCase();
  return newestCall(sessions.filter((session) => !hint.session_id ||
    session.id === hint.session_id || session.turns.some((turn) => turn.session_id === hint.session_id)), (turn) =>
    (!hint.call_id || turn.call_id === hint.call_id) &&
    (!hint.thread_id || turn.thread_id === hint.thread_id) &&
    (!hint.session_key || turn.session_key === hint.session_key) &&
    (!hint.workspace_id || turn.workspace_id === hint.workspace_id) &&
    (!project || resolveRecordProject(turn).toLowerCase() === project),
  );
}

function resolveViewSelection(sessions: SessionGroup[], globalTop: ReturnType<typeof newestCall>) {
  const globalChanged = lastGlobalTopCallId !== (globalTop?.turn.call_id || "");
  lastGlobalTopCallId = globalTop?.turn.call_id || "";
  let session = sessions.find((x) => x.id === selectedSessionId);
  let latest: SidebarTurn | undefined;
  if (manualLockSessionId) {
    session = sessions.find((x) => x.id === manualLockSessionId);
  } else if (projectFocus || trackedSessionFocus) {
    const match = matchFocus(sessions, (projectFocus || trackedSessionFocus)!);
    session = match?.session;
    latest = match?.turn;
  } else if (pendingFocusHint) {
    const match = matchFocus(sessions, pendingFocusHint);
    if (match) {
      pendingFocusHint = null;
      session = match.session;
      latest = match.turn;
    } else if (!session || globalChanged) {
      session = globalTop?.session;
      latest = globalTop?.turn;
    }
  } else if (!session || globalChanged) {
    session = globalTop?.session;
    latest = globalTop?.turn;
  }
  if (!session) return null;
  latest ??= (!manualLockSessionId && session.turns.find((turn) => turn.call_id === lastFocusedTopCallId)) ||
    session.latest;
  if (selectedSessionId !== session.id || lastFocusedTopCallId !== latest.call_id) {
    selectedTurnCallId = null;
    lastFocusedTopCallId = latest.call_id;
  }
  selectedSessionId = session.id;
  return { session, turn: session.turns.find((turn) => turn.call_id === selectedTurnCallId) || latest };
}

function sessionName(session: SessionGroup) {
  return [session.project, session.sessionKey].filter(Boolean).join(" / ") ||
    session.threadId || session.id;
}

const STEP_ITEM_ZH: Record<string, [string, string]> = {
  "command execution": ["开始执行命令", "完成命令执行"],
  "file changes": ["开始修改文件", "完成文件修改"],
  reasoning: ["开始思考推理", "完成思考推理"],
  "agent message": ["开始生成回复", "完成回复生成"],
  "mcp tool call": ["开始调用 MCP 工具", "完成 MCP 工具调用"],
  "dynamic tool call": ["开始调用工具", "完成工具调用"],
  "web search": ["开始网页检索", "完成网页检索"],
  plan: ["开始制定计划", "完成计划制定"],
  read: ["开始读取文件", "完成文件读取"],
  search: ["开始检索代码", "完成代码检索"],
  testing: ["开始运行测试", "完成测试运行"],
  read_file: ["开始读取文件", "完成读取文件"],
  edit_file: ["开始编辑文件", "完成编辑文件"],
  write_file: ["开始写入文件", "完成写入文件"],
  list_dir: ["开始查看目录", "完成查看目录"],
  search_files: ["开始检索文件", "完成检索文件"],
  run_command: ["开始执行命令", "完成执行命令"],
};

const STEP_TOOL_PREFIX_ZH: Record<string, string> = {
  read_file: "读取文件",
  edit_file: "编辑文件",
  write_file: "写入文件",
  list_dir: "查看目录",
  search_files: "检索文件",
  run_command: "执行命令",
};

const STEP_EXACT_ZH: Record<string, string> = {
  starting: "开始执行",
  connected: "已连接模型",
  connecting: "正在连接模型",
  queued: "排队等待中",
  thinking: "正在思考",
  generating: "正在生成回复",
  "turn started": "开始本轮执行",
  "turn completed": "完成本轮执行",
  "turn failed": "本轮执行失败",
  "turn cancelled": "已取消本轮执行",
  "turn interrupted": "已中止本轮执行",
};

function localizeStepLabel(raw: string): string {
  const trimmed = (raw || "").trim();
  if (!trimmed || getLang() !== "zh") return trimmed;
  const exact = STEP_EXACT_ZH[trimmed.toLowerCase()];
  if (exact) return exact;
  const m = trimmed.match(/^(Started|Completed)\s+(.+)$/i);
  if (m) {
    const pair = STEP_ITEM_ZH[m[2].trim().toLowerCase()];
    if (pair) return m[1].toLowerCase() === "started" ? pair[0] : pair[1];
  }
  const toolMatch = trimmed.match(/^(read_file|edit_file|write_file|list_dir|search_files|run_command)\s+(.+)$/i);
  if (toolMatch) {
    const verb = STEP_TOOL_PREFIX_ZH[toolMatch[1].toLowerCase()];
    if (verb) return `${verb} ${toolMatch[2]}`;
  }
  return trimmed;
}

const sessionMenu = document.createElement("div");
sessionMenu.id = "sb-session-menu";
sessionMenu.hidden = true;
sessionMenu.innerHTML = `<input type="text" id="sb-session-search" autocomplete="off" /><div id="sb-session-list"></div>`;
document.body.append(sessionMenu);
const sessionSearchEl = sessionMenu.querySelector<HTMLInputElement>("#sb-session-search")!;
const sessionListEl = sessionMenu.querySelector<HTMLDivElement>("#sb-session-list")!;

function hideSessionMenu(): void {
  sessionMenu.hidden = true;
  document.getElementById("sb-session-trigger")?.setAttribute("aria-expanded", "false");
}

function renderSessionMenuList(): void {
  const q = sessionSearchEl.value.trim().toLowerCase();
  const autoSelected = !manualLockSessionId;
  const sig = JSON.stringify([
    getLang(),
    q,
    manualLockSessionId,
    latestSessions.map((s) => [s.id, s.isRunning, s.latest.status, s.latest.model, sessionName(s)]),
  ]);
  if (sig === lastMenuRenderSig) return;
  lastMenuRenderSig = sig;

  const autoRow = !q || "自动跟随最新 auto live".includes(q)
    ? `<button type="button" class="sb-session-item" data-pick-session="auto" data-selected="${autoSelected}">
        <span class="sb-session-dot is-auto"></span>
        <span class="sb-session-item-main">${escapeHtml(tr("自动跟随最新", "Auto-follow latest"))}</span>
        <span class="sb-session-item-model">${autoSelected ? escapeHtml(tr("当前", "Current")) : ""}</span>
      </button>`
    : "";

  let html = autoRow;
  for (const active of [true, false]) {
    const group = latestSessions.filter(
      (s) => s.isRunning === active && (!q || sessionName(s).toLowerCase().includes(q) || (s.latest.model || "").toLowerCase().includes(q)),
    );
    if (!group.length) continue;
    html += `<div class="sb-session-group">${escapeHtml(active ? tr("进行中", "Active") : tr("最近会话", "Recent"))}</div>`;
    html += group.map((session) => {
      const dotClass = active
        ? "sb-session-dot"
        : session.latest.status === "completed"
          ? "sb-session-dot"
          : session.latest.status === "cancelled"
            ? "sb-session-dot is-stop"
            : "sb-session-dot is-err";
      const isSelected = manualLockSessionId === session.id;
      return `<button type="button" class="sb-session-item" data-pick-session="${escapeHtml(session.id)}" data-selected="${isSelected}">
        <span class="${dotClass}"></span>
        <span class="sb-session-item-main">${escapeHtml(sessionName(session))}</span>
        <span class="sb-session-item-model">${escapeHtml(session.latest.model || "default")}</span>
      </button>`;
    }).join("");
  }

  if (manualLockSessionId && !latestSessions.some((s) => s.id === manualLockSessionId)) {
    html += `<button type="button" class="sb-session-item" data-pick-session="${escapeHtml(manualLockSessionId)}" data-selected="true">
      <span class="sb-session-dot is-stop"></span>
      <span class="sb-session-item-main">${escapeHtml(tr("已锁定的会话", "Locked session"))}</span>
    </button>`;
  }

  sessionListEl.innerHTML = html || `<div style="padding:8px;font-size:12px;color:var(--fg-muted);text-align:center;">${escapeHtml(tr("无匹配会话", "No matching sessions"))}</div>`;
}

function positionAndOpenSessionMenu(): void {
  const trigger = document.getElementById("sb-session-trigger");
  if (!trigger) return;
  hideStepTip();
  sessionSearchEl.placeholder = tr("搜索项目或会话…", "Filter sessions…");
  sessionSearchEl.value = "";
  lastMenuRenderSig = "";
  renderSessionMenuList();
  const rect = trigger.getBoundingClientRect();
  const top = Math.max(8, Math.min(rect.bottom + 5, window.innerHeight - 160));
  sessionMenu.style.top = `${top}px`;
  sessionListEl.style.maxHeight = `${Math.max(120, Math.min(240, window.innerHeight - top - 64))}px`;
  sessionMenu.hidden = false;
  trigger.setAttribute("aria-expanded", "true");
  window.setTimeout(() => sessionSearchEl.focus(), 0);
}

function renderSessionSwitcher(sessions: SessionGroup[], globalTop: ReturnType<typeof newestCall>, activeSession: SessionGroup | null) {
  latestSessions = sessions;
  const trigger = document.getElementById("sb-session-trigger") as HTMLButtonElement | null;
  const dot = document.getElementById("sb-session-dot");
  const jump = document.getElementById("sb-live-jump") as HTMLButtonElement | null;
  if (trigger) {
    trigger.disabled = !sessions.length && !manualLockSessionId;
  }
  if (dot) {
    dot.className = "sb-session-dot";
    if (!manualLockSessionId) {
      dot.classList.add("is-auto");
    } else if (activeSession && !activeSession.isRunning) {
      if (activeSession.latest.status === "cancelled") dot.classList.add("is-stop");
      else if (activeSession.latest.status !== "completed") dot.classList.add("is-err");
    }
  }
  const locked = sessions.find((x) => x.id === manualLockSessionId);
  if (jump) {
    jump.hidden = !manualLockSessionId || !(
      sessions.some((x) => x.id !== manualLockSessionId && x.isRunning) ||
      (globalTop && globalTop.session.id !== manualLockSessionId &&
        (!locked || Date.parse(globalTop.turn.timestamp) >= Date.parse(locked.latest.timestamp)))
    );
  }
  if (!sessionMenu.hidden) {
    renderSessionMenuList();
  }
}

function formatQuotaReset(resetsAt?: number | null): string {
  if (!resetsAt) return "";
  const diffSec = Math.max(0, Math.round(resetsAt - Date.now() / 1000));
  if (diffSec < 60) return tr("即将重置", "resets soon");
  const h = Math.floor(diffSec / 3600);
  const m = Math.floor((diffSec % 3600) / 60);
  return tr(`${h > 0 ? `${h}h ` : ""}${m}m 后重置`, `resets in ${h > 0 ? `${h}h ` : ""}${m}m`);
}

function renderQuota(): void {
  const box = document.getElementById("sb-quota");
  const labelEl = document.getElementById("sb-quota-label");
  const valEl = document.getElementById("sb-quota-val");
  const barEl = document.getElementById("sb-quota-bar");
  const fillEl = document.getElementById("sb-quota-fill");
  if (!box || !labelEl || !valEl || !barEl || !fillEl) return;

  const primary = quotaData?.primary;
  if (!showCodexQuota || !quotaData?.available || !primary) {
    box.hidden = true;
    return;
  }

  const used = Math.max(0, Math.min(100, Math.round(primary.used_percent)));
  const resetStr = formatQuotaReset(primary.resets_at);
  box.hidden = false;
  labelEl.innerHTML = `${tr("5h 用量", "5h usage")}${resetStr ? ` <span class="signal-quota-reset">· ${escapeHtml(resetStr)}</span>` : ""}`;
  valEl.textContent = `${used}%`;
  barEl.setAttribute("aria-valuenow", String(used));
  fillEl.style.width = `${used}%`;
  fillEl.classList.toggle("is-crit", used >= 90);
  fillEl.classList.toggle("is-warn", used >= 75 && used < 90);
}

async function fetchQuota(force = false): Promise<void> {
  if (document.hidden || quotaInFlight || (!force && Date.now() - lastQuotaFetchAt < 55_000)) return;
  quotaInFlight = true;
  lastQuotaFetchAt = Date.now();
  try {
    const [quotaRes, settingsRes] = await Promise.all([
      app.callServerTool({ name: "codex_app_quota", arguments: {} }),
      app.callServerTool({ name: "codex_app_settings", arguments: { action: "get" } }),
    ]);
    const settings = extractStructuredPayload<SettingsPayload>(settingsRes);
    if (settings?.values && typeof settings.values.show_codex_quota === "boolean") {
      showCodexQuota = settings.values.show_codex_quota;
    }
    const quota = extractStructuredPayload<QuotaPayload>(quotaRes);
    if (quota && !quotaRes.isError) {
      quotaData = quota;
    }
    renderQuota();
  } catch {
    // Keep existing quota display cleanly if background refresh fails.
  } finally {
    quotaInFlight = false;
  }
}

function mountShell(): void {
  orb?.destroy();
  orb = null;
  lastRenderSig = lastMenuRenderSig = "";
  hideStepTip();
  hideSessionMenu();
  root.innerHTML = `
    <section class="session-view sb-card" id="sb-card">
      <div class="sb-head">
        <span class="sb-head-title">${tr("当前会话", "Current chat")}</span>
        <div class="controls">
          <button type="button" class="btn btn-subtle" id="sb-copy-thread" hidden>${ICONS.copy}<span>Thread</span></button>
          ${renderLangButton()}
        </div>
      </div>
      <div class="sb-session-row">
        <button type="button" class="sb-session-trigger" id="sb-session-trigger" aria-haspopup="listbox" aria-expanded="false">
          <span class="sb-session-dot is-auto" id="sb-session-dot" aria-hidden="true"></span>
          <span id="sb-session" aria-live="polite"></span>
          <svg class="sb-session-chevron" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
            <path d="m4 6 4 4 4-4"/>
          </svg>
        </button>
        <button type="button" id="sb-live-jump" hidden>● ${tr("新会话", "Live")}</button>
      </div>
      <div class="sb-hero signal-row" id="sb-hero">
        ${sessionWave}
        <div class="signal-main">
          <canvas class="sb-orb" id="sb-orb-canvas" aria-hidden="true"></canvas>
          <div class="signal-body">
            <span class="sb-title signal-title" id="sb-title" role="status">${escapeHtml(phaseBadgeLabel("idle"))}</span>
            <div class="signal-model-row" id="sb-hero-model" hidden>
              <span class="signal-model-name" id="sb-hero-model-name"></span>
              <span class="signal-effort-pill" id="sb-hero-effort" hidden></span>
            </div>
          </div>
        </div>
        <div class="signal-quota" id="sb-quota" hidden>
          <div class="signal-quota-meta">
            <span class="signal-quota-label" id="sb-quota-label"></span>
            <span class="signal-quota-val tabular" id="sb-quota-val"></span>
          </div>
          <div class="signal-quota-track" role="progressbar" id="sb-quota-bar" aria-valuemin="0" aria-valuemax="100" aria-valuenow="0">
            <div class="signal-quota-fill" id="sb-quota-fill" style="width: 0%"></div>
          </div>
        </div>
      </div>
      <div class="sb-turn-strip" id="sb-turn-strip" hidden></div>
      <div id="sb-steps"></div>
      <div id="sb-summary"></div>
      <div id="sb-files"></div>
      <div id="sb-err"></div>
      <div class="sb-foot tabular" id="sb-foot"></div>
    </section>`;

  const canvas = document.getElementById("sb-orb-canvas") as HTMLCanvasElement | null;
  if (canvas) {
    try {
      orb = new ParticleOrb(canvas, 30);
    } catch {
      orb = null;
    }
  }
  renderState(true);
  renderQuota();
}

function renderState(force = false): void {
  if (!snapshot) {
    renderSessionSwitcher([], undefined, null);
    return;
  }
  const allSessions = buildSessionGroups(snapshot);
  const globalTop = newestCall(allSessions);
  const resolved = resolveViewSelection(allSessions, globalTop);

  const session = resolved?.session || null;
  const rec = resolved?.turn || null;
  const isRunning = Boolean(rec?._isRunning);
  renderSessionSwitcher(allSessions, globalTop, session);

  const sig =
    rec && session
      ? JSON.stringify([
          isRunning,
          session.id,
          session.turns.map((x) => [x.call_id, x._isRunning ? "running" : x.status, x.provider]),
          rec.call_id,
          rec.status,rec.phase,rec.seq,rec.cancelling,disconnected,
          rec.provider,
          rec.model,
          rec.reasoning_effort,
          rec.project,
          rec.session_key,
          rec.workspace_id,
          rec.provider_kind,
          rec.thread_id,
          rec.prompt_preview,
          rec.duration_ms,
          rec.progress_note,
          rec.summary_preview,
          rec.error,
          rec.steps,
          rec.changed_files?.length || 0,
          session.allChangedFiles.length,
          rec.tool_calls_count || 0,
        ])
      : disconnected ? "offline" : "empty";

  if (!force && sig === lastRenderSig) {
    if (isRunning && rec) {
      liveStartMono = performance.now() - (rec.elapsed_ms || 0);
    }
    return;
  }
  lastRenderSig = sig;

  const cardEl = document.getElementById("sb-card")!;
  const copyBtn = document.getElementById("sb-copy-thread") as HTMLButtonElement | null;
  const phase = disconnected && (!rec || isRunning) ? "disconnected" : resolveOrbPhase(isRunning, rec ?? undefined);
  const label = !rec && !disconnected && (pendingFocusHint || allSessions.length)
    ? tr("等待会话", "Waiting for chat")
    : phaseBadgeLabel(phase);
  const titleEl = document.getElementById("sb-title")!;
  if (titleEl.textContent !== label) titleEl.textContent = label;
  const live = isRunning && !disconnected;
  cardEl.style.setProperty("--phase", phaseColor(phase));
  const hero = document.getElementById("sb-hero")!;
  hero.dataset.phase = phase;
  hero.dataset.live = String(live);
  orb?.setState(phase);

  const heroModelEl = document.getElementById("sb-hero-model")!;
  const heroModelNameEl = document.getElementById("sb-hero-model-name")!;
  const heroEffortEl = document.getElementById("sb-hero-effort")!;
  const turnStripEl = document.getElementById("sb-turn-strip");
  const stepsEl = document.getElementById("sb-steps");
  const summaryEl = document.getElementById("sb-summary");
  const filesEl = document.getElementById("sb-files");
  const errEl = document.getElementById("sb-err");
  const footEl = document.getElementById("sb-foot");

  const sessionLabel = document.getElementById("sb-session")!;
  sessionLabel.textContent = session
    ? sessionName(session)
    : tr("暂无会话", "No session yet");
  boundRow = rec;
  if (!rec || !session) {
    if (lastRenderedRunning) {
      lastRenderedRunning = false;
      void fetchQuota(true);
    }
    heroModelEl.hidden = true;
    heroModelNameEl.textContent = "";
    heroModelNameEl.removeAttribute("data-step-tip");
    heroEffortEl.textContent = "";
    heroEffortEl.hidden = true;
    liveStartMono = null;
    currentCwd = "";
    currentThreadId = "";
    if (copyBtn) copyBtn.hidden = true;
    if (turnStripEl) {
      turnStripEl.hidden = true;
      turnStripEl.innerHTML = "";
    }
    if (stepsEl) {
      stepsEl.innerHTML = "";
      delete stepsEl.dataset.markup;
    }
    refreshStepTip();
    if (summaryEl) {
      summaryEl.innerHTML = "";
      delete summaryEl.dataset.markup;
    }
    currentSummaryText = "";
    if (filesEl) filesEl.innerHTML = "";
    if (errEl) errEl.innerHTML = "";
    if (footEl) footEl.innerHTML = "";
    return;
  }

  if (lastRenderedRunning && !isRunning) {
    void fetchQuota(true);
  } else if (Date.now() - lastQuotaFetchAt >= 60_000) {
    void fetchQuota(false);
  }
  lastRenderedRunning = isRunning;

  currentCwd = rec.cwd || "";
  currentThreadId = rec.thread_id || session.threadId || "";
  if (copyBtn) copyBtn.hidden = !currentThreadId;

  const steps = rec.steps || [];
  liveStartMono = isRunning ? performance.now() - (rec.elapsed_ms || 0) : null;
  const modelLabel = rec.model || "default";
  const effortLabel = rec.reasoning_effort && rec.reasoning_effort !== "unknown" ? rec.reasoning_effort : "";
  heroModelEl.hidden = false;
  heroModelNameEl.textContent = modelLabel;
  heroModelNameEl.setAttribute("data-step-tip", effortLabel ? `${modelLabel} · ${effortLabel}` : modelLabel);
  heroEffortEl.textContent = effortLabel;
  heroEffortEl.hidden = !effortLabel;

  if (turnStripEl) {
    if (session.turns.length > 1) {
      turnStripEl.hidden = false;
      const summaryLeft = t("sbSessionTotals", {
        turns: session.turns.length,
        dur: formatDuration(session.totalDurationMs),
      });
      const summaryRight = session.totalTokens ? formatTokens(session.totalTokens) : "";
      const chips = session.turns
        .map((turn, idx) => {
          const selected = turn.call_id === rec.call_id;
          const stClass = turn._isRunning ? "st-running" : turn.status === "completed" ? "st-ok" : turn.status==="cancelled"?"":"st-err";
          const stSymbol = turn._isRunning ? "●" : turn.status === "completed" ? "✓" : turn.status==="cancelled"?"–":"×";
          const srcPart = session.hasMixedSources ? `<span class="turn-src">${escapeHtml(shortSourceTag(turn))}</span>` : "";
          const tip = turn.prompt_preview
            ? `${t("sbTurnTitlePrefix", { n: idx + 1 })} (${shortSourceTag(turn)}): ${turn.prompt_preview}`
            : t("sbTurnTitlePrefix", { n: idx + 1 });
          return `<button type="button" class="sb-turn-chip ${stClass} ${selected ? "is-selected" : ""}" data-turn-call="${escapeHtml(turn.call_id)}" title="${escapeHtml(tip)}">
            <span>${escapeHtml(t("sbTurnChip", { n: idx + 1 }))}</span>${srcPart}
            <span class="turn-st">${stSymbol}</span>
          </button>`;
        })
        .join("");
      turnStripEl.innerHTML = `
        <div class="sb-turn-meta">
          <span>${escapeHtml(summaryLeft)}</span>
          ${summaryRight ? `<span class="mono tabular">${escapeHtml(summaryRight)}</span>` : ""}
        </div>
        <div class="sb-turn-chips">${chips}</div>`;
    } else {
      turnStripEl.hidden = true;
      turnStripEl.innerHTML = "";
    }
  }

  if (stepsEl) {
    const shown = steps.slice(-6);
    const markup = shown.length
      ? `<h3 class="section-label">${ICONS.chart}${tr("执行过程", "Activity")}<span class="count">${steps.length}</span></h3>
        <ol class="timeline">${shown.map((step, i) => {
          const last = i === shown.length - 1;
          const active = last && live;
          const stopped = last && !live && phase !== "completed";
          const icon = active ? stepKindIcon(step.kind) : stopped ? ICONS.history : ICONS.check;
          const displayLabel = localizeStepLabel(step.label);
          const tipDetail = step.detail || displayLabel;
          return `<li class="event ${active ? "live" : stopped ? "stopped" : ""}">
            <span class="node">${icon}</span>
            <span class="event-label" data-step-tip="${escapeHtml(tipDetail)}"
              data-step-key="${escapeHtml(JSON.stringify([rec.call_id, step.ts, step.kind, step.label]))}">${escapeHtml(displayLabel)}</span>
            <time>${escapeHtml(formatClockTime(step.ts))}</time>
          </li>`;
        }).join("")}</ol>`
      : "";
    if (stepsEl.dataset.markup !== markup) {
      stepsEl.innerHTML = markup;
      stepsEl.dataset.markup = markup;
    }
  }

  refreshStepTip();

  if (summaryEl) {
    currentSummaryText = !isRunning && rec.summary_preview ? rec.summary_preview : "";
    const summaryMarkup = currentSummaryText
      ? `<div class="sb-summary session-result">
          <div class="result-head">
            <h3 class="section-label">${ICONS.spark}${tr("执行结果", "Result")}</h3>
            <button type="button" class="btn btn-subtle result-copy" id="sb-copy-result">${ICONS.copy}<span>${tr("复制", "Copy")}</span></button>
          </div>
          <div class="result-body" id="sb-result-body">
            ${renderLightMarkdown(currentSummaryText)}
            <div class="result-fade"></div>
          </div>
          <button type="button" class="result-expand" id="sb-result-toggle" hidden></button>
        </div>`
      : "";
    if (summaryEl.dataset.markup !== summaryMarkup) {
      summaryEl.innerHTML = summaryMarkup;
      summaryEl.dataset.markup = summaryMarkup;
    }
    const bodyEl = summaryEl.querySelector<HTMLElement>("#sb-result-body");
    const toggleBtn = summaryEl.querySelector<HTMLButtonElement>("#sb-result-toggle");
    if (bodyEl && toggleBtn) {
      bodyEl.classList.remove("is-collapsed");
      const overflowing = bodyEl.scrollHeight > 134;
      const expanded = expandedResultCallId === rec.call_id;
      bodyEl.classList.toggle("is-collapsed", overflowing && !expanded);
      toggleBtn.hidden = !overflowing && !expanded;
      toggleBtn.textContent = expanded ? tr("收起 ▴", "Collapse ▴") : tr("展开全部 ▾", "Expand all ▾");
    }
  }

  if (filesEl) {
    if (!isRunning && (rec.changed_files?.length || rec.changed_files_total)) {
      filesEl.innerHTML = `<div class="sb-files"><span class="sb-files-title">${escapeHtml(t("sidebarFilesLabel"))}</span>${renderFileChips(rec.changed_files, rec.changed_files_total)}</div>`;
    } else if (!isRunning && session.turns.length > 1 && session.allChangedFiles.length) {
      filesEl.innerHTML = `<div class="sb-files"><span class="sb-files-title">${escapeHtml(t("sbSessionFilesLabel", { n: session.allChangedFiles.length }))}</span>${renderFileChips(session.allChangedFiles)}</div>`;
    } else {
      filesEl.innerHTML = "";
    }
  }

  if (errEl) {
    errEl.innerHTML = rec.error ? `<div class="sb-err">${escapeHtml(rec.error)}</div>` : "";
  }

  if (footEl) {
    const sandboxLabel = rec.sandbox === "workspace-write" || rec.sandbox === "workspaceWrite"
      ? tr("可写", "Write")
      : rec.sandbox === "read-only" || rec.sandbox === "readOnly"
        ? tr("只读", "Read-only")
        : rec.sandbox || "";
    const pills = [
      sandboxLabel ? `<span class="foot-pill">${escapeHtml(sandboxLabel)}</span>` : "",
      rec.tool_calls_count ? `<span class="foot-pill">${escapeHtml(t("toolCallsCount", { n: rec.tool_calls_count }))}</span>` : "",
    ].filter(Boolean).join("");
    const cancelBtn =
      isRunning && !disconnected && !rec.cancelling && rec.job_id
        ? `<button type="button" class="foot-cancel" data-cancel="${escapeHtml(rec.job_id)}">${escapeHtml(t("cancel"))}</button>`
        : "";

    let gridHtml = "";
    const u = rec.token_usage;
    if (u) {
      const hitRate = u.input_tokens > 0 ? Math.round((u.cached_input_tokens / u.input_tokens) * 100) : 0;
      const tipDetail = [
        `${t("tokensTotal")} ${Number(u.total_tokens ?? 0).toLocaleString()}`,
        `${t("tokensInput")} ${Number(u.input_tokens ?? 0).toLocaleString()}`,
        `${t("tokensCached")} ${Number(u.cached_input_tokens ?? 0).toLocaleString()} (${hitRate}%)`,
        `${t("tokensOutput")} ${Number(u.output_tokens ?? 0).toLocaleString()}`,
        u.reasoning_output_tokens ? `${t("tokensReasoning")} ${Number(u.reasoning_output_tokens).toLocaleString()}` : "",
      ].filter(Boolean).join(" · ");
      gridHtml = `<div class="foot-grid" data-step-tip="${escapeHtml(tipDetail)}">
        <div class="foot-stat">
          <span class="foot-stat-k">${escapeHtml(tr("总 Token", "Total"))}</span>
          <span class="foot-stat-v">${escapeHtml(formatTokens(u.total_tokens))}</span>
        </div>
        <div class="foot-stat">
          <span class="foot-stat-k">${escapeHtml(tr("缓存命中", "Cached"))}</span>
          <span class="foot-stat-v ${hitRate > 0 ? "is-ok" : ""}">${hitRate}%${u.cached_input_tokens ? `<span class="foot-stat-sub">${escapeHtml(formatTokens(u.cached_input_tokens))}</span>` : ""}</span>
        </div>
        <div class="foot-stat">
          <span class="foot-stat-k">${escapeHtml(tr("输出", "Output"))}</span>
          <span class="foot-stat-v">${escapeHtml(formatTokens(u.output_tokens))}${u.reasoning_output_tokens ? `<span class="foot-stat-sub">R:${escapeHtml(formatTokens(u.reasoning_output_tokens))}</span>` : ""}</span>
        </div>
      </div>`;
    }

    const ctxShort = [rec.tool, shortCwd(rec.cwd)].filter(Boolean).join(" · ");
    const ctxFull = [rec.tool, rec.cwd].filter(Boolean).join(" · ");
    footEl.innerHTML = `
      <div class="foot-top">
        <div class="foot-left">
          <span class="foot-clock">${ICONS.clock}<span id="sb-elapsed">${formatDuration(isRunning ? rec.elapsed_ms || 0 : rec.duration_ms)}</span></span>
          ${pills}
        </div>
        ${cancelBtn}
      </div>
      ${gridHtml}
      ${ctxShort ? `<div class="foot-ctx" data-step-tip="${escapeHtml(ctxFull)}">${escapeHtml(ctxShort)}</div>` : ""}`;
  }
}

const stepTip = document.createElement("div");
stepTip.id = "sb-step-tip";
stepTip.innerHTML = `<button type="button" class="btn btn-subtle">${ICONS.copy}<span></span></button><div id="sb-step-tip-text"></div>`;
document.body.append(stepTip);
const stepTipText = stepTip.querySelector<HTMLDivElement>("#sb-step-tip-text")!;
const stepTipCopy = stepTip.querySelector<HTMLButtonElement>("button")!;
const stepAnchorSelector = "#sb-session, #sb-hero-model-name, .event-label, .md-file-pill, .foot-grid, .foot-ctx";
let tipAnchor: HTMLElement | null = null;
let tipOpenTimer = 0;
let tipCloseTimer = 0;

function stepTipDetail(anchor: HTMLElement) {
  const label = anchor.textContent?.trim() || "";
  const detail = anchor.dataset.stepTip?.trim() || label;
  return detail !== label || anchor.scrollWidth > anchor.clientWidth ? detail : "";
}

function hideStepTip() {
  window.clearTimeout(tipOpenTimer);
  window.clearTimeout(tipCloseTimer);
  tipAnchor = null;
  stepTip.removeAttribute("data-open");
}

function positionStepTip(anchor: HTMLElement) {
  const rect = anchor.getBoundingClientRect();
  const width = stepTip.offsetWidth;
  const height = stepTip.offsetHeight;
  const left = Math.max(12, Math.min(rect.left, window.innerWidth - width - 12));
  const below = rect.bottom + 6;
  const top = below + height <= window.innerHeight - 12 ? below : rect.top - height - 6;
  stepTip.style.left = `${left}px`;
  stepTip.style.top = `${Math.max(12, Math.min(top, window.innerHeight - height - 12))}px`;
}

function refreshStepTip() {
  if (!tipAnchor) return;
  if (!tipAnchor.isConnected) {
    const old = tipAnchor;
    tipAnchor = Array.from(root.querySelectorAll<HTMLElement>(stepAnchorSelector))
      .find((anchor) => anchor.id === old.id && anchor.dataset.stepKey === old.dataset.stepKey) || null;
  }
  if (!tipAnchor || !stepTipDetail(tipAnchor)) {
    hideStepTip();
  } else if (stepTip.hasAttribute("data-open")) {
    const detail = stepTipDetail(tipAnchor);
    if (stepTipText.textContent !== detail) stepTipText.textContent = detail;
    positionStepTip(tipAnchor);
  }
}

function queueStepTipClose() {
  window.clearTimeout(tipOpenTimer);
  window.clearTimeout(tipCloseTimer);
  tipCloseTimer = window.setTimeout(hideStepTip, 120);
}

root.addEventListener("mouseover", (event) => {
  const anchor = event.target instanceof Element ? event.target.closest<HTMLElement>(stepAnchorSelector) : null;
  if (!anchor || !stepTipDetail(anchor)) return;
  window.clearTimeout(tipCloseTimer);
  if (tipAnchor === anchor && stepTip.hasAttribute("data-open")) return;
  hideStepTip();
  tipAnchor = anchor;
  tipOpenTimer = window.setTimeout(() => {
    if (!tipAnchor) return;
    const detail = stepTipDetail(tipAnchor);
    if (!detail) return;
    stepTipText.textContent = detail;
    stepTipCopy.lastElementChild!.textContent = tr("复制", "Copy");
    positionStepTip(tipAnchor);
    stepTip.setAttribute("data-open", "");
  }, 160);
});

root.addEventListener("mouseout", (event) => {
  if (!tipAnchor || !(event.target instanceof Element)) return;
  const anchor = event.target.closest(stepAnchorSelector);
  if (!anchor || (anchor !== tipAnchor && anchor.isConnected)) return;
  if (event.relatedTarget instanceof Node && anchor.contains(event.relatedTarget)) return;
  // Replacing a timeline row during polling can generate a mouseout on the old row.
  if (tipAnchor.matches(":hover")) return;
  queueStepTipClose();
});

stepTip.addEventListener("mouseenter", () => window.clearTimeout(tipCloseTimer));
stepTip.addEventListener("mouseleave", queueStepTipClose);
stepTipCopy.addEventListener("click", async () => {
  await copyWithFeedback(stepTipText.textContent || "", tr("详情", "Details"));
  flashCopyButton(stepTipCopy);
});
document.addEventListener("keydown", (event) => {
  if (event.key === "Escape") {
    hideStepTip();
    hideSessionMenu();
  }
});
document.addEventListener("scroll", (event) => {
  if (!(event.target instanceof Node) || !stepTip.contains(event.target)) hideStepTip();
}, true);
document.addEventListener("click", (event) => {
  if (!sessionMenu.hidden && event.target instanceof Node && !sessionMenu.contains(event.target) && !document.getElementById("sb-session-trigger")?.contains(event.target)) {
    hideSessionMenu();
  }
});
window.addEventListener("resize", () => {
  hideStepTip();
  hideSessionMenu();
});

function clearPollTimer(): void {
  if (pollTimer !== null) {
    window.clearTimeout(pollTimer);
    pollTimer = null;
  }
}

function scheduleNextPoll(): void {
  clearPollTimer();
  if (document.hidden || !windowFocused) return;
  const intervalMs = (snapshot?.active_calls?.length || 0) > 0 ? 1000 : 8000;
  pollTimer = window.setTimeout(() => {
    void fetchTelemetry();
  }, intervalMs);
}

function focus(hint: FocusHint) {
  if (!manualLockSessionId) {
    selectedSessionId = lastFocusedTopCallId = "";
    selectedTurnCallId = null;
    projectFocus = hint.project && !hint.call_id && !hint.session_id && !hint.thread_id && !hint.session_key ? hint : null;
    trackedSessionFocus = hint.workspace_id || (hint.session_key && !hint.call_id) ? hint : null;
    pendingFocusHint = projectFocus || trackedSessionFocus ? null : hint;
    renderState(true);
  }
  void fetchTelemetry();
}

function hostFocus(ctx: unknown) {
  const data = ctx as { session_key?: string; workspace_id?: string } | null;
  if (typeof data?.session_key !== "string" || !data.session_key.trim()) return;
  const key = JSON.stringify([data.workspace_id, data.session_key]);
  if (key === hostBinding) return;
  hasFocusSignal = true;
  hostBinding = key;
  focus({ session_key: data.session_key, workspace_id: data.workspace_id });
}

function changeSession(value: string) {
  manualLockSessionId = value === "auto" ? "" : value;
  pendingFocusHint = projectFocus = trackedSessionFocus = null;
  selectedSessionId = lastFocusedTopCallId = "";
  selectedTurnCallId = null;
  lastGlobalTopCallId = "";
  hideStepTip();
  renderState(true);
}

sessionSearchEl.addEventListener("input", () => {
  lastMenuRenderSig = "";
  renderSessionMenuList();
});

sessionListEl.addEventListener("click", (event) => {
  const item = event.target instanceof Element ? event.target.closest<HTMLButtonElement>("[data-pick-session]") : null;
  if (!item?.dataset.pickSession) return;
  changeSession(item.dataset.pickSession);
  hideSessionMenu();
});

async function fetchTelemetry() {
  clearPollTimer();
  const generation = ++pollGeneration;
  if (document.hidden) return;
  try {
    const res = await app.callServerTool({
      name: "codex_get_telemetry",
      arguments: { sidebar: true, ...(snapshot?.revision ? { revision: snapshot.revision } : {}) },
    });
    if (generation !== pollGeneration) return;
    const data = extractStructuredPayload<TelemetrySnapshot>(res);
    if (!data || res.isError) throw Error();
    const restored = disconnected;
    disconnected = false;
    if (!data.unchanged) snapshot = data;
    if (!data.unchanged || restored) renderState(restored);
  } catch {
    if (generation === pollGeneration) {
      disconnected = true;
      renderState(true);
    }
  } finally {
    if (generation === pollGeneration) scheduleNextPoll();
  }
}

root.addEventListener("click", async (event) => {
  const button = (event.target as HTMLElement).closest("button");
  if (!button) return;
  if (button.id === "sb-session-trigger") {
    if (sessionMenu.hidden) positionAndOpenSessionMenu();
    else hideSessionMenu();
    return;
  }
  if (button.id === "sb-live-jump") {
    hideSessionMenu();
    changeSession("auto");
    return;
  }
  if (button.id === "sb-copy-result" && currentSummaryText) {
    await copyWithFeedback(currentSummaryText, tr("执行结果", "Result"));
    flashCopyButton(button);
    return;
  }
  if (button.id === "sb-result-toggle" && boundRow) {
    expandedResultCallId = expandedResultCallId === boundRow.call_id ? "" : boundRow.call_id;
    const bodyEl = document.getElementById("sb-result-body");
    if (bodyEl) {
      const expanded = expandedResultCallId === boundRow.call_id;
      bodyEl.classList.toggle("is-collapsed", !expanded);
      button.textContent = expanded ? tr("收起 ▴", "Collapse ▴") : tr("展开全部 ▾", "Expand all ▾");
    }
    return;
  }
  if (button.dataset.turnCall) {
    selectedTurnCallId = button.dataset.turnCall;
    renderState(true);
    return;
  }
  if (button.hasAttribute("data-toggle-lang")) {
    toggleLang();
    return;
  }
  if (button.id === "sb-copy-thread" && currentThreadId) {
    await copyWithFeedback(currentThreadId, "Thread ID");
    flashCopyButton(button);
    return;
  }
  if (button.dataset.file) {
    await openFileInAuxPane(app, currentCwd, button.dataset.file);
    return;
  }
  if (button.dataset.cancel) {
    button.disabled = true;
    button.textContent = t("cancelling");
    if(!boundRow||boundRow.job_id!==button.dataset.cancel)return
    try{
    const result=await app.callServerTool({name:"codex_cancel_task",arguments:{job_id:button.dataset.cancel}})
    if(result.isError)throw Error()
    }catch{showToast(t("toolActionFailed"));button.disabled=false}
    await fetchTelemetry();
  }
});

onLangChange(() => mountShell());

window.setInterval(() => {
  if (document.hidden || !windowFocused || liveStartMono === null) return;
  const clock = document.getElementById("sb-elapsed");
  if (clock) clock.textContent = formatDuration(performance.now() - liveStartMono);
}, 250);

window.addEventListener("blur", () => {
  windowFocused = false;
  clearPollTimer();
});

window.addEventListener("focus", () => {
  windowFocused = true;
  if (!document.hidden) void fetchTelemetry();
});

document.addEventListener("visibilitychange", () => {
  if (!document.hidden) {
    if (windowFocused) void fetchTelemetry();
    void fetchQuota(false);
  } else {
    clearPollTimer();
  }
});

app.ontoolinput = ({ arguments: rawArgs }) => {
  if (!rawArgs || typeof rawArgs !== "object") return;
  const hint: FocusHint = {
    thread_id: typeof rawArgs.thread_id === "string" ? rawArgs.thread_id : null,
    session_key: typeof rawArgs.session_key === "string" ? rawArgs.session_key : null,
    project: typeof rawArgs.project === "string" ? rawArgs.project : null,
  };
  if (hint.thread_id || hint.session_key || hint.project) {
    hasFocusSignal = true;
    hostBinding = "";
    focus(hint);
  }
};

app.ontoolresult = (result) => {
  // Some hosts deliver only results. A late result must not override a chat switch.
  const payload = extractStructuredPayload<FocusHint & { focus?: FocusHint }>(result);
  const explicit = payload?.focus ?? payload;
  const hint: FocusHint = {};
  for (const key of ["call_id", "session_id", "thread_id", "project", "session_key"] as const) {
    const value = explicit?.[key];
    if (typeof value === "string" && value.trim() && (key !== "session_key" || payload?.focus)) {
      hint[key] = value.trim();
    }
  }
  if (Object.keys(hint).length && !hasFocusSignal && !manualLockSessionId && !projectFocus && !trackedSessionFocus) {
    if (hint.project && Object.keys(hint).length === 1) {
      focus(hint);
      return;
    }
    pendingFocusHint = hint;
    renderState();
  }
  void fetchTelemetry();
};

app.onhostcontextchanged = (ctx) => {
  applyThemeFromContext(ctx);
  hostFocus(ctx);
  orb?.redraw();
};

mountShell();
await app.connect();
applyThemeFromContext(app.getHostContext());
hostFocus(app.getHostContext());
orb?.redraw();
if (!pollGeneration) void fetchTelemetry();
void fetchQuota(true);
