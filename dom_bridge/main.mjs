import { existsSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const INJECT_JS_PATH = join(HERE, 'inject.js');
const BRIDGE_FILE =
  process.env.CODEX_BRIDGE_FILE ||
  join(homedir(), '.gemini', 'antigravity', 'plugin_data', 'antigravity-codex-hub', 'bridge.json');

function devToolsPortFile() {
  if (process.env.ANTIGRAVITY_CDP_PORT_FILE) return process.env.ANTIGRAVITY_CDP_PORT_FILE;
  if (process.platform === 'darwin') {
    return join(homedir(), 'Library', 'Application Support', 'Antigravity', 'DevToolsActivePort');
  }
  if (process.platform === 'win32') {
    return join(process.env.APPDATA || join(homedir(), 'AppData', 'Roaming'), 'Antigravity', 'DevToolsActivePort');
  }
  return join(process.env.XDG_CONFIG_HOME || join(homedir(), '.config'), 'Antigravity', 'DevToolsActivePort');
}

function readCdpPort() {
  const file = devToolsPortFile();
  if (!existsSync(file)) return null;
  try {
    const first = readFileSync(file, 'utf8').split(/\r?\n/)[0]?.trim();
    const port = Number(first);
    return Number.isInteger(port) && port > 0 && port < 65536 ? port : null;
  } catch {
    return null;
  }
}

function readBridgeConfig() {
  if (!existsSync(BRIDGE_FILE)) return null;
  try {
    const parsed = JSON.parse(readFileSync(BRIDGE_FILE, 'utf8'));
    if (parsed && typeof parsed.url === 'string' && typeof parsed.token === 'string') {
      return { url: parsed.url, token: parsed.token };
    }
  } catch {}
  return null;
}

async function isBridgeAlive(cfg) {
  try {
    const ctrl = new AbortController();
    const t = setTimeout(() => ctrl.abort(), 1500);
    const resp = await fetch(`${cfg.url}/health?token=${encodeURIComponent(cfg.token)}`, { signal: ctrl.signal });
    clearTimeout(t);
    return resp.ok;
  } catch {
    return false;
  }
}

async function listHubTargets(cdpPort) {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), 2000);
  try {
    const resp = await fetch(`http://127.0.0.1:${cdpPort}/json/list`, { signal: ctrl.signal });
    clearTimeout(t);
    if (!resp.ok) return [];
    const list = await resp.json();
    return (Array.isArray(list) ? list : []).filter((item) => {
      if (!item || item.type !== 'page' || !item.webSocketDebuggerUrl) return false;
      const url = String(item.url || '');
      if (url.startsWith('devtools://') || url.startsWith('chrome-extension://')) return false;
      return /^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?\//i.test(url);
    });
  } catch {
    clearTimeout(t);
    return [];
  }
}

function cdpEval(wsUrl, expression, timeoutMs = 4000) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(wsUrl);
    const timer = setTimeout(() => {
      try { ws.close(); } catch {}
      reject(new Error('CDP evaluate timeout'));
    }, timeoutMs);

    ws.addEventListener('open', () => {
      ws.send(JSON.stringify({
        id: 1,
        method: 'Runtime.evaluate',
        params: { expression, returnByValue: true },
      }));
    });
    ws.addEventListener('message', (ev) => {
      try {
        const msg = JSON.parse(String(ev.data));
        if (msg.id === 1) {
          clearTimeout(timer);
          try { ws.close(); } catch {}
          resolve(msg.result);
        }
      } catch {}
    });
    ws.addEventListener('error', (err) => {
      clearTimeout(timer);
      try { ws.close(); } catch {}
      reject(err);
    });
  });
}

let lastSig = '';
let injectedTargets = new Map();

async function tick() {
  const cdpPort = readCdpPort();
  const cfg = readBridgeConfig();
  if (!cdpPort || !cfg) return;
  if (!(await isBridgeAlive(cfg))) return;

  const injectSource = readFileSync(INJECT_JS_PATH, 'utf8');
  const sig = `${cfg.url}|${cfg.token}|${injectSource.length}`;
  const targets = await listHubTargets(cdpPort);
  const activeIds = new Set(targets.map((t) => t.id));
  for (const id of injectedTargets.keys()) {
    if (!activeIds.has(id)) injectedTargets.delete(id);
  }

  for (const target of targets) {
    const prev = injectedTargets.get(target.id);
    if (prev === sig) {
      try {
        const alive = await cdpEval(
          target.webSocketDebuggerUrl,
          'Boolean(globalThis.__codexHubUi && document.querySelector("[data-codex-hub-root=nav]"))',
        );
        if (alive?.result?.value === true) continue;
      } catch {
        continue;
      }
    }
    const expr = `globalThis.__codexHubBridgeConfig=${JSON.stringify(cfg)};\n${injectSource}`;
    try {
      await cdpEval(target.webSocketDebuggerUrl, expr);
      injectedTargets.set(target.id, sig);
      lastSig = sig;
    } catch {}
  }
}

async function cleanup() {
  const cdpPort = readCdpPort();
  if (!cdpPort) return;
  const targets = await listHubTargets(cdpPort);
  await Promise.allSettled(
    targets.map((t) => cdpEval(t.webSocketDebuggerUrl, 'globalThis.__codexHubUi?.dispose?.()', 1500)),
  );
}

const timer = setInterval(() => {
  void tick();
}, 2500);

void tick();

const shutdown = async () => {
  clearInterval(timer);
  await cleanup();
  process.exit(0);
};
process.on('SIGTERM', () => { void shutdown(); });
process.on('SIGINT', () => { void shutdown(); });
