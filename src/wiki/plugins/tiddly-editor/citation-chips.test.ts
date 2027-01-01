import { Editor as TiptapEditor } from "@tiptap/core";
import StarterKit from "@tiptap/starter-kit";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { CiteItem, CiteRendered } from "../../bridge";
import { LIBRARY_STATE, STYLE_CONFIG } from "../tiddly-cite/config";
import { citationRanges, createCitationChipsExtension } from "./citation-chips";
import { noteExtensions } from "./Editor";

const render = vi.fn(
  async (groups: CiteItem[][]): Promise<CiteRendered> => ({
    citations: groups.map(
      (group) => `<span class="citation">(${group.map((item) => item.key).join("; ")} 2024)</span>`,
    ),
    bibliography: [],
    missing: [],
    warning: null,
  }),
);

let editor: TiptapEditor | null = null;
afterEach(() => {
  editor?.destroy();
  editor = null;
  render.mockClear();
  vi.unstubAllGlobals();
});

const stubWiki = (texts: Record<string, string> = {}) => {
  const listeners = new Set<(changes: Record<string, unknown>) => void>();
  vi.stubGlobal("$tw", {
    wiki: {
      isShadowTiddler: (title: string) => title in texts,
      getTiddler: (title: string) => (title in texts ? { fields: { text: texts[title] } } : undefined),
      getTiddlerText: (title: string, fallback?: string) => texts[title] ?? fallback ?? null,
      addEventListener: (_type: string, listener: (changes: Record<string, unknown>) => void) =>
        listeners.add(listener),
      removeEventListener: (_type: string, listener: (changes: Record<string, unknown>) => void) =>
        listeners.delete(listener),
    },
  });
  const set = (title: string, text: string) => {
    texts[title] = text;
    for (const listener of listeners) listener({ [title]: {} });
  };
  return { set, listeners };
};

const makeEditor = (content: string, delayMs = 0) => {
  editor = new TiptapEditor({
    extensions: [StarterKit, createCitationChipsExtension({ render, delayMs })],
    content: `<p>${content}</p>`,
  });
  return editor;
};

const chips = (target: TiptapEditor) =>
  [...target.view.dom.querySelectorAll(".tiddly-cite-chip")].map((chip) => chip.textContent);

describe("citationRanges", () => {
  it("finds each citation with its document positions", () => {
    const target = makeEditor("See [@a; @b] and @c.");
    const ranges = citationRanges(target.state.doc);
    expect(ranges.map((range) => [range.source, target.state.doc.textBetween(range.from, range.to)])).toEqual([
      ["[@a; @b]", "[@a; @b]"],
      ["@c", "@c"],
    ]);
  });
});

describe("citation chips", () => {
  it("shows formatted citations in place of the Pandoc source, in one render call", async () => {
    const target = makeEditor("See [@a; @b] and [@c].");
    await vi.waitFor(() => expect(chips(target)).toEqual(["(a; b 2024)", "(c 2024)"]));
    expect(render).toHaveBeenCalledTimes(1);
    expect(render).toHaveBeenCalledWith([[{ key: "a" }, { key: "b" }], [{ key: "c" }]]);
    const hidden = [...target.view.dom.querySelectorAll<HTMLElement>(".tiddly-cite-source")];
    expect(hidden.map((element) => element.textContent)).toEqual(["[@a; @b]", "[@c]"]);
  });

  it("shows the source again while the cursor is inside a citation", async () => {
    const target = makeEditor("See [@a] here.");
    await vi.waitFor(() => expect(chips(target)).toEqual(["(a 2024)"]));
    const [range] = citationRanges(target.state.doc);
    target.commands.setTextSelection(range.from + 2);
    expect(chips(target)).toEqual([]);
    expect(target.view.dom.querySelector(".tiddly-cite-source")).toBeNull();
  });

  it("never changes the saved text", async () => {
    const target = makeEditor("See [@a] here.");
    await vi.waitFor(() => expect(chips(target)).toEqual(["(a 2024)"]));
    expect(target.getText()).toBe("See [@a] here.");
  });

  it("leaves a bare @word that is not a source as plain text", async () => {
    render.mockImplementationOnce(async () => ({
      citations: ["(everyone?)"],
      bibliography: [],
      missing: ["everyone"],
      warning: null,
    }));
    const target = makeEditor("Hello @everyone.");
    await vi.waitFor(() => expect(render).toHaveBeenCalled());
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(chips(target)).toEqual([]);
  });
});

describe("citation chips with a problem", () => {
  it("say why saved copies were used", async () => {
    const warning = "Cannot read /lib.json; using saved copies of your sources";
    render.mockImplementationOnce(async () => ({ citations: ["(Lee 2020)"], bibliography: [], missing: [], warning }));
    const target = makeEditor("See [@saved].");
    await vi.waitFor(() => expect(chips(target)).toEqual(["(Lee 2020)"]));
    const chip = target.view.dom.querySelector<HTMLElement>(".tiddly-cite-chip")!;
    expect(chip.title).toBe(warning);
    expect(chip.classList).toContain("tiddly-cite-saved");
  });

  it("mark the source and say why when nothing can be formatted", async () => {
    render.mockImplementationOnce(() => Promise.reject("Cannot read style /gone.csl"));
    const target = makeEditor("See [@unstyled] and @everyone.");
    const marked = () => [...target.view.dom.querySelectorAll<HTMLElement>(".tiddly-cite-error")];
    await vi.waitFor(() => expect(marked().map((element) => element.textContent)).toEqual(["[@unstyled]"]));
    expect(marked()[0].title).toBe("Cannot read style /gone.csl");
    expect(chips(target)).toEqual([]);
  });

  it("mark nothing in a wiki without the Tauri bridge", async () => {
    editor = new TiptapEditor({
      extensions: [StarterKit, createCitationChipsExtension()],
      content: "<p>See [@published].</p>",
    });
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(editor.view.dom.querySelector(".tiddly-cite-error")).toBeNull();
  });
});

describe("citation chips of an open note", () => {
  const result = (text: string): CiteRendered => ({
    citations: [text],
    bibliography: [],
    missing: [],
    warning: null,
  });

  it.each([STYLE_CONFIG, LIBRARY_STATE])("are formatted again when %s changes", async (title) => {
    const wiki = stubWiki();
    render.mockImplementationOnce(async () => result("before"));
    const target = makeEditor(`See [@changes-${title === STYLE_CONFIG ? "style" : "library"}].`);
    await vi.waitFor(() => expect(chips(target)).toEqual(["before"]));
    render.mockImplementationOnce(async () => result("after"));
    wiki.set(title, "ieee");
    await vi.waitFor(() => expect(chips(target)).toEqual(["after"]));
    target.destroy();
    expect(wiki.listeners.size).toBe(0);
  });

  it("are asked for at once on each open, and show the last result when the note opens again", async () => {
    stubWiki();
    const first = makeEditor("See [@reopened].", 60_000);
    expect(render).toHaveBeenCalledTimes(1);
    await vi.waitFor(() => expect(chips(first)).toEqual(["(reopened 2024)"]));
    first.destroy();
    const second = makeEditor("See [@reopened].", 60_000);
    expect(chips(second)).toEqual(["(reopened 2024)"]);
    expect(render).toHaveBeenCalledTimes(2);
  });
});

describe("the note editor and the Citations preview", () => {
  Element.prototype.scrollIntoView ??= () => {};
  const CITE_PLUGIN = "$:/plugins/tiddly-cite/cite.js";
  const picker = () => document.querySelector(".tiddly-citation-picker");

  it.each([true, false])("adds no chip, menu, shortcut or text while it is off (markdown: %s)", async (markdown) => {
    const bridge = { cite_render: vi.fn(render), cite_library: vi.fn(async () => []) };
    vi.stubGlobal("__TW_TAURI_BRIDGE__", bridge);
    const open = () => {
      editor = new TiptapEditor({
        element: document.body.appendChild(document.createElement("div")),
        extensions: noteExtensions("Note", markdown),
        content: {
          type: "doc",
          content: [{ type: "paragraph", content: [{ type: "text", text: "See [@off]." }] }, { type: "paragraph" }],
        },
      });
      editor.commands.focus("end");
      return editor;
    };

    stubWiki();
    const off = open();
    off.commands.keyboardShortcut("Mod-Shift-c");
    expect(off.state.doc.lastChild!.textContent).toBe("");
    off.commands.insertContent("[@");
    await new Promise((resolve) => setTimeout(resolve, 400));
    expect(chips(off)).toEqual([]);
    expect(picker()).toBeNull();
    expect(off.state.doc.textContent).toBe("See [@off].[@");
    expect(bridge.cite_render).not.toHaveBeenCalled();
    off.destroy();

    stubWiki({ [CITE_PLUGIN]: "" });
    const on = open();
    on.commands.keyboardShortcut("Mod-Shift-c");
    expect(on.state.doc.lastChild!.textContent).toBe("[@");
    await vi.waitFor(() => expect(picker()).not.toBeNull());
    await vi.waitFor(() => expect(chips(on)).toEqual(["(off 2024)"]));
  });
});
