import { escapeHtml as esc, formatTokens } from "./format.js";
import type { TelemetryDay } from "./shared.js";

export type ChartMetric = "calls" | "tokens";

const compact = new Intl.NumberFormat("en", { notation: "compact", maximumSignificantDigits: 3 });

// The plot stretches with its card. All labels and points stay in CSS pixels.
export function trendPlot(days: TelemetryDay[], metric: ChartMetric, zh: boolean) {
  const values = days.map((day) => Math.max(0, Number(day[metric]) || 0));
  if (!values.some(Boolean)) {
    return `<div class="plot-empty">${zh ? "此时间段暂无数据" : "No data in this period"}</div>`;
  }
  const rawStep = Math.max(...values) / 4;
  const scale = 10 ** Math.floor(Math.log10(rawStep));
  const step = Math.max(1, Math.ceil(rawStep / scale) * scale);
  const x = (i: number) => days.length === 1 ? 50 : i * 100 / (days.length - 1);
  const y = (i: number) => 100 - (values[i] / (4 * step)) * 100;
  let path = `M${x(0)} ${y(0)}`;
  for (let i = 1; i < days.length; i++) {
    const dx = (x(i) - x(i - 1)) * 0.4;
    path += ` C${x(i - 1) + dx} ${y(i - 1)},${x(i) - dx} ${y(i)},${x(i)} ${y(i)}`;
  }
  const ticks = Array.from({ length: 5 }, (_, i) => {
    const tick = i * step;
    const label = tick >= 1000 ? compact.format(tick) : tick;
    return `<span class="tick" style="bottom:${25 * i}%"><span>${label}</span></span>`;
  });
  const marks = days.map((day, i) => {
    const label = day.label || day.date.slice(-5);
    const info = `${day.date} · ${zh ? "调用" : "Calls"} ${day.calls} · ${zh ? "失败" : "Failed"} ${day.failed} · ${day.tokens.toLocaleString()} tokens`;
    const side = x(i) < 35 ? "start" : x(i) > 65 ? "end" : "middle";
    return `<span tabindex="0" class="plot-mark" data-side="${side}" role="img" aria-label="${esc(info)}"
      style="left:${x(i)}%;--point:${y(i)}%;width:min(40px,${100 / days.length}%)">
      <span class="plot-day">${esc(label.replace("-", "/"))}</span>
      <span class="point-tip" aria-hidden="true">${esc(info)}</span>
    </span>`;
  });
  return `<div class="plot ${days.length > 7 ? "dense" : ""}">
    ${ticks.join("")}
    <svg aria-hidden="true" viewBox="0 0 100 100" preserveAspectRatio="none">
      <defs><linearGradient id="trend-wash" x2="0" y2="1">
        <stop stop-color="currentColor" stop-opacity=".28"/>
        <stop offset="1" stop-color="currentColor" stop-opacity=".015"/>
      </linearGradient></defs>
      <path d="${path} L${x(days.length - 1)} 100 L${x(0)} 100 Z" fill="url(#trend-wash)"/>
      <path d="${path}" fill="none" stroke="currentColor" stroke-width="2.6" vector-effect="non-scaling-stroke"/>
    </svg>
    ${marks.join("")}
  </div>`;
}

interface Share {
  model: string;
  calls: number;
  total_tokens: number;
}

export function modelMix(models: Share[], zh: boolean) {
  const total = models.reduce((sum, m) => sum + Number(m.calls), 0);
  if (!total) return `<div class="plot-empty">${zh ? "暂无模型调用" : "No model activity"}</div>`;
  const groups = models.slice(0, 5);
  if (models.length > 5) {
    const rest = models.slice(4);
    groups[4] = {
      model: zh ? "其他模型" : "Other models",
      calls: rest.reduce((sum, m) => sum + m.calls, 0),
      total_tokens: rest.reduce((sum, m) => sum + m.total_tokens, 0),
    };
  }
  // Allocate the remaining percentage points to the largest remainders.
  // Only the labels are rounded. The SVG arcs use the actual call counts.
  const shares = groups.map(m => (m.calls * 100) / total);
  const labels = shares.map(Math.floor);
  const remaining = 100 - labels.reduce((sum, n) => sum + n, 0);
  const order = shares.map((share, i) => ({ i, fraction: share - labels[i] }))
    .sort((a, b) => b.fraction - a.fraction);
  for (const { i } of order.slice(0, remaining)) labels[i]++;

  let offset = 0;
  const arcs: string[] = [];
  const legend = groups.map((m, i) => {
    const share = shares[i];
    const gap = groups.length > 1 ? Math.min(0.7, share * 0.1) : 0;
    const color = `var(--slice-${i})`;
    arcs.push(`<circle cx="60" cy="60" r="51" pathLength="100" stroke="${color}"
      stroke-dasharray="${share - gap} ${100 - share + gap}" stroke-dashoffset="${-offset}"/>`);
    offset += share;
    const label = `${m.model} · ${m.calls} ${zh ? "次调用" : "calls"} · ${formatTokens(m.total_tokens)} tokens`;
    return `<li title="${esc(label)}" style="--slice:${color}">
      <span>${esc(m.model)}</span><b>${Number(m.calls).toLocaleString()}</b>
      <span>${share < 1 && share > 0 ? "&lt;1" : labels[i]}%</span></li>`;
  });
  return `<div class="mix">
    <div class="ring">
      <svg viewBox="0 0 120 120" fill="none" aria-hidden="true"><g transform="rotate(-90 60 60)" stroke-width="14">${arcs.join("")}</g></svg>
      <div><b title="${total.toLocaleString()}">${total > 9999 ? compact.format(total) : total.toLocaleString()}</b><span>${zh ? "调用次数" : "Calls"}</span></div>
    </div>
    <ul class="mix-list">${legend.join("")}</ul>
  </div>`;
}
