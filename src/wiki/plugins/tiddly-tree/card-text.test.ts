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

beforeAll(async () => {
  tw = require("tiddlywiki").TiddlyWiki() as Tw;
  tw.preloadTiddlers = [{ title: "$:/config/markdown/renderWikiText", text: "true" }];
  tw.boot.argv = ["+plugins/tiddlywiki/markdown", "--version"];
  await new Promise<void>((resolve) => tw.boot.boot(resolve));
  const { window } = new (require("jsdom").JSDOM)("");
  Object.assign(globalThis, {
    $tw: tw,
    window,
    document: window.document,
    Node: window.Node,
  });
});

describe("card text", () => {
  it.each([MD, WIKI])("keeps three lines in the note view and the note editor: %s", (type) => {
    const stored = fromBoard("C1\nC2\nC3", type);
    expect(tw.wiki.renderText("text/html", type, stored).match(/<br>/g)).toHaveLength(2);
    const saved = readRichNote("Card", { text: stored, type })?.text ?? "";
    expect(toBoard(saved, type)).toBe("C1\nC2\nC3");
  });

  it.each([
    [MD, "- eggs\n- flour"],
    [MD, "# Title\nText"],
    [MD, "```\nrun \\\nthis\n```"],
    [MD, "| a |\n| - |\n| b |"],
    [MD, "one\n\ntwo"],
    [MD, "a | b\n--|--\nc | d"],
    [MD, "<div>\na\nb\n</div>"],
    [MD, "1. a\n2. b"],
    [WIKI, "* eggs\n* flour"],
    [WIKI, "<div>\na\n</div>"],
  ])("adds no break where the lines are markup: %s %j", (type, text) => {
    expect(fromBoard(text, type)).toBe(text);
    expect(toBoard(text, type)).toBe(text);
  });

  it.each([
    "|!Item|!Qty|\n|eggs<br>free range|6|",
    "* milk<br>oat\n* bread",
    "! Title<br>sub",
    "; term<br>more",
    "$$\na = 1\n+ 2\n$$",
    "@@.box\nsome\ntext\n@@",
  ])("keeps the markup of a wikitext card that is edited: %j", (text) => {
    expect(fromBoard(`${toBoard(text, WIKI)}!`, WIKI)).toBe(`${text}!`);
  });

  it("shows a stored wikitext break as a line only where typing would store it again", () => {
    const shown = toBoard("a<br> b\n* milk<br>oat<br>bran\n@@.red x@@<br>y", WIKI);
    expect(shown).toBe("a\nb\n* milk<br>oat<br>bran\n@@.red x@@\ny");
  });

  it("keeps a typed backslash at the end of a line", () => {
    const stored = fromBoard("C:\\\nx", MD);
    expect(tw.wiki.renderText("text/html", MD, stored)).toContain("C:\\<br>");
    expect(fromBoard(toBoard(stored, MD), MD)).toBe(stored);
  });

  const editAsNote = (typed: string): string => {
    const text = fromBoard(typed, MD);
    expect(tw.wiki.renderText("text/html", MD, text).match(/<br>/g)).toHaveLength(2);
    return readRichNote("Card", { text, type: MD })?.text ?? "";
  };

  it("shows no escape codes of the note editor", () => {
    const typed = "a_b costs 5 * 3 > 2 <3\n[x] done\n~4 & snake_ _x";
    const saved = editAsNote(typed);
    expect(saved).toContain("\\*");
    expect(toBoard(saved, MD)).toBe(typed);
  });

  it("breaks the indented lines of a paragraph", () => {
    expect(toBoard(editAsNote("Todo:\n    milk\n    eggs"), MD)).toBe("Todo:\nmilk\neggs");
  });

  it("breaks the lines after inline HTML, seen in the note view: the rich editor cannot keep the tag", () => {
    const stored = fromBoard("<b>Note</b>: x\ny\nz", MD);
    expect(tw.wiki.renderText("text/html", MD, stored).match(/<br>/g)).toHaveLength(2);
    expect(toBoard(stored, MD)).toBe("<b>Note</b>: x\ny\nz");
  });

  it.each(["```\na \\* &lt;\n```", "text\n\n    a \\*\n    b &gt;", "`a \\* &lt;` b", "<div>\na\nb\n</div>"])(
    "leaves code and HTML blocks as they are: %j",
    (text) => {
      expect(fromBoard(text, MD)).toBe(text);
      expect(toBoard(text, MD)).toBe(text);
    },
  );

  it("keeps the escapes of the lines that an edit does not touch", () => {
    const stored = "\\- no list\\\n\\*no italics\\* &lt;b>";
    expect(fromBoard(`${toBoard(stored, MD)}\nmore`, MD, stored)).toBe(`${stored}\\\nmore`);
  });
});
