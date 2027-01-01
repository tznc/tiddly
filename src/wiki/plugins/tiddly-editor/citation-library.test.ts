import { Editor as TiptapEditor } from "@tiptap/core";
import StarterKit from "@tiptap/starter-kit";
import { afterEach, describe, expect, it, vi } from "vitest";

import { LIBRARY_STATE } from "../tiddly-cite/config";
import { createCitationExtension } from "./citation-picker";

type Source = { id: string; title: string };

const host = window as unknown as { __TW_TAURI_BRIDGE__?: unknown };
const editors: TiptapEditor[] = [];

afterEach(() => {
  for (const editor of editors.splice(0)) editor.destroy();
  delete host.__TW_TAURI_BRIDGE__;
  vi.unstubAllGlobals();
  document.body.innerHTML = "";
});

const bridge = (library: Source[] = [{ id: "smith2024", title: "Memory" }]) => {
  const api = {
    library,
    sources: [{ path: "/refs.bib" }],
    cite_sources: vi.fn(async () => api.sources),
    cite_library: vi.fn(async () => api.library),
    cite_add_source: vi.fn(async (path: string) => (api.sources = [...api.sources, { path }])),
  };
  host.__TW_TAURI_BRIDGE__ = api;
  return api;
};

Element.prototype.scrollIntoView ??= () => undefined;

const make = async () => {
  const element = document.body.appendChild(document.createElement("div"));
  const editor = new TiptapEditor({ element, extensions: [StarterKit, createCitationExtension()], content: "<p></p>" });
  editor.commands.focus("end");
  editors.push(editor);
  await new Promise((resolve) => requestAnimationFrame(resolve));
  return editor;
};

const settle = () => new Promise((resolve) => setTimeout(resolve, 5));
const type = async (editor: TiptapEditor, text: string) => {
  for (const char of text) {
    editor.commands.insertContent({ type: "text", text: char });
    await settle();
  }
};
const rows = () => Array.from(document.querySelectorAll(".tiddly-citation-picker > *"), (row) => row.textContent);
const close = async (editor: TiptapEditor) => {
  editor.commands.clearContent();
  await settle();
};

describe("the library behind the citation menu", () => {
  it("is read once while the menu is open, however much is typed", async () => {
    const api = bridge();
    await type(await make(), "[@memory");
    expect(rows()[0]).toBe("Memory");
    expect(api.cite_library).toHaveBeenCalledTimes(1);
    expect(api.cite_sources).toHaveBeenCalledTimes(1);
  });

  it("is read again when the menu opens again, so it shows what changed", async () => {
    const api = bridge();
    const editor = await make();
    await type(editor, "[@m");
    await close(editor);
    expect(rows()).toEqual([]);
    api.library = [{ id: "lee2020", title: "Margins" }];
    await type(editor, "[@m");
    expect(rows()[0]).toBe("Margins");
    expect(api.cite_library).toHaveBeenCalledTimes(2);
  });

  it("is read again after the editor got the focus back", async () => {
    const api = bridge();
    const editor = await make();
    await type(editor, "[@m");
    api.library = [{ id: "lee2020", title: "Margins" }];
    editor.view.dom.blur();
    editor.view.dom.dispatchEvent(new FocusEvent("focus"));
    await type(editor, "a");
    expect(rows()[0]).toBe("Margins");
  });

  it("is read once when typing is faster than the load", async () => {
    const api = bridge();
    let answer: (items: Source[]) => void = () => undefined;
    api.cite_library.mockImplementation(() => new Promise((resolve) => (answer = resolve)));
    const editor = await make();
    await type(editor, "[@memo");
    answer(api.library);
    await settle();
    expect(rows()[0]).toBe("Memory");
    expect(api.cite_library).toHaveBeenCalledTimes(1);
  });

  it.each(["fails", "is empty"])("is asked for again when the read %s", async (how) => {
    const api = bridge();
    if (how === "fails") api.cite_library.mockRejectedValueOnce(new Error("busy"));
    else api.cite_library.mockResolvedValueOnce([]);
    const editor = await make();
    await type(editor, "[@");
    expect(rows()[0]).toBe("No matching sources");
    await type(editor, "m");
    expect(rows()[0]).toBe("Memory");
  });

  it("is asked for again when the source list fails", async () => {
    const api = bridge();
    api.cite_sources.mockRejectedValueOnce(new Error("busy"));
    await type(await make(), "[@m");
    expect(api.cite_sources).toHaveBeenCalledTimes(2);
  });

  it("is read again after Zotero is turned on from the menu", async () => {
    const api = bridge();
    const addTiddler = vi.fn();
    const Tiddler = function (fields: object) {
      return fields;
    };
    vi.stubGlobal("$tw", { wiki: { addTiddler }, Tiddler });
    const editor = await make();
    await type(editor, "[@m");
    const enable = Array.from(document.querySelectorAll("button")).find((row) =>
      row.textContent?.startsWith("Use Zotero"),
    )!;
    enable.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true }));
    await settle();
    await type(editor, "e");
    expect(rows()).toContain("Pick in Zotero…");
    expect(api.cite_library).toHaveBeenCalledTimes(2);
    expect(addTiddler).toHaveBeenCalledWith({ title: LIBRARY_STATE, text: expect.any(String) });
  });

  it("is kept apart for two editors", async () => {
    const api = bridge();
    const first = await make();
    await type(first, "[@m");
    api.library = [{ id: "lee2020", title: "Margins" }];
    const second = await make();
    await type(second, "[@m");
    expect(api.cite_library).toHaveBeenCalledTimes(2);
  });
});
