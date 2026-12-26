// @vitest-environment jsdom
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { Editor } from "@tiptap/core";

import { noteExtensions, readRichNote, serializeEditorContent } from "./Editor";
import { serializeDocToWikitext } from "./wikitext/serializeWikitext";
import { parseWikitextToDoc } from "./wikitext/parseWikitext";
import type { WikiDocJSON } from "./wikitext/types";

const M = "<!--srs:ab12-->";
let editor: Editor | undefined;

beforeAll(() => {
  vi.stubGlobal("$tw", {
    wiki: { parseText: (_type: string, source: string) => ({ tree: [{ type: "text", text: source }] }) },
  });
});
afterEach(() => editor?.destroy());

const open = (source: string, markdown: boolean) =>
  (editor = new Editor({
    element: document.body.appendChild(document.createElement("div")),
    extensions: noteExtensions("Note", markdown),
    content: markdown ? source : parseWikitextToDoc(source),
  }));
const saved = (markdown: boolean) =>
  markdown ? serializeEditorContent(editor!) : serializeDocToWikitext(editor!.getJSON() as WikiDocJSON);
const shown = () => editor!.state.doc.textBetween(0, editor!.state.doc.content.size, "\n");
const markerAt = () => {
  let at = -1;
  editor!.state.doc.descendants((node, pos) => {
    if (node.type.name === "srsMarker") at = pos;
  });
  return at;
};
const press = (key: string, init: KeyboardEventInit = {}) =>
  editor!.view.someProp("handleKeyDown", (handle) =>
    handle(editor!.view, new KeyboardEvent("keydown", { key, ...init })),
  );

const both = [
  `q :: a ${M}`,
  `q :: a ${M} more`,
  `q :: a ${M}more`,
  `q :: a${M}`,
  `q :: **a** ${M}`,
  `q \`${M}\` code`,
  "```\n" + `q :: a ${M}` + "\n```",
];
const wikitext = [
  `* q :: a ${M}`,
  `* [ ] q :: a ${M}`,
  `!! q :: a ${M}`,
  `; question ${M}\n: answer`,
  `; question\n: answer ${M}`,
  `|q :: a ${M}|b|`,
  `|q :: a ${M} |b|`,
  `> q :: a ${M}`,
  `''q :: a ${M}''`,
  `@@margin-left:2rem;\nq :: a ${M}\n@@`,
];
const markdown = [`- q :: a ${M}`, `## q :: a ${M}`, `| h |\n| --- |\n| q :: a ${M} |`, `> q :: a ${M}`];

describe("srs marker", () => {
  it.each([...both.map((s) => [s, false] as const), ...wikitext.map((s) => [s, false] as const)])(
    "saves wikitext %j as it was",
    (source) => {
      open(source, false);
      expect(saved(false)).toBe(source);
      expect(readRichNote("Note", { text: source })).toBeDefined();
    },
  );

  it.each([...both, ...markdown])("saves Markdown %j as it was", (source) => {
    open(source, true);
    expect(saved(true).trimEnd()).toBe(source);
    expect(readRichNote("Note", { text: source, type: "text/x-markdown" })).toBeDefined();
  });

  it.each([false, true])("hides the marker and keeps other comments (markdown %s)", (md) => {
    open(`q :: a ${M}`, md);
    expect(shown()).toBe("q :: a");
    expect(editor!.view.dom.textContent).toBe("q :: a");
    editor!.destroy();
    open("q <!-- srs:no --> <!--SRS:x-->", md);
    expect(markerAt()).toBe(-1);
  });

  it("keeps the marker before trailing hard break spaces", () => {
    open(`a ${M}  \nb`, true);
    expect(saved(true)).toBe(`a ${M}\\\nb`);
  });

  describe.each([false, true])("editing (markdown %s)", (md) => {
    const source = `q :: ab ${M}`;

    it("types before and after the marker", () => {
      open(source, md);
      editor!.commands.insertContentAt(markerAt(), "c");
      expect(saved(md)).toBe(`q :: abc ${M}`);
      editor!.commands.insertContentAt(markerAt() + 1, "d");
      expect(saved(md)).toBe(`q :: abc ${M}d`);
    });

    it("puts typed and pasted text before the marker", () => {
      open(source, md);
      editor!.commands.setTextSelection(markerAt() + 1);
      const { from } = editor!.state.selection;
      editor!.view.someProp("handleTextInput", (handle) =>
        handle(editor!.view, from, from, ".", () => editor!.state.tr),
      );
      expect(saved(md)).toBe(`q :: ab. ${M}`);
      editor!.commands.setTextSelection(markerAt() + 1);
      editor!.view.pasteText("c", new Event("paste") as ClipboardEvent);
      expect(saved(md)).toBe(`q :: ab.c ${M}`);
    });

    it.each([0, 1])("keeps the marker on the card's line on a paste of lines beside it (%i)", (side) => {
      open(source, md);
      editor!.commands.setTextSelection(markerAt() + side);
      editor!.view.pasteHTML("<p>c</p><p>d</p>", new Event("paste") as ClipboardEvent);
      expect(saved(md)).toBe(`q :: ab ${M}c\n\nd`);
    });

    it("takes the neighbouring character on Backspace and Delete", () => {
      open(source, md);
      editor!.commands.setTextSelection(markerAt() + 1);
      expect(press("Backspace")).toBe(true);
      expect(saved(md)).toBe(`q :: a ${M}`);
      editor!.destroy();
      open(`q :: a ${M}bc`, md);
      editor!.commands.setTextSelection(markerAt());
      expect(press("Delete")).toBe(true);
      expect(saved(md)).toBe(`q :: a ${M}c`);
    });

    it("keeps the marker when a range next to it is deleted, and drops it with the whole line", () => {
      open(source, md);
      editor!.commands.setTextSelection({ from: markerAt() - 2, to: markerAt() + 1 });
      press("Backspace");
      expect(saved(md)).toBe(`q ::  ${M}`);
      editor!.commands.setTextSelection({ from: 1, to: markerAt() + 1 });
      press("Backspace");
      expect(saved(md)).toBe("");
      editor!.commands.undo();
      expect(saved(md)).toContain(M);
    });

    it.each([0, 1])("keeps the marker on the card's line on Enter beside it (%i)", (side) => {
      open(source, md);
      editor!.commands.setTextSelection(markerAt() + side);
      press("Enter");
      editor!.commands.insertContent("next");
      expect(saved(md)).toBe(`q :: ab ${M}\n\nnext`);
    });

    it("keeps the marker with the card when the line is split", () => {
      open(source, md);
      editor!.commands.setTextSelection(markerAt() - 1);
      press("Enter");
      expect(saved(md)).toBe(`q :: a ${M}\n\nb`);
      editor!.destroy();
      open(source, md);
      editor!.commands.setTextSelection(1);
      press("Enter");
      expect(saved(md).trim()).toBe(source);
    });

    it("keeps the marker on the first line on Shift+Enter", () => {
      open(source, md);
      editor!.commands.setTextSelection(markerAt());
      press("Enter", { shiftKey: true });
      editor!.commands.insertContent("c");
      expect(saved(md)).toBe(md ? `q :: ab ${M}\\\nc` : `q :: ab ${M}<br>c`);
    });

    it("lets an arrow start from the other side of the marker", () => {
      open(source, md);
      editor!.commands.setTextSelection(markerAt() + 1);
      press("ArrowLeft");
      expect(editor!.state.selection.from).toBe(markerAt());
      press("ArrowRight");
      expect(editor!.state.selection.from).toBe(markerAt() + 1);
      expect(saved(md)).toBe(source);
    });

    it("joins lines and keeps the marker", () => {
      open(`${source}\n\nmore`, md);
      editor!.commands.setTextSelection(markerAt() + 1);
      press("Delete");
      expect(saved(md)).toBe(`${source}more`);
      editor!.destroy();
      open(`more\n\n${source}`, md);
      editor!.commands.setTextSelection(7);
      press("Backspace");
      expect(saved(md)).toBe(`more${source}`);
    });

    it("drops a pasted id that the note has, and keeps a moved one", () => {
      open(source, md);
      const slice = editor!.state.doc.slice(0, editor!.state.doc.content.size);
      const paste = () =>
        editor!.view.someProp("transformPasted", (transform) => transform(slice, editor!.view, false))!;
      editor!.commands.setTextSelection(editor!.state.doc.content.size - 1);
      expect(JSON.stringify(paste().content.toJSON())).not.toContain("srsMarker");
      editor!.commands.setContent("");
      expect(JSON.stringify(paste().content.toJSON())).toContain("srsMarker");
    });

    it("comes back from the clipboard HTML as it was", () => {
      open(source, md);
      const html = editor!.getHTML();
      editor!.commands.setContent("");
      editor!.view.pasteHTML(html, new Event("paste") as ClipboardEvent);
      expect(markerAt()).toBeGreaterThan(0);
    });
  });
});
