import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const script = fileURLToPath(new URL("../build.mjs", import.meta.url));
const build = (...args) => execFileSync(process.execPath, [script, ...args], { stdio: "pipe" });

test("a single debug target writes only its standalone bundle", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "codex-ui-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  build("--outdir", dir, "--target", "sidebar", "--no-minify");
  assert.deepEqual(readdirSync(dir), ["sidebar.html"]);
  const html = readFileSync(join(dir, "sidebar.html"), "utf8");
  assert.match(html, /<title>Codex Status<\/title>/);
  assert.match(html, /function render[A-Za-z]+\(/);
  assert.match(html, /\.ui-switch/);
  for (const id of [
    "sb-session-trigger",
    "sb-session-menu",
    "sb-live-jump",
    "sb-step-tip",
    "sb-hero-model",
    "sb-hero-effort",
    "sb-quota",
    "sb-result-toggle",
    "sb-copy-result",
  ]) {
    assert.ok(html.includes(`#${id}`) || html.includes(`id="${id}"`), id);
  }
  assert.match(html, /\.signal-quota-fill/);
  assert.match(html, /\.md-file-pill/);
  assert.match(html, /\.result-expand/);
  assert.match(html, /localizeStepLabel/);
  assert.match(html, /开始执行命令|\\u5f00\\u59cb\\u6267\\u884c\\u547d\\u4ee4/i);
  assert.doesNotMatch(html, /id="sb-session-select"|id="sb-session-bar"|id="sb-model"|id="sb-quick"/);
  assert.match(html, /\.event-label\s*\{[^}]*white-space:\s*nowrap[^}]*text-overflow:\s*ellipsis/);
  assert.match(html, /\.session-view\s+\[hidden\]/);
  assert.doesNotMatch(html, /!selectedSessionId\s*&&\s*sessions\.length\s*===\s*1/);
});

test("invalid build targets fail before writing bundles", () => {
  assert.throws(() => build("--target", "missing"), /--target all\|dashboard/);
});
