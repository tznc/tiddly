// Sends the pages changed between two commits to IndexNow (src/lib/indexnow.ts).
// Deploy Web runs it after it publishes main:
//   node scripts/indexnow.mts <before> <after>
// With --dry-run it prints the pages and sends nothing.
import { execFileSync } from "node:child_process";
import { readdir, readFile } from "node:fs/promises";
import { changedUrls, submission } from "../src/lib/indexnow.ts";
import type { DocRoute } from "../src/lib/markdown-pages.ts";

const [before = "", after = "HEAD"] = process.argv.slice(2).filter((arg) => !arg.startsWith("--"));
const web = new URL("../", import.meta.url);

// Docusaurus leaves each page's source and address here after a build.
const metadata = new URL(".docusaurus/docusaurus-plugin-content-docs/default/", web);
const docs = await Promise.all(
  (await readdir(metadata))
    .filter((name) => /^site-docs-.*\.json$/.test(name))
    .map(async (name) => JSON.parse(await readFile(new URL(name, metadata), "utf8")) as DocRoute),
);
const diff = ["diff", "--name-only", "--relative", "--diff-filter=d", before, after, "--", "."];
const files = execFileSync("git", diff, { cwd: web, encoding: "utf8" }).split("\n").filter(Boolean);
const urls = changedUrls(files, docs, await readFile(new URL("build/sitemap.xml", web), "utf8"));

console.log(urls.length ? urls.join("\n") : "No page changed.");
if (urls.length && !process.argv.includes("--dry-run")) {
  const response = await fetch("https://api.indexnow.org/indexnow", {
    method: "POST",
    headers: { "Content-Type": "application/json; charset=utf-8" },
    body: JSON.stringify(submission(urls)),
  });
  if (!response.ok) throw new Error(`IndexNow returned ${response.status}: ${await response.text()}`);
  console.log(`Sent ${urls.length} pages to IndexNow: HTTP ${response.status}`);
}
