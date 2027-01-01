import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { beforeAll, describe, expect, it, vi } from "vitest";

import { startup } from "../src/wiki/plugins/tiddly-editor/note-links";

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
  vi.stubGlobal("window", undefined);
  tw = require("tiddlywiki").TiddlyWiki() as Tw;
  tw.preloadTiddlers = ["", "Pragma"].map((name) => templateTiddler(`$__config_markdown_renderWikiText${name}.tid`));
  tw.boot.argv = ["+plugins/tiddlywiki/markdown", "--version"];
  await new Promise<void>((resolve) => tw.boot.boot(resolve));
  vi.unstubAllGlobals();
  vi.stubGlobal("$tw", tw);
  startup();
});

describe("app Markdown config", () => {
  it("renders wikitext links inside Markdown tiddlers", () => {
    const html = tw.wiki.renderText("text/html", "text/x-markdown", "See [[Other Note]]");
    expect(html).toContain('href="#Other%20Note"');
    expect(html).not.toContain("[[Other Note]]");
  });

  const page = (text: string) => {
    const root = document.createElement("div");
    root.innerHTML = tw.wiki.renderText("text/html", "text/x-markdown", text);
    return {
      text: root.textContent?.trim(),
      links: [...root.querySelectorAll("a[class*=tc-tiddlylink]")].map((link) => link.textContent),
      sup: [...root.querySelectorAll("sup")].map((node) => node.textContent),
      sub: [...root.querySelectorAll("sub")].map((node) => node.textContent),
    };
  };

  it.each([
    ["2^10 and [[L]]", "2^10 and L", ["L"]],
    ["2~3 [[A]] [[B]]", "2~3 A B", ["A", "B"]],
    ["~ [[L]]", "~ L", ["L"]],
    ["# 2^10 [[L]]", "2^10 L", ["L"]],
    ["- a^ [[L|M]]\n- [[N]]", "a^ L\nN", ["L", "N"]],
    ["2^10 [ext[b|https://b.co]]", "2^10 b", ["b"]],
    ["2^10 {{Nothing}} <<nothing>> [[L]]", "2^10   L", ["L"]],
    ["2^10 [[a^b]]", "2^10 a^b", ["a^b"]],
    ["![i](u.png) [[L]]", "L", ["L"]],
  ])("keeps %j readable, with its links", (text, shown, links) => {
    expect(page(text)).toMatchObject({ text: shown, links, sup: [], sub: [] });
  });

  it("keeps superscript and subscript, around links too", () => {
    expect(page("x^2^ H~2~O [[L]] y^n^ [[M]]")).toMatchObject({ links: ["L", "M"], sup: ["2", "n"], sub: ["2"] });
  });

  it("keeps links after an inline footnote", () => {
    expect(page("a^[note [[M]]] [[L]]").links).toEqual(["L", "M"]);
  });
});
