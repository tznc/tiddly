import { createRequire } from "node:module";
import { describe, expect, it } from "vitest";

import { markdownStorageFields } from "../tiddly-editor/wikitext/toMarkdown";
import {
  addCard,
  addColumn,
  deleteColumn,
  describeColumn,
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
    expect(text).toContain("Limit: two at a time.\n\n* [[Order wood]]\n! Done");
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
      "a%20b",
      "100% sure",
      "a%23b",
      "R&amp;D",
      "&copy; & co",
    ];
    for (const type of ["", MARKDOWN]) {
      for (const title of titles) {
        const source = { text: type ? "# A" : "! A", type };
        const text = addCard(source, column(source, "A"), title);
        expect(shape({ text, type }), text).toEqual([["A", [title]]]);
        tw.wiki.addTiddler({ title: "Board", type, text });
        expect(tw.wiki.getTiddlerLinks("Board"), text).toEqual([title]);
      }
    }
  });
});

/** @vitest-environment node (boots real TiddlyWiki) */
describe("a card for a title with |", () => {
  it("is a labelled link, so Markdown storage can take the board", async () => {
    const tw = createRequire(import.meta.url)("tiddlywiki").TiddlyWiki();
    tw.boot.argv = ["+plugins/tiddlywiki/markdown", "--version"];
    await new Promise<void>((resolve) => tw.boot.boot(resolve));
    const render = (text: string, type: string) => tw.wiki.renderText("text/html", type, text);
    for (const title of ["Report | Q3", "A|B", "a || b", "|", "x] | [y"]) {
      const text = addCard(wiki("! A"), column(wiki("! A"), "A"), title);
      expect(text).toContain(`[[${title.replaceAll("|", "-")}|${title}]]`);
      const stored = markdownStorageFields("Board", { title: "Board", text }, render);
      expect(stored?.type, text).toBe(MARKDOWN);
      for (const source of [wiki(text), markdown(stored!.text)]) {
        expect(shape(source), source.text).toEqual([["A", [title]]]);
        tw.wiki.addTiddler({ title: "Board", ...source });
        expect(tw.wiki.getTiddlerLinks("Board"), source.text).toEqual([title]);
      }
    }
  });

  it("never writes an empty label", () => {
    expect(addCard(wiki("! A"), column(wiki("! A"), "A"), "|")).toBe("! A\n* [[-||]]");
    const text = addCard(wiki("! A"), column(wiki("! A"), "A"), " | ");
    expect(text).toBe("! A\n* [[ - | | ]]");
    expect(shape(wiki(text))).toEqual([["A", [" | "]]]);
  });

  it("keeps the widget for a title that a labelled link cannot hold", () => {
    for (const title of ["a | b]]", "a | [b]", "https://example.com/a|b"]) {
      const text = addCard(wiki("! A"), column(wiki("! A"), "A"), title);
      expect(text).toContain(`<$link to="${title}"/>`);
    }
  });

  it("still reads a card written as a widget", () => {
    expect(shape(wiki('! A\n* <$link to="Report | Q3"/>'))).toEqual([["A", ["Report | Q3"]]]);
  });

  it("does not keep the label it made when the note is renamed", () => {
    const source = wiki("! A\n* [[Report - Q3|Report | Q3]] soon\n* [[mine|Report | Q3]]\n");
    expect(relinkCards(source, "Report | Q3", "Plan")).toBe("! A\n* [[Plan]] soon\n* [[mine|Plan]]\n");
    expect(relinkCards(source, "Report | Q3", "A | B")).toBe("! A\n* [[A - B|A | B]] soon\n* [[mine|A | B]]\n");
    expect(relinkCards(wiki("! A\n* [[Old]]\n"), "Old", "A | B")).toBe("! A\n* [[A - B|A | B]]\n");
    const stored = markdown("# A\n- [Report - Q3](<#Report | Q3>)\n");
    expect(relinkCards(stored, "Report | Q3", "Plan")).toBe("# A\n- [Plan](<#Plan>)\n");
  });
});

describe("Markdown cards with more than one paragraph", () => {
  const TEXT = "# To do\n\n- [[Alpha]]\n\n  Alpha needs the blue folder.\n\n  - ask Ana\n\nLoose.\n\n# Done\n";

  it("moves and removes the indented paragraphs with their card", () => {
    const source = markdown(TEXT);
    expect(parseBoard(source).columns[0].cards[0].note).toBe("Alpha needs the blue folder.\nask Ana");
    expect(moveCard(source, card(source, "Alpha"), column(source, "Done"), 0)).toBe(
      "# To do\n\n\nLoose.\n\n# Done\n- [[Alpha]]\n\n  Alpha needs the blue folder.\n\n  - ask Ana\n",
    );
    expect(removeCard(source, card(source, "Alpha"))).not.toContain("folder");
  });

  it("keeps a code block inside a card with the card, also one that was never closed", () => {
    const closed = markdown("# A\n\n- [[Alpha]]\n  ```\n  # x\n\n  y\n  ```\n- [[Beta]]\n\n# B\n");
    expect(moveCard(closed, card(closed, "Alpha"), column(closed, "B"), 0)).toContain(
      "# B\n- [[Alpha]]\n  ```\n  # x\n\n  y\n  ```\n",
    );
    const open = markdown("# A\n- [[Alpha]]\n  ```\n  x\n- [[Beta]]\n# B\n");
    expect(shape(open)).toEqual([
      ["A", ["Alpha", "Beta"]],
      ["B", []],
    ]);
  });
});

describe("headings and links that are not columns and cards", () => {
  it("skips them in every Markdown code block, and closes only on the same marker", () => {
    for (const [open, close, inner] of [
      ["~~~", "~~~", "```"],
      ["  ```sh", "  ```", "~~~"],
      ["````", "````", "```"],
    ]) {
      const text = `# A\n${open}\n${inner}\n# no\n- [[no]]\n${close}\n- [[yes]]\n`;
      expect(shape(markdown(text)), open).toEqual([["A", ["yes"]]]);
    }
    expect(shape(markdown("# A\n```inline``` code\n- [[yes]]\n"))).toEqual([["A", ["yes"]]]);
  });

  it("skips them in an HTML comment", () => {
    for (const [source, mark, item] of [
      [wiki, "!", "*"],
      [markdown, "#", "-"],
    ] as const) {
      const text = `${mark} A\n<!--\n${mark} Old\n${item} [[no]]\n-->\n${item} [[yes]] <!-- soon -->\n${mark} B\n`;
      expect(shape(source(text))).toEqual([
        ["A", ["yes"]],
        ["B", []],
      ]);
    }
  });

  it("is not fooled by a comment mark in code or one that is never closed", () => {
    expect(shape(markdown("# A\nType `<!--` first.\n# B\n-->\n"))).toHaveLength(2);
    expect(shape(wiki("! A\n<!-- half\n! B\n"))).toHaveLength(2);
  });

  it("moves a comment that starts on a card's line with the card", () => {
    const source = markdown("# A\n- [[Alpha]] <!--\n# no\n-->\n# B\n");
    expect(moveCard(source, card(source, "Alpha"), column(source, "B"), 0)).toBe(
      "# A\n# B\n- [[Alpha]] <!--\n# no\n-->\n",
    );
  });
});

describe("a code block that was never closed", () => {
  it("is closed before a new card or column goes after it", () => {
    for (const [source, mark, fence] of [
      [wiki, "!", "```"],
      [markdown, "#", "~~~~"],
    ] as const) {
      const text = `${mark} Notes\n${fence}\npasted log\n`;
      expect(shape(source(addCard(source(text), column(source(text), "Notes"), "New")))).toEqual([["Notes", ["New"]]]);
      const added = addColumn(source(text), "Done");
      expect(added).toBe(`${mark} Notes\n${fence}\npasted log\n${fence}\n\n${mark} Done\n`);
    }
  });

  it("is closed before a card moves behind it, and a card alone above it stays put", () => {
    const source = wiki("! A\n* [[x]]\n! B\n```\nlog\n");
    const moved = wiki(moveCard(source, card(source, "x"), column(source, "B"), 0));
    expect(shape(moved)).toEqual([
      ["A", []],
      ["B", ["x"]],
    ]);
    const alone = wiki("! A\n* [[x]]\n```\nlog\n");
    expect(moveCard(alone, card(alone, "x"), column(alone, "A"), 0)).toBe(alone.text);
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

  it("keeps every column when a higher heading moves before a deeper one", () => {
    for (const [source, mark] of [
      [wiki, "!"],
      [markdown, "#"],
    ] as const) {
      const text = `${mark}${mark}.wide Backlog\n\n${mark} Sprint\n`.replace(source === markdown ? ".wide" : "", "");
      const moved = moveColumn(source(text), column(source(text), "Sprint"), 0);
      expect(shape(source(moved)).map(([name]) => name)).toEqual(["Sprint", "Backlog"]);
      expect(moved).toBe(`${mark} Sprint\n\n${mark}${source === wiki ? ".wide" : ""} Backlog\n`);
    }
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

describe("the text after a card's link", () => {
  const note = (source: BoardSource) => parseBoard(source).columns[0].cards[0].note;

  it.each([
    ["by ''Friday'' with [[Ana|Call Ana]]", "by Friday with Ana"],
    ["//soon//, see https://a.example/x", "soon, see https://a.example/x"],
    ["2. floor, 3 * 4", "2. floor, 3 * 4"],
    ["`''as typed''`", "''as typed''"],
    ["{{Other}}", "{{Other}}"],
  ])("reads %s without its marks in wikitext", (text, expected) => {
    expect(note(wiki(`! A\n* [[x]] ${text}\n`))).toBe(expected);
  });

  it.each([
    ["by **Friday** with [Ana](<#Call Ana>)", "by Friday with Ana"],
    ["see [the site](https://a.example/x)", "see the site"],
    ["\\*not\\* bold, 2\\. floor", "*not* bold, 2. floor"],
    ["`**as typed** \\*`", "**as typed** \\*"],
  ])("reads %s without its marks in Markdown", (text, expected) => {
    expect(note(markdown(`# A\n\n- [[x]] ${text}\n`))).toBe(expected);
  });

  it("keeps the lines under the card apart", () => {
    expect(note(wiki("! A\n* [[x]] ''one''\n** //two//\n"))).toBe("one\ntwo");
  });
});

describe("a Markdown board as it is written", () => {
  it("shows names and card text without backslashes, and keeps them in code", () => {
    const source = markdown("# To\\_do \\[2026\\]\n- [[Alpha]] ask\\_sam \\*soon\\* `a\\_b`\n  file\\_name.txt\n");
    const [first] = parseBoard(source).columns;
    expect(first.name).toBe("To_do [2026]");
    expect(first.cards[0].note).toBe("ask_sam *soon* a\\_b\nfile_name.txt");
  });

  it("keeps a column name through add and rename", () => {
    const name = "a_b [c] *d* <e> & `f` \\g | ~h~";
    const added = markdown(addColumn(markdown(""), name));
    expect(added.text).toContain("a\\_b \\[c\\]");
    expect(parseBoard(added).columns[0].name).toBe(name);
    const renamed = markdown(renameColumn(markdown("# A\n"), column(markdown("# A\n"), "A"), name));
    expect(parseBoard(renamed).columns[0].name).toBe(name);
    expect(addColumn(wiki(""), name)).toBe(`! ${name.replace("<e>", "&lt;e>")}\n`);
  });

  it("leaves a heading alone when its column is renamed to the name it shows", () => {
    for (const source of [markdown("#  **Done** and [docs](#x) a\\_b\n"), wiki("!!  [[Project]] tasks\n")]) {
      const [{ key, name }] = parseBoard(source).columns;
      expect(renameColumn(source, key, name), source.type).toBe(source.text);
    }
  });

  it.each([
    ["**Done**", "**Doing**", "**Doing**"],
    ["**Done** and [docs](#x) a\\_b", "**Done** and [docs](#x) a_c*", "**Done** and [docs](#x) a\\_c\\*"],
    ["See [docs](<#My docs>)", "Read [docs](<#My docs>)", "Read [docs](<#My docs>)"],
    ["Use `a_b` now", "Use `a_c_b` now", "Use `a_c_b` now"],
    ["**Done**", "Plan *b*", "Plan \\*b*"],
    ["aa \\*", "a \\*", "a \\\\\\*"],
  ])("keeps the formatting of %s when it becomes %s", (heading, name, expected) => {
    const source = markdown(`# ${heading}\n- [[x]]\n`);
    const renamed = markdown(renameColumn(source, parseBoard(source).columns[0].key, name));
    expect(renamed.text).toBe(`# ${expected}\n- [[x]]\n`);
    expect(parseBoard(renamed).columns[0].name).toBe(name);
  });

  it("reads cards in a list indented by up to 3 spaces, with deeper lines nested", () => {
    for (const pad of [" ", "  ", "   "]) {
      const source = markdown(`# A\n${pad}- [[x]]\n${pad}  - [[in x]]\n\n${pad}  more\n${pad}- [[y]]\n`);
      expect(shape(source), pad).toEqual([["A", ["x", "y"]]]);
      expect(parseBoard(source).columns[0].cards[0].note).toBe("in x\nmore");
    }
    expect(shape(markdown("# A\n    - [[code]]\n"))).toEqual([["A", []]]);
    expect(shape(markdown("# A\n- plain\n  - [[under plain]]\n"))).toEqual([["A", []]]);
    expect(shape(markdown("# A\n- [[x]]\n more\n  - [[in x]]\n"))).toEqual([["A", ["x"]]]);
  });

  it("keeps a deeper list line with its card also after a blank line", () => {
    const source = markdown("# A\n  - [[x]]\n\n   - [[in x]]\n# B\n");
    expect(moveCard(source, card(source, "x"), column(source, "B"), 0)).toBe("# A\n# B\n  - [[x]]\n\n   - [[in x]]\n");
  });

  it("leaves a code block outside the list item where it is", () => {
    const source = markdown("# A\n  - [[x]]\n   ```\n# B\n   ```\n# C\n");
    expect(moveCard(source, card(source, "x"), column(source, "C"), 0)).toBe(
      "# A\n   ```\n# B\n   ```\n# C\n  - [[x]]\n",
    );
  });

  it("keeps the indent of a card that is relinked or moved", () => {
    const source = markdown("# A\n  - [[Old]] soon\n    note\n# B\n");
    expect(relinkCards(source, "Old", "New")).toBe("# A\n  - [New](<#New>) soon\n    note\n# B\n");
    expect(moveCard(source, card(source, "Old"), column(source, "B"), 0)).toBe(
      "# A\n# B\n  - [[Old]] soon\n    note\n",
    );
  });

  it("takes the indent of the list a card goes into, so no card ends up inside another", () => {
    const source = markdown("# A\n  - [[x]]\n    note\n# B\n- [[y]]\n# C\n- plain\n");
    const toB = (index: number) => moveCard(source, card(source, "x"), column(source, "B"), index);
    expect(toB(1)).toBe("# A\n# B\n- [[y]]\n- [[x]]\n  note\n# C\n- plain\n");
    expect(shape(markdown(toB(0)))[1][1]).toEqual(["x", "y"]);
    const back = markdown(moveCard(source, card(source, "y"), column(source, "A"), 0));
    expect(shape(back)[0][1]).toEqual(["y", "x"]);
    expect(back.text).toContain("# A\n  - [[y]]\n  - [[x]]\n");
    expect(shape(markdown(moveCard(source, card(source, "x"), column(source, "C"), 0)))[2][1]).toEqual(["x"]);
    expect(addCard(source, column(source, "A"), "z")).toContain("    note\n  - [<z>](<#z>)".replace("<z>", "z"));
  });

  it("reads a destination with escaped or balanced parentheses", () => {
    const source = markdown(
      "# A\n- [Meeting (Mon)](#Meeting%20\\(Mon\\)) at 9\n- [Call (Ana)](#Call%20(Ana))\n- [(x](#\\(x)\n",
    );
    expect(shape(source)).toEqual([["A", ["Meeting (Mon)", "Call (Ana)", "(x"]]]);
    expect(parseBoard(source).columns[0].cards.map((entry) => entry.note)).toEqual(["at 9", "", ""]);
    expect(relinkCards(source, "Meeting (Mon)", "Standup")).toContain("- [Standup](<#Standup>) at 9");
  });

  it("reads a code block in a card of an indented list as code, also after a move", () => {
    const code = "  ```\n  <!-- C:\\_dir\n  ```\n";
    for (const pad of ["  ", "   "]) {
      const fence = code.replace(/^ {2}/gm, `${pad}  `);
      const source = markdown(`# A\n${pad}- [[x]]\n${fence}# B\n${pad}- [[y]]\n# C\n- [[z]] see -->\n`);
      const moved = markdown(moveCard(source, card(source, "x"), column(source, "B"), 0));
      for (const board of [source, moved]) {
        expect(
          shape(board).map(([name]) => name),
          board.text,
        ).toEqual(["A", "B", "C"]);
        const [x] = parseBoard(board)
          .columns.flatMap((entry) => entry.cards)
          .filter((entry) => entry.title === "x");
        expect(x.note, board.text).toBe("```\n<!-- C:\\_dir\n```");
      }
    }
  });
});

describe("a card for a note whose title ends in a space", () => {
  it("links to that note in Markdown", () => {
    const text = addCard(markdown("# A\n"), column(markdown("# A\n"), "A"), "trail  ");
    expect(text).toContain("(<#trail%20%20>)");
    expect(shape(markdown(text))).toEqual([["A", ["trail  "]]]);
  });
});

describe("a card moved in and out of a column with text", () => {
  const round = (source: BoardSource, to: string) => {
    const inside = { ...source, text: moveCard(source, card(source, "x"), column(source, to), 0) };
    return { ...inside, text: moveCard(inside, card(inside, "x"), column(inside, "A"), 0) };
  };

  it("leaves no blank lines behind", () => {
    const start = "! A\n* [[x]]\n\n! B\nsome text\n\n! C\n";
    let source = wiki(start);
    for (let pass = 0; pass < 3; pass++) source = round(round(source, "B"), "C");
    expect(source.text).toBe(start);
  });

  it.each([
    ["several blank lines", "! A\n* [[x]]\n! B\nsome text\n\n\n\n! C\n"],
    ["the end of the text, after a blank line", "! A\n* [[x]]\n! B\nsome text\n\n"],
    ["CRLF line endings", "! A\r\n* [[x]]\r\n! B\r\nsome text\r\n\r\n! C\r\n"],
  ])("gives back the same text: %s", (_name, start) => {
    expect(round(round(wiki(start), "B"), "B").text).toBe(start);
  });

  it.each([
    ["the end of the text", "! A\n* [[x]]\n! B\nsome text\n"],
    ["CRLF line endings at the end", "! A\r\n* [[x]]\r\n! B\r\nsome text\r\n"],
    ["an open code block", "! A\n* [[x]]\n! B\n```\nlog\n"],
  ])("grows the text only the first time: %s", (_name, start) => {
    const once = round(wiki(start), "B");
    expect(round(round(once, "B"), "B").text).toBe(once.text);
    expect(once.text).not.toMatch(/\n\n\n/);
  });

  it.each([
    ["no final newline", "! A\n* [[x]]\n! B\nsome text"],
    ["an open code block without a final newline", "! A\n* [[x]]\n! B\n```\nlog"],
  ])("stops growing after the second time: %s", (_name, start) => {
    const twice = round(round(wiki(start), "B"), "B");
    expect(round(round(twice, "B"), "B").text).toBe(twice.text);
    expect(twice.text).not.toMatch(/\n\n\n/);
  });

  it.each([
    ["LF", "\n"],
    ["CRLF", "\r\n"],
  ])("keeps the final %s when the card ends the board", (_name, end) => {
    const source = wiki(["! A", "* [[x]]", "! B", "some text", ""].join(end));
    const moved = moveCard(source, card(source, "x"), column(source, "B"), 0);
    expect(moved.endsWith(`* [[x]]${end}`), JSON.stringify(moved)).toBe(true);
    const added = addCard(source, column(source, "B"), "y");
    expect(added.endsWith(`* [[y]]${end}`), JSON.stringify(added)).toBe(true);
  });

  it("is neither part of the text above nor swallows the heading below", async () => {
    const tw = createRequire(import.meta.url)("tiddlywiki").TiddlyWiki();
    tw.boot.argv = ["+plugins/tiddlywiki/markdown", "--version"];
    await new Promise<void>((resolve) => tw.boot.boot(resolve));
    for (const [type, mark, item] of [
      ["", "!", "*"],
      [MARKDOWN, "#", "-"],
    ]) {
      for (const tail of [`\n\n${mark} C\n`, `\n\n\n${mark} C\n`, "\n", "\n\n", ""]) {
        const source = { type, text: `${mark} A\n${item} [[x]]\n${mark} B\nsome text${tail}` };
        const text = moveCard(source, card(source, "x"), column(source, "B"), 0);
        const html: string = tw.wiki.renderText("text/html", type || "text/vnd.tiddlywiki", text);
        expect(html.replace(/\s+(class|href)="[^"]*"/g, ""), text).toMatch(
          /some text\s*<\/p>\s*<ul>\s*<li>\s*<a>x<\/a>/,
        );
        expect(html.match(/<h1/g), text).toHaveLength(tail.includes("C") ? 3 : 2);
      }
    }
  });
});

/** @vitest-environment node (boots real TiddlyWiki) */
describe("a column name in a wikitext board", () => {
  type Tw = {
    boot: { argv: string[]; boot(done: () => void): void };
    wiki: { renderText(output: string, type: string, text: string): string };
  };
  const boot = async () => {
    const tw = createRequire(import.meta.url)("tiddlywiki").TiddlyWiki() as Tw;
    tw.boot.argv = ["+plugins/tiddlywiki/markdown", "--version"];
    await new Promise<void>((resolve) => tw.boot.boot(resolve));
    return (text: string, type: string) => tw.wiki.renderText("text/html", type, text);
  };
  const decoded = (html: string) =>
    html
      .replace(/<[^>]*>/g, "")
      .replace(/&lt;/g, "<")
      .replace(/&gt;/g, ">")
      .replace(/&quot;/g, '"')
      .replace(/&amp;/g, "&");
  const shown = (html: string) => {
    const headings = [...html.matchAll(/<h1[^>]*>(.*?)<\/h1>/g)];
    expect(headings.map((match) => match[0]).join("")).toBe(html);
    return headings.map((match) => decoded(match[1]));
  };
  const names = [
    "<later>",
    "<<now>>",
    "a < b",
    "<!x>",
    '<$text text="x"/>',
    "{{Secret}}",
    "{{{ [tag[x]] }}}",
    "a &lt; b",
    "&nbsp;",
    "''<b>'' and `<i>` {x}",
  ];

  it.each(names)("renders %s as typed, when added and when renamed", async (name) => {
    const render = await boot();
    const added = wiki(addColumn(wiki(addColumn(wiki(""), name)), "Done"));
    const renamed = wiki(renameColumn(wiki("! A\n\n! Done\n"), column(wiki("! A\n"), "A"), name));
    for (const source of [added, renamed]) {
      expect(shape(source).map(([entry]) => entry)).toEqual([name, "Done"]);
      const text = name.replace(/''|`/g, "");
      expect(shown(render(source.text, "text/vnd.tiddlywiki"))).toEqual([text, "Done"]);
    }
  });

  it.each(["<later>", "<<now>>", "{{Secret}}", "a < b", "a &lt; b", "a {x}} b"])(
    "keeps %s through Markdown storage",
    async (name) => {
      const render = await boot();
      const source = addColumn(wiki(addColumn(wiki(""), name)), "Done");
      const stored = markdownStorageFields("Plan", { text: source }, render);
      expect(stored).not.toBeNull();
      expect(shape(markdown(stored!.text)).map(([entry]) => entry)).toEqual([name, "Done"]);
    },
  );

  it.each([
    ["<later>", "later", "! later"],
    ["later", "<later>", "! &lt;later>"],
    ["a < b", "a < c", "! a &lt; c"],
    ["''<b>'' next", "''<i>'' next", "! ''&lt;i>'' next"],
    ["{x}}", "{{x}}", "! &#123;&#123;x&#125;&#125;"],
    ["a lt;", "a &lt;", "! a &amp;lt;"],
    ["a >> b", "a >> c", "! a >> c"],
  ])("is renamed from %s to %s", (from, to, expected) => {
    const added = wiki(addColumn(wiki(""), from));
    const renamed = wiki(renameColumn(added, parseBoard(added).columns[0].key, to));
    expect(renamed.text).toBe(`${expected}\n`);
    expect(parseBoard(renamed).columns[0].name).toBe(to);
  });

  it("is written as typed where TiddlyWiki already reads it so", () => {
    for (const name of ["R&D", "a & b", "`<br>`", "[[a <b>]]", "a >> b", "a }} b"]) {
      expect(addColumn(wiki(""), name), name).toBe(`! ${name}\n`);
    }
  });

  it("leaves markup written by hand, and card text, as they are", () => {
    const source = wiki('! <$text text="x"/>\n* [[A]] &lt; b\n\n! <<now>>\n');
    expect(shape(source).map(([name]) => name)).toEqual(['<$text text="x"/>', "<<now>>"]);
    expect(parseBoard(source).columns[0].cards[0].note).toBe("&lt; b");
    const moved = moveColumn(source, parseBoard(source).columns[1].key, 0);
    expect(moved).toBe('! <<now>>\n\n! <$text text="x"/>\n* [[A]] &lt; b\n');
  });
});

describe("a column's description", () => {
  const describeIt = (source: BoardSource, name: string, text: string) =>
    describeColumn(source, column(source, name), text);

  it.each([
    ["above its cards", wiki("! A\n* [[x]]\n\n! B\n"), "A", "Max 3", "! A\nMax 3\n\n* [[x]]\n\n! B\n"],
    ["in an empty column", wiki("! A\n\n! B\n"), "A", "Max 3", "! A\nMax 3\n\n! B\n"],
    ["in an empty last column", wiki("! A\n\n! B\n"), "B", "Max 3", "! A\n\n! B\nMax 3\n"],
    ["without a last newline", wiki("! A"), "A", "Max 3", "! A\nMax 3\n"],
    ["after a blank line", markdown("# A\n\n- [[x]]\n"), "A", "Max 3", "# A\n\nMax 3\n\n- [[x]]\n"],
    ["with CRLF", wiki("! A\r\n* [[x]]\r\n"), "A", "a\nb", "! A\r\na\r\nb\r\n\r\n* [[x]]\r\n"],
    ["with a list", markdown("# A\n- [[x]]\n"), "A", "- one\n- two", "# A\n- one\n- two\n\n- [[x]]\n"],
    ["with a smaller heading", wiki("! A\n* [[x]]\n"), "A", "!! Rules", "! A\n!! Rules\n\n* [[x]]\n"],
  ])("is written %s, and removed again", (_name, source, name, text, expected) => {
    const described = describeIt(source, name, text);
    expect(described).toBe(expected);
    const next = { ...source, text: described };
    expect(parseBoard(next).columns.find((entry) => entry.name === name)?.text).toBe(text);
    const removed = { ...source, text: describeIt(next, name, "  ") };
    expect(shape(removed)).toEqual(shape(source));
    expect(parseBoard(removed).columns.every((entry) => !entry.text)).toBe(true);
  });

  it("replaces text around the cards, and keeps the cards with what is under them", () => {
    const source = wiki("! A\nOld\n\n* [[x]] note\n** nested\n\nBetween\n\n* [[y]]\n\nAfter\n\n! B\nOther\n");
    const next = wiki(describeIt(source, "A", "New"));
    expect(shape(next)).toEqual(shape(source));
    expect(parseBoard(next).columns.map((entry) => entry.text)).toEqual(["New", "Other"]);
    expect(parseBoard(next).columns[0].cards[0].note).toBe("note\nnested");
  });

  it("changes nothing when it is saved as it was, or its column is gone", () => {
    const source = wiki("! A\n* [[x]]\n\nAfter\n");
    expect(describeIt(source, "A", "After\n")).toBe(source.text);
    expect(describeColumn(source, "0:Gone", "New")).toBe(source.text);
  });

  it.each([
    ["wikitext", wiki("! A\n* [[x]]\n\n! B\n"), "one\n! two\n```\n! code\n```", "one\n!! two\n```\n! code\n```"],
    ["Markdown", markdown("## A\n\n- [[x]]\n\n## B\n"), "# one\n\n## two", "### one\n\n#### two"],
  ])("keeps its headings below the column's in %s", (_name, source, text, expected) => {
    const next = { ...source, text: describeIt(source, "A", text) };
    expect(shape(next)).toEqual(shape(source));
    expect(parseBoard(next).columns[0].text).toBe(expected);
  });

  it("turns list lines that start with a link into cards above the others", () => {
    const next = wiki(describeIt(wiki("! A\n* [[x]]\n"), "A", "See:\n* [[y]]\n* plain"));
    expect(shape(next)).toEqual([["A", ["y", "x"]]]);
    expect(parseBoard(next).columns[0].text).toBe("See:\n* plain");
  });

  it.each([
    ["code block", wiki("! A\n* [[x]]\n"), "```\ncode"],
    ["code block in the last column", markdown("# A\n"), "~~~\ncode"],
    ["comment", wiki("! A\n* [[x]]\n\n! B\n<!-- b -->\n* [[y]]\n"), "<!-- a"],
  ])("closes an open %s, so that it hides no card", (_name, source, text) => {
    const next = { ...source, text: describeIt(source, "A", text) };
    expect(next.text).toContain(text);
    expect(shape(next)).toEqual(shape(source));
    expect(parseBoard(next).openFence).toBeUndefined();
  });
});

describe("a Markdown heading that ends in # signs", () => {
  const board = markdown("## To do ##\n\n- [[x]]\n\n## Done #  \n\n## C#\n\n## D \\#\n");

  it("names its column without them", () => {
    expect(shape(board)).toEqual([
      ["To do", ["x"]],
      ["Done", []],
      ["C#", []],
      ["D #", []],
    ]);
  });

  it("keeps them when the column is renamed or moved", () => {
    const renamed = renameColumn(board, column(board, "To do"), "Next");
    expect(renamed.split("\n")[0]).toBe("## Next ##");
    expect(moveColumn(board, column(board, "To do"), 1)).toContain("## To do ##\n\n- [[x]]\n");
  });

  it.each(["C #", "##", "a # b ##", "C#"])("keeps a column called %s", (name) => {
    expect(parseBoard(markdown(addColumn(markdown(""), name))).columns[0].name).toBe(name);
    for (const from of ["# A\n", "# C #a\n", "# A #\n"]) {
      const source = markdown(from);
      const renamed = renameColumn(source, parseBoard(source).columns[0].key, name);
      expect(parseBoard(markdown(renamed)).columns[0].name).toBe(name);
    }
  });
});
