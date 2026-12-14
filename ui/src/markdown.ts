import { escapeHtml } from "./shared.js";

function normalizeLocalPath(rawHref: string): string {
  return rawHref
    .trim()
    .replace(/^file:\/\/\/(?=[A-Za-z]:\/)/i, "")
    .replace(/^file:\/\//i, "")
    .replace(/#.*$/, "");
}

function renderLinkOrPlain(label: string, href: string): string {
  const cleanHref = href.trim();
  if (/^https?:\/\//i.test(cleanHref)) {
    return `<a class="md-ext-link" href="${escapeHtml(cleanHref)}" target="_blank" rel="noopener noreferrer" title="${escapeHtml(cleanHref)}">${escapeHtml(label)}</a>`;
  }
  if (!cleanHref || cleanHref.startsWith("#") || /^[a-z]+:/i.test(cleanHref) && !/^file:/i.test(cleanHref) && !/^[A-Za-z]:[\\/]/.test(cleanHref)) {
    return escapeHtml(label);
  }
  const filePath = normalizeLocalPath(cleanHref);
  if (!filePath) return escapeHtml(label);
  return `<button type="button" class="md-file-pill" data-file="${escapeHtml(filePath)}" data-step-tip="${escapeHtml(cleanHref)}">${escapeHtml(label)}</button>`;
}

function renderInline(raw: string): string {
  const tokenRe = /`([^`]+)`|\[([^\]]+)\]\(([^)\s]+)\)|\*\*([^*]+)\*\*/g;
  let out = "";
  let lastIdx = 0;
  let match: RegExpExecArray | null;
  while ((match = tokenRe.exec(raw)) !== null) {
    if (match.index > lastIdx) {
      out += escapeHtml(raw.slice(lastIdx, match.index));
    }
    if (match[1] !== undefined) {
      out += `<code class="md-code">${escapeHtml(match[1])}</code>`;
    } else if (match[2] !== undefined && match[3] !== undefined) {
      out += renderLinkOrPlain(match[2], match[3]);
    } else if (match[4] !== undefined) {
      out += `<strong>${escapeHtml(match[4])}</strong>`;
    }
    lastIdx = tokenRe.lastIndex;
  }
  if (lastIdx < raw.length) {
    out += escapeHtml(raw.slice(lastIdx));
  }
  return out;
}

function parseTableCells(line: string): string[] {
  return line
    .replace(/^\|/, "")
    .replace(/\|$/, "")
    .split("|")
    .map((cell) => cell.trim());
}

function isTableRow(line: string): boolean {
  return line.startsWith("|") && line.endsWith("|") && line.length > 2;
}

function isTableSeparator(line: string): boolean {
  if (!isTableRow(line)) return false;
  return parseTableCells(line).every((cell) => /^:?-{2,}:?$/.test(cell));
}

export function renderLightMarkdown(source: string): string {
  const text = (source || "").replace(/\r\n/g, "\n").trim();
  if (!text) return "";

  const blocks = text.split(/```/);
  const parts: string[] = [];

  blocks.forEach((segment, idx) => {
    if (idx % 2 === 1) {
      const nl = segment.indexOf("\n");
      const code = nl >= 0 ? segment.slice(nl + 1) : segment;
      parts.push(`<pre class="detail-pre">${escapeHtml(code.trimEnd())}</pre>`);
      return;
    }

    const lines = segment.split("\n");
    let listBuffer: string[] = [];
    let paraBuffer: string[] = [];

    const flushPara = () => {
      if (!paraBuffer.length) return;
      parts.push(`<p>${paraBuffer.map(renderInline).join("<br/>")}</p>`);
      paraBuffer = [];
    };
    const flushList = () => {
      if (!listBuffer.length) return;
      parts.push(`<ul>${listBuffer.map((item) => `<li>${renderInline(item)}</li>`).join("")}</ul>`);
      listBuffer = [];
    };

    for (let i = 0; i < lines.length; i++) {
      const line = lines[i].trim();
      if (!line) {
        flushPara();
        flushList();
        continue;
      }
      if (isTableRow(line) && i + 1 < lines.length && isTableSeparator(lines[i + 1].trim())) {
        flushPara();
        flushList();
        const headers = parseTableCells(line);
        i += 2;
        const rows: string[][] = [];
        while (i < lines.length && isTableRow(lines[i].trim())) {
          rows.push(parseTableCells(lines[i].trim()));
          i++;
        }
        i--;
        const headHtml = `<thead><tr>${headers.map((cell) => `<th>${renderInline(cell)}</th>`).join("")}</tr></thead>`;
        const bodyHtml = rows.length
          ? `<tbody>${rows.map((row) => `<tr>${row.map((cell) => `<td>${renderInline(cell)}</td>`).join("")}</tr>`).join("")}</tbody>`
          : "";
        parts.push(`<div class="md-table-wrap"><table class="md-table">${headHtml}${bodyHtml}</table></div>`);
        continue;
      }
      const heading = line.match(/^#{1,3}\s+(.+)$/);
      if (heading) {
        flushPara();
        flushList();
        parts.push(`<div class="md-h">${renderInline(heading[1])}</div>`);
        continue;
      }
      const bullet = line.match(/^(?:[-*+]|\d+\.)\s+(.+)$/);
      if (bullet) {
        flushPara();
        listBuffer.push(bullet[1]);
        continue;
      }
      flushList();
      paraBuffer.push(line);
    }
    flushPara();
    flushList();
  });

  return `<div class="md-body">${parts.join("")}</div>`;
}
