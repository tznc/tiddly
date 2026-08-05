#!/usr/bin/env node
// Compiles the real app stylesheet (src/App.css) through the project's actual
// postcss.config.cjs pipeline (Tailwind v4 + autoprefixer), so screenshot captures
// render with the same CSS the real app ships — not a re-implementation of it.
import { createRequire } from "node:module";
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import postcss from "postcss";

const require = createRequire(import.meta.url);
const repoRoot = join(dirname(fileURLToPath(import.meta.url)), "..", "..");

const postcssConfig = require(join(repoRoot, "postcss.config.cjs"));
const plugins = Object.entries(postcssConfig.plugins).map(([name, options]) => {
  const plugin = require(name);
  return plugin(options);
});

const inputPath = join(repoRoot, "src", "App.css");
const outputDir = join(repoRoot, "scripts", "screenshot", ".generated");
const outputPath = join(outputDir, "app.css");

async function main() {
  const css = readFileSync(inputPath, "utf8");
  const result = await postcss(plugins).process(css, {
    from: inputPath,
    to: outputPath,
  });
  mkdirSync(outputDir, { recursive: true });
  writeFileSync(outputPath, result.css, "utf8");
  console.log(`[screenshot] compiled ${result.css.length} bytes of CSS -> ${outputPath}`);
}

main().catch((err) => {
  console.error("[screenshot] CSS build failed:", err);
  process.exit(1);
});
