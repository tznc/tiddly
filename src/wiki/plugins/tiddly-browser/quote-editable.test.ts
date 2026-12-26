// @vitest-environment node
import { createRequire } from "node:module";
import { beforeAll, expect, it } from "vitest";

import { readRichNote } from "../tiddly-editor/Editor";
import { quoteMarkup } from "./note-markup";

const require = createRequire(import.meta.url);

type Tw = {
  preloadTiddlers: Record<string, string>[];
  boot: { argv: string[]; boot(callback: () => void): void };
};

beforeAll(async () => {
  const tw = require("tiddlywiki").TiddlyWiki() as Tw;
  tw.preloadTiddlers = [{ title: "$:/config/markdown/renderWikiText", text: "true" }];
  tw.boot.argv = ["+plugins/tiddlywiki/markdown", "--version"];
  await new Promise<void>((resolve) => tw.boot.boot(resolve));
  const { window } = new (require("jsdom").JSDOM)("");
  Object.assign(globalThis, { $tw: tw, window, document: window.document, Node: window.Node });
});

it.each([
  "Ask the R&D team",
  "a < b > c",
  "see [[Note]] here",
  "<b>x</b> & <<y>>",
  "a \\> b\n> quoted\n<http://a.test>",
])("keeps a Markdown note with a quote of a web page editable: %s", (words) => {
  const quote = quoteMarkup("text/x-markdown", words, "Page", "https://example.com/#:~:text=a");
  const text = `- [ ] one\n\n${quote}\n`;
  expect(readRichNote("Note", { text, type: "text/x-markdown" })).toBeDefined();
});
