import { createRequire } from "node:module";
import { describe, expect, it } from "vitest";

import {
  addCard,
  addColumn,
  deleteColumn,
  MARKDOWN,
  moveCard,
  moveColumn,
  parseBoard,
  relinkCards,
  removeCard,
  renameColumn,
  type BoardSource,
} from "./board-core";

const wiki = (text: string): BoardSource => ({ text, type: "" });
const markdown = (text: string): BoardSource => ({ text, type: MARKDOWN });
const shape = (source: BoardSource) =>
  parseBoard(source).columns.map((column) => [column.name, column.cards.map((card) => card.title)]);

const WEEK = `Plans for the week.

! To do
* [[Buy paint]]
* [[label|Call Ana]] before noon
** ask about Friday

! Doing
Limit: two at a time.

! Done
* [[Order wood]]
`;

describe("parseBoard", () => {
  it("reads one column per heading and one card per linked list line", () => {
    const board = parseBoard(wiki(WEEK));
    expect(shape(wiki(WEEK))).toEqual([
      ["To do", ["Buy paint", "Call Ana"]],
      ["Doing", []],
      ["Done", ["Order wood"]],
    ]);
    expect(board.intro).toBe("Plans for the week.");
    expect(board.columns[0].cards[1].note).toBe("before noon\nask about Friday");
    expect(board.columns[1].text).toBe("Limit: two at a time.");
  });

  it("reads the same board after Markdown storage has converted it", () => {
    const text = "# To do\n\n- [A note](<#A note>)\n- [lbl](<#Other>)\n\n# Doing\n\n# Done\n\n- [C](#C%20d)\n- [[E]]";
    expect(shape(markdown(text))).toEqual([
      ["To do", ["A note", "Other"]],
      ["Doing", []],
      ["Done", ["C d", "E"]],
    ]);
  });

  it("leaves deeper headings, code, web links and plain items as text", () => {
    const text = "! A\n!! Part\n* plain\n* [[site|https://example.com]]\n```\n! no\n* [[no]]\n```\n* [[yes]]";
    expect(shape(wiki(text))).toEqual([["A", ["yes"]]]);
    expect(parseBoard(wiki(text)).columns[0].text).toContain("!! Part\n* plain");
  });

  it("gives repeated cards and columns their own keys, and copes with empty and CRLF text", () => {
    const { columns } = parseBoard(wiki("! A\r\n* [[x]]\r\n* [[x]]\r\n! A\r\n"));
    expect(new Set(columns.map((column) => column.key)).size).toBe(2);
    expect(columns[0].cards.map((card) => card.title)).toEqual(["x", "x"]);
    expect(columns[0].cards[0].key).not.toBe(columns[0].cards[1].key);
    expect(parseBoard(wiki("")).columns).toEqual([]);
  });
});

const column = (source: BoardSource, name: string) =>
  parseBoard(source).columns.find((entry) => entry.name === name)!.key;
const card = (source: BoardSource, title: string) =>
  parseBoard(source)
    .columns.flatMap((entry) => entry.cards)
    .find((entry) => entry.title === title)!.key;

describe("moving cards", () => {
  it("moves only the card's own lines", () => {
    const source = wiki(WEEK);
    expect(moveCard(source, card(source, "Call Ana"), column(source, "Done"), 0)).toBe(`Plans for the week.

! To do
* [[Buy paint]]

! Doing
Limit: two at a time.

! Done
* [[label|Call Ana]] before noon
** ask about Friday
* [[Order wood]]
`);
  });

  it("starts a list of its own under a paragraph", () => {
    const source = wiki(WEEK);
    const text = moveCard(source, card(source, "Order wood"), column(source, "Doing"), 0);
    expect(text).toContain("Limit: two at a time.\n\n* [[Order wood]]\n\n! Done");
  });

  it("counts positions without the moved card, and leaves the text alone when nothing moves", () => {
    const source = wiki("! A\n* [[1]]\n* [[2]]\n* [[3]]\n");
    const to = (title: string, index: number) =>
      shape(wiki(moveCard(source, card(source, title), column(source, "A"), index)))[0][1];
    expect(to("1", 1)).toEqual(["2", "1", "3"]);
    expect(to("1", 9)).toEqual(["2", "3", "1"]);
    expect(to("3", 0)).toEqual(["3", "1", "2"]);
    expect(moveCard(source, card(source, "2"), column(source, "A"), 1)).toBe(source.text);
    expect(moveCard(source, "gone", column(source, "A"), 0)).toBe(source.text);
    expect(moveCard(source, card(source, "2"), "gone", 0)).toBe(source.text);
  });

  it("keeps every line through any series of moves", () => {
    let source = wiki(WEEK);
    const lines = (text: string) => text.split("\n").filter(Boolean).sort();
    for (let step = 0; step < 60; step++) {
      const { columns } = parseBoard(source);
      const cards = columns.flatMap((entry) => entry.cards);
      source = wiki(moveCard(source, cards[step % 3].key, columns[(step * 7) % 3].key, step % 4));
      if (step % 5 === 0) source = wiki(moveColumn(source, parseBoard(source).columns[step % 3].key, (step * 5) % 3));
      expect(lines(source.text)).toEqual(lines(WEEK));
      expect(parseBoard(source).columns.flatMap((entry) => entry.cards)).toHaveLength(3);
    }
  });
});

/** @vitest-environment node (boots real TiddlyWiki) */
describe("card lines", () => {
  it("are links that TiddlyWiki itself follows, whatever the title", async () => {
    const tw = createRequire(import.meta.url)("tiddlywiki").TiddlyWiki();
    tw.boot.argv = ["+plugins/tiddlywiki/markdown", "--version"];
    await new Promise<void>((resolve) => tw.boot.boot(resolve));
    const titles = [
      "Plain",
      "A | B",
      "Notes [old]",
      "x ]] y",
      'He said "hi" [1]',
      "https://example.com",
      "C# <b> \\ (x)",
    ];
    for (const type of ["", MARKDOWN]) {
      for (const title of titles) {
        const source = { text: type ? "# A" : "! A", type };
        const text = addCard(source, column(source, "A"), title);
        expect(shape({ text, type }), text).toEqual([["A", [title]]]);
        if (type) continue;
        tw.wiki.addTiddler({ title: "Board", text });
        expect(tw.wiki.getTiddlerLinks("Board"), text).toEqual([title]);
      }
    }
  });
});

describe("editing a board", () => {
  it("adds cards at the end of a column and removes them again", () => {
    const source = wiki(WEEK);
    const text = addCard(source, column(source, "To do"), "New");
    expect(text).toContain("** ask about Friday\n* [[New]]\n\n! Doing");
    expect(removeCard(wiki(text), card(wiki(text), "New"))).toBe(WEEK);
  });

  it("adds, renames, moves and deletes columns", () => {
    let source = wiki(addColumn(wiki(""), " To  do "));
    expect(source.text).toBe("! To do\n");
    source = wiki(addColumn(source, "Done"));
    expect(source.text).toBe("! To do\n\n! Done\n");
    source = wiki(renameColumn(source, column(source, "To do"), "Next"));
    expect(source.text).toBe("! Next\n\n! Done\n");
    source = wiki(moveColumn(source, column(source, "Done"), 0));
    expect(source.text).toBe("! Done\n\n! Next\n");
    expect(deleteColumn(source, column(source, "Done"))).toBe("! Next\n");
    expect(renameColumn(source, column(source, "Done"), "  ")).toBe(source.text);
  });

  it("follows the board's heading level and keeps heading classes", () => {
    expect(addColumn(wiki("!! A"), "B")).toBe("!! A\n\n!! B\n");
    expect(addColumn(markdown("# A\n"), "B")).toBe("# A\n\n# B\n");
    const source = wiki("!.wide A\n");
    expect(renameColumn(source, column(source, "A"), "B")).toBe("!.wide B\n");
  });

  it("points every card of a renamed note at its new title", () => {
    const source = wiki("[[Old]]\n! A\n* [[Old]] soon\n* [[why|Old]]\n* [[Older]]\n");
    expect(relinkCards(source, "Old", "New")).toBe("[[Old]]\n! A\n* [[New]] soon\n* [[why|New]]\n* [[Older]]\n");
  });

  it("renames a column and a card in text with CRLF line endings", () => {
    const source = wiki("! A\r\n* [[Old]] soon\r\n");
    expect(renameColumn(source, column(source, "A"), "B")).toBe("! B\r\n* [[Old]] soon\r\n");
    expect(relinkCards(source, "Old", "New")).toBe("! A\r\n* [[New]] soon\r\n");
  });
});
