// @vitest-environment node
import { createRequire } from "node:module";
import { beforeAll, describe, expect, it } from "vitest";

import { buildDocRequest } from "../tiddly-docs/assemble";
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

  it.each([
    ["x^2\ny^2", "x^2  \ny^2"],
    ["~5\n~10", "~5  \n~10"],
    ["x^2\ny^2\nz\nw", "x^2  \ny^2\\\nz\\\nw"],
    ["a \nb", "a \\\nb"],
    ["$HOME\n$PATH\nx", "$HOME  \n$PATH\\\nx"],
    ["$5\r\n$a", "$5  \r\n$a"],
    ["> $5\n> $$ x", "> $5  \n> $$ x"],
    ["in $\nHOME$ y", "in $  \nHOME$ y"],
    ["cost $a\nb$\nend", "cost $a\nb$  \nend"],
  ])("never lets the added break change the rest of the parse: %j", (typed, stored) => {
    expect(fromBoard(typed, MD)).toBe(stored);
    expect(fromBoard(stored, MD)).toBe(stored);
    expect(fromBoard(toBoard(stored, MD), MD)).toBe(stored);
    expect(html(stored)).not.toMatch(/<su[bp]>/);
  });

  it.each([
    ["See below\n{{Other}}\nnote\nend", "See below\n{{Other}}\nnote\\\nend"],
    ["a\nb\n  {{Other||Template}}  \nc", "a\\\nb\n  {{Other||Template}}  \nc"],
    ["a\r\n{{Other}}\r\nb", "a\r\n{{Other}}\r\nb"],
    ['See\n<$tiddly-board root="x"/>\nnote', 'See\n<$tiddly-board root="x"/>\nnote'],
    ["See\n<$tiddly-tree-board></$tiddly-tree-board>\nnote", "See\n<$tiddly-tree-board></$tiddly-tree-board>\nnote"],
    ['See\n<$tiddly-board\nroot="x"/>', 'See\n<$tiddly-board\nroot="x"/>'],
  ])("adds no break at a line that export reads by itself, nor before it: %j", (typed, stored) => {
    expect(fromBoard(typed, MD)).toBe(stored);
    expect(toBoard(stored, MD)).toBe(typed);
  });

  it.each([
    ["<<now>>\nb\nc", "<<now>>\nb\\\nc"],
    ["> {{{ [[x]] }}}\n> b", "> {{{ [[x]] }}}\n> b"],
    ["<span\nclass='c'>\nb", "<span\nclass='c'>\nb"],
    ["a <<now>>\nb\n\n- <<now>>\n  c", "a <<now>>\\\nb\n\n- <<now>>\\\n  c"],
  ])("leaves a line that TiddlyWiki reads as a block: %j", (typed, stored) => {
    expect(fromBoard(typed, MD)).toBe(stored);
    expect(html(stored).replace(/<br>/g, "")).toBe(html(typed));
  });

  it.each([
    ["$$\na+b\n$$", "$$\na+b\n$$"],
    ["a\nb\n$$\nE = mc^2\n$$\nc\nd", "a\\\nb\n$$\nE = mc^2\n$$\nc\\\nd"],
    ["> $$\r\n> a\r\n> $$", "> $$\r\n> a\r\n> $$"],
    ["cost $a\nb$ now\nend", "cost $a\nb$ now\\\nend"],
    ["a\n\\begin{align}\nx &= 1\n\n  y\n\\end{align}\nb", "a\n\\begin{align}\nx &= 1\n\n  y\n\\end{align}\nb"],
    ["\\textbf{a\nb} c\nd", "\\textbf{a\nb} c\\\nd"],
    ["costs $5\nand $6", "costs $5\\\nand $6"],
    ["$5\n\\\\\n$c$ d\ne", "$5\n\\\\\n$c$ d\\\ne"],
  ])("adds no break in math or TeX, which only export reads: %j", (typed, stored) => {
    expect(fromBoard(typed, MD)).toBe(stored);
    expect(toBoard(stored, MD)).toBe(typed);
  });

  it("exports a transclusion and a board line without a stray backslash", () => {
    const texts: Record<string, string> = {
      Card: fromBoard('See below\n{{Other}}\nnote\n\nBoard:\n<$tiddly-board root="x"/>', MD),
      Other: "moved in",
    };
    const wiki = {
      getTiddler: (title: string) => ({ fields: { text: texts[title], type: MD } }),
      renderText: (output: string, type: string, text: string) => tw.wiki.renderText(output, type, text),
    };
    const sources = buildDocRequest(wiki, "Card").sections.map(({ source }) => source);
    expect(sources.slice(0, 2)).toEqual(["See below", "moved in"]);
    expect(sources.join("\n")).not.toMatch(/\\|\{\{|<\$/);
  });

  it("keeps each line or adds its break, in many small texts", () => {
    const pieces = [
      ..."a|b c|x^2|y^2|~5|~10|*em|em*|**s|s**|`code|code`|``|[li|nk](u)|[r]: /u|![i|g](s)|- item|  more|1. one".split(
        "|",
      ),
      ..."| a | b ||---|> quote|# head|===|---|<b>bold</b>|<div>|</div>|<span|class='c'>|<!--|-->|```|    code".split(
        "|",
      ),
      ..."{{Other}}|t {{Other}} t|<<now|>>|[[Link|Name]]|''wiki|wiki''|//it//|^^|__|a \\|b  |c |\t|term|: def".split(
        "|",
      ),
      ..."[^1]|[^1]: note|^[in|line]|++ins|ins++|==m|m==|http://a.b|&amp;|\\*||| ".split("|"),
    ];
    let seed = 1;
    const random = (limit: number): number => {
      seed = (seed * 48271) % 2147483647;
      return seed % limit;
    };
    const pick = (): string => pieces[random(pieces.length)];
    const shown = (text: string): string | undefined => {
      try {
        return html(text)
          .replace(/<br>/g, "")
          .replace(/[ \t]+(?=\n)/g, "");
      } catch {
        return undefined;
      }
    };
    const failures: string[] = [];
    for (let run = 0; run < 4000; run++) {
      const lines = Array.from({ length: 2 + random(4) }, () => (random(3) ? pick() : `${pick()} ${pick()}`));
      const typed = lines.join(random(8) ? "\n" : "\r\n");
      const stored = fromBoard(typed, MD);
      const before = typed.split(/\r\n|\n/);
      const after = stored.split(/\r\n|\n/);
      const ok =
        after.length === before.length &&
        after.every((line, i) => [before[i], `${before[i]}\\`, `${before[i]}  `].includes(line)) &&
        fromBoard(stored, MD) === stored &&
        fromBoard(toBoard(stored, MD), MD) === stored &&
        shown(stored) === shown(typed) &&
        (shown(typed) !== undefined || stored === typed);
      if (!ok) failures.push(JSON.stringify([typed, stored]));
    }
    expect(failures.slice(0, 5)).toEqual([]);
  }, 120_000);

  it("leaves the parser as it was", () => {
    const before = html("a\nb\\\nc");
    fromBoard("a\nb", MD);
    expect(html("a\nb\\\nc")).toBe(before);
  });
});
