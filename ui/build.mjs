import { parseArgs } from "node:util";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import * as esbuild from "esbuild";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const entries = new Map([
  ["sidebar", "Codex Status"],
  ["dashboard", "Model Workbench"],
  ["card", "Codex Call Card"], // Older hosts may still request this resource.
]);
const { values } = parseArgs({
  options: {
    target: { type: "string", default: "all" },
    outdir: { type: "string", default: "dist" },
    "no-minify": { type: "boolean" },
    help: { type: "boolean", short: "h" },
  },
});
const usage = "npm run build -- [--target all|dashboard|sidebar|card] [--outdir DIR] [--no-minify]";
if (values.help) {
  console.log(usage);
  process.exit(0);
}
if ((values.target !== "all" && !entries.has(values.target)) || !values.outdir.trim()) {
  console.error(usage);
  process.exit(1);
}
const distDir = path.resolve(__dirname, values.outdir);
fs.mkdirSync(distDir, { recursive: true });

async function buildSingleHtml(entryFile, title, outFile) {
  const res = await esbuild.build({
    entryPoints: [path.join(__dirname, "src", entryFile)],
    bundle: true,
    format: "esm",
    minify: !values["no-minify"],
    write: false,
    target: ["es2022"],
  });

  const jsCode = res.outputFiles[0].text.replaceAll("\r\n", "\n").replaceAll("</script>", "<\\/script>");
  const sheets = entryFile === "card.ts" ? [] : [entryFile === "sidebar.ts" ? "session.css" : "monitor.css", "controls.css"];
  const styles = sheets
    .map(name => `<style>${fs.readFileSync(path.join(__dirname, "src", name), "utf8").replaceAll("\r\n", "\n")}</style>`)
    .join("\n");
  const html = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1.0" />
<title>${title}</title>${styles}
</head>
<body>
<div id="app"></div>
<script type="module">
${jsCode}
</script>
</body>
</html>
`;
  const target = path.join(distDir, outFile);
  fs.writeFileSync(target, html, "utf-8");
  console.log(`Built ${outFile} (${Buffer.byteLength(html, "utf-8")} bytes)`);
}

for (const [name, title] of entries) {
  if (values.target === "all" || values.target === name) {
    await buildSingleHtml(`${name}.ts`, title, `${name}.html`);
  }
}
