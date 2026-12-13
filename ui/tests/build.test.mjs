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
  assert.match(html, /\.session-view\s+\[hidden\]/);
  assert.doesNotMatch(html, /!selectedSessionId\s*&&\s*sessions\.length\s*===\s*1/);
});

test("invalid build targets fail before writing bundles", () => {
  assert.throws(() => build("--target", "missing"), /--target all\|dashboard/);
});
