// @vitest-environment node
import { createRequire } from "node:module";
import { beforeAll, describe, expect, it } from "vitest";

import { readRichNote } from "../Editor";
import { parseWikitextToDoc } from "./parseWikitext";
import { serializeDocToWikitext } from "./serializeWikitext";
import { wikitextToMarkdown } from "./toMarkdown";
import type { WikiNodeJSON } from "./types";

type Tw = { boot: { argv: string[]; boot(callback: () => void): void } };

beforeAll(async () => {
  const tw = createRequire(import.meta.url)("tiddlywiki").TiddlyWiki() as Tw;
  tw.boot.argv = ["--version"];
  await new Promise<void>((resolve) => tw.boot.boot(resolve));
  const { window } = new (createRequire(import.meta.url)("jsdom").JSDOM)("");
  Object.assign(globalThis, {
    $tw: tw,
    window,
    document: window.document,
    Node: window.Node,
  });
});

const listsWithBulletsAsDashTasksAsOAndDoneAsX = (nodes: WikiNodeJSON[] = []): string =>
  nodes
    .map((node) => {
      if (node.type === "paragraph") return (node.content ?? []).map((child) => child.text).join("");
      const inner = listsWithBulletsAsDashTasksAsOAndDoneAsX(node.content);
      if (node.type === "listItem") return `- ${inner};`;
      if (node.type === "taskItem") return `${node.attrs?.checked ? "x" : "o"} ${inner};`;
      return `${node.type.replace("List", "")}(${inner})`;
    })
    .join("");

const CASES: [name: string, text: string, shape: string][] = [
  ["a task then a bullet", "* [ ] a\n* b", "task(o a;)bullet(- b;)"],
  ["a bullet then a task", "* a\n* [x] b", "bullet(- a;)task(x b;)"],
  ["alternating items", "* a\n* [ ] b\n* c\n* [x] d", "bullet(- a;)task(o b;)bullet(- c;)task(x d;)"],
  ["both inside one item", "* a\n** [ ] b\n** c", "bullet(- atask(o b;)bullet(- c;);)"],
  ["a bullet then a task inside a task", "* [ ] a\n** b\n** [ ] c", "task(o abullet(- b;)task(o c;);)"],
  [
    "both at the third depth",
    "* a\n** b\n*** c\n*** [ ] d\n*** e",
    "bullet(- abullet(- bbullet(- c;)task(o d;)bullet(- e;););)",
  ],
  ["children on each side of a split", "* [ ] a\n** b\n* c\n** [ ] d", "task(o abullet(- b;);)bullet(- ctask(o d;);)"],
  ["numbered neighbours", "# one\n* a\n* [ ] b\n# two", "ordered(- one;)bullet(- a;)task(o b;)ordered(- two;)"],
  ["a mix under a number", "# one\n#* [ ] a\n#* b", "ordered(- onetask(o a;)bullet(- b;);)"],
  ["a mix in a quote", "> q\n>* [ ] a\n>* b", "blockquote(qtask(o a;)bullet(- b;))"],
  ["lists apart by a blank line", "* a\n\n* [ ] b\n\n* c", "bullet(- a;)task(o b;)bullet(- c;)"],
  ["an empty task", "* [ ]", "task(o ;)"],
  ["empty tasks, open and done", "* [ ] a\n* [ ]\n* [x]", "task(o a;o ;x ;)"],
  ["an empty task with a child", "* [ ]\n** b", "task(o bullet(- b;);)"],
  ["a done task", "* [x] a", "task(x a;)"],
  ["text that is no task", "* [ ]a\n* [y] b\n* [X] c\n* []", "bullet(- [ ]a;- [y] b;- [X] c;- [];)"],
];

const WRAPS: [name: string, wrap: (text: string) => string][] = [
  ["on its own", (text) => text],
  ["in a quoteblock", (text) => `<<<\n${text}\n<<<`],
  ["in a widget", (text) => `<$reveal>\n${text}\n</$reveal>`],
  ["between paragraphs", (text) => `Before\n\n${text}\n\nAfter`],
];

const withBlankLinesAroundNumberedListsAsBefore = (source: string) =>
  source.replace("# one\n* a", "# one\n\n* a").replace("b\n# two", "b\n\n# two");

describe("task and bullet items next to each other", () => {
  it.each(CASES)("opens %s", (_name, text, expected) => {
    expect(listsWithBulletsAsDashTasksAsOAndDoneAsX(parseWikitextToDoc(text).content)).toBe(expected);
  });

  describe.each(WRAPS)("%s", (_where, wrap) => {
    it.each(CASES)("saves %s as it was, also through the editor", (_name, text) => {
      const source = wrap(text);
      const expected = withBlankLinesAroundNumberedListsAsBefore(source);
      expect(serializeDocToWikitext(parseWikitextToDoc(source))).toBe(expected);
      expect(readRichNote("Note", { text: source })?.text).toBe(expected);
    });
  });

  it("saves tasks as tasks after the editor has held them", () => {
    const note = readRichNote("Note", { text: "* a\n** [ ] b\n** c" });
    expect(JSON.stringify(note?.content)).toContain('"taskItem"');
  });

  it.each(["* a\n* [ ] b", "* [ ] a\n* b", "* a\n** [ ] b\n** c", "* [ ]", "* [ ] a\n* [x]"])(
    "keeps %j as wikitext, because the Markdown editor would lose its tasks",
    (text) => {
      expect(wikitextToMarkdown(text)).toBeNull();
    },
  );
});
