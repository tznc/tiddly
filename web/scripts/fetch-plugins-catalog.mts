// Writes static/plugins/catalog.json from the sources below, each fetched at the commit
// pinned in plugins.lock.json. `--update` first pins every source to its branch head; the
// "Update Plugin Catalog" workflow runs it on demand and commits the result to main.
import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import {
  type CatalogLock,
  type CatalogSource,
  catalogEntry,
  lockProblems,
  nextLock,
  rawUrl,
} from "../src/lib/plugins-catalog.ts";

// Curated sources. `files` lists TiddlyWiki JSON exports of one plugin or theme each.
const SOURCES: CatalogSource[] = [];

const lockPath = fileURLToPath(
  new URL("../plugins.lock.json", import.meta.url),
);
const outPath = fileURLToPath(
  new URL("../static/plugins/catalog.json", import.meta.url),
);

const branchHead = (source: CatalogSource) => {
  const url = `https://github.com/${source.org}/${source.repo}.git`;
  const commit = execFileSync(
    "git",
    ["ls-remote", url, `refs/heads/${source.branch}`],
    { encoding: "utf8" },
  ).split(/\s/)[0];
  if (!commit)
    throw new Error(
      `${source.org}/${source.repo} has no branch ${source.branch}`,
    );
  return commit;
};

const fetchText = async (url: string) => {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`${url}: HTTP ${res.status}`);
  return res.text();
};

let lock: CatalogLock = JSON.parse(readFileSync(lockPath, "utf8"));
if (process.argv.includes("--update")) {
  lock = nextLock(
    SOURCES,
    Object.fromEntries(
      SOURCES.map((source) => [source.id, branchHead(source)]),
    ),
  );
  writeFileSync(lockPath, `${JSON.stringify(lock, null, 2)}\n`);
}
const problems = lockProblems(SOURCES, lock);
if (problems.length > 0) {
  throw new Error(
    `plugins.lock.json is out of date; run with --update:\n  ${problems.join("\n  ")}`,
  );
}

const plugins = [];
for (const source of SOURCES) {
  const commit = lock[source.id]?.commit ?? "";
  for (const path of source.files) {
    plugins.push(
      catalogEntry(
        source,
        commit,
        path,
        await fetchText(rawUrl(source, commit, path)),
      ),
    );
  }
}
plugins.sort((a, b) => a.id.localeCompare(b.id));
const sources = SOURCES.map(({ id, name, org, repo }) => ({
  id,
  name,
  url: `https://github.com/${org}/${repo}`,
}));
writeFileSync(
  outPath,
  `${JSON.stringify({ version: 1, sources, plugins }, null, 2)}\n`,
);
console.log(`Wrote ${plugins.length} plugins from ${sources.length} sources`);
