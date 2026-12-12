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
      const details = (a.balances || [])
        .map(
          (b) =>
            `<div><strong style="font-size:22px">${esc(b.currency)} ${esc(String(b.total_balance))}</strong><p>${esc([b.topped_up_balance != null ? tr("充值 ", "Paid ") + b.topped_up_balance : "", b.granted_balance != null ? tr("赠送 ", "Grant ") + b.granted_balance : ""].filter(Boolean).join(" · "))}</p></div>`,
        )
        .join("");
      return `<article class="fg-shell section" style="min-width:0;overflow-wrap:anywhere">
 <div class="section-head"><h3>${esc(a.name)} ${a.name !== a.id ? `<small class="muted">${esc(a.id)}</small>` : ""}</h3>
 ${local ? "" : `<button class="btn" data-wallet="${esc(a.id)}" ${a.refreshing ? "disabled" : ""}>${tr("刷新", "Refresh")}</button>`}</div>
 <p class="muted">${state}${time ? " · " + esc(time) : ""}</p>
 ${a.error ? `<p role="status">${esc(a.error)}</p>` : ""}
 ${local ? `<strong>${calls} ${tr("次调用", "calls")} · ${tokens.toLocaleString()} tokens</strong><p class="muted">${tr("仅本机已记录用量，远端余额未知", "Recorded locally. Remote balance unknown.")}</p>` : details || "—"}
 <small class="muted">${esc((a.models || []).join(" · "))}</small></article>`;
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
