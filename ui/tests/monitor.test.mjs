import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

const bundle = await build({
  entryPoints: [fileURLToPath(new URL("../src/monitor.ts", import.meta.url))],
  bundle: true,
  write: false,
  format: "esm",
});
const { modelMix, trendPlot } = await import(
  "data:text/javascript;base64," + Buffer.from(bundle.outputFiles[0].contents).toString("base64")
);
const models = counts => counts.map((calls, i) => ({ model: "Model " + i, calls, total_tokens: calls * 20 }));

test("displayed percentages add to 100 while the ring keeps precise shares", () => {
  const html = modelMix(models([61, 34, 22, 11]), true);
  const values = [...html.matchAll(/<span>(\d+)%<\/span>/g)].map(m => Number(m[1]));
  assert.deepEqual(values, [48, 26, 17, 9]);
  assert.match(html, /stroke-dashoffset="-47.65625"/);
});

test("small models are grouped without losing calls or interpreting model names as HTML", () => {
  const rows = models([300, 90, 45, 12, 1, 1, 1]);
  rows[0].model = "<sample>";
  const html = modelMix(rows, false);
  assert.ok(!html.includes("<sample>"));
  assert.match(html, /Other models<\/span><b>3<\/b>/);
  assert.match(html, /&lt;1%/);
  assert.equal((html.match(/<circle /g) || []).length, 5);
  assert.match(modelMix([], true), /暂无模型调用/);
});

test("trend handles no data, one day, and a zero token count independently", () => {
  const day = { date: "2026-12-12", label: "12-12", calls: 2, tokens: 0, failed: 1 };
  assert.match(trendPlot([], "calls", true), /暂无数据/);
  assert.match(trendPlot([day], "tokens", false), /No data/);
  const html = trendPlot([day], "calls", false);
  assert.doesNotMatch(html, /NaN|Infinity/);
  assert.match(html, /Calls 2 · Failed 1/);
  assert.match(html, /tabindex="0"/);
});
