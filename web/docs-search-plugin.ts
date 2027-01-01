import { createHash } from "node:crypto";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import initSqlJs from "sql.js";
import type { Plugin } from "@docusaurus/types";
import type { LoadedContent } from "@docusaurus/plugin-content-docs";
import { type DocsSearchFiles, buildSearchDb } from "./src/lib/docs-search";

/** Gitignored. docusaurus.config.ts serves it as a static directory. */
export const DOCS_SEARCH_STATIC_DIR = join(__dirname, ".docs-search");

/** Writes a file named by its content below /assets/, which the site caches for good. */
const writeAsset = async (name: string, extension: string, content: Uint8Array): Promise<string> => {
  const hash = createHash("sha256").update(content).digest("hex").slice(0, 8);
  const url = `/assets/docs-search/${name}.${hash}.${extension}`;
  await writeFile(join(DOCS_SEARCH_STATIC_DIR, url), content);
  return url;
};

// Writes the SQLite index of the docs and the WebAssembly that reads it. A page loads
// both only when a visitor searches.
export default function docsSearch(): Plugin {
  return {
    name: "tiddly-docs-search",
    async allContentLoaded({ allContent, actions }) {
      const docs = allContent["docusaurus-plugin-content-docs"]!.default as LoadedContent;
      const pages = docs.loadedVersions.flatMap((version) => version.docs).filter((doc) => !doc.draft && !doc.unlisted);
      const index = await Promise.all(
        pages.map(async (doc) => {
          const source = await readFile(join(__dirname, doc.source.replace(/^@site\//, "")), "utf8");
          const body = source
            .replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n/, "")
            .replace(/^import .*$/gm, "")
            .replace(/^<[A-Z]\w* .*\/>$/gm, "")
            .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
            .replace(/```\w*|`|\*\*|^#+ /gm, "")
            .replace(/\s+/g, " ")
            .trim();
          return { title: doc.title, path: doc.permalink, description: doc.description, body };
        }),
      );
      await rm(DOCS_SEARCH_STATIC_DIR, { recursive: true, force: true });
      await mkdir(join(DOCS_SEARCH_STATIC_DIR, "assets", "docs-search"), { recursive: true });
      const files: DocsSearchFiles = {
        db: await writeAsset("docs", "db", buildSearchDb(await initSqlJs(), index)),
        wasm: await writeAsset("sqlite", "wasm", await readFile(require.resolve("sql.js/dist/sql-wasm-browser.wasm"))),
      };
      actions.setGlobalData(files);
      actions.addRoute({ path: "/search/", component: "@site/src/components/DocsSearch/index.tsx", exact: true });
    },
  };
}
