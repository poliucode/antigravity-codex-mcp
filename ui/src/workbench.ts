import { getLang } from "./i18n.js";
import {
  escapeHtml as esc,
  type ModelListPayload,
  type QuotaPayload,
  type TelemetrySnapshot,
  type DeepSeekBalancePayload,
} from "./shared.js";

export const tr = (zh: string, en: string) => (getLang() === "zh" ? zh : en);
export type Account = Partial<QuotaPayload & DeepSeekBalancePayload> & {
  id: string;
  name: string;
  kind: "wallet" | "local" | "subscription";
  models?: string[];
  refreshing?: boolean;
  stale?: boolean;
  error?: string;
};

export function balance(a?: Account) {
  if (!a) return "";
  const suffix = a.stale ? tr(" · 已过期", " · stale") : "";
  if (a.primary) return a.primary.remaining_percent + "% " + tr("可用", "left") + suffix;
  return (a.balances || []).map((b) => b.currency + " " + b.total_balance).join(" · ") + suffix;
}

function walletAvatarMeta(a: Account): { code: string; tone: string } {
  const idLow = (a.id || "").toLowerCase();
  const nameLow = (a.name || "").toLowerCase();
  if (idLow.includes("deepseek") || nameLow.includes("deepseek")) {
    return { code: "DS", tone: "av-ds" };
  }
  if (idLow.includes("openrouter") || nameLow.includes("openrouter")) {
    return { code: "OR", tone: "av-or" };
  }
  const clean = (a.name || a.id || "GW").replace(/[^A-Za-z0-9\u4e00-\u9fa5]/g, "");
  return { code: (clean.slice(0, 2) || "GW").toUpperCase(), tone: a.kind === "local" ? "av-local" : "av-gw" };
}

export function accountsHTML(accounts: Account[], snap: TelemetrySnapshot | null) {
  return accounts
    .map((a) => {
      const local = a.kind === "local";
      const rows = snap?.stats?.by_model?.filter((b) => b.provider === a.id) || [];
      const tokens = rows.reduce((n, m) => n + m.total_tokens, 0);
      const calls = rows.reduce((n, m) => n + m.calls, 0);
      const time = a.fetched_at ? new Date(a.fetched_at * 1000).toLocaleString() : "";
      const state = a.refreshing
        ? tr("刷新中", "Refreshing")
        : a.stale
          ? tr("数据已过期", "Stale")
          : a.error
            ? tr("查询失败", "Failed")
            : local
              ? tr("本机统计", "Local usage")
              : tr("已更新", "Updated");
      const dotTone = a.error ? "is-err" : a.stale ? "is-warn" : local ? "is-local" : "";
      const avatar = walletAvatarMeta(a);

      const details = (a.balances || [])
        .map((b) => {
          const chips = [
            b.topped_up_balance != null
              ? `<span class="wallet-sub-chip">${tr("充值", "Paid")} <b>${esc(String(b.topped_up_balance))}</b></span>`
              : "",
            b.granted_balance != null
              ? `<span class="wallet-sub-chip">${tr("赠送", "Grant")} <b>${esc(String(b.granted_balance))}</b></span>`
              : "",
          ]
            .filter(Boolean)
            .join("");
          return `<div class="wallet-bal-row">
            <span class="wallet-amount-wrap"><span class="wallet-currency">${esc(b.currency)}</span><strong class="wallet-amount tabular">${esc(String(b.total_balance))}</strong></span>
            ${chips ? `<div class="wallet-sub-chips">${chips}</div>` : ""}
          </div>`;
        })
        .join("");

      const metricsBody = local
        ? `<div class="wallet-local-grid">
            <div class="wallet-local-stat"><span class="wallet-stat-k">${tr("累计调用", "Calls")}</span><strong class="wallet-stat-v tabular">${calls}</strong></div>
            <div class="wallet-local-stat"><span class="wallet-stat-k">${tr("累计 Token", "Tokens")}</span><strong class="wallet-stat-v tabular">${tokens.toLocaleString()}</strong></div>
          </div>
          <p class="wallet-local-note">${tr("仅本机已记录用量，远端余额未知", "Recorded locally. Remote balance unknown.")}</p>`
        : details || `<span class="muted">—</span>`;

      const modelsList = (a.models || [])
        .map((m) => `<span class="wallet-model-chip">${esc(m)}</span>`)
        .join("");

      return `<article class="wallet-card" data-kind="${esc(a.kind)}" data-provider="${esc(a.id)}">
        <div class="wallet-head">
          <div class="wallet-ident">
            <span class="wallet-avatar ${avatar.tone}" aria-hidden="true">${esc(avatar.code)}</span>
            <div class="wallet-title-col">
              <h3>${esc(a.name)}${a.name !== a.id ? `<span class="wallet-id mono">${esc(a.id)}</span>` : ""}</h3>
              <div class="wallet-sub">
                <span class="wallet-dot ${dotTone}" aria-hidden="true"></span>
                <span>${esc(state)}</span>
                ${time ? `<span class="wallet-time tabular">${esc(time)}</span>` : ""}
              </div>
            </div>
          </div>
          ${local ? "" : `<button type="button" class="btn wallet-refresh" data-wallet="${esc(a.id)}" ${a.refreshing ? "disabled" : ""}>${tr("刷新", "Refresh")}</button>`}
        </div>
        ${a.error ? `<div class="wallet-err" role="status">${esc(a.error)}</div>` : ""}
        <div class="wallet-metrics">${metricsBody}</div>
        ${modelsList ? `<div class="wallet-models">${modelsList}</div>` : ""}
      </article>`;
    })
    .join("");
}

export function modelRows(
  data: ModelListPayload | null,
  accounts: Account[],
  slot: string,
  query: string,
  selected: string,
  stars: Set<string>,
) {
  const q = query.toLowerCase().trim();
  const models = (data?.models || []).filter((m) =>
    [m.id, m.display_name, m.provider_name].join(" ").toLowerCase().includes(q),
  );
  const lookup = new Map(accounts.map((a) => [a.id, a]));
  const list = models.sort((a, b) => Number(stars.has(b.id)) - Number(stars.has(a.id)));
  return (
    list
      .slice(0, 80)
      .map((m) => {
        const ro = m.can_write === false;
        const capability = m.tool_mode === "disabled"
          ? tr("纯文本", "Text only")
          : slot === "ask" || ro ? tr("只读", "Read only") : tr("可写", "Write");
        const provider = [m.provider_name, m.provider !== m.provider_name ? m.provider : ""].filter(Boolean).join(" · ");
        const amount = balance(lookup.get(m.provider || ""));
        const name = m.display_name || m.id;
        return `<div class="picker-row">
          <button class="favorite" aria-pressed="${stars.has(m.id)}" data-star="${esc(m.id)}"
            aria-label="${tr("收藏", "Favorite")} ${esc(name)}">${stars.has(m.id) ? "★" : "☆"}</button>
          <button class="model-choice" data-pick="${esc(m.id)}" aria-pressed="${m.id === selected}" ${slot === "task" && ro ? "disabled" : ""}>
            <span class="choice-name"><b>${esc(name)}</b>${name !== m.id ? `<small>${esc(m.id)}</small>` : ""}</span>
            <span class="choice-source">${esc(provider)}</span>
            <span class="choice-mode">${capability}${m.tool_mode === "write_no_cmd" ? tr(" · 禁用命令", " · No shell") : ""}</span>
            <span class="choice-quota">${esc(amount)}</span>
          </button></div>`;
      })
      .join("") +
      (models.length > 80 ? tr("仅显示前 80 项，请继续搜索", "Showing 80 results. Refine your search.") : "") ||
    tr("没有匹配的模型", "No matches")
  );
}
