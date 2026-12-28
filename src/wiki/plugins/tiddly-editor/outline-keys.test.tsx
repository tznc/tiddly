import { EditorContent, useEditor, type Editor } from "@tiptap/react";
import { NodeSelection } from "@tiptap/pm/state";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { noteExtensions } from "./Editor";

type Fields = Record<string, unknown> & { title: string };
const store = new Map<string, { fields: Fields }>();
let editor: Editor;

const paragraph = (text: string) => ({
  type: "paragraph",
  content: text ? [{ type: "text", text }] : [],
});
const outline = { type: "outlineBlock" };

function Note({ content }: { content: object[] }) {
  editor = useEditor({
    extensions: noteExtensions("Host", false),
    content: { type: "doc", content },
  })!;
  return <EditorContent editor={editor} />;
}

async function open(content: object[] = [paragraph("above"), outline, paragraph("below")]): Promise<void> {
  render(<Note content={content} />);
  await waitFor(() => screen.getByDisplayValue("two"));
}

function at(text: string, offset: number): void {
  let pos = -1;
  editor.state.doc.descendants((node, start) => {
    if (node.isText && node.text === text) pos = start;
  });
  editor.view.focus();
  editor.commands.setTextSelection(pos + offset);
}

const press = (key: string, init: KeyboardEventInit = {}) => fireEvent.keyDown(editor.view.dom, { key, ...init });
const line = (text: string) => screen.getByDisplayValue(text) as HTMLInputElement;
const blocks = () => editor.getJSON().content!.map((node) => node.type);
const selected = () => (editor.state.selection as NodeSelection).node?.type.name;
const whole = ["paragraph", "outlineBlock", "paragraph"];

beforeEach(() => {
  store.set("Host", { fields: { title: "Host", list: "one two" } });
  store.set("one", { fields: { title: "one" } });
  store.set("two", { fields: { title: "two" } });
  vi.stubGlobal("$tw", {
    Wiki: { parsers: {} },
    wiki: {
      getTiddler: (title: string) => store.get(title),
      getTiddlerList: (title: string) =>
        store.get(title)?.fields.list ? String(store.get(title)!.fields.list).split(" ") : [],
      getTiddlerText: () => "",
      filterTiddlers: () => [...store.keys()],
      addEventListener: () => {},
      removeEventListener: () => {},
    },
  });
});

afterEach(async () => {
  cleanup();
  if (editor) await waitFor(() => expect(editor.isDestroyed).toBe(true));
  store.clear();
  vi.unstubAllGlobals();
});

describe("arrows into an outline", () => {
  it.each([
    ["ArrowDown", "above", 5, "one", 0],
    ["ArrowRight", "above", 5, "one", 0],
    ["ArrowUp", "below", 0, "two", 3],
    ["ArrowLeft", "below", 0, "two", 3],
  ])("%s from the text %s goes into a line", async (key, text, offset, value, caret) => {
    await open();
    at(text, offset);
    vi.spyOn(editor.view, "endOfTextblock").mockReturnValue(true);
    press(key);

    expect(document.activeElement).toBe(line(value));
    expect(line(value).selectionStart).toBe(caret);
  });

  it("goes into the outline from the last item of a list above it", async () => {
    const list = {
      type: "bulletList",
      content: [{ type: "listItem", content: [paragraph("item")] }],
    };
    await open([list, outline]);
    at("item", 4);
    press("ArrowRight");

    expect(document.activeElement).toBe(line("one"));
  });

  it("leaves a modified arrow and one inside a paragraph to the editor", async () => {
    await open();
    at("above", 2);
    press("ArrowRight");
    at("above", 5);
    press("ArrowRight", { shiftKey: true });

    expect(document.activeElement).toBe(editor.view.dom);
  });
});

describe("arrows out of an outline", () => {
  it.each([
    ["ArrowUp", "one", 3, "above", 5],
    ["ArrowLeft", "one", 0, "above", 5],
    ["ArrowDown", "two", 0, "below", 0],
    ["ArrowRight", "two", 3, "below", 0],
  ])("%s in line %s goes back to the text", async (key, value, caret, text, offset) => {
    await open();
    line(value).focus();
    line(value).setSelectionRange(caret, caret);
    fireEvent.keyDown(line(value), { key });

    await waitFor(() => expect(document.activeElement).toBe(editor.view.dom));
    const { $from, empty } = editor.state.selection;
    expect([empty, $from.parent.textContent, $from.parentOffset]).toEqual([true, text, offset]);
  });
});

describe("a selected outline", () => {
  async function select(): Promise<void> {
    await open();
    editor.view.focus();
    editor.commands.setNodeSelection(7);
    expect(selected()).toBe("outlineBlock");
  }

  it("is not replaced by a typed letter", async () => {
    await select();
    fireEvent.keyPress(editor.view.dom, { key: "a", charCode: 97 });

    expect(blocks()).toEqual(whole);
  });

  it("is not replaced by input without a key press", async () => {
    await select();
    const input = new InputEvent("beforeinput", {
      inputType: "insertText",
      data: "a",
      cancelable: true,
      bubbles: true,
    });
    fireEvent(editor.view.dom, input);

    expect(input.defaultPrevented).toBe(true);
  });

  it("is not replaced by a paste", async () => {
    await select();
    editor.view.pasteText("pasted", new Event("paste") as ClipboardEvent);

    expect(blocks()).toEqual(whole);
  });

  it("is not replaced by the citation shortcut", async () => {
    await select();
    press("C", { keyCode: 67, shiftKey: true, ctrlKey: true });

    expect(blocks()).toEqual(whole);
    expect(selected()).toBe("outlineBlock");
  });

  it.each([{ shiftKey: true }, { ctrlKey: true }])("is not replaced by Enter with %o", async (modifier) => {
    await select();
    press("Enter", modifier);

    expect(blocks()).toEqual(whole);
  });
});

describe("deleting next to an outline", () => {
  it.each([
    ["Backspace", "below", 0],
    ["Delete", "above", 5],
  ])("%s selects it first, then removes it, and undo brings it back", async (key, text, offset) => {
    await open();
    at(text, offset);
    press(key);

    expect(blocks()).toEqual(whole);
    expect(selected()).toBe("outlineBlock");

    press(key);
    expect(blocks()).toEqual(["paragraph", "paragraph"]);

    press("z", { ctrlKey: true });
    expect(blocks()).toEqual(whole);
  });

  it.each([
    ["Backspace", "below", 0],
    ["Delete", "above", 5],
  ])("%s held down does not remove the outline it selected", async (key, text, offset) => {
    await open();
    at(text, offset);
    press(key);
    press(key, { repeat: true });
    press(key, { repeat: true });

    expect(blocks()).toEqual(whole);
    expect(selected()).toBe("outlineBlock");
  });

  it("Delete at the end of a quote above it selects it first", async () => {
    const quote = { type: "quoteblock", content: [paragraph("quoted")] };
    await open([quote, outline, paragraph("below")]);
    at("quoted", 6);
    press("Delete");

    expect(blocks()).toEqual(["quoteblock", "outlineBlock", "paragraph"]);
    expect(selected()).toBe("outlineBlock");
  });

  it("Delete at the end of a table above it stays in the table", async () => {
    const cell = { type: "tableCell", content: [paragraph("cell")] };
    await open([{ type: "table", content: [{ type: "tableRow", content: [cell] }] }, outline]);
    at("cell", 4);
    press("Delete");

    expect(selected()).toBeUndefined();
  });

  it("selects it first with Ctrl+Backspace too", async () => {
    await open();
    at("below", 0);
    press("Backspace", { ctrlKey: true });

    expect(blocks()).toEqual(whole);
    expect(selected()).toBe("outlineBlock");
  });

  it.each(["heading", "codeBlock"])("selects it first from the start of a %s below it", async (type) => {
    await open([paragraph("above"), outline, { type, content: [{ type: "text", text: "under" }] }]);
    at("under", 0);
    press("Backspace");

    expect(selected()).toBe("outlineBlock");
  });
});
