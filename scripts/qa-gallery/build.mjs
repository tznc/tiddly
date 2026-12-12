#!/usr/bin/env node
// node scripts/qa-gallery/build.mjs <shots dir> [--out <dir>] [--title "<title>"]
// Prints the out folder's files; publish them with the artifacts server's publish_files
// (index.html as index.html, each PNG under its own name).
import { resolve } from "node:path";
import { parseArgs } from "node:util";
import { buildGallery } from "./gallery.mjs";

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: { out: { type: "string" }, title: { type: "string" } },
});
const shotsDir = positionals[0];
if (!shotsDir) {
  console.error('usage: node scripts/qa-gallery/build.mjs <shots dir> [--out <dir>] [--title "<title>"]');
  process.exit(2);
}
const outDir = resolve(values.out ?? `${shotsDir}/gallery`);
const files = buildGallery({ shotsDir, outDir, title: values.title ?? "QA screenshots" });
console.log(outDir);
for (const f of files) console.log(`  ${f}`);
