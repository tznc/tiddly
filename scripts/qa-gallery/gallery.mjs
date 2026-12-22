// Turns a folder of QA screenshots and their manifests into one page to publish as an Artifact.
// Reads both manifest shapes: the app-qa harness's `{ name, expectations }`
// (scripts/screenshot/capture.ts) and treq's `{ file, title, what_to_check, issue }`
// (scripts/screenshot/web/capture.ts uses the latter).
import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const escape = (s) =>
  String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);

export const normalizeManifest = (m) => ({
  file: m.file ?? `${m.name}.png`,
  title: m.title ?? m.name ?? m.file,
  checks: m.what_to_check ?? m.expectations ?? [],
  issue: m.issue,
});

const card = (s) => `<figure>
<img src="${escape(s.file)}" alt="${escape(s.title)}" loading="lazy">
<figcaption><h2>${escape(s.title)}</h2>${s.issue ? `<p class="issue" role="note">${escape(s.issue)}</p>` : ""}
<ul>${s.checks.map((c) => `<li>${escape(c)}</li>`).join("")}</ul></figcaption>
</figure>`;

export const renderGallery = ({ title, shots }) => `<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escape(title)}</title>
<meta name="claude:search" content="A gallery of QA screenshots. Each picture shows one state of the app or site with the things a reviewer checks on it listed beside it, and any known issue flagged.">
<style>
:root{color-scheme:light dark;--bg:light-dark(#f8f3eb,#15161f);--card:light-dark(#fdfaf5,#1d1e2b);--ink:light-dark(#1d1c2e,#f3ede4);--muted:light-dark(#65627a,#a9a5b8);--line:light-dark(#1d1c2e1f,#f3ede41a);--flag:light-dark(#b3412e,#ef8a76)}
:root[data-theme=light]{color-scheme:light}:root[data-theme=dark]{color-scheme:dark}
*{box-sizing:border-box;min-width:0}
body{margin:0;background:var(--bg);color:var(--ink);font:16px/1.55 ui-sans-serif,system-ui,sans-serif}
header,main{max-width:1240px;margin:0 auto;padding:32px 24px 0}
h1{font-size:32px;line-height:1.1;margin:0}header p{color:var(--muted);margin:8px 0 0}
main{display:grid;gap:24px;padding-bottom:48px}
figure{margin:0;display:grid;grid-template-columns:minmax(0,2fr) minmax(0,1fr);gap:24px;background:var(--card);border:1px solid var(--line);border-radius:12px;padding:16px}
img{width:100%;height:auto;border:1px solid var(--line);border-radius:8px;display:block}
h2{font-size:18px;margin:0 0 8px;overflow-wrap:anywhere}ul{margin:0;padding-left:20px}li{margin:4px 0}
.issue{color:var(--flag);font-weight:500;margin:0 0 8px}
@media(max-width:800px){figure{grid-template-columns:1fr}}
</style></head><body>
<header><h1>${escape(title)}</h1><p>${shots.length} screenshot${shots.length === 1 ? "" : "s"}, each with what to check on it.</p></header>
<main>${shots.map(card).join("\n")}</main>
</body></html>
`;

/** Writes `index.html` and a copy of each PNG into `outDir`; returns the files to publish. */
export const buildGallery = ({ shotsDir, outDir, title }) => {
  const shots = readdirSync(shotsDir)
    .filter((f) => f.endsWith(".json"))
    .sort()
    .map((f) => normalizeManifest(JSON.parse(readFileSync(join(shotsDir, f), "utf8"))))
    .filter((s) => existsSync(join(shotsDir, s.file)));
  mkdirSync(outDir, { recursive: true });
  for (const s of shots) copyFileSync(join(shotsDir, s.file), join(outDir, s.file));
  writeFileSync(join(outDir, "index.html"), renderGallery({ title, shots }));
  return ["index.html", ...shots.map((s) => s.file)];
};
