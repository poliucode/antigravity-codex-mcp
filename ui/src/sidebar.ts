import {tr,balance,type Account} from "./workbench.js"
import type {ModelListPayload} from "./shared.js"
import { App } from "@modelcontextprotocol/ext-apps";
import { onLangChange, t, toggleLang } from "./i18n.js";
import { ICONS, stepKindIcon } from "./icons.js";
import { renderLightMarkdown } from "./markdown.js";
import {phaseTitle,phaseColor,phaseBadgeLabel, ParticleOrb, resolveOrbPhase, type OrbState } from "./particle-orb.js";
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
  renderModelBadge,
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
body { padding: 10px; }
.sb-card {
  display: grid; grid-template-columns: minmax(0, 1fr); gap: 10px;
  padding: 12px 13px; width: 100%; max-width: 100%; overflow: hidden;
}
.sb-card > * { min-width: 0; }
.sb-head { display: flex; align-items: center; justify-content: space-between; flex-wrap: wrap; gap: 6px 8px; }
.sb-head-left { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; min-width: 0; }
.sb-head-title { font-size: 12px; font-weight: 600; color: var(--fg-muted); }
.sb-badge {
  display: inline-flex; align-items: center; justify-content: center;
  min-width: 20px; height: 18px; padding: 0 6px; border-radius: 999px;
  font-size: 11px; font-weight: 600; background: var(--fg-surface-2); color: var(--fg-muted);
}
.phase-pill {
  display: inline-flex; align-items: center; gap: 4px;
  padding: 2px 8px; border-radius: 999px;
  font-size: 11px; font-weight: 600;
}
.sb-session-bar {
  display: flex; align-items: center; gap: 6px; min-width: 0; flex-wrap: nowrap;
}
.sb-session-bar[hidden] { display: none; }
.sb-proj-select {
  flex: 0 1 112px; min-width: 72px; max-width: 128px; height: 28px;
  padding: 0 6px; border-radius: 8px;
  border: 1px solid var(--fg-border); background: var(--fg-surface-2);
  color: var(--fg-text); font: 550 11.5px/1.2 var(--fg-sans);
  text-overflow: ellipsis; overflow: hidden; white-space: nowrap; cursor: pointer;
}
.sb-proj-select[hidden] { display: none; }
.sb-session-select {
  flex: 1; min-width: 0; height: 28px;
  padding: 0 8px; border-radius: 8px;
  border: 1px solid var(--fg-border); background: var(--fg-surface-2);
  color: var(--fg-text); font: 550 11.5px/1.2 var(--fg-sans);
  text-overflow: ellipsis; overflow: hidden; white-space: nowrap;
  cursor: pointer;
}
.sb-session-select:focus, .sb-proj-select:focus { outline: 1px solid var(--fg-accent); border-color: var(--fg-accent); }
.sb-auto-btn {
  flex: none; height: 28px; padding: 0 9px; border-radius: 8px;
  font-size: 11px; font-weight: 600; display: inline-flex; align-items: center; gap: 5px;
  white-space: nowrap;
}
.sb-auto-btn.is-on {
  color: var(--fg-accent);
  border-color: color-mix(in srgb, var(--fg-accent) 34%, var(--fg-border));
  background: color-mix(in srgb, var(--fg-accent) 10%, transparent);
}
.sb-auto-btn.has-live-other {
  color: var(--fg-warn);
  border-color: color-mix(in srgb, var(--fg-warn) 42%, var(--fg-border));
  background: color-mix(in srgb, var(--fg-warn) 10%, transparent);
}
.sb-auto-dot {
  width: 6px; height: 6px; border-radius: 50%; background: currentColor; flex: none;
}
.sb-auto-btn.has-live-other .sb-auto-dot { animation: sb-pulse 1.3s ease-in-out infinite; }
.sb-hero { display: flex; align-items: flex-start; gap: 10px; min-width: 0; }
.sb-orb { width: 68px; height: 68px; flex: none; display: grid; place-items: center; margin-top: 1px; }
.sb-info { flex: 1; min-width: 0; display: grid; gap: 4px; }
.sb-title-row { display: flex; align-items: baseline; justify-content: space-between; flex-wrap: wrap; gap: 3px 8px; }
.sb-title { font-size: 14px; font-weight: 650; color: var(--fg-text); letter-spacing: -0.01em; }
.sb-meta { font-size: 11.5px; color: var(--fg-muted); overflow-wrap: anywhere; }
.sb-prompt {
  font-size: 12px; color: var(--fg-muted); line-height: 1.48; cursor: pointer;
  white-space: normal; overflow-wrap: anywhere; word-break: break-word;
  display: -webkit-box; -webkit-line-clamp: 3; -webkit-box-orient: vertical; overflow: hidden;
}
.sb-prompt.is-expanded {
  display: block; -webkit-line-clamp: unset; overflow: visible;
  color: var(--fg-text);
}
.sb-ctx { display: flex; flex-wrap: wrap; align-items: center; gap: 5px; min-width: 0; }
.pill-proj { color: var(--fg-text); background: var(--fg-surface-2); }
.pill-sess { color: var(--fg-accent); background: color-mix(in srgb, var(--fg-accent) 9%, transparent); border-color: color-mix(in srgb, var(--fg-accent) 22%, transparent); }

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

.dot-progress { display: flex; align-items: center; gap: 6px; padding: 2px 0; }
.dot-pill {
  height: 6px; border-radius: 999px; background: var(--fg-text); opacity: 0.78;
  transition: width 280ms cubic-bezier(.22,1,.36,1), background 200ms ease;
}
.dot-pill.is-done { background: var(--fg-ok); opacity: 0.86; }
.dot-pill.is-failed { background: var(--fg-err); opacity: 0.86; }
.dot-ticks { display: flex; flex: 1; justify-content: space-between; align-items: center; gap: 4px; }
.dot-tick { width: 3.5px; height: 3.5px; border-radius: 50%; background: var(--fg-border-strong); }

.step-list { display: grid; grid-template-columns: minmax(0, 1fr); gap: 4px; min-width: 0; }
.step-item {
  display: flex; align-items: flex-start; gap: 7px; min-width: 0;
  padding: 5px 8px; border-radius: 8px;
  font-size: 12px; color: var(--fg-muted);
  transition: background 160ms ease, color 160ms ease;
}
.step-item.is-active { background: var(--fg-surface-2); color: var(--fg-text); font-weight: 550; }
.step-icon { width: 15px; height: 15px; flex: none; display: grid; place-items: center; margin-top: 2px; }
.step-icon.is-pulse { animation: sb-pulse 1.5s ease-in-out infinite; }
@keyframes sb-pulse { 0%, 100% { opacity: 1; } 50% { opacity: 0.42; } }
.step-label {
  flex: 1; min-width: 0; line-height: 1.45;
  white-space: normal; overflow-wrap: anywhere; word-break: break-word;
  display: -webkit-box; -webkit-line-clamp: 3; -webkit-box-orient: vertical; overflow: hidden;
}
.step-time { flex: none; font-size: 10.5px; margin-top: 2px; }

.sb-summary {
  padding: 8px 10px; border-radius: var(--fg-radius-sm);
  background: var(--fg-surface-2); border: 1px solid var(--fg-border);
  font-size: 11.5px; line-height: 1.5; color: var(--fg-text);
  overflow-wrap: anywhere; word-break: break-word;
  cursor: pointer; position: relative;
}
.sb-summary:not(.is-expanded) {
  max-height: 114px; overflow: hidden;
}
.sb-summary .md-body {
  padding: 0; border: 0; background: transparent; font-size: 11.5px; line-height: 1.5; gap: 5px;
}
.sb-summary .md-h { font-size: 11.5px; }
.sb-summary .md-code { font-size: 10.5px; }
.sb-files { display: grid; gap: 6px; padding-top: 2px; min-width: 0; }
.sb-files-title { font-size: 11px; font-weight: 600; color: var(--fg-subtle); }
.sb-err {
  padding: 8px 10px; border-radius: var(--fg-radius-sm);
  background: color-mix(in srgb, var(--fg-err) 10%, transparent);
  color: var(--fg-err); font-size: 11.5px; overflow-wrap: anywhere;
}
.sb-foot {
  display: flex; align-items: center; justify-content: space-between; flex-wrap: wrap; gap: 6px 8px;
  padding-top: 9px; border-top: 1px solid var(--fg-border);
  font-size: 11px; color: var(--fg-subtle);
}
`;

interface SidebarTurn extends TelemetryRecord {
  _isRunning: boolean;
}

interface SessionGroup {
  id: string;
  label: string;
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
  thread_id?: string | null;
  session_key?: string | null;
  project?: string | null;
}

const style = document.createElement("style");
style.textContent = SIDEBAR_CSS;
document.head.append(style);

const root = document.getElementById("app") as HTMLDivElement;
const app = new App({ name: "Codex Status", version: "3.3.0" }, {});

let snapshot: TelemetrySnapshot | null = null;
let orb: ParticleOrb | null = null;
let liveStartMono: number | null = null;
let liveCallId: string | null = null;
let livePhase: OrbState = "idle";
let currentCwd = "";
let currentThreadId = "";

let projectFilter = "";
let selectedSessionId = "";
let selectedTurnCallId: string | null = null;
let lastFocusedTopCallId = "";

let pendingFocusHint: FocusHint | null = null;
let expandedPromptCallId: string | null = null;
let expandedSummaryCallId: string | null = null;
let pollGeneration = 0;
let scope: { workspace_id: string; session_key: string } | null = null;
let boundRow: TelemetryRecord | null = null;
let disconnected = false;
let routeGeneration = 0;
let hostBinding = "";

let pollTimer: number | null = null;
let lastRenderSig = "";
let lastSelectSig = "";
let lastProjSig = "";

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
    const groupId = resolveLogicalSessionId(rec, threadToSessionMap);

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

    const prefix = isRunning ? "● " : "";
    const projPart = project || t("sbGeneralProject");
    const promptHintRaw = (latest.prompt_preview || latest.progress_note || "").replace(/\s+/g, " ").trim();
    const promptShort = promptHintRaw ? (promptHintRaw.length > 22 ? `${promptHintRaw.slice(0, 22)}…` : promptHintRaw) : "";
    const tailPart = sessionKey ? `#${sessionKey}` : promptShort || latest.model || latest.tool;
    const turnsPart = turns.length > 1 ? ` · ${t("sbTurnsCount", { n: turns.length })}` : "";
    const suffix = latest.workspace_id && [...groupMap.values()].some(other=>other!==bucket&&
      [...other.runningAsc,...other.completedDesc].some(r=>r.project===project&&r.session_key===sessionKey&&r.workspace_id!==latest.workspace_id))
      ?" · "+latest.workspace_id.slice(0,6):""
    const label = `${prefix}${projPart} · ${tailPart}${suffix}${turnsPart}`;

    groups.push({
      id: bucket.id,
      label,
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

function matchFocusSession(sessions: SessionGroup[], hint: FocusHint | null): SessionGroup | undefined {
  if (!hint || !sessions.length) return undefined;
  const tid = (hint.thread_id || "").trim();
  const sk = (hint.session_key || "").trim();
  const proj = (hint.project || "").trim();
  const matching = sessions.filter(
    (s) =>
      (!proj || s.project.toLowerCase() === proj.toLowerCase()) &&
      (!tid || s.turns.some((x) => x.thread_id === tid)) &&
      (!sk || s.sessionKey === sk),
  );
  return matching.length === 1 ? matching[0] : undefined;
}

function resolveViewSelection(sessions: SessionGroup[]) {
  if (pendingFocusHint) {
    const match = matchFocusSession(sessions, pendingFocusHint);
    if (!match) return null;
    pendingFocusHint = null;
    selectedSessionId = match.id;
    selectedTurnCallId = null;
  }
  const session =
    sessions.find((x) => x.id === selectedSessionId) ||
    sessions.find((x) => x.turns.some((t) => t.call_id === lastFocusedTopCallId)) ||
    (!selectedSessionId && sessions.length === 1 ? sessions[0] : undefined);
  if (!session) return null;
  selectedSessionId = session.id;
  if (lastFocusedTopCallId !== session.latest.call_id) {
    selectedTurnCallId = null;
    lastFocusedTopCallId = session.latest.call_id;
  }
  const idx = session.turns.findIndex((t) => t.call_id === selectedTurnCallId);
  const turnIdx = idx < 0 ? session.turns.length - 1 : idx;
  return { session, turn: session.turns[turnIdx], turnIdx };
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
 <select class="input" style="width:100%" ${force ? "disabled" : ""}><option value="">${tr("继承默认", "Default")}</option>${data.models.map((m) => `<option value="${escapeHtml(m.id)}" ${(force || current) === m.id ? "selected" : ""} ${slot === "task" && m.can_write === false ? "disabled" : ""}>${escapeHtml([m.id, balance(wallets.find((a) => a.id === m.provider))].filter(Boolean).join(" · "))}</option>`).join("")}</select></label>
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
  lastRenderSig = "";
  lastSelectSig = "";
  lastProjSig = "";
  root.innerHTML = `
    <section class="fg-shell sb-card" id="sb-card">
      <div class="sb-head">
        <div class="sb-head-left">
          <span class="sb-head-title">${escapeHtml(t("sidebarHeader"))}</span>
          <span class="sb-badge mono tabular" id="sb-count">0</span>
          <span class="phase-pill" role="status" id="sb-phase"></span>
        </div>
        <div class="controls">
          <button type="button" class="btn btn-subtle" id="sb-copy-thread" hidden>${ICONS.copy}<span>Thread</span></button>
          ${renderLangButton()}
        </div>
      </div>
      <div class="sb-session-bar" id="sb-session-bar" hidden>
        <select id="sb-proj-select" class="sb-proj-select" aria-label="Project" hidden></select>
        <select id="sb-session-select" class="sb-session-select" aria-label="Session"></select>
        <button type="button" id="sb-auto-btn" class="btn sb-auto-btn is-on" title="${escapeHtml(t("sbAutoFollowTitle"))}">
          <span class="sb-auto-dot"></span>
          <span id="sb-auto-label">${escapeHtml(t("sbAutoFollow"))}</span>
        </button>
      </div>
      <div class="sb-hero">
        <div class="sb-orb"><canvas id="sb-orb-canvas" aria-hidden="true"></canvas></div>
        <div class="sb-info">
          <div class="sb-title-row">
            <span class="sb-title" id="sb-title">${escapeHtml(t("orbIdle"))}</span>
            <span class="sb-meta mono tabular" id="sb-meta"></span>
          </div>
          <div class="sb-prompt" id="sb-prompt">${escapeHtml(t("orbIdleSub"))}</div>
        </div>
      </div>
      <div class="sb-ctx" id="sb-ctx"></div>
      <div class="sb-turn-strip" id="sb-turn-strip" hidden></div>
      <div id="sb-progress"></div>
      <button id="sb-model" class="btn" hidden>${tr("会话模型与额度","Session model & quotas")}</button>
      <div id="sb-quick"></div>
      <div id="sb-steps"></div>
      <div id="sb-summary"></div>
      <div id="sb-files"></div>
      <div id="sb-err"></div>
      <div class="sb-foot mono tabular" id="sb-foot"></div>
    </section>`;

  const canvas = document.getElementById("sb-orb-canvas") as HTMLCanvasElement | null;
  if (canvas) {
    try {
      orb = new ParticleOrb(canvas, 68);
    } catch {
      orb = null;
    }
  }
  renderState(true);
}

function renderSessionControls(
  allSessions: SessionGroup[],
  visibleSessions: SessionGroup[],
  projects: string[],
  activeSessionId: string,
): void {
  const barEl = document.getElementById("sb-session-bar");
  const projEl = document.getElementById("sb-proj-select") as HTMLSelectElement | null;
  const selectEl = document.getElementById("sb-session-select") as HTMLSelectElement | null;
  const autoBtn = document.getElementById("sb-auto-btn");
  const autoLabel = document.getElementById("sb-auto-label");
  if (!barEl || !projEl || !selectEl || !autoBtn || !autoLabel) return;

  if (!allSessions.length && !scope && !pendingFocusHint) {
    barEl.hidden = true;
    return;
  }
  barEl.hidden = false;

  if (projects.length >= 2) {
    projEl.hidden = false;
    const pSig = JSON.stringify([t("sbAllProjects"), ...projects]);
    if (pSig !== lastProjSig) {
      lastProjSig = pSig;
      projEl.innerHTML =
        `<option value="">${escapeHtml(t("sbAllProjects"))}</option>` +
        projects.map((p) => `<option value="${escapeHtml(p)}">${escapeHtml(p)}</option>`).join("");
    }
    if (projEl.value !== projectFilter) {
      projEl.value = projectFilter;
    }
  } else {
    projEl.hidden = true;
  }

  const optsSig = JSON.stringify(visibleSessions.map((s) => [s.id, s.label]));
  if (optsSig !== lastSelectSig) {
    lastSelectSig = optsSig;
    selectEl.innerHTML = `<option value="" disabled>${tr("绑定当前会话","Bind session")}</option>` + visibleSessions
      .map((s) => `<option value="${escapeHtml(s.id)}">${escapeHtml(s.label)}</option>`)
      .join("");
  }
  if (selectEl.value !== activeSessionId) {
    selectEl.value = activeSessionId;
  }

  autoBtn.classList.toggle("is-on",Boolean(activeSessionId))
  autoLabel.textContent=activeSessionId?tr("跟随中","Following"):tr("全部","All")
  autoBtn.title=tr("重新选择会话","Choose another session")
}

function renderState(force = false): void {
  if (!snapshot) return;
  const allSessions = buildSessionGroups(snapshot);
  const projects = [...new Set(allSessions.map((s) => s.project).filter(Boolean))].sort();
  if (projectFilter && !projects.includes(projectFilter)) {
    projectFilter = "";
  }
  const visibleSessions = projectFilter ? allSessions.filter((s) => s.project === projectFilter) : allSessions;
  const resolved = resolveViewSelection(visibleSessions);

  const session = resolved?.session || null;
  const rec = resolved?.turn || null;
  const turnIdx = resolved ? resolved.turnIdx : 0;
  const isRunning = Boolean(rec?._isRunning);

  renderSessionControls(allSessions, visibleSessions, projects, session?.id || "");

  const promptExpanded = Boolean(rec && expandedPromptCallId === rec.call_id);
  const summaryExpanded = Boolean(rec && expandedSummaryCallId === rec.call_id);

  const sig =
    rec && session
      ? JSON.stringify([
          isRunning,

          projectFilter,
          promptExpanded,
          summaryExpanded,
          session.id,
          session.turns.map((x) => [x.call_id, x._isRunning ? "running" : x.status, x.provider]),
          rec.call_id,
          rec.status,rec.phase,rec.seq,rec.cancelling,disconnected,
          rec.provider,
          rec.model,
          rec.reasoning_effort,
          rec.project,
          rec.session_key,
          rec.thread_id,
          rec.prompt_preview,
          rec.duration_ms,
          rec.progress_note,
          rec.summary_preview,
          rec.error,
          rec.steps?.length || 0,
          rec.steps?.[rec.steps.length - 1]?.label || "",
          rec.changed_files?.length || 0,
          session.allChangedFiles.length,
          rec.tool_calls_count || 0,
        ])
      : "empty";

  if (!force && sig === lastRenderSig) {
    if (isRunning && rec) {
      liveStartMono = performance.now() - (rec.elapsed_ms || 0);
    }
    return;
  }
  lastRenderSig = sig;

  const cardEl = document.getElementById("sb-card");
  const countEl = document.getElementById("sb-count");
  const phaseEl = document.getElementById("sb-phase");
  const copyBtn = document.getElementById("sb-copy-thread") as HTMLButtonElement | null;
  const titleEl = document.getElementById("sb-title");
  const metaEl = document.getElementById("sb-meta");
  const promptEl = document.getElementById("sb-prompt");
  const ctxEl = document.getElementById("sb-ctx");
  const turnStripEl = document.getElementById("sb-turn-strip");
  const progEl = document.getElementById("sb-progress");
  const stepsEl = document.getElementById("sb-steps");
  const summaryEl = document.getElementById("sb-summary");
  const filesEl = document.getElementById("sb-files");
  const errEl = document.getElementById("sb-err");
  const footEl = document.getElementById("sb-foot");

  const quick=document.getElementById("sb-quick")!
  if(boundRow?.call_id!==rec?.call_id||!rec||!quick.childNodes.length){
    ++routeGeneration
    quick.replaceChildren()
  }
  boundRow=rec
  document.getElementById("sb-model")!.hidden=!(rec?.session_key&&rec.workspace_id)
  if (!rec || !session) {
    livePhase = "idle";
    orb?.setState("idle");
    cardEl?.classList.remove("fg-live-glow");
    liveStartMono = null;
    liveCallId = null;
    currentCwd = "";
    currentThreadId = "";
    if (copyBtn) copyBtn.hidden = true;
    if (countEl) countEl.textContent = "0";
    if (phaseEl) {
      phaseEl.hidden = false;
      phaseEl.textContent = t("phaseIdle");
      phaseEl.style.color = "var(--fg-muted)";
      phaseEl.style.background = "var(--fg-surface-2)";
    }
    if (titleEl) titleEl.textContent = t("orbIdle");
    if (metaEl) metaEl.textContent = "";
    if (promptEl) {
      promptEl.textContent = pendingFocusHint?tr("等待匹配当前聊天","Waiting for matching chat"):allSessions.length?tr("请选择要跟随的会话","Choose a session to follow"):t("orbIdleSub");
      promptEl.classList.remove("is-expanded");
    }
    if (ctxEl) ctxEl.innerHTML = "";
    if (turnStripEl) {
      turnStripEl.hidden = true;
      turnStripEl.innerHTML = "";
    }
    if (progEl) progEl.innerHTML = "";
    if (stepsEl) stepsEl.innerHTML = "";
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
  const phase = disconnected&&isRunning?"disconnected":resolveOrbPhase(isRunning,rec);
  const tone = phaseColor(phase);
  livePhase = phase;
  orb?.setState(phase);
  cardEl?.classList.toggle("fg-live-glow", isRunning);

  if (countEl) countEl.textContent = String(steps.length || (isRunning ? 1 : 0));
  if (phaseEl) {
    if (isRunning) {
      phaseEl.hidden = false;
      phaseEl.textContent = phaseBadgeLabel(phase);
      phaseEl.style.color = tone;
      phaseEl.style.background = `color-mix(in srgb, ${tone} 12%, transparent)`;
    } else {
      phaseEl.hidden = true;
    }
  }

  const turnBadge = session.turns.length > 1 ? `${t("sbTurnTitlePrefix", { n: turnIdx + 1 })}/${session.turns.length} · ` : "";

  if (isRunning) {
    liveCallId = rec.call_id;
    liveStartMono = performance.now() - (rec.elapsed_ms || 0);
    const elapsed = formatDuration(rec.elapsed_ms || 0);
    if(titleEl)titleEl.textContent=phaseTitle(phase,elapsed);
    if(metaEl)metaEl.textContent=turnBadge+rec.model;
    if(progEl)progEl.innerHTML=`<div class="shimmer-bar" style="height:3px;border-radius:3px;background:${tone}"></div>`;
  } else {
    liveStartMono = null;
    liveCallId = null;
    if (titleEl) titleEl.textContent = phaseTitle(phase, "");
    if (metaEl) metaEl.textContent = `${turnBadge}${formatDuration(rec.duration_ms)}`;
    if (progEl) {
      progEl.innerHTML = `<div class="dot-progress">
        <div class="dot-pill ${phase === "completed" ? "is-done" : phase==="cancelled"?"":"is-failed"}" style="width:100%"></div>
      </div>`;
    }
  }

  if (promptEl) {
    promptEl.textContent = rec.prompt_preview || rec.progress_note || shortCwd(rec.cwd);
    promptEl.dataset.callId = rec.call_id;
    promptEl.classList.toggle("is-expanded", promptExpanded);
    promptEl.title = t("sbExpandText");
  }

  if (ctxEl) {
    const kind =
      rec.provider_kind === "deepseek" || rec.provider === "deepseek"
        ? "deepseek"
        : rec.provider_kind === "relay" || (rec.provider && rec.provider !== "codex")
          ? "relay"
          : "official";
    const srcPill =
      kind === "deepseek"
        ? `<span class="pill pill-deepseek">${escapeHtml(t("providerBadgeDeepseek"))}</span>`
        : kind === "relay"
          ? `<span class="pill pill-relay">${escapeHtml(rec.provider && rec.provider !== "relay" ? rec.provider : t("providerBadgeRelay"))}</span>`
          : `<span class="pill pill-official">${escapeHtml(t("providerBadgeOfficial"))}</span>`;
    const effortPart = rec.reasoning_effort && rec.reasoning_effort !== "unknown" ? ` · ${rec.reasoning_effort}` : "";
    const modelPill = rec.model
      ? `<span class="pill pill-mono">${escapeHtml(rec.model + effortPart)}</span>`
      : renderModelBadge(rec.model);
    const projRaw = resolveRecordProject(rec);
    const projPill = projRaw ? `<span class="pill pill-proj">${escapeHtml(projRaw)}</span>` : "";
    const sessKeyVal = rec.session_key || session.sessionKey;
    const sessPill = sessKeyVal ? `<span class="pill pill-sess mono">#${escapeHtml(sessKeyVal)}</span>` : "";
    const toolPill = rec.tool ? `<span class="pill mono">${escapeHtml(rec.tool)}</span>` : "";
    const toolCountPill = rec.tool_calls_count
      ? `<span class="pill mono">${escapeHtml(t("toolCallsCount", { n: rec.tool_calls_count }))}</span>`
      : "";
    ctxEl.innerHTML = `${srcPill}${modelPill}${projPill}${sessPill}${toolPill}${toolCountPill}`;
  }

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
    stepsEl.innerHTML = shown.length
      ? `<div class="step-list">${shown
          .map((step, i) => {
            const active = isRunning && i === shown.length - 1;
            const iconHtml = active ? stepKindIcon(step.kind) : ICONS.check;
            const iconColor = active ? tone : "var(--fg-ok)";
            return `<div class="step-item ${active ? "is-active" : ""}">
              <span class="step-icon ${active ? "is-pulse" : ""}" style="color:${iconColor};">${iconHtml}</span>
              <span class="step-label" title="${escapeHtml(step.label)}">${escapeHtml(step.label)}</span>
              <span class="mono subtle step-time">${escapeHtml(formatClockTime(step.ts))}</span>
            </div>`;
          })
          .join("")}</div>`
      : "";
  }

  if (summaryEl) {
    summaryEl.innerHTML =
      !isRunning && rec.summary_preview
        ? `<div class="sb-summary ${summaryExpanded ? "is-expanded" : ""}" data-summary-call="${escapeHtml(rec.call_id)}" title="${escapeHtml(t("sbExpandText"))}">${renderLightMarkdown(rec.summary_preview)}</div>`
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
    const leftParts = [rec.sandbox, shortCwd(rec.cwd)].filter(Boolean).join(" · ");
    const right =
      isRunning && !disconnected && !rec.cancelling && rec.job_id
        ? `<button type="button" class="btn btn-danger" data-cancel="${escapeHtml(rec.job_id)}">${escapeHtml(t("cancel"))}</button>`
        : "";
    footEl.innerHTML = `
      <div style="display:grid;gap:3px;min-width:0;flex:1;">
        <span>${escapeHtml(leftParts || rec.tool)}</span>
        ${tokensText ? `<div class="tokens">${tokensText}</div>` : ""}
      </div>
      ${right}`;
  }
}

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

function focus(hint: FocusHint | null, workspace = "") {
  ++pollGeneration;
  selectedSessionId = projectFilter = lastFocusedTopCallId = "";
  selectedTurnCallId = null;
  pendingFocusHint = hint;
  scope = workspace && hint?.session_key ? { workspace_id: workspace, session_key: hint.session_key } : null;
  snapshot = { active_calls: [], history: [] } as unknown as TelemetrySnapshot;
  renderState(true);
  void fetchTelemetry();
}
function hostFocus(ctx: unknown) {
  const data = ctx as { session_key?: string; workspace_id?: string };
  if (typeof data?.session_key !== "string") return;
  const key = JSON.stringify([data.workspace_id, data.session_key]);
  if (key === hostBinding) return;
  hostBinding = key;
  focus({ session_key: data.session_key }, data.workspace_id);
}
async function fetchTelemetry() {
  const generation = ++pollGeneration;
  if (document.hidden) return;
  try {
    const res = await app.callServerTool({
      name: "codex_get_telemetry",
      arguments: { sidebar: true, ...(snapshot?.revision ? { revision: snapshot.revision } : {}), ...scope },
    });
    if (generation !== pollGeneration) return;
    const data = extractStructuredPayload<TelemetrySnapshot>(res);
    if (!data || res.isError) throw Error();
    const restored = disconnected;
    disconnected = false;
    if (!data.unchanged) snapshot = data;
    if (!data.unchanged || restored) renderState(restored);
    if (!scope && boundRow?.workspace_id && boundRow.session_key) {
      scope = { workspace_id: boundRow.workspace_id, session_key: boundRow.session_key };
    }
  } catch {
    if (generation === pollGeneration) {
      disconnected = true;
      renderState(true);
    }
  } finally {
    if (generation === pollGeneration) scheduleNextPoll();
  }
}

root.addEventListener("change", (event) => {
  const projSel = (event.target as HTMLElement).closest("#sb-proj-select") as HTMLSelectElement | null;
  if (projSel && snapshot) {
    pendingFocusHint = null;
    selectedSessionId = "";
    projectFilter = projSel.value;
    selectedTurnCallId = null;
    renderState(true);
    return;
  }
  const select = (event.target as HTMLElement).closest("#sb-session-select") as HTMLSelectElement | null;
  if (!select || !snapshot) return;
  pendingFocusHint = null;
  selectedSessionId = select.value;
  selectedTurnCallId = null;
  renderState(true);
});

root.addEventListener("click", async (event) => {
  const promptTarget = (event.target as HTMLElement).closest("#sb-prompt") as HTMLElement | null;
  if (promptTarget && promptTarget.dataset.callId) {
    const cid = promptTarget.dataset.callId;
    expandedPromptCallId = expandedPromptCallId === cid ? null : cid;
    renderState(true);
    return;
  }
  const summaryTarget = (event.target as HTMLElement).closest("[data-summary-call]") as HTMLElement | null;
  if (summaryTarget && summaryTarget.dataset.summaryCall) {
    const cid = summaryTarget.dataset.summaryCall;
    expandedSummaryCallId = expandedSummaryCallId === cid ? null : cid;
    renderState(true);
    return;
  }

  const button = (event.target as HTMLElement).closest("button");
  if (!button) return;
  if(button.id==="sb-model"&&boundRow){
    const panel=document.getElementById("sb-quick")!
    if(panel.childNodes.length){++routeGeneration;panel.replaceChildren()}else void quickModel(boundRow)
    return
  }
  if(button.id==="sb-auto-btn"){focus(null);return}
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
  if (document.hidden || liveStartMono === null || !liveCallId) return;
  const titleEl = document.getElementById("sb-title");
  if (!titleEl) return;
  const elapsed = formatDuration(performance.now() - liveStartMono);
  titleEl.textContent = phaseTitle(livePhase, elapsed);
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
    focus(hint);
  }
};

app.ontoolresult=(result)=>{
 const hint=extractStructuredPayload<TelemetrySnapshot>(result)?.focus
 if(hint&&!hostBinding&&!scope)focus(hint)
 else void fetchTelemetry()
}

app.onhostcontextchanged = (ctx) => {
  applyThemeFromContext(ctx);hostFocus(ctx);
  orb?.redraw();
};

mountShell();
await app.connect();
applyThemeFromContext(app.getHostContext());hostFocus(app.getHostContext());
orb?.redraw();
void fetchTelemetry();
