import { createElement } from "react";
import { cleanup, render } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { Editor as TiptapEditor } from "@tiptap/core";
import StarterKit from "@tiptap/starter-kit";

import Editor, {
  canOpenSlashCommand,
  filterSlashItems,
  isReadonlyEditor,
  keepWikiLinks,
  nextSlashIndex,
  noteExtensions,
  SLASH_ITEMS,
  WIKITEXT_SLASH_ITEMS,
} from "./Editor";
import { wikitextExtensions } from "./wikitext/extensions";
import { serializeDocToWikitext } from "./wikitext/serializeWikitext";
import { isTableToolbarActive } from "./TableToolbar";

describe("tiddly-editor slash helpers", () => {
  it("filters slash items by case-insensitive contains", () => {
    const items = filterSlashItems("HEAd");
    expect(items.some((item) => item.title === "Heading 1")).toBe(true);
  });

  it("keeps the slash menu open while a query is typed, only at the start of a paragraph", () => {
    const editor = new TiptapEditor({ extensions: [StarterKit], content: "<p>/todo</p><p>see /x</p>" });
    expect(canOpenSlashCommand(editor.state, { from: 1 })).toBe(true);
    expect(canOpenSlashCommand(editor.state, { from: 12 })).toBe(false);
  });

  it("wraps slash keyboard selection", () => {
    expect(nextSlashIndex(0, "ArrowUp", 3)).toBe(2);
    expect(nextSlashIndex(2, "ArrowDown", 3)).toBe(0);
  });

  it("exposes slash commands for link, image, table, and asset embeds", () => {
    const ids = SLASH_ITEMS.map((item) => item.id);
    expect(ids).toContain("link");
    expect(ids).toContain("image");
    expect(ids).toContain("table");
    expect(ids).toContain("asset");
  });

  it("exposes an Outline slash command in the wikitext menu only", () => {
    expect(SLASH_ITEMS.some((item) => item.id === "outlineBlock")).toBe(false);
    const outline = WIKITEXT_SLASH_ITEMS.find((item) => item.id === "outlineBlock");
    expect(outline?.title).toBe("Outline");
  });

  it("lists Outline right after Task List", () => {
    const titles = WIKITEXT_SLASH_ITEMS.map((item) => item.title);
    expect(titles[titles.indexOf("Task List") + 1]).toBe("Outline");
  });

  it("Outline command inserts a real outlineBlock node into the document", () => {
    const editor = new TiptapEditor({
      extensions: [StarterKit, ...wikitextExtensions("My Page")],
      content: { type: "doc", content: [{ type: "paragraph" }] },
    });
    const outline = WIKITEXT_SLASH_ITEMS.find((item) => item.id === "outlineBlock")!;
    outline.run(editor, { from: 1, to: 1 });
    const json = editor.getJSON();
    expect(json.content?.some((node) => node.type === "outlineBlock")).toBe(true);
    editor.destroy();
  });
});

describe("a widget typed into a note", () => {
  const enterAfter = (text: string) => {
    const editor = new TiptapEditor({
      extensions: [StarterKit, ...wikitextExtensions("My Page")],
      content: { type: "doc", content: [{ type: "paragraph", content: [{ type: "text", text }] }] },
    });
    editor.commands.setTextSelection(text.length + 1);
    editor.commands.keyboardShortcut("Enter");
    editor.commands.insertContent("Next");
    const { content = [] } = editor.getJSON();
    editor.destroy();
    return content.map(({ type, attrs, content: inner }) => [
      type,
      attrs?.tag ?? inner?.map((node) => ("text" in node ? node.text : "")).join(""),
      attrs?.attrsSource,
    ]);
  };

  it("becomes the widget when its line is finished", () => {
    expect(enterAfter('<$user-books tag="a > b"/>')).toEqual([
      ["widgetBlock", "user-books", 'tag="a > b"'],
      ["paragraph", "Next", undefined],
    ]);
  });

  it.each(["See <$user-books/>", "<$user-books>", "<$list filter='a/>"])("leaves %s alone", (text) => {
    expect(enterAfter(text)).toEqual([
      ["paragraph", text, undefined],
      ["paragraph", "Next", undefined],
    ]);
  });
});

describe("tiddly-editor mode predicates", () => {
  it("detects editor readonly field", () => {
    expect(isReadonlyEditor({ "editor.readonly": "yes" })).toBe(true);
    expect(isReadonlyEditor({ "editor.readonly": "no" })).toBe(false);
    expect(isReadonlyEditor(undefined)).toBe(false);
  });
});

function fakeEditor(overrides: Partial<{ isEditable: boolean; isFocused: boolean; activeNode: string }>): TiptapEditor {
  const { isEditable = true, isFocused = true, activeNode = "table" } = overrides;
  return {
    isEditable,
    isFocused,
    isActive: (name: string) => name === activeNode,
  } as unknown as TiptapEditor;
}

describe("table floating toolbar", () => {
  it("shows only when the caret is focused inside a table", () => {
    expect(isTableToolbarActive(fakeEditor({ activeNode: "table" }))).toBe(true);
    expect(isTableToolbarActive(fakeEditor({ activeNode: "paragraph" }))).toBe(false);
  });

  it("stays hidden on a readonly editor even inside a table", () => {
    expect(isTableToolbarActive(fakeEditor({ isEditable: false, activeNode: "table" }))).toBe(false);
  });

  it("stays hidden when the selection defaults inside a table without real focus", () => {
    expect(isTableToolbarActive(fakeEditor({ isFocused: false, activeNode: "table" }))).toBe(false);
  });
});

describe("a wikitext note in the editor", () => {
  it.each(["''a `b` c''", "//''x''// and //a ''b'' c//", "''[[Home]]'' and //[[the page|Home]]//"])(
    "keeps the marks of %s when the editor reads its page back, as it does while someone types",
    (text) => {
      const tiddler = { fields: { text } };
      const { container } = render(createElement(Editor, { tiddlerTitle: "Note", tiddler, readonly: true }));
      const { editor } = container.querySelector(".ProseMirror") as unknown as { editor: TiptapEditor };
      editor.commands.setContent(editor.getHTML());
      expect(serializeDocToWikitext(editor.getJSON() as never)).toBe(text);
      cleanup();
    },
  );
});

describe("keepWikiLinks", () => {
  it.each([
    ["\\[\\[My\\_note\\]\\] and \\[x\\]", "[[My_note]] and \\[x\\]"],
    ["`\\[\\[a\\]\\]` \\[\\[b\\]\\]", "`\\[\\[a\\]\\]` [[b]]"],
    ["```\n\\[\\[a\\]\\]\n```\n\n\\[\\[b\\]\\]", "```\n\\[\\[a\\]\\]\n```\n\n[[b]]"],
    ["a \\` b \\[\\[c\\]\\] \\`", "a \\` b [[c]] \\`"],
  ])("undoes Markdown escaping in the links of %j, not in code or other brackets", (markdown, saved) => {
    expect(keepWikiLinks(markdown)).toBe(saved);
  });
});

describe("selected divider", () => {
  it.each([false, true])("marks the dividers inside the selection (markdown: %s)", (markdown) => {
    const paragraph = (text: string) => ({ type: "paragraph", content: [{ type: "text", text }] });
    const rule = { type: "horizontalRule" };
    const editor = new TiptapEditor({
      extensions: noteExtensions("Note", markdown),
      content: { type: "doc", content: [paragraph("a"), rule, paragraph("b"), rule, paragraph("c")] },
    });
    const marked = () =>
      [...editor.view.dom.querySelectorAll("hr")].map((hr) => hr.classList.contains("tiddly-selected"));

    editor.commands.setTextSelection(2);
    expect(marked()).toEqual([false, false]);
    editor.commands.setNodeSelection(3);
    expect(marked()).toEqual([true, false]);
    editor.commands.setTextSelection({ from: 5, to: 9 });
    expect(marked()).toEqual([false, true]);
    editor.commands.selectAll();
    expect(marked()).toEqual([true, true]);
    editor.commands.setTextSelection(2);
    expect(marked()).toEqual([false, false]);
    editor.destroy();
  });
});
