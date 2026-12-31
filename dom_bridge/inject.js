(() => {
  const VERSION = '5.0.2-dom-10';
  const cfg = globalThis.__codexHubBridgeConfig;
  if (!cfg || !cfg.url || !cfg.token) return;

  if (globalThis.__codexHubUi && globalThis.__codexHubUi.version === VERSION) {
    globalThis.__codexHubUi.updateConfig(cfg);
    return;
  }
  if (globalThis.__codexHubUi) {
    try { globalThis.__codexHubUi.dispose(); } catch {}
  }

  let bridgeUrl = cfg.url;
  let bridgeToken = cfg.token;
  let disposed = false;
  let hubOpen = false;
  let hubIframe = null;
  let hubOverlay = null;
  let navButton = null;
  let overviewCard = null;
  let lastOverview = null;
  let lastOverviewSig = '';
  let lastConvId = '';
  let activeThreadId = '';
  let threadDrawer = null;
  let splitHostEl = null;
  let drawerWidth = 500;
  let lastThreadSig = '';
  let lastThreadData = null;
  let sendingFollowup = false;
  let overviewFetchInFlight = false;
  let syncTimer = null;
  let pollTimer = null;
  let observer = null;

  const STYLE_ID = 'codex-hub-dom-style';
  const injectStyle = () => {
    let style = document.getElementById(STYLE_ID);
    if (!style) {
      style = document.createElement('style');
      style.id = STYLE_ID;
      document.head.appendChild(style);
    }
    style.textContent = `
      [data-codex-hub-root="nav"] {
        display: flex;
        align-items: center;
        gap: 8px;
        width: 100%;
        padding: 6px 10px;
        margin: 1px 0;
        border: 0;
        border-radius: 7px;
        background: transparent;
        color: var(--foreground, inherit);
        font: inherit;
        font-size: 13px;
        line-height: 1.35;
        cursor: pointer;
        text-align: left;
        box-sizing: border-box;
        transition: background-color 120ms ease, color 120ms ease;
        user-select: none;
      }
      [data-codex-hub-root="nav"]:hover {
        background: color-mix(in srgb, var(--foreground, #fff) 7%, transparent);
      }
      [data-codex-hub-root="nav"][data-active="true"] {
        background: color-mix(in srgb, var(--primary, #a78bfa) 14%, transparent);
        box-shadow: inset 0 0 0 1px color-mix(in srgb, var(--primary, #a78bfa) 52%, transparent);
        color: var(--foreground, inherit);
        font-weight: 500;
      }
      [data-codex-hub-root="nav"] .ch-nav-ico {
        width: 16px;
        height: 16px;
        display: inline-flex;
        align-items: center;
        justify-content: center;
        flex-shrink: 0;
        opacity: 0.88;
      }
      [data-codex-hub-root="nav"] .ch-nav-dot {
        width: 6px;
        height: 6px;
        border-radius: 9999px;
        margin-left: auto;
        background: #6366f1;
        display: none;
      }
      [data-codex-hub-root="nav"][data-busy="true"] .ch-nav-dot {
        display: inline-block;
        animation: ch-pulse 1.4s ease-in-out infinite;
      }
      @keyframes ch-pulse {
        0%, 100% { opacity: 1; transform: scale(1); }
        50% { opacity: 0.4; transform: scale(0.8); }
      }

      [data-codex-hub-root="hub-overlay"] {
        position: fixed;
        z-index: 60;
        background: color-mix(in srgb, var(--background, #14151a) 84%, transparent);
        backdrop-filter: blur(20px);
        -webkit-backdrop-filter: blur(20px);
        display: flex;
        flex-direction: column;
        box-sizing: border-box;
      }
      [data-codex-hub-root="hub-overlay"] iframe {
        flex: 1 1 auto;
        width: 100%;
        height: 100%;
        border: 0;
        background: transparent;
      }

      [data-codex-hub-root="overview-card"] {
        display: block;
        width: 100%;
        box-sizing: border-box;
        padding: 4px 6px 6px;
        font-size: 12px;
        color: var(--foreground, inherit);
      }
      [data-codex-hub-root="overview-card"] .ch-ov-head {
        display: flex;
        align-items: center;
        gap: 6px;
        padding: 4px 6px 3px;
      }
      [data-codex-hub-root="overview-card"] .ch-ov-title {
        font-size: 11.5px;
        font-weight: 500;
        color: var(--muted-foreground, #9aa0a6);
        display: inline-flex;
        align-items: center;
        gap: 5px;
      }
      [data-codex-hub-root="overview-card"] .ch-ov-count {
        font-size: 11px;
        opacity: 0.72;
        font-variant-numeric: tabular-nums;
      }
      [data-codex-hub-root="overview-card"] .ch-ov-quota-num {
        margin-left: auto;
        border: 0;
        background: transparent;
        color: var(--muted-foreground, #9aa0a6);
        font-size: 11px;
        font-variant-numeric: tabular-nums;
        padding: 2px 5px;
        border-radius: 5px;
        cursor: pointer;
        transition: background-color 120ms ease, color 120ms ease;
      }
      [data-codex-hub-root="overview-card"] .ch-ov-quota-num:hover {
        background: color-mix(in srgb, var(--foreground, #fff) 7%, transparent);
        color: var(--foreground, inherit);
      }
      [data-codex-hub-root="overview-card"] .ch-ov-list {
        display: flex;
        flex-direction: column;
        gap: 1px;
      }
      [data-codex-hub-root="overview-card"] .ch-ov-item {
        display: flex;
        flex-direction: column;
      }
      [data-codex-hub-root="overview-card"] .ch-ov-row {
        display: flex;
        align-items: center;
        gap: 7px;
        width: 100%;
        height: 30px;
        padding: 0 6px;
        border: 0;
        border-radius: 7px;
        background: transparent;
        color: var(--foreground, inherit);
        font: inherit;
        text-align: left;
        cursor: pointer;
        box-sizing: border-box;
        min-width: 0;
        transition: background-color 120ms ease;
      }
      [data-codex-hub-root="overview-card"] .ch-ov-row:hover {
        background: color-mix(in srgb, var(--foreground, #fff) 6%, transparent);
      }
      [data-codex-hub-root="overview-card"] .ch-ov-row[aria-expanded="true"] {
        background: color-mix(in srgb, var(--primary, #a78bfa) 14%, transparent);
        box-shadow: inset 0 0 0 1px color-mix(in srgb, var(--primary, #a78bfa) 38%, transparent);
      }
      [data-testid="aux-pane-split"][data-codex-hub-split="1"] {
        display: flex !important;
        min-width: 0;
        overflow: hidden;
      }
      [data-testid="aux-pane-split"][data-codex-hub-split="1"] > :first-child {
        flex: 1 1 0% !important;
        min-width: 0 !important;
        width: auto !important;
        max-width: none !important;
      }
      [data-codex-hub-root="thread-drawer"] {
        position: relative;
        flex: 0 0 auto;
        width: var(--ch-drawer-w, 520px);
        min-width: 340px;
        max-width: min(880px, calc(100vw - 380px));
        height: 100%;
        background: transparent;
        border-left: 1px solid var(--border, rgba(255,255,255,0.09));
        display: flex;
        flex-direction: column;
        color: var(--foreground, #f0f1fc);
        font-family: var(--font-sans, system-ui, -apple-system, sans-serif);
        font-size: 14px;
        box-sizing: border-box;
        overflow: hidden;
      }
      [data-codex-hub-root="thread-drawer"][data-dock-mode="fallback"] {
        position: fixed;
        top: 36px;
        right: 0;
        bottom: 0;
        z-index: 55;
        background: color-mix(in srgb, var(--background, #14151a) 92%, transparent);
        backdrop-filter: blur(22px);
      }
      [data-codex-hub-root="thread-drawer"] .ch-td-resizer {
        position: absolute;
        top: 0;
        left: -2px;
        bottom: 0;
        width: 5px;
        cursor: col-resize;
        z-index: 10;
      }
      [data-codex-hub-root="thread-drawer"] .ch-td-resizer:hover,
      [data-codex-hub-root="thread-drawer"] .ch-td-resizer[data-dragging="true"] {
        background: color-mix(in srgb, var(--primary, #a78bfa) 55%, transparent);
      }
      [data-codex-hub-root="thread-drawer"] .ch-td-tabbar {
        display: flex;
        align-items: center;
        gap: 6px;
        height: 36px;
        padding: 0 10px 0 12px;
        border-bottom: 1px solid var(--border, rgba(255,255,255,0.08));
        flex-shrink: 0;
        font-size: 12px;
      }
      [data-codex-hub-root="thread-drawer"] .ch-td-tab {
        display: inline-flex;
        align-items: center;
        gap: 6px;
        padding: 3px 8px;
        border-radius: 6px;
        background: color-mix(in srgb, var(--foreground, #fff) 6%, transparent);
        color: var(--foreground, #f0f1fc);
        max-width: 260px;
        min-width: 0;
      }
      [data-codex-hub-root="thread-drawer"] .ch-td-tab-txt {
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
        font-weight: 500;
      }
      [data-codex-hub-root="thread-drawer"] .ch-td-tab-x {
        border: 0;
        background: transparent;
        color: var(--muted-foreground, #9aa0a6);
        cursor: pointer;
        padding: 0 2px;
        font-size: 14px;
        line-height: 1;
        border-radius: 4px;
      }
      [data-codex-hub-root="thread-drawer"] .ch-td-tab-x:hover {
        color: var(--foreground, #fff);
        background: color-mix(in srgb, var(--foreground, #fff) 10%, transparent);
      }
      [data-codex-hub-root="thread-drawer"] .ch-td-subhead {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 12px;
        padding: 14px 20px 10px;
        flex-shrink: 0;
      }
      [data-codex-hub-root="thread-drawer"] .ch-td-h1 {
        font-size: 15.5px;
        font-weight: 600;
        letter-spacing: -0.01em;
        color: var(--foreground, #f0f1fc);
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
        min-width: 0;
      }
      [data-codex-hub-root="thread-drawer"] .ch-td-fullbtn {
        border: 0;
        background: transparent;
        color: var(--muted-foreground, #9aa0a6);
        font-size: 12.5px;
        cursor: pointer;
        padding: 4px 8px;
        border-radius: 6px;
        flex-shrink: 0;
      }
      [data-codex-hub-root="thread-drawer"] .ch-td-fullbtn:hover {
        background: color-mix(in srgb, var(--foreground, #fff) 7%, transparent);
        color: var(--foreground, #fff);
      }
      [data-codex-hub-root="thread-drawer"] .ch-td-body {
        flex: 1 1 auto;
        overflow-y: auto;
        padding: 6px 20px 20px;
        display: flex;
        flex-direction: column;
        gap: 20px;
      }
      [data-codex-hub-root="thread-drawer"] .ch-td-turn {
        display: flex;
        flex-direction: column;
        gap: 10px;
      }
      [data-codex-hub-root="thread-drawer"] .ch-td-user-wrap {
        display: flex;
        justify-content: flex-end;
      }
      [data-codex-hub-root="thread-drawer"] .ch-td-user-bubble {
        max-width: 88%;
        padding: 10px 14px;
        border-radius: 14px;
        background: color-mix(in srgb, var(--primary, #a78bfa) 17%, var(--secondary, rgba(255,255,255,0.06)));
        border: 1px solid color-mix(in srgb, var(--primary, #a78bfa) 24%, transparent);
        color: var(--foreground, #f4f4f8);
        font-size: 14px;
        line-height: 1.62;
        white-space: pre-wrap;
        word-break: break-word;
      }
      [data-codex-hub-root="thread-drawer"] .ch-td-worked {
        font-size: 12.5px;
        color: var(--muted-foreground, #9aa0a6);
      }
      [data-codex-hub-root="thread-drawer"] .ch-td-worked summary {
        cursor: pointer;
        user-select: none;
        list-style: none;
        display: inline-flex;
        align-items: center;
        gap: 5px;
      }
      [data-codex-hub-root="thread-drawer"] .ch-td-worked summary::-webkit-details-marker {
        display: none;
      }
      [data-codex-hub-root="thread-drawer"] .ch-td-worked summary:hover {
        color: var(--foreground, #fff);
      }
      [data-codex-hub-root="thread-drawer"] .ch-td-worked-static {
        font-size: 12.5px;
        color: var(--muted-foreground, #9aa0a6);
        font-variant-numeric: tabular-nums;
      }
      [data-codex-hub-root="thread-drawer"] .ch-td-think {
        font-size: 13px;
        color: var(--muted-foreground, #a6afc7);
      }
      [data-codex-hub-root="thread-drawer"] .ch-td-think summary {
        cursor: pointer;
        user-select: none;
        list-style: none;
        display: inline-flex;
        align-items: center;
        gap: 6px;
        padding: 2px 0;
      }
      [data-codex-hub-root="thread-drawer"] .ch-td-think summary::-webkit-details-marker { display: none; }
      [data-codex-hub-root="thread-drawer"] .ch-td-think summary:hover { color: var(--foreground, #fff); }
      [data-codex-hub-root="thread-drawer"] .ch-td-think-body {
        margin: 6px 0 4px 2px;
        padding: 8px 12px;
        border-left: 2px solid color-mix(in srgb, var(--primary, #a78bfa) 42%, transparent);
        color: var(--muted-foreground, #b4b8cc);
        font-size: 13px;
        line-height: 1.6;
        white-space: pre-wrap;
        word-break: break-word;
      }
      [data-codex-hub-root="thread-drawer"] .ch-td-tools {
        display: flex;
        flex-direction: column;
        gap: 5px;
      }
      [data-codex-hub-root="thread-drawer"] .ch-td-tool {
        border: 1px solid var(--border, rgba(255,255,255,0.08));
        border-radius: 8px;
        background: rgba(255, 255, 255, 0.025);
        font-size: 12.5px;
        overflow: hidden;
      }
      [data-codex-hub-root="thread-drawer"] .ch-td-tool summary {
        cursor: pointer;
        user-select: none;
        list-style: none;
        display: flex;
        align-items: center;
        gap: 7px;
        padding: 6px 10px;
        color: var(--foreground, #e8eaed);
      }
      [data-codex-hub-root="thread-drawer"] .ch-td-tool summary::-webkit-details-marker { display: none; }
      [data-codex-hub-root="thread-drawer"] .ch-td-tool summary:hover {
        background: rgba(255, 255, 255, 0.035);
      }
      [data-codex-hub-root="thread-drawer"] .ch-td-tool-tag {
        font-size: 11px;
        padding: 1px 6px;
        border-radius: 5px;
        background: color-mix(in srgb, var(--primary, #a78bfa) 15%, transparent);
        color: var(--primary, #c4b5fd);
        flex-shrink: 0;
      }
      [data-codex-hub-root="thread-drawer"] .ch-td-tool-lbl {
        flex: 1 1 auto;
        min-width: 0;
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
        font-family: var(--font-mono, ui-monospace, SFMono-Regular, Menlo, monospace);
        font-size: 12px;
      }
      [data-codex-hub-root="thread-drawer"] .ch-td-tool-pre {
        margin: 0;
        padding: 8px 10px;
        border-top: 1px solid var(--border, rgba(255,255,255,0.07));
        background: rgba(0, 0, 0, 0.24);
        font-family: var(--font-mono, ui-monospace, SFMono-Regular, Menlo, monospace);
        font-size: 12px;
        line-height: 1.5;
        color: var(--muted-foreground, #c4c9dc);
        white-space: pre-wrap;
        word-break: break-word;
        max-height: 220px;
        overflow-y: auto;
      }
      [data-codex-hub-root="thread-drawer"] .ch-td-answer {
        font-size: 14px;
        line-height: 1.72;
        color: var(--foreground, #f0f1fc);
        word-break: break-word;
      }
      [data-codex-hub-root="thread-drawer"] .ch-td-answer p {
        margin: 0 0 10px;
      }
      [data-codex-hub-root="thread-drawer"] .ch-td-answer p:last-child {
        margin-bottom: 0;
      }
      [data-codex-hub-root="thread-drawer"] .ch-td-answer h1,
      [data-codex-hub-root="thread-drawer"] .ch-td-answer h2,
      [data-codex-hub-root="thread-drawer"] .ch-td-answer h3,
      [data-codex-hub-root="thread-drawer"] .ch-td-answer h4 {
        margin: 14px 0 6px;
        font-weight: 600;
        line-height: 1.4;
        color: var(--foreground, #fff);
      }
      [data-codex-hub-root="thread-drawer"] .ch-td-answer h1 { font-size: 17px; }
      [data-codex-hub-root="thread-drawer"] .ch-td-answer h2 { font-size: 15.5px; }
      [data-codex-hub-root="thread-drawer"] .ch-td-answer h3,
      [data-codex-hub-root="thread-drawer"] .ch-td-answer h4 { font-size: 14.5px; }
      [data-codex-hub-root="thread-drawer"] .ch-td-answer ul,
      [data-codex-hub-root="thread-drawer"] .ch-td-answer ol {
        margin: 4px 0 10px;
        padding-left: 20px;
      }
      [data-codex-hub-root="thread-drawer"] .ch-td-answer li {
        margin: 4px 0;
      }
      [data-codex-hub-root="thread-drawer"] .ch-td-answer blockquote {
        margin: 8px 0;
        padding: 6px 12px;
        border-left: 3px solid color-mix(in srgb, var(--primary, #a78bfa) 55%, transparent);
        background: rgba(255, 255, 255, 0.03);
        border-radius: 0 6px 6px 0;
        color: var(--muted-foreground, #b4b8cc);
      }
      [data-codex-hub-root="thread-drawer"] .ch-td-answer code {
        font-family: var(--font-mono, ui-monospace, SFMono-Regular, Menlo, monospace);
        font-size: 12.5px;
        padding: 1px 5px;
        border-radius: 5px;
        background: color-mix(in srgb, var(--foreground, #fff) 8%, transparent);
      }
      [data-codex-hub-root="thread-drawer"] .ch-td-answer pre {
        margin: 10px 0;
        padding: 12px 14px;
        border-radius: 10px;
        background: rgba(0, 0, 0, 0.28);
        border: 1px solid var(--border, rgba(255,255,255,0.09));
        overflow-x: auto;
        line-height: 1.55;
      }
      [data-codex-hub-root="thread-drawer"] .ch-td-answer pre code {
        background: transparent;
        padding: 0;
        font-size: 12.5px;
      }
      [data-codex-hub-root="thread-drawer"] .ch-td-answer a {
        color: var(--primary, #a78bfa);
        text-decoration: none;
      }
      [data-codex-hub-root="thread-drawer"] .ch-td-answer a:hover {
        text-decoration: underline;
      }
      [data-codex-hub-root="thread-drawer"] .ch-td-error {
        padding: 10px 13px;
        border-radius: 10px;
        background: rgba(239, 68, 68, 0.1);
        border: 1px solid rgba(239, 68, 68, 0.25);
        color: #fca5a5;
        white-space: pre-wrap;
        word-break: break-word;
        font-size: 13px;
        line-height: 1.55;
      }
      [data-codex-hub-root="thread-drawer"] .ch-td-files {
        display: flex;
        flex-wrap: wrap;
        gap: 6px;
        margin-top: 2px;
      }
      [data-codex-hub-root="thread-drawer"] .ch-td-file {
        font-size: 12px;
        padding: 3px 8px;
        border-radius: 6px;
        background: color-mix(in srgb, var(--foreground, #fff) 6%, transparent);
        border: 1px solid var(--border, rgba(255,255,255,0.08));
        font-family: var(--font-mono, ui-monospace, SFMono-Regular, Menlo, monospace);
      }
      [data-codex-hub-root="thread-drawer"] .ch-td-running {
        font-size: 13.5px;
        color: var(--muted-foreground, #9aa0a6);
      }
      [data-codex-hub-root="thread-drawer"] .ch-td-composer {
        padding: 10px 16px 14px;
        flex-shrink: 0;
      }
      [data-codex-hub-root="thread-drawer"] .ch-td-input-box {
        border: 1px solid var(--border, rgba(255,255,255,0.13));
        border-radius: 12px;
        background: color-mix(in srgb, var(--secondary, rgba(255,255,255,0.04)) 72%, transparent);
        padding: 10px 12px 8px;
        display: flex;
        flex-direction: column;
        gap: 8px;
        transition: border-color 140ms ease;
      }
      [data-codex-hub-root="thread-drawer"] .ch-td-input-box:focus-within {
        border-color: color-mix(in srgb, var(--primary, #a78bfa) 55%, transparent);
      }
      [data-codex-hub-root="thread-drawer"] .ch-td-textarea {
        width: 100%;
        min-height: 24px;
        max-height: 120px;
        resize: none;
        border: 0;
        outline: none;
        background: transparent;
        color: var(--foreground, #f0f1fc);
        font: inherit;
        font-size: 13.5px;
        line-height: 1.5;
      }
      [data-codex-hub-root="thread-drawer"] .ch-td-composer-foot {
        display: flex;
        align-items: center;
        justify-content: space-between;
        font-size: 12px;
        color: var(--muted-foreground, #9aa0a6);
      }
      [data-codex-hub-root="thread-drawer"] .ch-td-send {
        border: 0;
        border-radius: 7px;
        padding: 4px 12px;
        font-size: 12.5px;
        font-weight: 500;
        cursor: pointer;
        background: color-mix(in srgb, var(--primary, #a78bfa) 26%, transparent);
        color: var(--foreground, #fff);
      }
      [data-codex-hub-root="thread-drawer"] .ch-td-send:hover:not(:disabled) {
        background: color-mix(in srgb, var(--primary, #a78bfa) 38%, transparent);
      }
      [data-codex-hub-root="thread-drawer"] .ch-td-send:disabled {
        opacity: 0.45;
        cursor: not-allowed;
      }
      [data-codex-hub-root="overview-card"] .ch-ov-dot {
        width: 6px;
        height: 6px;
        border-radius: 9999px;
        background: #22c55e;
        flex-shrink: 0;
      }
      [data-codex-hub-root="overview-card"] .ch-ov-dot[data-state="running"] {
        background: #a78bfa;
        animation: ch-pulse 1.3s ease-in-out infinite;
      }
      [data-codex-hub-root="overview-card"] .ch-ov-dot[data-state="failed"],
      [data-codex-hub-root="overview-card"] .ch-ov-dot[data-state="error"] {
        background: #ef4444;
      }
      [data-codex-hub-root="overview-card"] .ch-ov-name {
        flex: 1 1 auto;
        min-width: 0;
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
        font-size: 12px;
      }
      [data-codex-hub-root="overview-card"] .ch-ov-meta {
        font-size: 10.5px;
        color: var(--muted-foreground, #9aa0a6);
        flex-shrink: 0;
        font-variant-numeric: tabular-nums;
      }
      [data-codex-hub-root="overview-card"] .ch-ov-detail {
        margin: 2px 6px 4px 19px;
        padding: 6px 8px;
        border-left: 2px solid color-mix(in srgb, var(--primary, #a78bfa) 45%, transparent);
        font-size: 11px;
        line-height: 1.45;
        color: var(--muted-foreground, #9aa0a6);
        display: flex;
        flex-direction: column;
        gap: 3px;
      }
      [data-codex-hub-root="overview-card"] .ch-ov-detail-line {
        overflow: hidden;
        text-overflow: ellipsis;
        display: -webkit-box;
        -webkit-line-clamp: 2;
        -webkit-box-orient: vertical;
        word-break: break-word;
      }
      [data-codex-hub-root="overview-card"] .ch-ov-detail-err {
        color: #f87171;
      }
      [data-codex-hub-root="overview-card"] .ch-ov-detail-foot {
        display: flex;
        align-items: center;
        gap: 8px;
        font-size: 10.5px;
        opacity: 0.85;
      }
    `;
  };

  const detectTheme = () => {
    const html = document.documentElement;
    if (html.classList.contains('dark') || html.dataset.theme === 'dark') return 'dark';
    if (html.classList.contains('light') || html.dataset.theme === 'light') return 'light';
    const bg = getComputedStyle(document.body).backgroundColor || '';
    const m = bg.match(/\d+/g);
    if (m && m.length >= 3) {
      const lum = (Number(m[0]) * 299 + Number(m[1]) * 587 + Number(m[2]) * 114) / 1000;
      return lum < 128 ? 'dark' : 'light';
    }
    return 'dark';
  };

  const collectStyleVars = () => {
    const cs = getComputedStyle(document.documentElement);
    const get = (k, fb) => (cs.getPropertyValue(k) || '').trim() || fb;
    const dark = detectTheme() === 'dark';
    return {
      '--color-background-primary': get('--background', dark ? '#14151a' : '#ffffff'),
      '--color-background-secondary': get('--secondary', dark ? '#1c1e26' : '#f4f4f5'),
      '--color-background-tertiary': get('--muted', dark ? '#252833' : '#e4e4e7'),
      '--color-text-primary': get('--foreground', dark ? '#e8eaed' : '#18181b'),
      '--color-text-secondary': get('--muted-foreground', dark ? '#9aa0a6' : '#71717a'),
      '--color-border-primary': get('--border', dark ? 'rgba(255,255,255,0.1)' : 'rgba(0,0,0,0.1)'),
      '--font-sans': get('--font-sans', 'system-ui, -apple-system, sans-serif'),
    };
  };

  const callBridgeRpc = async (name, args = {}) => {
    const resp = await fetch(`${bridgeUrl}/rpc?token=${encodeURIComponent(bridgeToken)}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Codex-Hub-Token': bridgeToken },
      body: JSON.stringify({ name, arguments: args || {} }),
    });
    const data = await resp.json();
    if (!resp.ok || !data.ok) throw new Error(data.error || `HTTP ${resp.status}`);
    return data.result;
  };

  const onWindowMessage = async (event) => {
    if (!hubIframe || event.source !== hubIframe.contentWindow) return;
    const msg = event.data;
    if (!msg || typeof msg !== 'object' || msg.jsonrpc !== '2.0') return;

    const reply = (id, result, error) => {
      if (!hubIframe || !hubIframe.contentWindow) return;
      const payload = error ? { jsonrpc: '2.0', id, error } : { jsonrpc: '2.0', id, result };
      hubIframe.contentWindow.postMessage(payload, '*');
    };

    if (msg.method === 'ui/initialize') {
      const theme = detectTheme();
      reply(msg.id, {
        protocolVersion: msg.params?.protocolVersion || '2026-01-26',
        hostInfo: { name: 'Antigravity Codex Hub', version: VERSION },
        hostCapabilities: { serverTools: {}, openLinks: {} },
        hostContext: {
          theme,
          platform: 'web',
          displayMode: 'inline',
          locale: navigator.language || 'zh-CN',
          timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone || 'Asia/Shanghai',
          styles: { variables: collectStyleVars() },
        },
      });
      return;
    }

    if (msg.method === 'ui/notifications/initialized') {
      try {
        const initResult = await callBridgeRpc('codex_open_monitor', { limit: 60 });
        if (hubIframe && hubIframe.contentWindow) {
          hubIframe.contentWindow.postMessage({
            jsonrpc: '2.0',
            method: 'ui/notifications/tool-result',
            params: initResult,
          }, '*');
        }
      } catch {}
      return;
    }

    if (msg.method === 'tools/call') {
      try {
        const result = await callBridgeRpc(msg.params?.name, msg.params?.arguments || {});
        reply(msg.id, result);
      } catch (err) {
        reply(msg.id, null, { code: -32000, message: String(err?.message || err) });
      }
      return;
    }

    if (msg.method === 'ui/open-link') {
      const url = msg.params?.url;
      if (typeof url === 'string' && /^https?:\/\//i.test(url)) {
        window.open(url, '_blank', 'noopener,noreferrer');
      }
      reply(msg.id, {});
      return;
    }

    if (msg.method === 'ping') {
      reply(msg.id, {});
      return;
    }

    if (msg.id !== undefined) {
      reply(msg.id, null, { code: -32601, message: `Unsupported method: ${msg.method}` });
    }
  };
  window.addEventListener('message', onWindowMessage);

  const positionOverlay = () => {
    if (!hubOverlay) return;
    const nav = document.querySelector('[data-testid="sidebar-navigation-items"]');
    const sidebarAside = nav?.closest('aside') || nav?.parentElement?.parentElement;
    const rect = sidebarAside?.getBoundingClientRect?.();
    const left = rect && rect.right > 120 && rect.right < window.innerWidth * 0.6 ? Math.round(rect.right) : 260;
    const top = 36;
    hubOverlay.style.left = `${left}px`;
    hubOverlay.style.top = `${top}px`;
    hubOverlay.style.right = '0px';
    hubOverlay.style.bottom = '0px';
  };

  const closeHub = () => {
    hubOpen = false;
    if (navButton) navButton.dataset.active = 'false';
    if (hubOverlay) {
      hubOverlay.remove();
      hubOverlay = null;
      hubIframe = null;
    }
  };

  const openHub = () => {
    if (hubOpen && hubOverlay && hubOverlay.isConnected) {
      positionOverlay();
      return;
    }
    hubOpen = true;
    if (navButton) navButton.dataset.active = 'true';

    hubOverlay = document.createElement('div');
    hubOverlay.dataset.codexHubRoot = 'hub-overlay';

    hubIframe = document.createElement('iframe');
    hubIframe.setAttribute('allowtransparency', 'true');
    hubIframe.src = `${bridgeUrl}/dashboard.html?token=${encodeURIComponent(bridgeToken)}&v=${Date.now()}`;
    hubIframe.allow = 'clipboard-write';
    hubOverlay.append(hubIframe);
    document.body.appendChild(hubOverlay);
    positionOverlay();
  };

  const toggleHub = () => {
    if (hubOpen) closeHub();
    else openHub();
  };

  const onGlobalClick = (e) => {
    if (!hubOpen) return;
    const t = e.target;
    if (!t || !t.closest) return;
    if (t.closest('[data-codex-hub-root="nav"], [data-codex-hub-root="hub-overlay"]')) return;
    if (t.closest('[data-testid="sidebar-navigation-items"], [data-testid="conversation-row-sidebar"], a[href]')) {
      closeHub();
    }
  };
  const onKeyDown = (e) => {
    if (e.key === 'Escape') {
      if (hubOpen) closeHub();
      else if (activeThreadId) closeThreadDrawer();
    }
  };
  const onResize = () => {
    if (hubOpen) positionOverlay();
  };
  document.addEventListener('click', onGlobalClick, true);
  window.addEventListener('keydown', onKeyDown, true);
  window.addEventListener('resize', onResize);

  const ensureNavButton = () => {
    const navContainer = document.querySelector('[data-testid="sidebar-navigation-items"]');
    const customizations = document.querySelector('a[href="/customizations"]');
    if (!customizations || !customizations.parentElement) return;

    const parent = navContainer && navContainer.contains(customizations) ? navContainer : customizations.parentElement;
    let directCust = customizations;
    while (directCust.parentElement && directCust.parentElement !== parent) {
      directCust = directCust.parentElement;
    }

    if (!navButton) {
      navButton = document.createElement('button');
      navButton.type = 'button';
      navButton.dataset.codexHubRoot = 'nav';
      navButton.dataset.active = hubOpen ? 'true' : 'false';
      navButton.innerHTML = `
        <span class="ch-nav-ico" aria-hidden="true">
          <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">
            <circle cx="12" cy="12" r="8"></circle>
            <ellipse cx="12" cy="12" rx="8" ry="3.2" transform="rotate(35 12 12)"></ellipse>
            <ellipse cx="12" cy="12" rx="8" ry="3.2" transform="rotate(-35 12 12)"></ellipse>
          </svg>
        </span>
        <span>Model Hub</span>
        <span class="ch-nav-dot" title="Codex 运行中"></span>
      `;
      navButton.addEventListener('click', (ev) => {
        ev.preventDefault();
        ev.stopPropagation();
        toggleHub();
      });
    }

    // Place right after "Plugins" (customizations) and before Powertools.
    // Without a sidebar-* testid or a[href], agy-powertools skips over this node
    // and keeps Powertools + its running-group strictly below Model Hub with zero jitter.
    if (navButton.parentElement !== parent || navButton.previousSibling !== directCust) {
      parent.insertBefore(navButton, directCust.nextSibling || null);
    }
  };

  const resolveOverviewContainer = () => {
    const panel = document.querySelector('[data-testid="overview-panel"]');
    if (!panel) return null;
    const rows = [...panel.querySelectorAll('[data-testid^="overview-panel-row-"], [data-testid="subagent-group-collapsible"]')];
    if (rows.length) {
      for (let node = rows[0].parentElement; node && node !== panel; node = node.parentElement) {
        const oy = getComputedStyle(node).overflowY;
        if (rows.every((r) => node.contains(r)) && /^(auto|scroll|overlay)$/.test(oy)) {
          return node;
        }
      }
    }
    return panel;
  };

  const fmtDuration = (ms) => {
    const n = Number(ms);
    if (!Number.isFinite(n) || n <= 0) return '-';
    return n < 1000 ? `${Math.round(n)}ms` : `${(n / 1000).toFixed(1)}s`;
  };
  const fmtTokens = (n) => {
    const v = Number(n) || 0;
    if (v >= 1_000_000) return `${(v / 1_000_000).toFixed(1)}M`;
    if (v >= 1_000) return `${(v / 1_000).toFixed(1)}k`;
    return String(v);
  };
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  const closeThreadDrawer = () => {
    activeThreadId = '';
    lastThreadSig = '';
    lastThreadData = null;
    sendingFollowup = false;
    if (threadDrawer) {
      threadDrawer.remove();
      threadDrawer = null;
    }
    if (splitHostEl) {
      splitHostEl.removeAttribute('data-codex-hub-split');
      splitHostEl = null;
    }
    lastOverviewSig = '';
    renderOverviewCard();
  };

  const attachDrawerResizer = (drawer) => {
    const handle = drawer.querySelector('.ch-td-resizer');
    if (!handle) return;
    handle.addEventListener('mousedown', (ev) => {
      ev.preventDefault();
      handle.dataset.dragging = 'true';
      const startX = ev.clientX;
      const startW = drawer.getBoundingClientRect().width || drawerWidth;
      const onMove = (me) => {
        const nextW = Math.max(320, Math.min(860, Math.round(startW + (startX - me.clientX))));
        drawerWidth = nextW;
        drawer.style.setProperty('--ch-drawer-w', `${nextW}px`);
      };
      const onUp = () => {
        handle.dataset.dragging = 'false';
        window.removeEventListener('mousemove', onMove);
        window.removeEventListener('mouseup', onUp);
      };
      window.addEventListener('mousemove', onMove);
      window.addEventListener('mouseup', onUp);
    });
  };

  const renderInlineMd = (text) => {
    let s = esc(text);
    s = s.replace(/`([^`\n]+)`/g, '<code>$1</code>');
    s = s.replace(/\*\*([^*\n]+)\*\*/g, '<strong>$1</strong>');
    s = s.replace(/(^|[^*])\*([^*\n]+)\*(?!\*)/g, '$1<em>$2</em>');
    s = s.replace(/\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)/g, '<a href="$2" target="_blank" rel="noopener noreferrer">$1</a>');
    return s;
  };

  const renderMarkdown = (raw) => {
    const src = String(raw || '').replace(/\r\n/g, '\n');
    if (!src.trim()) return '';
    const blocks = [];
    const fenceRe = /```([a-zA-Z0-9_-]*)\n([\s\S]*?)```/g;
    let lastIdx = 0;
    let match;
    while ((match = fenceRe.exec(src)) !== null) {
      if (match.index > lastIdx) blocks.push({ type: 'text', content: src.slice(lastIdx, match.index) });
      blocks.push({ type: 'code', lang: match[1] || '', content: match[2] });
      lastIdx = fenceRe.lastIndex;
    }
    if (lastIdx < src.length) blocks.push({ type: 'text', content: src.slice(lastIdx) });

    return blocks.map((blk) => {
      if (blk.type === 'code') {
        return `<pre><code>${esc(blk.content.replace(/\n$/, ''))}</code></pre>`;
      }
      const lines = blk.content.split('\n');
      const out = [];
      let listType = '';
      const closeList = () => { if (listType) { out.push(`</${listType}>`); listType = ''; } };
      for (const line of lines) {
        const trimmed = line.trim();
        if (!trimmed) { closeList(); continue; }
        const h = trimmed.match(/^(#{1,4})\s+(.+)$/);
        if (h) { closeList(); out.push(`<h${h[1].length}>${renderInlineMd(h[2])}</h${h[1].length}>`); continue; }
        const bq = trimmed.match(/^>\s?(.*)$/);
        if (bq) { closeList(); out.push(`<blockquote>${renderInlineMd(bq[1])}</blockquote>`); continue; }
        const ul = trimmed.match(/^[-*•]\s+(.+)$/);
        if (ul) {
          if (listType !== 'ul') { closeList(); out.push('<ul>'); listType = 'ul'; }
          out.push(`<li>${renderInlineMd(ul[1])}</li>`);
          continue;
        }
        const ol = trimmed.match(/^\d+\.\s+(.+)$/);
        if (ol) {
          if (listType !== 'ol') { closeList(); out.push('<ol>'); listType = 'ol'; }
          out.push(`<li>${renderInlineMd(ol[1])}</li>`);
          continue;
        }
        closeList();
        out.push(`<p>${renderInlineMd(trimmed)}</p>`);
      }
      closeList();
      return out.join('');
    }).join('');
  };

  const normalizeSteps = (steps, finalSummary = '') => {
    const noiseRe = /^(started|completed)\s+(usermessage|agent\s*message|turn)$/i;
    const summaryNorm = String(finalSummary || '').trim();
    const cleaned = [];
    for (const raw of (Array.isArray(steps) ? steps : [])) {
      const kind = String(raw?.kind || '');
      const label = String(raw?.label || '').trim();
      const detail = String(raw?.detail || '').replace(/^(completed|inProgress|started)\n/i, '').trim();
      if (kind === 'userMessage') continue;
      if (kind === 'agentMessage') {
        if (!detail || noiseRe.test(label)) continue;
        if (summaryNorm && (detail === summaryNorm || summaryNorm.includes(detail))) continue;
      }
      if (noiseRe.test(label) && !detail) continue;
      if (!label && !detail) continue;
      const isReasoning = kind === 'reasoning' || kind === 'agentMessage' || /^((started|completed)\s+)?reasoning$/i.test(label);
      const prev = cleaned[cleaned.length - 1];
      // Merge paired start + end events of the same action
      if (prev && prev.isReasoning === isReasoning && prev.kind === kind && (
        isReasoning || prev.label === label || (prev.event === 'start' && raw?.event === 'end')
      )) {
        prev.state = raw?.state || prev.state;
        prev.event = raw?.event || prev.event;
        if (detail && detail.length >= (prev.detail || '').length) prev.detail = detail;
        if (label && !/^(started|completed)\s+/i.test(label)) prev.label = label;
        continue;
      }
      cleaned.push({
        kind,
        isReasoning,
        label,
        detail,
        state: raw?.state || 'done',
        event: raw?.event || 'end',
      });
    }
    return cleaned;
  };

  const toolKindBadge = (kind) => {
    const map = {
      commandExecution: '命令',
      shell: '命令',
      read: '读取',
      search: '检索',
      test: '测试',
      git: 'Git',
      fileChange: '修改',
      mcpToolCall: 'MCP',
      dynamicToolCall: '工具',
      webSearch: '搜索',
      plan: '计划',
    };
    return map[kind] || '工具';
  };

  const renderThreadDrawerContent = (data) => {
    if (!threadDrawer || !activeThreadId) return;
    lastThreadData = data;
    const turns = Array.isArray(data?.turns) ? data.turns : [];
    const sig = JSON.stringify({
      s: sendingFollowup,
      t: turns.map((t) => [t.call_id, t.status, t.duration_ms, (t.steps || []).length, (t.summary || '').length, (t.error || '').length]),
    });
    if (sig === lastThreadSig && threadDrawer.innerHTML) return;
    lastThreadSig = sig;

    const latest = turns[turns.length - 1] || {};
    const first = turns[0] || {};
    const model = latest.model || 'codex';
    const rawThreadId = latest.thread_id || first.thread_id || '';
    const titleText = (first.summary || first.prompt || 'Codex 子对话').slice(0, 48);
    const totalTok = turns.reduce((acc, t) => acc + (Number(t.token_usage?.total_tokens) || 0), 0);
    const isRunning = sendingFollowup || turns.some((t) => t.status === 'running');
    const canReply = Boolean(rawThreadId) && !isRunning;

    const turnsHtml = turns.length === 0
      ? `<div class="ch-td-running">正在加载子对话内容…</div>`
      : turns.map((t) => {
          const promptHtml = t.prompt
            ? `<div class="ch-td-user-wrap"><div class="ch-td-user-bubble">${esc(t.prompt)}</div></div>`
            : '';
          const steps = normalizeSteps(t.steps, t.summary);
          const reasoningSteps = steps.filter((s) => s.isReasoning);
          const toolSteps = steps.filter((s) => !s.isReasoning);
          const tok = Number(t.token_usage?.total_tokens) || 0;
          const statusMeta = [
            t.status === 'running' ? `正在处理 ${fmtDuration(t.duration_ms)}` : `已工作 ${fmtDuration(t.duration_ms)}`,
            esc(t.model || 'codex'),
            ...(tok > 0 ? [`${fmtTokens(tok)} tok`] : []),
          ].join(' · ');

          const workedHtml = `<div class="ch-td-worked-static">${statusMeta}</div>`;

          const thinkText = reasoningSteps.map((s) => s.detail || '').filter(Boolean).join('\n\n');
          const thinkHtml = reasoningSteps.length > 0
            ? `<details class="ch-td-think"${t.status === 'running' || thinkText ? ' open' : ''}>
                <summary>思考过程${t.status === 'running' ? '（进行中…）' : ''} <span>›</span></summary>
                <div class="ch-td-think-body">${esc(thinkText || '正在推理中…')}</div>
              </details>`
            : '';

          const toolsHtml = toolSteps.length > 0
            ? `<div class="ch-td-tools">${toolSteps.map((s) => {
                const mark = s.state === 'running' ? '◌' : (s.state === 'error' ? '✕' : '✓');
                const badge = toolKindBadge(s.kind);
                const lbl = esc(s.label || s.detail.split('\n')[0] || badge);
                const body = s.detail && s.detail !== s.label
                  ? `<pre class="ch-td-tool-pre">${esc(s.detail)}</pre>`
                  : '';
                return `<details class="ch-td-tool"${s.state === 'running' ? ' open' : ''}>
                  <summary><span>${mark}</span><span class="ch-td-tool-tag">${esc(badge)}</span><span class="ch-td-tool-lbl" title="${lbl}">${lbl}</span></summary>
                  ${body}
                </details>`;
              }).join('')}</div>`
            : '';

          let bodyHtml = '';
          if (t.status === 'running') {
            bodyHtml = `<div class="ch-td-running">${esc(t.current_step || '正在处理…')}</div>`;
          } else if (t.error) {
            bodyHtml = `<div class="ch-td-error">${esc(t.error)}</div>`;
          } else if (t.summary) {
            bodyHtml = `<div class="ch-td-answer">${renderMarkdown(t.summary)}</div>`;
          }
          const files = Array.isArray(t.changed_files) ? t.changed_files : [];
          const filesHtml = files.length > 0
            ? `<div class="ch-td-files">${files.map((f) => `<span class="ch-td-file">${esc(typeof f === 'string' ? f : (f.path || ''))}</span>`).join('')}</div>`
            : '';
          return `<div class="ch-td-turn">${promptHtml}${workedHtml}${thinkHtml}${toolsHtml}${bodyHtml}${filesHtml}</div>`;
        }).join('');

    const draftVal = threadDrawer.querySelector('.ch-td-textarea')?.value || '';
    threadDrawer.innerHTML = `
      <div class="ch-td-resizer" title="拖拽调整宽度"></div>
      <div class="ch-td-tabbar">
        <span class="ch-td-tab">
          <span class="ch-ov-dot" data-state="${isRunning ? 'running' : (latest.error ? 'failed' : 'ok')}"></span>
          <span class="ch-td-tab-txt" title="${esc(titleText)}">${esc(titleText)}</span>
          <button type="button" class="ch-td-tab-x" data-action="close-drawer" title="关闭 (Esc)">×</button>
        </span>
      </div>
      <div class="ch-td-subhead">
        <span class="ch-td-h1" title="${esc(titleText)}">${esc(titleText)}</span>
        <button type="button" class="ch-td-fullbtn" data-action="open-hub-from-drawer">完整视图</button>
      </div>
      <div class="ch-td-body">
        ${turnsHtml}
        ${sendingFollowup ? '<div class="ch-td-running">正在处理…</div>' : ''}
      </div>
      <div class="ch-td-composer">
        <div class="ch-td-input-box">
          <textarea class="ch-td-textarea" rows="1" placeholder="${canReply ? '向 Codex 子对话继续追问… (Enter 发送)' : (isRunning ? 'Codex 正在处理中…' : '当前记录无可用线程 ID')}" ${canReply ? '' : 'disabled'}></textarea>
          <div class="ch-td-composer-foot">
            <span>${esc(model)}${totalTok > 0 ? ` · ${fmtTokens(totalTok)} tok` : ''}</span>
            <button type="button" class="ch-td-send" data-action="send-followup" ${canReply ? '' : 'disabled'}>发送</button>
          </div>
        </div>
      </div>
    `;
    attachDrawerResizer(threadDrawer);
    const textarea = threadDrawer.querySelector('.ch-td-textarea');
    if (textarea && draftVal) textarea.value = draftVal;

    const doSend = async () => {
      if (!canReply || !textarea) return;
      const text = textarea.value.trim();
      if (!text) return;
      textarea.value = '';
      sendingFollowup = true;
      lastThreadSig = '';
      renderThreadDrawerContent(lastThreadData);
      try {
        await callBridgeRpc('codex_ask', {
          prompt: text,
          thread_id: rawThreadId,
          model,
          reasoning_effort: latest.reasoning_effort && latest.reasoning_effort !== 'unknown' ? latest.reasoning_effort : 'low',
        });
      } catch {} finally {
        sendingFollowup = false;
        lastThreadSig = '';
        await fetchActiveThread();
        void pollOverview();
      }
    };

    threadDrawer.querySelector('[data-action="close-drawer"]')?.addEventListener('click', closeThreadDrawer);
    threadDrawer.querySelector('[data-action="open-hub-from-drawer"]')?.addEventListener('click', () => {
      closeThreadDrawer();
      openHub();
    });
    threadDrawer.querySelector('[data-action="send-followup"]')?.addEventListener('click', () => { void doSend(); });
    textarea?.addEventListener('keydown', (ev) => {
      if (ev.key === 'Enter' && !ev.shiftKey && !ev.isComposing) {
        ev.preventDefault();
        void doSend();
      }
    });
    const bodyEl = threadDrawer.querySelector('.ch-td-body');
    if (bodyEl) bodyEl.scrollTop = bodyEl.scrollHeight;
  };

  const fetchActiveThread = async () => {
    if (!activeThreadId || disposed) return;
    try {
      const resp = await fetch(`${bridgeUrl}/api/thread?token=${encodeURIComponent(bridgeToken)}&id=${encodeURIComponent(activeThreadId)}`);
      if (resp.ok) {
        const data = await resp.json();
        renderThreadDrawerContent(data);
      }
    } catch {}
  };

  const ensureDrawerMounted = () => {
    if (!activeThreadId || !threadDrawer) return;
    const split = document.querySelector('[data-testid="aux-pane-split"]');
    if (split) {
      if (splitHostEl && splitHostEl !== split) {
        splitHostEl.removeAttribute('data-codex-hub-split');
      }
      splitHostEl = split;
      split.setAttribute('data-codex-hub-split', '1');
      threadDrawer.dataset.dockMode = 'split';
      if (threadDrawer.parentElement !== split) {
        split.appendChild(threadDrawer);
      }
    } else {
      threadDrawer.dataset.dockMode = 'fallback';
      if (threadDrawer.parentElement !== document.body) {
        document.body.appendChild(threadDrawer);
      }
    }
    threadDrawer.style.setProperty('--ch-drawer-w', `${drawerWidth}px`);
  };

  const openThreadDrawer = (tid) => {
    if (!tid) return;
    if (activeThreadId === tid && threadDrawer && threadDrawer.isConnected) {
      closeThreadDrawer();
      return;
    }
    activeThreadId = tid;
    lastThreadSig = '';
    sendingFollowup = false;
    if (!threadDrawer) {
      threadDrawer = document.createElement('div');
      threadDrawer.dataset.codexHubRoot = 'thread-drawer';
    }
    ensureDrawerMounted();
    renderThreadDrawerContent({ turns: [] });
    lastOverviewSig = '';
    renderOverviewCard();
    void fetchActiveThread();
  };

  const currentConversationId = () => {
    const path = String(location.pathname || '');
    const m = path.match(/[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}/);
    return m ? m[0] : '';
  };

  const renderOverviewCard = () => {
    const host = resolveOverviewContainer();
    if (!host) return;
    if (!overviewCard) {
      overviewCard = document.createElement('div');
      overviewCard.dataset.codexHubRoot = 'overview-card';
    }
    if (overviewCard.parentElement !== host) {
      host.appendChild(overviewCard);
    }

    const convId = currentConversationId();
    const d = lastOverview && lastOverview.conversation_id === convId ? lastOverview : null;
    const threads = Array.isArray(d?.threads) ? d.threads : [];
    const primaryQuota = (lastOverview || d)?.quota?.primary;
    const weeklyQuota = (lastOverview || d)?.quota?.secondary;
    const isRunning = threads.some((t) => t.status === 'running');
    if (navButton) navButton.dataset.busy = isRunning ? 'true' : 'false';

    const rem = typeof primaryQuota?.remaining_percent === 'number'
      ? Math.max(0, Math.min(100, Math.round(primaryQuota.remaining_percent)))
      : null;
    const weeklyRem = typeof weeklyQuota?.remaining_percent === 'number'
      ? Math.max(0, Math.min(100, Math.round(weeklyQuota.remaining_percent)))
      : null;

    const nextSig = JSON.stringify({
      c: convId,
      a: activeThreadId,
      q: [rem, weeklyRem],
      t: threads.map((x) => [x.id, x.status, x.turns, x.duration_ms, x.title, x.current_step]),
    });
    if (overviewCard.innerHTML && nextSig === lastOverviewSig) return;
    lastOverviewSig = nextSig;

    const quotaTip = rem !== null
      ? `Codex 5h 剩余 ${rem}%${weeklyRem !== null ? ` · 周剩余 ${weeklyRem}%` : ''}（点击打开 Model Hub）`
      : '打开 Model Hub';
    const quotaText = rem !== null ? `${rem}%` : 'Hub';

    const listHtml = threads.length > 0
      ? `<div class="ch-ov-list">${threads.map((t) => {
          const isActive = activeThreadId === t.id;
          const st = t.status === 'running' ? 'running' : (t.status === 'failed' || t.status === 'error' ? 'failed' : 'ok');
          const title = esc(t.title || t.model || 'Codex');
          const metaParts = [];
          if (t.turns > 1) metaParts.push(`${t.turns}轮`);
          metaParts.push(fmtDuration(t.duration_ms));
          const meta = esc(metaParts.join(' · '));
          return `
            <div class="ch-ov-item">
              <button type="button" class="ch-ov-row" data-thread-id="${esc(t.id)}" aria-expanded="${isActive ? 'true' : 'false'}" title="点击在右侧打开完整对话详情 · ${esc(t.model || '')}">
                <span class="ch-ov-dot" data-state="${st}"></span>
                <span class="ch-ov-name">${title}</span>
                <span class="ch-ov-meta">${meta}</span>
              </button>
            </div>
          `;
        }).join('')}</div>`
      : '';

    overviewCard.innerHTML = `
      <div class="ch-ov-head">
        <span class="ch-ov-title">Codex 子对话${threads.length > 0 ? `<span class="ch-ov-count">${threads.length}</span>` : ''}</span>
        <button type="button" class="ch-ov-quota-num" data-action="open-hub" title="${esc(quotaTip)}">${esc(quotaText)}</button>
      </div>
      ${listHtml}
    `;

    const hubBtn = overviewCard.querySelector('[data-action="open-hub"]');
    if (hubBtn) hubBtn.addEventListener('click', openHub);
    for (const row of overviewCard.querySelectorAll('[data-thread-id]')) {
      row.addEventListener('click', () => {
        const tid = row.getAttribute('data-thread-id') || '';
        openThreadDrawer(tid);
      });
    }
  };

  const pollOverview = async () => {
    if (disposed || overviewFetchInFlight || document.hidden) return;
    overviewFetchInFlight = true;
    try {
      const convId = currentConversationId();
      if (convId !== lastConvId) {
        lastConvId = convId;
        if (activeThreadId) closeThreadDrawer();
      }
      const url = `${bridgeUrl}/api/overview?token=${encodeURIComponent(bridgeToken)}&conversation_id=${encodeURIComponent(convId)}`;
      const resp = await fetch(url);
      if (resp.ok) {
        lastOverview = await resp.json();
        renderOverviewCard();
      }
      if (activeThreadId) {
        await fetchActiveThread();
      }
    } catch {} finally {
      overviewFetchInFlight = false;
    }
  };

  const mountAll = () => {
    if (disposed) return;
    injectStyle();
    ensureNavButton();
    renderOverviewCard();
    if (activeThreadId) ensureDrawerMounted();
    if (hubOpen) positionOverlay();
  };

  mountAll();
  void pollOverview();

  observer = new MutationObserver((mutations) => {
    const allSelf = mutations.length > 0 && mutations.every((m) => {
      const t = m.target;
      return t && t.nodeType === 1 && Boolean(t.closest?.('[data-codex-hub-root]'));
    });
    if (allSelf) return;
    if (syncTimer) return;
    syncTimer = setTimeout(() => {
      syncTimer = null;
      mountAll();
    }, 200);
  });
  observer.observe(document.body, { childList: true, subtree: true });
  pollTimer = setInterval(pollOverview, 2500);

  globalThis.__codexHubUi = {
    version: VERSION,
    openHub,
    closeHub,
    updateConfig(next) {
      if (next?.url && next?.token) {
        const changed = next.url !== bridgeUrl || next.token !== bridgeToken;
        bridgeUrl = next.url;
        bridgeToken = next.token;
        if (changed) {
          void pollOverview();
          if (hubOpen && hubIframe) {
            hubIframe.src = `${bridgeUrl}/dashboard.html?token=${encodeURIComponent(bridgeToken)}&v=${Date.now()}`;
          }
        }
      }
    },
    dispose() {
      disposed = true;
      closeHub();
      closeThreadDrawer();
      if (observer) { try { observer.disconnect(); } catch {} observer = null; }
      if (syncTimer) { clearTimeout(syncTimer); syncTimer = null; }
      if (pollTimer) { clearInterval(pollTimer); pollTimer = null; }
      window.removeEventListener('message', onWindowMessage);
      document.removeEventListener('click', onGlobalClick, true);
      window.removeEventListener('keydown', onKeyDown, true);
      window.removeEventListener('resize', onResize);
      if (navButton) { navButton.remove(); navButton = null; }
      if (overviewCard) { overviewCard.remove(); overviewCard = null; }
      document.getElementById(STYLE_ID)?.remove();
      delete globalThis.__codexHubUi;
    },
  };
})();
