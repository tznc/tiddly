// @vitest-environment node
import { createRequire } from "node:module";
import { beforeAll, describe, expect, it } from "vitest";

import { buildDocRequest, type DocWiki } from "../tiddly-docs/assemble";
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
  const { document, Node, DOMParser } = window;
  Object.assign(globalThis, { $tw: tw, window, document, Node, DOMParser });
});

describe("card text", () => {
  it("keeps three typed lines in the note view, and on the board after the note editor saved them", () => {
    const stored = fromBoard("C1\nC2\nC3", MD);
    expect(stored).toBe("C1  \nC2  \nC3");
    expect(html(stored).match(/<br>/g)).toHaveLength(2);
    const saved = readRichNote("Card", { text: stored, type: MD })?.text ?? "";
    expect(toBoard(saved, MD)).toBe("C1\nC2\nC3");
  });

  it.each([
    ["- eggs\nfree range\n- flour", "- eggs  \nfree range\n- flour"],
    ["1. Milk\n   two litres\n2. Eggs", "1. Milk  \n   two litres\n2. Eggs"],
    ["1. a\n   - sub\n2. b", "1. a\n   - sub\n2. b"],
    ["Mon | gym\nTue | rest", "Mon | gym  \nTue | rest"],
    ["| a | b |\n|---|---|\n| c | d |", "| a | b |\n|---|---|\n| c | d |"],
    ["a\n```\nrun \\\nthis\n```\nb\nc", "a\n```\nrun \\\nthis\n```\nb  \nc"],
    ["    a\n    b\n\nTodo:\n    milk", "    a\n    b\n\nTodo:  \n    milk"],
    ["<div>\na\nb\n</div>", "<div>\na\nb\n</div>"],
    ["# Title\nText\n\nSet\next\n===", "# Title\nText\n\nSet  \next\n==="],
    ["> a\nlazy\n> b", "> a  \nlazy  \n> b"],
    ["a `x\ny` b\n[one\ntwo](u)", "a `x\ny` b  \n[one  \ntwo](u)"],
    ["C:\\\\\nx", "C:\\\\  \nx"],
    ["a\r\nb\r\n\r\n- c\r\nd", "a  \r\nb\r\n\r\n- c  \r\nd"],
    ["x^2\ny^2\n~5\n~10", "x^2  \ny^2  \n~5  \n~10"],
    ["<<now>>\n<<now>>\nb\nc", "<<now>>\n<<now>>\nb  \nc"],
    ["> {{{ [[x]] }}}\n> b", "> {{{ [[x]] }}}\n> b"],
  ])("breaks only the soft breaks of the parser, and changes nothing else in the note: %j", (typed, stored) => {
    expect(fromBoard(typed, MD)).toBe(stored);
    expect(fromBoard(stored, MD)).toBe(stored);
    expect(toBoard(stored, MD)).toBe(typed);
    expect(html(stored).replace(/<br>/g, "")).toBe(html(typed));
  });

  it("changes no other character, so the escapes of the note editor stay", () => {
    expect(toBoard("a\\_b \\* &lt;\\\nc", MD)).toBe("a\\_b \\* &lt;\nc");
  });

  it("leaves a wikitext card as it is, in both directions", () => {
    for (const text of ["a\nb", "a\\\nb", "a  \nb"]) {
      expect(fromBoard(text, WIKI)).toBe(text);
      expect(toBoard(text, WIKI)).toBe(text);
    }
  });

  it("still exports the note or board that has a line to itself", () => {
    const texts: Record<string, string> = {
      Card: fromBoard('See below\n{{Other}}\nnote\nBoard:\n<$tiddly-board root="x"/>', MD),
      Other: "moved in",
    };
    const wiki = {
      getTiddler: (title: string) => ({ fields: { text: texts[title], type: MD } }),
      renderText: (output: string, type: string, text: string) => tw.wiki.renderText(output, type, text),
      filterTiddlers: () => [],
    } as unknown as DocWiki;
    const sources = buildDocRequest(wiki, "Card").sections.map(({ source }) => source);
    expect(sources.slice(0, 2)).toEqual(["See below", "moved in"]);
    expect(sources.join("\n")).not.toMatch(/\\|\{\{|<\$/);
  });

  it("leaves the parser as it was", () => {
    const before = html("a\nb\\\nc");
    fromBoard("a\nb", MD);
    expect(html("a\nb\\\nc")).toBe(before);
  });
});
