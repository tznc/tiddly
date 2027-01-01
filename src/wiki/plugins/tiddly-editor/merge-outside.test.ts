import { createRequire } from "node:module";
import { getSchema } from "@tiptap/core";
import { EditorState } from "@tiptap/pm/state";
import { afterEach, beforeAll, expect, it, vi } from "vitest";
import { noteExtensions, readRichNote } from "./Editor";
import { mergeOutside } from "./merge-outside";
import { parseWiki, serializeDocToWikitext } from "./wikitext/serializeWikitext";

beforeAll(async () => {
  const dom = { window: globalThis.window, document: globalThis.document };
  Object.assign(globalThis, { window: undefined, document: undefined });
  const tw = createRequire(import.meta.url)("tiddlywiki").TiddlyWiki();
  tw.boot.argv = ["--version"];
  await new Promise<void>((done) => tw.boot.boot(done));
  Object.assign(globalThis, dom, { $tw: tw });
});

afterEach(() => void vi.unstubAllGlobals());

const long = (...changed: [number, string][]) => {
  const lines = Array.from({ length: 300 }, (_, i) => `line ${i}`);
  for (const [at, line] of changed) lines[at] = line;
  return lines.join("\n\n");
};
const table = "|a|b|\n|c|d|";

it.each([
  ["Enter, then a prefix on the next line", "a\n\nb", "a\n\nq\n\nb", "a\n\nz b", "a\n\nq\n\nz b"],
  ["a new item, then the next one changes", "* a\n* b", "* a\n* q\n* b", "* a\n* z b", "* a\n* q\n* z b"],
  ["a filled empty bullet", "* a\n*\n* b", "* a\n* q\n* b", "* a\n*\n* z b", "* a\n* q\n* z b"],
  ["a filled bullet goes outside", "* a\n*\n* b", "* a\n* q\n* b", "* a\n* z b", "* a\n* q\n* z b"],
  ["a join, then a prefix", "one\n\ntwo", "onetwo", "one\n\nz two", "one z two"],
  ["a join, then a suffix", "one\n\ntwo", "onetwo", "one z\n\ntwo", "one z two"],
  ["one of two equal lines goes", "t\n\ns\n\ns\n\ne", "t\n\nsq\n\ns\n\ne", "t\n\ns\n\ne", "t\n\nsq\n\ns\n\ne"],
  ["typing in a rewritten word", "a\n\nbravo", "a\n\nbraqvo", "a\n\nxyz", "a\n\nbraqvo\n\nxyz"],
  ["typing in a deleted line", "a\n\nb\n\nc", "a\n\nb q\n\nc", "a\n\nc", "a\n\nb q\n\nc"],
  ["changes on both sides of typing", "one two three", "one tqwo three", "ONE two THREE", "ONE tqwo THREE"],
  ["a clash above its sub-items", "* bravo\n** u", "* braqvo\n** u", "* xyz\n** u", "* braqvo\n** u\n* xyz"],
  ["a heading level", "! T\n\nb", "! Tq\n\nb", "!! T\n\nb", "!! Tq\n\nb"],
  ["a tick", "* [ ] a\n* [ ] b", "* [ ] aq\n* [ ] b", "* [ ] a\n* [x] b", "* [ ] aq\n* [x] b"],
  ["rows on both sides", table, `${table}\n|q| |`, `${table}\n|e|f|`, `${table}\n|q| |\n|e|f|`],
  ["a column and a cell", table, "|a|b|\n|cq|d|", "|a|b|x|\n|c|d|y|", "|a|b|x|\n|cq|d|y|"],
  ["a quote removed", "<<<\no\n\nt\n<<<", "<<<\no\n\ntq\n<<<", "o\n\nt", "<<<\no\n\ntq\n<<<\n\no\n\nt"],
  ["a word typed into a line I emptied", "* a\n* b", "* a\n*", "* a\n* z b", "* a\n*\n* z b"],
  ["the same change on both sides", "a\n\nb", "a z\n\nbq", "a z\n\nb", "a z\n\nbq"],
  ["lines around typing deleted", "a\n\nb\n\nc", "a\n\nbq\n\nc", "c", "bq\n\nc"],
  ["a mark added outside", "a b", "a b q", "a ''b''", "a ''b'' q"],
  ["my heading level wins", "! T", "!!! T", "!! T", "!!! T"],
  ["two fillings of an empty item", "* a\n*", "* a\n* q r", "* a\n* s", "* a\n* q r\n* s"],
  [
    "two columns added around a typed cell",
    "|b|c<br>d|\n|e|<ul><li>f</li><li>g</li></ul>|",
    "|b|c<br>d|\n|e|<ul><li>f q </li><li>g</li></ul>|\n\nr ",
    "||o b p |c<br>d|\n||e|<ul><li>f</li><li>g</li></ul>|",
    "|||o b p |c<br>d|\n||e|<ul><li>f q </li><li>g</li></ul>|\n\nr",
  ],
  [
    "a paragraph that became a task outside",
    "* [ ] a b\n* [x] c\n\nd e",
    "* [ ] a q b\n* [x] c\n\nd e",
    "* [ ] a b\n* [x] c\n* [ ] d e",
    "* [ ] a q b\n* [x] c\n\nd e\n\n* [ ] a b\n* [x] c\n* [ ] d e",
  ],
  [
    "a clash in an item takes its changed sub-items with it",
    "* b1z b2z b3z b4z\n** same same same\n** b5z b6z b7z same\n* b8z b9z b10z\n\n<<<\nb11z\n\nb12z b13z b14z\n<<<",
    "* b1z b2z b3z b4z\n** same same same\n**\n** q17z b5z b6z b7z same\n* b8z b9z b10z\n\n<<<\nb11z\n\nb12z b13z b14z\n<<<",
    "* b1z b2z b3z b4z<br>same same same\n** b5z b6z b7z same\n* b8z b9z b10z\n\n<<<\nb11z\n\nb12z b13z b14z\n<<<\n\no16z ",
    "* b1z b2z b3z b4z\n** same same same\n**\n** q17z b5z b6z b7z same\n* b1z b2z b3z b4z<br>same same same\n** b5z b6z b7z same\n* b8z b9z b10z\n\n<<<\nb11z\n\nb12z b13z b14z\n<<<\n\no16z",
  ],
  [
    "every line rewritten in a long note",
    long(),
    long([1, "line 1q"]),
    long().replaceAll("line", "row"),
    `${long([1, "line 1q"])}\n\n${long().replaceAll("line", "row")}`,
  ],
  [
    "repeated lines in a long note",
    long([5, "same"], [290, "same"]),
    long([5, "same"], [290, "same"], [20, "line 20q"]),
    long([5, "same"], [290, "same"], [280, "z"]),
    long([5, "same"], [290, "same"], [20, "line 20q"], [280, "z"]),
  ],
  [
    "a line added before a clash",
    "same b\n\n<<<\nc\n\nd e\n<<<\n\nf",
    "same b\n\n<<<\nc\n\nd e\n\nq \n<<<",
    "same b\n\no \n\n<<<\nc\n\nd e\n<<<\n\nf p ",
    "same b\n\no\n\n<<<\nc\n\nd e\n\nq\n<<<\n\n<<<\nc\n\nd e\n<<<\n\nf p",
  ],
  [
    "far apart in a long note",
    long(),
    long([1, "line 1q"]),
    long([298, "line 298 z"]),
    long([1, "line 1q"], [298, "line 298 z"]),
  ],
])("%s", (_name, saved, typed, outside, merged) => {
  vi.stubGlobal(
    "Float32Array",
    class extends Float32Array {
      constructor(cells: number) {
        super(cells);
        expect(cells).toBeLessThan(1e6);
      }
    },
  );
  const schema = getSchema(noteExtensions("Host", false, saved));
  const read = (text: string) =>
    schema.nodeFromJSON(readRichNote("Host", { text, title: "Host", type: "text/vnd.tiddlywiki" })!.content);
  const { tr } = EditorState.create({ doc: read(typed) });
  mergeOutside(tr, read(saved), read(outside));
  tr.doc.check();
  expect(serializeDocToWikitext(tr.doc.toJSON(), parseWiki).trim()).toBe(merged);
});
