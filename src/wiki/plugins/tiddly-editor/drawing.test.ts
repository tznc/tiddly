import { Editor as TiptapEditor } from "@tiptap/core";
import StarterKit from "@tiptap/starter-kit";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { createElement } from "react";
import { afterEach, describe, expect, it } from "vitest";
import { EXCALIDRAW_TYPE, parseScene } from "../tiddly-excalidraw/excalidraw-core";
import { noteExtensions, SLASH_ITEMS } from "./Editor";
import { createDrawingTiddler, drawingsAvailable, hideDrawingWhenUnavailable } from "./drawing";
import { Toolbar } from "./Toolbar";
import { serializeDocToWikitext } from "./wikitext/serializeWikitext";
import type { WikiDocJSON } from "./wikitext/types";

type Fields = Record<string, unknown>;

const fakeTw = (titles: string[] = [], parsers: Record<string, unknown> = { [EXCALIDRAW_TYPE]: class {} }) => {
  const store = new Map<string, Fields>(titles.map((title) => [title, { title }]));
  return {
    store,
    Wiki: { parsers },
    Tiddler: class {
      fields: Fields;
      constructor(...parts: Fields[]) {
        this.fields = Object.assign({}, ...parts);
      }
    },
    wiki: {
      tiddlerExists: (title: string) => store.has(title),
      getTiddler: (title: string) => (store.has(title) ? { fields: store.get(title)! } : undefined),
      addTiddler: (tiddler: { fields: Fields }) => store.set(String(tiddler.fields.title), tiddler.fields),
    },
  };
};

const g = globalThis as unknown as { $tw?: ReturnType<typeof fakeTw> };
afterEach(() => {
  delete g.$tw;
});

describe("createDrawingTiddler", () => {
  it("creates an empty drawing tiddler under the first free title", () => {
    const tw = fakeTw(["Drawing"]);
    expect(createDrawingTiddler(tw)).toBe("Drawing 2");
    const fields = tw.store.get("Drawing 2")!;
    expect(fields.type).toBe(EXCALIDRAW_TYPE);
    expect(parseScene(String(fields.text)).elements).toEqual([]);
  });
});

describe("drawingsAvailable", () => {
  it("is true only while the drawings plugin registers its parser", () => {
    expect(drawingsAvailable(fakeTw())).toBe(true);
    expect(drawingsAvailable(fakeTw([], {}))).toBe(false);
  });
});

describe("Drawing slash command", () => {
  it("creates a drawing and inserts its transclusion", () => {
    g.$tw = fakeTw();
    const item = SLASH_ITEMS.find((entry) => entry.id === "drawing");
    expect(item?.title).toBe("Drawing");
    const editor = new TiptapEditor({
      extensions: [StarterKit],
      content: "<p>/draw</p>",
    });
    item!.run(editor, { from: 1, to: 6 });
    expect(editor.getText()).toBe("{{Drawing}}");
    expect(g.$tw.store.get("Drawing")?.type).toBe(EXCALIDRAW_TYPE);
    editor.destroy();
  });
});

describe("hideDrawingWhenUnavailable", () => {
  const items = [{ id: "table" }, { id: "drawing" }];
  it("drops the drawing command while the drawings plugin is disabled", () => {
    expect(hideDrawingWhenUnavailable(items, fakeTw([], {})).map((item) => item.id)).toEqual(["table"]);
    expect(hideDrawingWhenUnavailable(items, fakeTw()).map((item) => item.id)).toEqual(["table", "drawing"]);
  });
});

describe("Drawing slash command with embed nodes", () => {
  it("inserts a live embed node in Markdown tiddlers instead of {{…}} text", async () => {
    const { EmbedBlockSchema } = await import("./markdown-embed");
    g.$tw = fakeTw();
    const editor = new TiptapEditor({
      extensions: [StarterKit, EmbedBlockSchema],
      content: "<p>/draw</p>",
    });
    SLASH_ITEMS.find((entry) => entry.id === "drawing")!.run(editor, {
      from: 1,
      to: 6,
    });
    expect(editor.getJSON().content?.find((node) => node.type === "embedBlock")?.attrs).toEqual({
      title: "Drawing",
      syntax: "curly",
    });
    editor.destroy();
  });
});

const cell = (type: string, text: string) => `<${type}><p>${text}</p></${type}>`;
const TABLE = `<table><tr>${cell("th", "a")}${cell("th", "b")}</tr><tr>${cell("td", "one")}${cell("td", "two")}</tr></table>`;

const slash = (editor: TiptapEditor) => {
  const from = editor.state.selection.from;
  editor.commands.insertContent("/draw");
  SLASH_ITEMS.find((entry) => entry.id === "drawing")!.run(editor, {
    from,
    to: from + 5,
  });
};
const button = (editor: TiptapEditor) => {
  render(createElement(Toolbar, { editor }));
  fireEvent.click(screen.getByRole("button", { name: "Drawing" }));
  cleanup();
};

const insertAfter = (word: string, content: string, markdown: boolean, insert: typeof slash) => {
  g.$tw = fakeTw();
  const editor = new TiptapEditor({
    extensions: noteExtensions("Note", markdown),
    content,
  });
  let end = 0;
  editor.state.doc.descendants((node, pos) => {
    if (node.text === word) end = pos + word.length;
  });
  editor.commands.setTextSelection(end);
  insert(editor);
  const saved = markdown
    ? (editor.storage as unknown as { markdown: { getMarkdown(): string } }).markdown.getMarkdown()
    : serializeDocToWikitext(editor.getJSON() as unknown as WikiDocJSON);
  editor.destroy();
  return saved.trim();
};

describe.each([
  ["slash command", slash],
  ["toolbar button", button],
])("Drawing %s where a note holds only one line", (_path, insert) => {
  it("keeps a Markdown table and writes {{Drawing}} in the cell", () => {
    const table = "| a | b |\n| --- | --- |\n| one | two |";
    expect(insertAfter("one", table, true, insert)).toBe(table.replace("one", "one{{Drawing}}"));
  });

  it.each([
    ["table cell", TABLE, "|!a|!b|\n|one{{Drawing}}|two|"],
    ["list item", "<ul><li><p>one</p></li></ul>", "* one{{Drawing}}"],
    ["quote", "<blockquote><p>one</p></blockquote>", "> one{{Drawing}}"],
  ])("keeps a wikitext %s", (_place, html, expected) => {
    expect(insertAfter("one", html, false, insert)).toBe(expected);
  });
});
