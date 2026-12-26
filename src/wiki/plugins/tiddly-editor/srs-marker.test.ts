// @vitest-environment jsdom
import { beforeAll, describe, expect, it, vi } from "vitest";
import { Editor, Node } from "@tiptap/core";

import { noteExtensions, readRichNote, serializeEditorContent } from "./Editor";
import { serializeDocToWikitext } from "./wikitext/serializeWikitext";
import { parseWikitextToDoc } from "./wikitext/parseWikitext";
import type { WikiDocJSON } from "./wikitext/types";

const M = "<!--srs:ab12-->";
const card = `q :: a ${M}`;
const source = `q :: ab ${M}`;
let editor: Editor;

beforeAll(() => {
  vi.stubGlobal("$tw", { wiki: { parseText: (_type: string, text: string) => ({ tree: [{ type: "text", text }] }) } });
});

const open = (content: string, md: boolean, extra: Node[] = []) => {
  editor?.destroy();
  return (editor = new Editor({
    element: document.body.appendChild(document.createElement("div")),
    extensions: [...noteExtensions("Note", md), ...extra],
    content: md ? content : parseWikitextToDoc(content),
  }));
};
const saved = (md: boolean) =>
  md ? serializeEditorContent(editor) : serializeDocToWikitext(editor.getJSON() as WikiDocJSON);
const at = (needle?: string) => {
  let found = -1;
  editor.state.doc.descendants((node, pos) => {
    if (needle ? node.text?.includes(needle) : node.type.name === "srsMarker")
      found = pos + (needle ? node.text!.indexOf(needle) : 0);
  });
  return found;
};
const press = (key: string, shiftKey = false) =>
  editor.view.someProp("handleKeyDown", (handle) =>
    handle(editor.view, new KeyboardEvent("keydown", { key, shiftKey })),
  );
const select = (from: number, to = from) => editor.commands.setTextSelection({ from, to });
const clipboard = () => new Event("paste") as ClipboardEvent;

const both = [card, `${card} more`, `${card}more`, `q :: a${M}`, `q :: **a** ${M}`, `q \`${M}\` code`];
both.push("```\n" + card + "\n```");
const wikitext = [`* ${card}`, `* [ ] ${card}`, `!! ${card}`, `; question ${M}\n: answer`, `; question\n: answer ${M}`];
wikitext.push(`|${card}|b|`, `|${card} |b|`, `> ${card}`, `''${card}''`, `@@margin-left:2rem;\n${card}\n@@`);
const markdown = [`- ${card}`, `## ${card}`, `| h |\n| --- |\n| ${card} |`, `> ${card}`];

describe("srs marker", () => {
  it.each([
    ...[...both, ...wikitext].map((text) => [text, false] as const),
    ...[...both, ...markdown].map((text) => [text, true] as const),
  ])("saves %j as it was (markdown %s)", (text, md) => {
    open(text, md);
    expect(saved(md).trimEnd()).toBe(text);
    expect(readRichNote("Note", { text, type: md ? "text/x-markdown" : "" })).toBeDefined();
  });

  it.each([false, true])("hides the marker and keeps other comments (markdown %s)", (md) => {
    open(card, md);
    expect(editor.view.dom.textContent).toBe("q :: a");
    open("q <!-- srs:no --> <!--SRS:x-->", md);
    expect(at()).toBe(-1);
    open(`a ${M}  \nb`, true);
    expect(saved(true)).toBe(`a ${M}\\\nb`);
  });

  it("reads a wikitext <br> as part of the card's line", () => {
    open(`q :: ab<br>c ${M}`, false);
    select(8);
    press("Enter");
    expect(saved(false)).toBe(`${source}\n\n<br>c`);
  });

  describe.each([false, true])("editing (markdown %s)", (md) => {
    const expectSaved = (text: string) => expect(saved(md)).toBe(text);

    it("puts typed and pasted text before the marker", () => {
      open(source, md);
      select(at() + 1);
      const { from } = editor.state.selection;
      editor.view.someProp("handleTextInput", (handle) => handle(editor.view, from, from, ".", () => editor.state.tr));
      expectSaved(`q :: ab. ${M}`);
      select(at() + 1);
      editor.view.pasteText("c", clipboard());
      expectSaved(`q :: ab.c ${M}`);
    });

    it("takes the neighbouring character on Backspace and Delete", () => {
      open(source, md);
      select(at() + 1);
      expect(press("Backspace")).toBe(true);
      expectSaved(card);
      open(`${card}bc`, md);
      select(at());
      expect(press("Delete")).toBe(true);
      expectSaved(`${card}c`);
    });

    it("keeps the marker when a range next to it is deleted, and drops it with the whole line", () => {
      open(source, md);
      select(at() - 2, at() + 1);
      press("Backspace");
      expectSaved(`q ::  ${M}`);
      select(1, at() + 1);
      press("Backspace");
      expectSaved("");
      editor.commands.undo();
      expect(saved(md)).toContain(M);
    });

    it.each([
      [0, false, "\n\n"],
      [1, false, "\n\n"],
      [0, true, md ? "\\\n" : "<br>"],
    ])("keeps the marker on the card's line on Enter beside it (%i, shift %s)", (side, shift, between) => {
      open(source, md);
      select(at() + side);
      press("Enter", shift);
      editor.commands.insertContent("c");
      expectSaved(`${source}${between}c`);
    });

    it("keeps the marker with the card when the line is split", () => {
      open(source, md);
      select(at() - 1);
      press("Enter");
      expectSaved(`${card}\n\nb`);
      open(source, md);
      select(1);
      press("Enter");
      expect(saved(md).trim()).toBe(source);
    });

    it("lets an arrow start from the other side of the marker", () => {
      open(source, md);
      select(at() + 1);
      press("ArrowLeft");
      expect(editor.state.selection.from).toBe(at());
      press("ArrowRight");
      expect(editor.state.selection.from).toBe(at() + 1);
      expectSaved(source);
    });

    it("joins lines and keeps the marker", () => {
      open(`${source}\n\nmore`, md);
      select(at() + 1);
      press("Delete");
      expectSaved(`${source}more`);
      open(`${source}\n\nmore`, md);
      select(at() - 1, at() + 5);
      press("Backspace");
      expectSaved(`${card}re`);
    });
  });
});

describe.each([false, true])("srs marker moved by drag or paste (markdown %s)", (md) => {
  const openTwo = () => {
    open(`${card}\n\nmore`, md);
    select(1, at() + 1);
  };
  const fire = (type: "drop" | "paste", clip: string, init: object = {}) => {
    editor.view.posAtCoords = () => ({ pos: editor.state.doc.content.size - 1, inside: -1 });
    const event = Object.assign(new Event(type, { bubbles: true, cancelable: true }), init);
    const data = { getData: (kind: string) => (kind === "text/html" ? clip : ""), files: [] };
    Object.defineProperty(event, type === "drop" ? "dataTransfer" : "clipboardData", { value: data });
    editor.view.dom.dispatchEvent(event);
  };
  const copied = () => editor.view.serializeForClipboard(editor.state.selection.content()).dom.innerHTML;

  it.each([
    ["moves", {}, true],
    ["copies", { ctrlKey: true }, false],
  ])("keeps one marker on a drag that %s the line", (_name, init, moved) => {
    openTwo();
    editor.view.dragging = { slice: editor.state.selection.content(), move: true };
    fire("drop", "", init);
    expect(saved(md)).toContain("moreq :: a");
    expect(saved(md).split(M)).toHaveLength(2);
    expect(saved(md).indexOf(M) > saved(md).indexOf("more")).toBe(moved);
  });

  it("keeps the id on cut and paste, and drops it from a second paste", () => {
    openTwo();
    const clip = copied();
    editor.commands.deleteSelection();
    fire("paste", clip);
    fire("paste", clip);
    expect(saved(md).split(M)).toHaveLength(2);
  });

  it("drops the marker of a drop from elsewhere while the card's line stays selected", () => {
    openTwo();
    fire("drop", copied());
    expect(saved(md)).toContain("moreq :: a");
    expect(saved(md).split(M)).toHaveLength(2);
  });

  it("keeps the marker when a copy is pasted over its own line", () => {
    openTwo();
    fire("paste", copied());
    expect(saved(md)).toBe(`${card}\n\nmore`);
  });
});

const SoftBreak = Node.create({
  name: "softBreak",
  group: "inline",
  inline: true,
  parseHTML: () => [{ tag: "span[data-soft]" }],
  renderHTML: () => ["span", { "data-soft": "" }],
});

describe.each([
  [false, "softBreak"],
  [true, "softBreak"],
  [true, "hardBreak"],
])("srs marker in a paragraph of several lines (markdown %s, %s)", (md, lineEnd) => {
  const openLines = () => {
    open("", md, lineEnd === "softBreak" ? [SoftBreak] : []);
    const content = ["a :: 1", "b :: 2", "c :: 3"].flatMap((question, i) => [
      ...(i ? [{ type: lineEnd }] : []),
      { type: "text", text: question },
      { type: "srsMarker", attrs: { id: `id${i}`, space: " " } },
    ]);
    editor.commands.setContent({ type: "doc", content: [{ type: "paragraph", content }] });
  };
  const lines = () =>
    editor.state.doc.textBetween(0, editor.state.doc.content.size, "\n\n", (node) =>
      node.type.name === "srsMarker" ? `<${node.attrs.id}>` : "\n",
    );
  const remove = (from: number, to: number) => {
    select(from, to);
    if (!press("Backspace")) editor.commands.deleteSelection();
  };

  it.each(["Enter", "Shift-Enter", "paste"])("keeps each card's marker on its line on %s", (key) => {
    openLines();
    select(at("a :: 1") + 6);
    if (key === "paste") editor.view.pasteHTML("<p>x</p><p>y</p>", clipboard());
    else press("Enter", key === "Shift-Enter");
    expect(lines()).toMatch(/^a :: 1(x)?<id0>/);
    expect(lines()).toContain("b :: 2<id1>\nc :: 3<id2>");
  });

  it("takes the markers of the lines that are deleted whole", () => {
    openLines();
    remove(at("b :: 2"), at("b :: 2") + 7);
    expect(lines()).toBe("a :: 1<id0>\n\nc :: 3<id2>");
    openLines();
    remove(at("a :: 1"), at("b :: 2") + 7);
    expect(lines()).toBe("\nc :: 3<id2>");
  });

  it("keeps the first line's marker when a range joins two lines", () => {
    openLines();
    remove(at("a :: 1") + 4, at("b :: 2") + 2);
    expect(lines()).toBe("a ::<id0>:: 2<id1>\nc :: 3<id2>");
  });

  it("removes a line that holds only its marker, and no other marker", () => {
    openLines();
    select(at("b :: 2"), at("b :: 2") + 6);
    editor.commands.deleteSelection();
    select(editor.state.selection.from + 1);
    press("Backspace");
    expect(lines()).toBe("a :: 1<id0>\n\nc :: 3<id2>");
  });
});
