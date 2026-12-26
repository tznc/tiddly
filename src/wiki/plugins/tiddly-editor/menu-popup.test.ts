import { Editor as TiptapEditor } from "@tiptap/core";
import StarterKit from "@tiptap/starter-kit";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { createCitationExtension } from "./citation-picker";
import { createSlashExtension } from "./Editor";

const flush = () => new Promise((resolve) => setTimeout(resolve, 0));
const menu = () => document.querySelector<HTMLElement>("body > div.fixed");
const options = () => [...document.querySelectorAll<HTMLElement>("body > div.fixed [role=option]")];
const WIDTH = 300;
const HEIGHT = 200;
const scroll = () => document.querySelector("main")!.dispatchEvent(new Event("scroll"));

describe.each([
  ["slash", "/", "Commands"],
  ["citation", "[@", "Sources"],
])("the %s menu", (_name, trigger, label) => {
  let editor: TiptapEditor;
  let cursor: DOMRect;
  const dom = () => editor.view.dom;
  const press = (key: string) => {
    const event = new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true });
    editor.view.someProp("handleKeyDown", (handle) => handle(editor.view, event));
  };
  const open = async () => {
    editor.commands.focus();
    editor.commands.insertContent(trigger);
    await vi.waitFor(() => expect(options().length).toBeGreaterThan(0));
  };
  const at = (left: number, top: number) => {
    cursor = new DOMRect(left, top, 2, 20);
  };

  beforeEach(() => {
    vi.stubGlobal("$tw", { Wiki: { parsers: {} } });
    vi.stubGlobal("innerWidth", 800);
    vi.stubGlobal("innerHeight", 600);
    (window as unknown as { __TW_TAURI_BRIDGE__?: unknown }).__TW_TAURI_BRIDGE__ = {
      cite_library: async () => [{ id: "lee2020" }, { id: "smith2024" }],
    };
    Element.prototype.scrollIntoView = vi.fn();
    window.scrollBy = vi.fn();
    at(100, 100);
    vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (this: Element) {
      return this.hasAttribute("data-decoration-id") ? cursor : new DOMRect();
    });
    vi.spyOn(HTMLElement.prototype, "offsetWidth", "get").mockReturnValue(WIDTH);
    vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockReturnValue(HEIGHT);
    editor = new TiptapEditor({
      element: document.body.appendChild(document.createElement("main")),
      extensions: [StarterKit, createSlashExtension(), createCitationExtension()],
    });
  });

  afterEach(() => {
    editor.destroy();
    document.body.innerHTML = "";
    delete (window as unknown as { __TW_TAURI_BRIDGE__?: unknown }).__TW_TAURI_BRIDGE__;
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it("hides while the focus is out of the note, and is there again when the user comes back", async () => {
    await open();
    editor.view.focus();
    const other = document.body.appendChild(document.createElement("input"));
    other.focus();
    expect(menu()!.style.display).toBe("none");
    scroll();
    expect(menu()!.style.display).toBe("none");
    at(100, 40);
    editor.view.focus();
    expect(menu()!.style.display).toBe("");
    expect(menu()!.style.top).toBe("66px");
    press("ArrowDown");
    expect(options()[1].getAttribute("aria-selected")).toBe("true");
  });

  it("keeps the focus in the note when its scrollbar is pressed", async () => {
    await open();
    const down = new MouseEvent("mousedown", { bubbles: true, cancelable: true });
    menu()!.dispatchEvent(down);
    expect(down.defaultPrevented).toBe(true);
  });

  it("opens below the cursor, or above it at the bottom, and stays inside the window", async () => {
    await open();
    expect([menu()!.style.left, menu()!.style.top]).toEqual(["100px", "126px"]);
    at(790, 560);
    window.dispatchEvent(new Event("resize"));
    expect([menu()!.style.left, menu()!.style.top]).toEqual(["492px", "354px"]);
    at(-20, 100);
    window.dispatchEvent(new Event("resize"));
    expect(menu()!.style.left).toBe("8px");
  });

  it("takes the larger side and no more height than it has, when neither side fits", async () => {
    vi.stubGlobal("innerHeight", 300);
    at(100, 160);
    await open();
    expect([menu()!.style.top, menu()!.style.maxHeight]).toEqual(["8px", "146px"]);
  });

  it("follows the cursor on scroll, hides while it is off screen, and keeps the same rows", async () => {
    await open();
    const rows = options();
    at(100, 40);
    scroll();
    expect(menu()!.style.top).toBe("66px");
    at(100, -50);
    scroll();
    expect(menu()!.style.visibility).toBe("hidden");
    at(100, 650);
    scroll();
    expect(menu()!.style.visibility).toBe("hidden");
    at(100, 40);
    scroll();
    expect(menu()!.style.visibility).toBe("");
    expect(options()).toEqual(rows);
  });

  it("stops listening once it closes", async () => {
    await open();
    const remove = vi.spyOn(window, "removeEventListener");
    press("Escape");
    await flush();
    expect(menu()).toBeNull();
    expect(remove.mock.calls.map((call) => call[0])).toEqual(expect.arrayContaining(["scroll", "resize"]));
  });

  it("tells a screen reader which row is chosen", async () => {
    expect(dom().getAttribute("aria-label")).toBe("Note text");
    await open();
    const list = menu()!;
    expect([list.getAttribute("role"), list.getAttribute("aria-label")]).toEqual(["listbox", label]);
    expect(dom().getAttribute("aria-controls")).toBe(list.id);
    expect(new Set(options().map((row) => row.id)).size).toBe(options().length);
    const chosen = () => options().filter((row) => row.getAttribute("aria-selected") === "true");
    expect(chosen()).toEqual([options()[0]]);
    press("ArrowDown");
    expect(chosen()).toEqual([options()[1]]);
    expect(dom().getAttribute("aria-activedescendant")).toBe(options()[1].id);
    press("Escape");
    await flush();
    expect(dom().hasAttribute("aria-controls")).toBe(false);
    expect(dom().hasAttribute("aria-activedescendant")).toBe(false);
  });
});

it("keeps the sources hidden when the search answers after the focus has left the note", async () => {
  vi.stubGlobal("$tw", { Wiki: { parsers: {} } });
  let answer = (_sources: { id: string }[]) => {};
  const cite_library = vi.fn(() => new Promise<{ id: string }[]>((resolve) => (answer = resolve)));
  vi.stubGlobal("__TW_TAURI_BRIDGE__", { cite_library });
  const editor = new TiptapEditor({
    element: document.body.appendChild(document.createElement("main")),
    extensions: [StarterKit, createCitationExtension()],
  });
  editor.view.focus();
  editor.commands.insertContent("[@");
  await vi.waitFor(() => expect(cite_library).toHaveBeenCalled());
  document.body.appendChild(document.createElement("input")).focus();
  answer([{ id: "lee2020" }]);
  await vi.waitFor(() => expect(options().length).toBeGreaterThan(0));
  expect(menu()!.style.display).toBe("none");
  editor.view.focus();
  expect(menu()!.style.display).toBe("");
  editor.destroy();
  document.body.innerHTML = "";
  vi.unstubAllGlobals();
});

it("gives each editor's menu its own id", async () => {
  vi.stubGlobal("$tw", { Wiki: { parsers: {} } });
  Element.prototype.scrollIntoView = vi.fn();
  const editors = [0, 1].map(() => new TiptapEditor({ extensions: [StarterKit, createSlashExtension()] }));
  for (const editor of editors) editor.commands.insertContent("/");
  await flush();
  const ids = editors.map((editor) => editor.view.dom.getAttribute("aria-controls"));
  expect(ids[0]).toBeTruthy();
  expect(ids[0]).not.toBe(ids[1]);
  editors.forEach((editor) => editor.destroy());
  document.body.innerHTML = "";
  vi.unstubAllGlobals();
});
