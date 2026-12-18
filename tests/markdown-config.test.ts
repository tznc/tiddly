import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { beforeAll, describe, expect, it } from "vitest";

const require = createRequire(import.meta.url);

type Tw = {
  preloadTiddlers: Record<string, string>[];
  boot: { argv: string[]; boot(callback: () => void): void };
  wiki: { renderText(outputType: string, textType: string, text: string): string };
};

const templateTiddler = (fileName: string): Record<string, string> => {
  const source = readFileSync(path.join(__dirname, "../src/wiki/template/tiddlers", fileName), "utf8");
  const [header, text] = source.split("\n\n");
  const fields = Object.fromEntries(header.split("\n").map((line) => line.split(/:\s?(.*)/s).slice(0, 2)));
  return { ...fields, text: text.trim() };
};

let tw: Tw;

beforeAll(async () => {
  tw = require("tiddlywiki").TiddlyWiki() as Tw;
  tw.preloadTiddlers = [templateTiddler("$__config_markdown_renderWikiText.tid")];
  tw.boot.argv = ["+plugins/tiddlywiki/markdown", "--version"];
  await new Promise<void>((resolve) => tw.boot.boot(resolve));
});

/** @vitest-environment node (boots real TiddlyWiki with the app's Markdown config) */
describe("app Markdown config", () => {
  it("renders wikitext links inside Markdown tiddlers", () => {
    const html = tw.wiki.renderText("text/html", "text/x-markdown", "See [[Other Note]]");
    expect(html).toContain('href="#Other%20Note"');
    expect(html).not.toContain("[[Other Note]]");
  });
});
