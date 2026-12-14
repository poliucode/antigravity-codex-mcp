import { version } from "../package.json";
import {tr,balance,type Account} from "./workbench.js"
import type {ModelListPayload} from "./shared.js"
import { App } from "@modelcontextprotocol/ext-apps";
import { onLangChange, t, toggleLang } from "./i18n.js";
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
  renderTokenBreakdown,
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
  display: grid; grid-template-columns: minmax(0, 1fr); gap: 13px;
  padding: 14px 16px; width: 100%; max-width: 100%; overflow-wrap: anywhere;
}
.sb-card > * { min-width: 0; }
.sb-card [hidden], .sb-card > :empty { display: none !important; }
.sb-head { display: flex; align-items: center; justify-content: space-between; flex-wrap: wrap; gap: 6px; }
.sb-head-title { font-size: 15px; font-weight: 650; }
.sb-head .btn { padding: 5px 7px; color: var(--fg-muted); background: transparent; }
.sb-session { font-size: 12px; color: var(--fg-muted); margin-top: -9px; padding-bottom: 9px; border-bottom: 1px solid var(--fg-border); }
.sb-files .file-path {
  min-width: 0; max-width: 100%; white-space: normal; overflow-wrap: anywhere;
  text-align: left; overflow: visible;
}
.sb-files .file-tail { display: inline-block; max-width: 100%; vertical-align: bottom; }
.sb-files, .sb-summary .md-body { grid-template-columns: minmax(0, 1fr); }
.sb-files .file-chip { padding: 7px; background: var(--fg-surface); }
.sb-context { display: flex; flex-wrap: wrap; gap: 2px 8px; font-size: 11px; color: var(--fg-muted); }
#sb-quick:not(:empty) { display: grid; gap: 6px; font-size: 12px; }
#sb-quick .input {
  margin-top: 6px;
}
#sb-quick small { font-size: 11px; line-height: 1.6; }
.sb-card :focus-visible { outline: 2px solid var(--brand); outline-offset: 2px; }
#sb-model { width: 100%; font: inherit; cursor: pointer; overflow-wrap: anywhere; }
#sb-model:disabled { cursor: default; }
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
  padding: 0; border: 0; background: transparent; font-size: 13px; line-height: 1.65; gap: 5px;
}
.sb-summary .md-h { font-size: 13px; }
.sb-summary .md-code { font-size: 11px; }
.sb-files { display: grid; gap: 6px; padding-top: 2px; min-width: 0; }
.sb-files-title { font-size: 11px; font-weight: 600; color: var(--fg-muted); }
.sb-err {
  padding: 8px 10px; border-radius: var(--fg-radius-sm);
  background: color-mix(in srgb, var(--fg-err) 10%, transparent);
  color: var(--fg-err); font-size: 11.5px; overflow-wrap: anywhere;
}
.sb-foot {
  display: flex; align-items: center; justify-content: space-between; flex-wrap: wrap; gap: 6px 8px;
  padding-top: 9px; border-top: 1px solid var(--fg-border);
  font-size: 11px; color: var(--fg-muted);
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
const app = new App({ name: "Codex Status", version }, {});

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
let routeGeneration = 0;
let hostBinding = "";
let hasFocusSignal = false;

let pollTimer: number | null = null;
let lastRenderSig = "";
let lastSessionOptions = "";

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

function renderSessionBar(sessions: SessionGroup[], globalTop: ReturnType<typeof newestCall>) {
  const select = document.getElementById("sb-session-select") as HTMLSelectElement;
  const jump = document.getElementById("sb-live-jump") as HTMLButtonElement;
  let options = `<option value="auto">${tr("自动跟随最新", "Auto-follow latest")}</option>`;
  for (const active of [true, false]) {
    const group = sessions.filter((session) => session.isRunning === active);
    if (!group.length) continue;
    options += `<optgroup label="${active ? tr("进行中", "Active") : tr("最近", "Recent")}">${group.map((session) => {
      const state = active ? "●" : session.latest.status === "completed" ? "✓" :
        session.latest.status === "cancelled" ? "–" : "×";
      return `<option value="${escapeHtml(session.id)}">${escapeHtml(
        `${state} ${sessionName(session)} · ${session.latest.model || "default"}`,
      )}</option>`;
    }).join("")}</optgroup>`;
  }
  const locked = sessions.find((x) => x.id === manualLockSessionId);
  if (manualLockSessionId && !locked) {
    options += `<option value="${escapeHtml(manualLockSessionId)}">${tr("已锁定的会话", "Locked session")}</option>`;
  }
  if (options !== lastSessionOptions) {
    select.innerHTML = options;
    lastSessionOptions = options;
  }
  select.value = manualLockSessionId || "auto";
  jump.hidden = !manualLockSessionId || !(
    sessions.some((x) => x.id !== manualLockSessionId && x.isRunning) ||
    (globalTop && globalTop.session.id !== manualLockSessionId &&
      (!locked || Date.parse(globalTop.turn.timestamp) >= Date.parse(locked.latest.timestamp)))
  );
}

async function quickModel(row: TelemetryRecord) {
  const generation = ++routeGeneration;
  const panel = document.getElementById("sb-quick")!;
  panel.innerHTML = tr("加载中…", "Loading…");
  const slot = row.tool === "codex_ask" ? "ask" : "task";
  const values = { session_key: row.session_key, workspace_id: row.workspace_id, slot };
  const settings = (model?: string) =>
    app.callServerTool({ name: "codex_app_settings", arguments: { action: "session", values: model === undefined ? values : { ...values, model } } });
  try {
    const [models, route, quotas] = await Promise.all([
      app.callServerTool({ name: "codex_app_models", arguments: { snapshot: true } }),
      settings(),
      app.callServerTool({ name: "codex_app_quota", arguments: { view: "accounts" } }),
    ]);
    if (generation !== routeGeneration) return;
    const data = extractStructuredPayload<ModelListPayload>(models);
    const current = extractStructuredPayload<{ model: string }>(route)?.model;
    const wallets = extractStructuredPayload<{ accounts: Account[] }>(quotas)?.accounts || [];
    if (!data || route.isError) throw Error();
    const force = data.model_override_mode === "force" && data[`ui_default_${slot}_model`];
    panel.innerHTML = `<label>${slot === "ask" ? t("routingAsk") : t("routingTask")} · ${force ? tr("全局强制", "Forced") : tr("仅本会话后续请求", "Future session requests")}
 <select class="input" style="width:100%" ${force ? "disabled" : ""}><button type="button"><selectedcontent></selectedcontent></button><option value="">${tr("继承默认", "Default")}</option>${data.models.map((m) => `<option value="${escapeHtml(m.id)}" ${(force || current) === m.id ? "selected" : ""} ${slot === "task" && m.can_write === false ? "disabled" : ""}>${escapeHtml([m.id, balance(wallets.find((a) => a.id === m.provider))].filter(Boolean).join(" · "))}</option>`).join("")}</select></label>
 <small class="muted">${tr("服务重启后重置。显式指定的模型或线程优先。跨来源不移交历史。", "Resets on restart. Explicit threads or models take priority. No history transfer.")}</small>`;
    const select = panel.querySelector("select")!;
    select.onchange = async () => {
      ++routeGeneration;
      select.disabled = true;
      try {
        const saved = await settings(select.value);
        if (saved.isError) throw Error();
        if (panel.contains(select)) showToast(t("settingsSavedToast"));
      } catch {
        select.value = current || "";
        showToast(t("toolActionFailed"));
      } finally {
        select.disabled = false;
      }
    };
    if (data.refreshing || wallets.some((a) => a.refreshing))
      window.setTimeout(() => {
        if (generation === routeGeneration && !document.hidden && document.activeElement !== select)
          void quickModel(row);
      }, 1400);
  } catch {
    if (generation === routeGeneration) panel.textContent = t("toolActionFailed");
  }
}

function mountShell(): void {
  orb?.destroy();
  orb = null;
  lastRenderSig = lastSessionOptions = "";
  hideStepTip();
  root.innerHTML = `
    <div id="sb-session-bar">
      <select id="sb-session-select" aria-label="${tr("会话", "Session")}"></select>
      <button type="button" id="sb-live-jump" hidden>${tr("回到最新会话", "Jump to live")}</button>
    </div>
    <section class="session-view sb-card" id="sb-card">
      <div class="sb-head">
        <span class="sb-head-title">${tr("当前会话", "Current chat")}</span>
        <div class="controls">
          <button type="button" class="btn btn-subtle" id="sb-copy-thread" hidden>${ICONS.copy}<span>Thread</span></button>
          ${renderLangButton()}
        </div>
      </div>
      <div class="sb-session" id="sb-session" aria-live="polite"></div>
      <div class="sb-hero signal-row" id="sb-hero">
        <canvas class="sb-orb" id="sb-orb-canvas" aria-hidden="true"></canvas>
        <span class="sb-title signal-title" id="sb-title" role="status">${escapeHtml(phaseBadgeLabel("idle"))}</span>
        ${sessionWave}
      </div>
      <button type="button" id="sb-model" class="model-tile" aria-expanded="false" aria-controls="sb-quick" hidden>
        <span class="model-symbol">${ICONS.layers}</span>
        <span class="model-info" id="sb-model-info"></span>
        <svg class="model-arrow" viewBox="0 0 16 16" fill="none" aria-hidden="true">
          <path d="m6 4 4 4-4 4" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/>
        </svg>
      </button>
      <div id="sb-quick"></div>
      <div class="sb-turn-strip" id="sb-turn-strip" hidden></div>
      <div id="sb-steps"></div>
      <div id="sb-summary"></div>
      <div id="sb-files"></div>
      <div id="sb-err"></div>
      <div class="sb-foot mono tabular" id="sb-foot"></div>
    </section>`;

  const canvas = document.getElementById("sb-orb-canvas") as HTMLCanvasElement | null;
  if (canvas) {
    try {
      orb = new ParticleOrb(canvas, 44);
    } catch {
      orb = null;
    }
  }
  renderState(true);
}

function renderState(force = false): void {
  if (!snapshot) {
    renderSessionBar([], undefined);
    return;
  }
  const allSessions = buildSessionGroups(snapshot);
  const globalTop = newestCall(allSessions);
  renderSessionBar(allSessions, globalTop);
  const resolved = resolveViewSelection(allSessions, globalTop);

  const session = resolved?.session || null;
  const rec = resolved?.turn || null;
  const isRunning = Boolean(rec?._isRunning);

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

  const modelButton = document.getElementById("sb-model") as HTMLButtonElement;
  const turnStripEl = document.getElementById("sb-turn-strip");
  const stepsEl = document.getElementById("sb-steps");
  const summaryEl = document.getElementById("sb-summary");
  const filesEl = document.getElementById("sb-files");
  const errEl = document.getElementById("sb-err");
  const footEl = document.getElementById("sb-foot");

  const quick=document.getElementById("sb-quick")!
  if (!rec || boundRow?.call_id !== rec.call_id || !rec.workspace_id || !rec.session_key) {
    ++routeGeneration
    quick.replaceChildren()
    modelButton.setAttribute("aria-expanded", "false");
  }
  const sessionLabel = document.getElementById("sb-session")!;
  sessionLabel.textContent = session
    ? sessionName(session)
    : "";
  boundRow = rec;
  modelButton.hidden = !rec;
  modelButton.disabled = !(rec?.session_key && rec.workspace_id);
  modelButton.querySelector(".model-arrow")!.toggleAttribute("hidden", modelButton.disabled);
  if (!rec || !session) {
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
    if (summaryEl) summaryEl.innerHTML = "";
    if (filesEl) filesEl.innerHTML = "";
    if (errEl) errEl.innerHTML = "";
    if (footEl) footEl.innerHTML = "";
    return;
  }

  currentCwd = rec.cwd || "";
  currentThreadId = rec.thread_id || session.threadId || "";
  if (copyBtn) copyBtn.hidden = !currentThreadId;

  const steps = rec.steps || [];
  liveStartMono = isRunning ? performance.now() - (rec.elapsed_ms || 0) : null;
  const source = rec.provider_kind === "deepseek" || rec.provider === "deepseek"
    ? t("providerBadgeDeepseek")
    : rec.provider_kind === "relay" || (rec.provider && rec.provider !== "codex")
      ? rec.provider && rec.provider !== "relay" ? rec.provider : t("providerBadgeRelay")
      : t("providerBadgeOfficial");
  const modelDetails = [
    source,
    rec.reasoning_effort !== "unknown" ? rec.reasoning_effort : "",
    modelButton.disabled ? "" : tr("模型与额度", "Model & quotas"),
  ].filter(Boolean).map((part) => `<span>${escapeHtml(part!)}</span>`).join("");
  document.getElementById("sb-model-info")!.innerHTML =
    `${escapeHtml(rec.model || "default")}<small class="model-meta">${modelDetails}</small>`;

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
          return `<li class="event ${active ? "live" : stopped ? "stopped" : ""}">
            <span class="node">${icon}</span>
            <span class="event-label" data-step-tip="${escapeHtml(step.detail || step.label)}"
              data-step-key="${escapeHtml(JSON.stringify([rec.call_id, step.ts, step.kind, step.label]))}">${escapeHtml(step.label)}</span>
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
    summaryEl.innerHTML =
      !isRunning && rec.summary_preview
        ? `<div class="sb-summary session-result"><h3 class="section-label">${ICONS.spark}${tr("执行结果", "Result")}</h3>${renderLightMarkdown(rec.summary_preview)}</div>`
        : "";
  }

  if (filesEl) {
    if (!isRunning && rec.changed_files?.length) {
      filesEl.innerHTML = `<div class="sb-files"><span class="sb-files-title">${escapeHtml(t("sidebarFilesLabel"))}</span>${renderFileChips(rec.changed_files)}</div>`;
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
    const tokensText = rec.token_usage ? renderTokenBreakdown(rec.token_usage) : "";
    const leftParts = [
      rec.tool,
      rec.tool_calls_count ? t("toolCallsCount", { n: rec.tool_calls_count }) : "",
      rec.sandbox, shortCwd(rec.cwd),
    ].filter(Boolean).join(" · ");
    const right =
      isRunning && !disconnected && !rec.cancelling && rec.job_id
        ? `<button type="button" class="btn btn-danger" data-cancel="${escapeHtml(rec.job_id)}">${escapeHtml(t("cancel"))}</button>`
        : "";
    footEl.innerHTML = `
      <div style="display:grid;gap:3px;min-width:0;flex:1;">
        <span class="sb-context">${ICONS.clock}<span id="sb-elapsed">${formatDuration(isRunning ? rec.elapsed_ms || 0 : rec.duration_ms)}</span><span>${escapeHtml(leftParts)}</span></span>
        ${tokensText ? `<div class="tokens">${tokensText}</div>` : ""}
      </div>
      ${right}`;
  }
}

const stepTip = document.createElement("div");
stepTip.id = "sb-step-tip";
stepTip.innerHTML = `<button type="button" class="btn btn-subtle">${ICONS.copy}<span></span></button><div id="sb-step-tip-text"></div>`;
document.body.append(stepTip);
const stepTipText = stepTip.querySelector<HTMLDivElement>("#sb-step-tip-text")!;
const stepTipCopy = stepTip.querySelector<HTMLButtonElement>("button")!;
const stepAnchorSelector = "#sb-session, .event-label";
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
  if (event.key === "Escape") hideStepTip();
});
document.addEventListener("scroll", (event) => {
  if (!(event.target instanceof Node) || !stepTip.contains(event.target)) hideStepTip();
}, true);
window.addEventListener("resize", hideStepTip);

function scheduleNextPoll(): void {
  if (pollTimer !== null) {
    window.clearTimeout(pollTimer);
    pollTimer = null;
  }
  if (document.hidden) return;
  const intervalMs = (snapshot?.active_calls?.length || 0) > 0 ? 1000 : 3500;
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

root.addEventListener("change", (event) => {
  const target = event.target;
  if (target instanceof HTMLSelectElement && target.id === "sb-session-select") {
    changeSession(target.value);
  }
});

async function fetchTelemetry() {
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
  if (button.id === "sb-live-jump") {
    changeSession("auto");
    return;
  }
  if(button.id==="sb-model"&&boundRow){
    const panel=document.getElementById("sb-quick")!
    button.setAttribute("aria-expanded", String(!panel.childNodes.length));
    if (panel.childNodes.length) {
      ++routeGeneration;
      panel.replaceChildren();
    } else void quickModel(boundRow);
    return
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
  if (document.hidden || liveStartMono === null) return;
  const clock = document.getElementById("sb-elapsed");
  if (clock) clock.textContent = formatDuration(performance.now() - liveStartMono);
}, 250);

document.addEventListener("visibilitychange", () => {
  if (!document.hidden) {
    void fetchTelemetry();
  } else if (pollTimer !== null) {
    window.clearTimeout(pollTimer);
    pollTimer = null;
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
