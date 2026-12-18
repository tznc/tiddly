// The plugin catalog the app installs from (static/plugins/catalog.json). Each source is a
// GitHub repo pinned to a commit in plugins.lock.json; each listed file is a TiddlyWiki JSON
// export of one plugin tiddler. The app downloads a file from its pinned URL and installs it
// only when its SHA-256 matches the catalog. scripts/fetch-plugins-catalog.mts builds the file.
import { createHash } from "node:crypto";

export type CatalogSource = {
  id: string;
  name: string;
  org: string;
  repo: string;
  branch: string;
  files: string[];
};

export type CatalogLock = Record<string, { commit: string }>;

export type CatalogEntry = {
  id: string;
  title: string;
  name: string;
  description: string;
  version: string;
  kind: "plugin" | "theme";
  source: string;
  url: string;
  sha256: string;
};

const COMMIT = /^[0-9a-f]{40}$/;
const TITLE = /^\$:\/(plugins|themes)\/(.+)$/;

export const rawUrl = (source: CatalogSource, commit: string, path: string) =>
  `https://raw.githubusercontent.com/${source.org}/${source.repo}/${commit}/${path}`;

export const catalogEntry = (
  source: CatalogSource,
  commit: string,
  path: string,
  text: string,
): CatalogEntry => {
  let tiddlers: unknown;
  try {
    tiddlers = JSON.parse(text);
  } catch {
    throw new Error(`${source.id}: ${path} is not JSON`);
  }
  if (!Array.isArray(tiddlers) || tiddlers.length !== 1) {
    throw new Error(`${source.id}: ${path} must hold exactly one tiddler`);
  }
  const fields = tiddlers[0] as Record<string, string | undefined>;
  if (!fields["plugin-type"])
    throw new Error(`${source.id}: ${path} has no plugin-type`);
  const title = String(fields.title ?? "");
  const match = TITLE.exec(title);
  if (!match)
    throw new Error(
      `${source.id}: ${path} must be titled under $:/plugins/ or $:/themes/`,
    );
  const name = match[2] ?? "";
  const slug = name.split("/").pop() ?? name;
  return {
    id: `${source.id}/${slug}`,
    title,
    name: fields.name || slug,
    description: fields.description ?? "",
    version: fields.version ?? "",
    kind: fields["plugin-type"] === "theme" ? "theme" : "plugin",
    source: source.id,
    url: rawUrl(source, commit, path),
    sha256: createHash("sha256").update(text).digest("hex"),
  };
};

export const lockProblems = (sources: CatalogSource[], lock: CatalogLock) =>
  sources
    .filter((source) => !COMMIT.test(lock[source.id]?.commit ?? ""))
    .map((source) => `${source.id} has no pinned commit`);

export const nextLock = (
  sources: CatalogSource[],
  heads: Record<string, string>,
): CatalogLock =>
  Object.fromEntries(
    sources.map((source) => [source.id, { commit: heads[source.id] ?? "" }]),
  );
