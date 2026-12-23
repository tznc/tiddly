import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, sep } from "node:path";
import { pathToFileURL } from "node:url";
import type { TestProject } from "vitest/node";

declare module "vitest" {
  export interface ProvidedContext {
    /** The page that {@link TestWiki.open} loads, or "" when the wiki is not built. */
    wikiPage: string;
  }
}

/** Where a test adds its own script: before the wiki's tiddlers and boot code. */
export const PRELOAD_SLOT = "<!-- test preload -->";

const wikiDir = join(process.cwd(), "public", "wiki");

/** Moves the tiddlers of the built page into scripts in `dir`, which TiddlyWiki preloads at boot. */
function splitWikiPage(dir: string): string {
  const tiddlers: object[] = [];
  const page = readFileSync(join(wikiDir, "index.html"), "utf8").replace(
    /(<script class="tiddlywiki-tiddler-store"[^>]*>)(.*?)(<\/script>)/gs,
    (_store, open: string, json: string, close: string) => {
      tiddlers.push(...(JSON.parse(json) as object[]));
      return `${open}[]${close}`;
    },
  );
  if (tiddlers.length === 0) throw new Error("public/wiki/index.html has no tiddler store");
  const scripts = tiddlers.map((tiddler, index) => {
    const file = join(dir, `${index}.js`);
    writeFileSync(file, `$tw.preloadTiddlers.push(${JSON.stringify(tiddler)});`);
    return `<script src="${pathToFileURL(file).href}"></script>`;
  });
  const base = `<base href="${pathToFileURL(wikiDir + sep).href}">`;
  const init = "<script>window.$tw = { preloadTiddlers: [] };</script>";
  return page.replace("<head>", () => ["<head>", base, PRELOAD_SLOT, init, ...scripts].join("\n"));
}

/**
 * Vitest global setup: prepares the wiki page once for the whole run. jsdom needs about five
 * seconds to parse the 27 MB of tiddlers inside the page, and every test that opens a wiki paid it.
 */
export default function setup(project: TestProject): () => void {
  const dir = mkdtempSync(join(tmpdir(), "tiddly-test-page-"));
  const prepare = () => project.provide("wikiPage", existsSync(join(wikiDir, "index.html")) ? splitWikiPage(dir) : "");
  prepare();
  project.onTestsRerun(prepare);
  return () => rmSync(dir, { recursive: true, force: true });
}
