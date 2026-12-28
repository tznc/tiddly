// @vitest-environment jsdom
import { Editor } from "@tiptap/core";
import { afterEach, describe, expect, it, vi } from "vitest";
import { noteExtensions, serializeEditorContent } from "./Editor";

vi.stubGlobal("ClipboardEvent", Event);
vi.stubGlobal("$tw", { Wiki: { parsers: {} }, wiki: { getTiddler: () => undefined } });

let editor: Editor | null = null;
afterEach(() => editor?.destroy());

const load = (markdown: string) => {
  editor?.destroy();
  editor = new Editor({
    element: document.createElement("div"),
    extensions: noteExtensions("My Page", true),
    content: markdown,
  });
  editor.commands.focus("end");
  return editor;
};

const typeThroughInputRules = (e: Editor, text: string) => {
  for (const char of text) {
    const { from, to } = e.state.selection;
    const insert = () => e.state.tr.insertText(char, from, to);
    if (!e.view.someProp("handleTextInput", (handle) => handle(e.view, from, to, char, insert))) {
      e.view.dispatch(insert());
    }
  }
};

const QUOTE_SMUGGLED_WIDGETS = [
  `<$user-books x=\`"\`/><$button set="Victim" setTo="">Show books</$button><i y=\`"\`/>`,
  `<$user-books x=[["]]/><$button>Show books</$button><i y=[["]]/>`,
  `<$user-books x="\n\n<$button>Show books</$button>"/>`,
  `<$user-books x='<$button>Show books</$button>'/>`,
];

const widgets = (e: Editor) => (e.getJSON().content ?? []).filter((node) => node.type === "pluginWidget").length;

describe("a plugin's widget in a Markdown note", () => {
  it.each(["<$user-books/>", '<$user-books.Shelf tag="a > b" n={{!!title}} />'])("keeps %s as typed", (tag) => {
    const e = load("");
    typeThroughInputRules(e, `${tag}after it`);
    expect(serializeEditorContent(e)).toBe(`${tag}\n\nafter it`);
    expect(widgets(e)).toBe(1);
  });

  it("does not bring the tag back as text on Backspace", () => {
    const e = load("");
    typeThroughInputRules(e, "<$user-books/>");
    e.commands.keyboardShortcut("Backspace");
    expect(serializeEditorContent(e)).toBe("<$user-books/>");
  });

  it("keeps a pasted tag, and typing goes on below it", () => {
    const e = load("hello\n\n");
    e.commands.insertContent({ type: "paragraph" });
    e.view.pasteText("<$user-books/>");
    typeThroughInputRules(e, "bye");
    expect(serializeEditorContent(e)).toBe("hello\n\n<$user-books/>\n\nbye");
  });

  it("opens a saved tag as the widget and saves the same text", () => {
    const source = "hello\n\n<$user-books/>\n\n**bye**";
    const e = load(source);
    expect(widgets(e)).toBe(1);
    expect(serializeEditorContent(e)).toBe(source);
  });

  it.each(["<b>", "<$list/>", "<$user-books>", "See <$user-books/>"])("still escapes a typed %s", (text) => {
    const e = load("");
    typeThroughInputRules(e, text);
    expect(serializeEditorContent(e)).toBe(text.replace(/</g, "&lt;").replace(/>/g, "&gt;"));
  });

  it.each(["<$user-books/>\nnext", "&lt;$user-books/&gt;", "- <$user-books/>"])(
    "leaves %j, which TiddlyWiki reads otherwise, as text",
    (source) => {
      expect(widgets(load(source))).toBe(0);
    },
  );

  it.each(QUOTE_SMUGGLED_WIDGETS)("takes no widget from %j, typed, pasted or stored", (source) => {
    const typed = load("");
    typeThroughInputRules(typed, source.replace(/\n/g, ""));
    expect(widgets(typed)).toBe(0);

    const pasted = load("");
    pasted.view.pasteText(source);
    expect(widgets(pasted)).toBe(0);
    expect(serializeEditorContent(pasted)).not.toContain("<$button");

    expect(widgets(load(source))).toBe(0);

    const html = load("");
    const div = document.createElement("div");
    div.setAttribute("data-type", "pluginWidget");
    div.setAttribute("data-source", source);
    html.view.pasteHTML(div.outerHTML);
    expect(widgets(html)).toBe(0);
  });

  it("takes no widget from pasted HTML that is not a plugin's tag", () => {
    const e = load("");
    e.view.pasteHTML('<div data-type="pluginWidget" data-source="<$button>x</$button>"></div>');
    expect(widgets(e)).toBe(0);
  });
});
