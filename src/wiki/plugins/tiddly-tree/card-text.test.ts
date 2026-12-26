// @vitest-environment node
import { createRequire } from "node:module";
import { beforeAll, describe, expect, it } from "vitest";

import { readRichNote } from "../tiddly-editor/Editor";
import { fromBoard, toBoard } from "./card-text";

const require = createRequire(import.meta.url);
const MD = "text/x-markdown";
const WIKI = "text/vnd.tiddlywiki";

type Tw = {
  preloadTiddlers: Record<string, string>[];
  boot: { argv: string[]; boot(callback: () => void): void };
  wiki: { renderText(output: string, type: string, text: string): string };
};
let tw: Tw;
const html = (text: string): string => tw.wiki.renderText("text/html", MD, text);

beforeAll(async () => {
  tw = require("tiddlywiki").TiddlyWiki() as Tw;
  tw.preloadTiddlers = [{ title: "$:/config/markdown/renderWikiText", text: "true" }];
  tw.boot.argv = ["+plugins/tiddlywiki/markdown", "--version"];
  await new Promise<void>((resolve) => tw.boot.boot(resolve));
  const { window } = new (require("jsdom").JSDOM)("");
  Object.assign(globalThis, { $tw: tw, window, document: window.document, Node: window.Node });
});

describe("card text", () => {
  it("keeps three typed lines in the note view and the note editor", () => {
    const stored = fromBoard("C1\nC2\nC3", MD);
    expect(stored).toBe("C1\\\nC2\\\nC3");
    expect(html(stored).match(/<br>/g)).toHaveLength(2);
    const saved = readRichNote("Card", { text: stored, type: MD })?.text ?? "";
    expect(toBoard(saved, MD)).toBe("C1\nC2\nC3");
  });

  it.each([
    ["- eggs\nfree range\n- flour", "- eggs\\\nfree range\n- flour"],
    ["1. Milk\n   two litres\n2. Eggs", "1. Milk\\\n   two litres\n2. Eggs"],
    ["1. a\n   - sub\n2. b", "1. a\n   - sub\n2. b"],
    ["Chapter\n2. two\n3. three", "Chapter\\\n2. two\\\n3. three"],
    ["Mon | gym\nTue | rest\nWed | gym", "Mon | gym\\\nTue | rest\\\nWed | gym"],
    ["cat a | grep b\nls | wc\n|x| = 5\nnext", "cat a | grep b\\\nls | wc\\\n|x| = 5\\\nnext"],
    ["| a | b |\n|---|---|\n| c | d |", "| a | b |\n|---|---|\n| c | d |"],
    ["a\n```\nrun \\\nthis\n```\nb\nc", "a\n```\nrun \\\nthis\n```\nb\\\nc"],
    ["    a\n    b\n\nTodo:\n    milk", "    a\n    b\n\nTodo:\\\n    milk"],
    ["<div>\na\nb\n</div>", "<div>\na\nb\n</div>"],
    ["<b>Note</b>: x\ny", "<b>Note</b>: x\\\ny"],
    ["# Title\nText\n\nSet\next\n===", "# Title\nText\n\nSet\\\next\n==="],
    ["> a\nlazy\n> b", "> a\\\nlazy\\\n> b"],
    ["a `x\ny` b\n[one\ntwo](u)", "a `x\ny` b\\\n[one\\\ntwo](u)"],
    ["one  \ntwo\n\nthree", "one  \ntwo\n\nthree"],
    ["C:\\\\\nx\ny", "C:\\\\\\\nx\\\ny"],
    ["a\r\nb\r\n\r\n- c\r\nd", "a\\\r\nb\r\n\r\n- c\\\r\nd"],
  ])("breaks only the soft breaks of the parser: %j", (typed, stored) => {
    expect(fromBoard(typed, MD)).toBe(stored);
    expect(fromBoard(stored, MD)).toBe(stored);
    expect(toBoard(stored, MD)).toBe(typed);
  });

  it("stores one typed backslash at the end of a line as it is, and hides it", () => {
    expect(fromBoard("C:\\\nx", MD)).toBe("C:\\\nx");
    expect(toBoard("C:\\\nx", MD)).toBe("C:\nx");
    expect(fromBoard("C:\nx", MD)).toBe("C:\\\nx");
  });

  it.each(["a\\\n\\\nb", "a\\\n---\\\nb"])("shows the text as stored where hiding would lose some: %j", (stored) => {
    expect(toBoard(stored, MD)).toBe(stored);
    expect(fromBoard(stored, MD)).toBe(stored);
  });

  it("changes no other character, so the escapes of the note editor stay", () => {
    expect(toBoard("a\\_b \\* &lt;\\\nc", MD)).toBe("a\\_b \\* &lt;\nc");
  });

  it("leaves a wikitext card as it is, in both directions", () => {
    for (const text of ["a\nb", "a\\\nb", "a<br>\nb"]) {
      expect(fromBoard(text, WIKI)).toBe(text);
      expect(toBoard(text, WIKI)).toBe(text);
    }
  });

  it("leaves the parser as it was", () => {
    const before = html("a\nb\\\nc");
    fromBoard("a\nb", MD);
    expect(html("a\nb\\\nc")).toBe(before);
  });
});
