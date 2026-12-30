import { Editor as TiptapEditor } from "@tiptap/core";
import StarterKit from "@tiptap/starter-kit";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { EXCALIDRAW_TYPE } from "../tiddly-excalidraw/excalidraw-core";
import { createSlashExtension, filterSlashItems, SLASH_ITEMS, WIKITEXT_SLASH_ITEMS } from "./Editor";
import { orgSlashItems } from "./org-commands";

const flush = () => new Promise((resolve) => setTimeout(resolve, 0));
const rows = () => [...document.querySelectorAll<HTMLButtonElement>("body > div.fixed button")];
const selected = () => rows().filter((row) => row.classList.contains("bg-accent"));

describe("slash menu", () => {
  let editor: TiptapEditor;
  const press = (key: string) => {
    const event = new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true });
    return editor.view.someProp("handleKeyDown", (handle) => handle(editor.view, event)) ?? false;
  };
  const type = (text: string) =>
    editor.commands.command(({ tr }) => {
      tr.insertText(text);
      return true;
    });

  beforeEach(() => {
    vi.stubGlobal("$tw", { Wiki: { parsers: {} } });
    Element.prototype.scrollIntoView = vi.fn();
    editor = new TiptapEditor({
      element: document.body.appendChild(document.createElement("main")),
      extensions: [StarterKit, createSlashExtension()],
    });
  });

  afterEach(() => {
    editor.destroy();
    document.body.innerHTML = "";
    vi.unstubAllGlobals();
  });

  it("shows which row the arrow keys selected and keeps it in view", async () => {
    editor.commands.insertContent("/");
    await flush();
    expect(selected().map((row) => row.textContent)).toEqual(["Paragraph"]);
    press("ArrowDown");
    press("ArrowDown");
    expect(selected().map((row) => row.textContent)).toEqual(["Heading 2"]);
    expect(selected()[0].classList.contains("bg-transparent")).toBe(false);
    expect(vi.mocked(Element.prototype.scrollIntoView).mock.contexts.at(-1)).toBe(selected()[0]);
  });

  it("lists every block before a query is typed", async () => {
    editor.destroy();
    vi.stubGlobal("$tw", { Wiki: { parsers: { [EXCALIDRAW_TYPE]: true } } });
    editor = new TiptapEditor({
      element: document.body.appendChild(document.createElement("main")),
      extensions: [StarterKit, createSlashExtension(WIKITEXT_SLASH_ITEMS)],
    });
    editor.commands.insertContent("/");
    await flush();
    expect(rows().map((row) => row.textContent)).toEqual(WIKITEXT_SLASH_ITEMS.map((item) => item.title));
  });

  it("puts an icon before every entry", async () => {
    editor.destroy();
    vi.stubGlobal("$tw", { Wiki: { parsers: { [EXCALIDRAW_TYPE]: true } } });
    const items = [...WIKITEXT_SLASH_ITEMS, ...SLASH_ITEMS, ...orgSlashItems("Note")];
    editor = new TiptapEditor({
      element: document.body.appendChild(document.createElement("main")),
      extensions: [StarterKit, createSlashExtension(items)],
    });
    editor.commands.insertContent("/");
    await flush();
    expect(rows()).toHaveLength(items.length);
    expect(rows().filter((row) => row.firstElementChild?.tagName !== "svg")).toEqual([]);
  });

  it("names the task commands as the command palette does, and still finds them by their short names", () => {
    const items = orgSlashItems("Note");
    const found = ["todo", "schedule", "deadline", "priority"].map((query) => filterSlashItems(query, items)[0]?.title);
    expect(found).toEqual(["Make this note a TODO", "Schedule…", "Set deadline…", "Cycle priority"]);
  });

  it("says so when no command matches", async () => {
    editor.commands.insertContent("/tee");
    await flush();
    expect(document.querySelector("body > div.fixed")?.textContent).toBe("No matching commands");
  });

  it("moves the highlight to the row under the mouse without redrawing the list", async () => {
    type("/");
    await flush();
    const before = rows();
    const heading = before.find((row) => row.textContent === "Heading 3");
    vi.mocked(Element.prototype.scrollIntoView).mockClear();
    heading?.dispatchEvent(new Event("pointermove"));
    expect(selected()).toEqual([heading]);
    expect(rows().every((row, index) => row === before[index])).toBe(true);
    expect(Element.prototype.scrollIntoView).not.toHaveBeenCalled();
    press("Enter");
    expect(editor.getJSON().content?.[0]).toMatchObject({ type: "heading", attrs: { level: 3 } });
  });

  it("takes a command's full name, spaces included", async () => {
    type("/heading 1");
    await flush();
    expect(rows().map((row) => row.textContent)).toEqual(["Heading 1"]);
    press("Enter");
    expect(editor.getJSON().content?.[0]).toMatchObject({ type: "heading", attrs: { level: 1 } });
    expect(editor.state.doc.textContent).toBe("");
  });

  it.each(["/ ", "/ b", "/heading x"])("leaves %j as text and gives the keys back", async (text) => {
    type("/");
    await flush();
    type(text.slice(1));
    await flush();
    expect(document.querySelector("body > div.fixed")).toBeNull();
    expect(press("Tab")).toBe(false);
    press("Enter");
    expect(editor.getJSON().content).toHaveLength(2);
    expect(editor.getText()).toContain(text);
  });

  it("opens again when the name is corrected", async () => {
    type("/heading x");
    await flush();
    editor.commands.deleteRange({ from: editor.state.selection.from - 1, to: editor.state.selection.from });
    await flush();
    expect(rows()).toHaveLength(3);
  });
});
