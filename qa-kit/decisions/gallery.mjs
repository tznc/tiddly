#!/usr/bin/env node
// node gallery.mjs <folder>   Reads <folder>/options.json and its pictures, writes <folder>/gallery/ for publish_files.
// options.json: {"title","problem","before":[{"file","caption"}],
//   "options":[{"key":"A","name","what","tradeoff","built":true,"recommended":true,"shots":[{"file","caption","mockup":false}]}, ...]}
import { copyFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";
const dir = process.argv[2]; const d = JSON.parse(readFileSync(join(dir, "options.json"), "utf8"));
const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
const die = (m) => { console.error(`options.json: ${m}`); process.exit(1); };
if (!d.title || !d.problem) die("title and problem are required");
if (!d.before?.length) die("at least one before picture");
if (!(d.options?.length >= 2)) die("at least two options");
const built = d.options.filter((o) => o.built);
if (built.length !== 1 || !built[0].shots?.length) die("exactly one built option, with at least one after picture");
for (const o of d.options) if (!o.key || !o.name || !o.what || !o.tradeoff) die(`option ${o.key}: key, name, what and tradeoff are required`);
const out = join(dir, "gallery"); rmSync(out, { recursive: true, force: true }); mkdirSync(out, { recursive: true });
const pics = [];
const fig = (s) => {
  if (!s.file || basename(s.file) !== s.file || !s.file.endsWith(".png") || !existsSync(join(dir, s.file))) die(`no picture ${s.file}`);
  if (!s.caption) die(`no caption for ${s.file}`);
  if (!pics.includes(s.file)) { pics.push(s.file); copyFileSync(join(dir, s.file), join(out, s.file)); }
  return `<figure><img src="${esc(s.file)}" alt="${esc(s.caption)}" loading="lazy"><figcaption>${s.mockup ? "<b>Mock-up.</b> " : ""}${esc(s.caption)}</figcaption></figure>`;
};
const section = (o) => `<section class="${o.built ? "built" : ""}"><h2>Option ${esc(o.key)}: ${esc(o.name)}</h2>
<p class="tag">${[o.recommended && "Recommended", o.built ? "Built in this pull request" : "Not built"].filter(Boolean).join(" · ")}</p>
<p>${esc(o.what)}</p><p class="mut">Trade-off: ${esc(o.tradeoff)}</p><div class="shots">${(o.shots ?? []).map(fig).join("")}</div></section>`;
const html = `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${esc(d.title)}</title><style>
:root{color-scheme:light dark;--bg:light-dark(#f8f3eb,#15161f);--card:light-dark(#fdfaf5,#1d1e2b);--ink:light-dark(#1d1c2e,#f3ede4);--mut:light-dark(#65627a,#a9a5b8);--line:light-dark(#1d1c2e1f,#f3ede41a);--pri:light-dark(#514271,#b9a8e6)}
:root[data-theme=light]{color-scheme:light}:root[data-theme=dark]{color-scheme:dark}
*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--ink);font:16px/1.55 ui-sans-serif,system-ui,sans-serif}
main{max-width:1100px;margin:0 auto;padding:32px 20px 56px}h1{font-size:28px;line-height:1.15;margin:0 0 8px;text-wrap:balance}h2{font-size:19px;margin:0}
p{max-width:70ch;margin:8px 0}section{background:var(--card);border:1px solid var(--line);border-radius:12px;padding:20px;margin-top:20px}.built{border-color:var(--pri)}
.tag{color:var(--pri);font-weight:600;font-size:14px;margin:2px 0}.mut,figcaption{color:var(--mut)}figcaption{font-size:14px;margin-top:6px}
.shots{display:grid;gap:20px;margin-top:12px}figure{margin:0;min-width:0}img{max-width:100%;height:auto;border:1px solid var(--line);border-radius:8px;display:block}
</style></head><body><main><h1>${esc(d.title)}</h1><p>${esc(d.problem)}</p>
<section><h2>Before</h2><div class="shots">${d.before.map(fig).join("")}</div></section>${d.options.map(section).join("")}</main></body></html>`;
writeFileSync(join(out, "index.html"), html);
console.log(`${pics.length} pictures, ${d.options.length} options\n${out}/index.html\n${pics.map((p) => `${out}/${p}`).join("\n")}`);
