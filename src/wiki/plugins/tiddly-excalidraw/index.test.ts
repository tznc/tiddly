// @vitest-environment node
import { createRequire } from "node:module";
import path from "node:path";
import { buildSync } from "esbuild";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { blockControlEvents } from "../tiddly-editor/wikitext/useBlockFocus";
import { EXCALIDRAW_TYPE } from "./excalidraw-core";

const { JSDOM } = createRequire(import.meta.url)("jsdom");
const code = buildSync({
  entryPoints: [path.join(__dirname, "index.ts")],
  bundle: true,
  format: "cjs",
  write: false,
  external: ["$:/core/modules/widgets/widget.js"],
}).outputFiles[0].text;

const rect = { id: "a", type: "rectangle" };
const damaged = JSON.stringify({ elements: [rect, null] });

const renderWithStandInWiki = (text: string) => {
  const { window } = new JSDOM("<div id=root></div>", { url: "http://localhost/" });
  vi.stubGlobal("window", window);
  vi.stubGlobal("MutationObserver", window.MutationObserver);
  vi.stubGlobal("HTMLButtonElement", window.HTMLButtonElement);
  const tiddlers = new Map([["D", { fields: { title: "D", type: EXCALIDRAW_TYPE, text } }]]);
  let notify = (_changes: object) => {};
  const wiki = {
    getTiddler: (title: string) => tiddlers.get(title),
    getTiddlerText: (title: string, fallback: string) => tiddlers.get(title)?.fields.text ?? fallback,
    getTiddlerList: () => [],
    addTiddler: vi.fn(),
    addToHistory: vi.fn(),
    addEventListener: (_type: string, listener: typeof notify) => (notify = listener),
    removeEventListener: () => {},
    getCreationFields: () => ({}),
    getModificationFields: () => ({}),
  };
  const lib = {
    mountEditor: vi.fn(() => ({ setDark: vi.fn(), unmount: vi.fn() })),
    renderSvg: vi.fn(() => new Promise(() => {})),
    renderPng: vi.fn(async () => Promise.reject(new Error("canvas failed"))),
    showExportError: vi.fn(),
  };
  const notifier = { display: vi.fn() };
  const dispatchEvent = vi.fn();
  class Widget {
    domNodes: Node[] = [];
    document = window.document;
    dispatchEvent = dispatchEvent;
    computeAttributes = () => ({});
    getAttribute = (name: string) => (name === "tiddler" ? "D" : undefined);
    getVariable = () => "D";
  }
  const navigateTiddler = vi.fn();
  const Story = class {
    navigateTiddler = navigateTiddler;
  };
  const exports: Record<string, new () => { render(parent: Element, next: null): void }> = {};
  new Function("exports", "require", "$tw", code)(
    exports,
    (title: string) => (title.endsWith("widget.js") ? { widget: Widget } : lib),
    { browser: true, wiki, notifier, Story, Tiddler: class {} },
  );
  const root = window.document.getElementById("root");
  new exports.excalidraw().render(root, null);
  const click = (selector: string) => window.document.querySelector(selector)?.click();
  const ready = {
    navigateTiddler,
    window,
    document: window.document,
    wiki,
    lib,
    notifier,
    dispatchEvent,
    click,
    tiddlers,
  };
  return { ...ready, notify: () => notify({ D: {} }) };
};

describe("drawing widget with a broken file", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("says that a drawing cannot be read, and offers no editor", () => {
    const { document, click, lib, wiki } = renderWithStandInWiki("<<<<<<< HEAD\n{}");
    expect(document.querySelector(".tiddly-excalidraw-preview").textContent).toBe(
      "This drawing cannot be read. Its file is unchanged.",
    );
    expect(document.querySelector("button, .tiddly-excalidraw-empty")).toBeNull();
    click(".tiddly-excalidraw-preview");
    expect(lib.mountEditor).not.toHaveBeenCalled();
    expect(wiki.addTiddler).not.toHaveBeenCalled();
  });

  it("writes nothing when a damaged drawing is opened and closed without an edit", () => {
    const { click, lib, wiki } = renderWithStandInWiki(damaged);
    click(".tiddly-excalidraw-edit");
    const [, props] = lib.mountEditor.mock.calls[0] as never as [unknown, Record<string, (arg?: unknown) => void>];
    props.onChange({ elements: [rect], appState: {}, files: {} });
    props.onClose();
    expect(wiki.addTiddler).not.toHaveBeenCalled();
  });

  it("writes the first edit", () => {
    const { click, lib, wiki } = renderWithStandInWiki(damaged);
    click(".tiddly-excalidraw-edit");
    const [, props] = lib.mountEditor.mock.calls[0] as never as [unknown, Record<string, (arg?: unknown) => void>];
    props.onChange({ elements: [rect], appState: {}, files: {} });
    props.onChange({ elements: [], appState: {}, files: {} });
    props.onClose();
    expect(wiki.addTiddler).toHaveBeenCalledOnce();
  });

  it("opens a linked note as the story does", () => {
    const { click, lib, navigateTiddler, wiki } = renderWithStandInWiki(damaged);
    click(".tiddly-excalidraw-edit");
    const [, props] = lib.mountEditor.mock.calls[0] as never as [unknown, Record<string, (arg?: unknown) => void>];
    props.onOpenLink("#Linked");
    expect(wiki.addToHistory).toHaveBeenCalledExactlyOnceWith("Linked");
    expect(navigateTiddler).toHaveBeenCalledExactlyOnceWith("Linked");
  });

  it("closes a failed editor, removes its layer and says so", () => {
    const { document, click, lib, notifier, tiddlers, notify } = renderWithStandInWiki(damaged);
    click(".tiddly-excalidraw-edit");
    tiddlers.set("D", { fields: { title: "D", type: EXCALIDRAW_TYPE, text: '{"elements":[]}' } });
    notify();
    const [, props] = lib.mountEditor.mock.calls[1] as never as [unknown, Record<string, (arg?: unknown) => void>];
    vi.spyOn(console, "error").mockImplementationOnce(() => {});
    props.onError(new Error("boom"));
    vi.runAllTimers();
    expect(document.querySelector(".tiddly-excalidraw-overlay")).toBeNull();
    expect(notifier.display).toHaveBeenCalledWith("$:/plugins/tiddly-app-excalidraw/notifications/editor-error");
  });

  it("says why an export failed", async () => {
    const { document, click, lib } = renderWithStandInWiki(damaged);
    click(".tiddly-excalidraw-edit");
    const [, props] = lib.mountEditor.mock.calls[0] as never as [unknown, Record<string, (...args: unknown[]) => void>];
    vi.spyOn(console, "error").mockImplementationOnce(() => {});
    props.onExport("png", { elements: [rect], appState: {}, files: {} });
    await vi.runAllTimersAsync();
    expect(lib.showExportError).toHaveBeenCalledWith(document, "Could not export PNG: canvas failed");
  });
});

/* `fire` is false when the default, which would navigate the frame, was prevented. */
describe("links on shapes", () => {
  afterEach(() => vi.unstubAllGlobals());

  const linked = async (link: string) => {
    const stand = renderWithStandInWiki(JSON.stringify({ elements: [rect] }));
    const { window, document, lib, tiddlers, notify } = stand;
    tiddlers.set('Say "hi"', { fields: { title: 'Say "hi"', type: "", text: "" } });
    const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    const anchor = svg.appendChild(document.createElementNS("http://www.w3.org/2000/svg", "a"));
    anchor.setAttribute("href", link);
    lib.renderSvg.mockResolvedValue(svg as never);
    const open = vi.fn();
    window.__TW_TAURI_BRIDGE__ = { open_url: open };
    const redrawn = JSON.stringify({ elements: [rect], appState: {} });
    tiddlers.set("D", { fields: { title: "D", type: EXCALIDRAW_TYPE, text: redrawn } });
    notify();
    await vi.waitFor(() => expect(anchor.isConnected).toBe(true));
    const fire = (target: Element, type = "click", init = {}) =>
      target.dispatchEvent(new window.MouseEvent(type, { bubbles: true, cancelable: true, ...init }));
    return { ...stand, anchor, open, fire };
  };

  it.each([
    ["https://example.invalid/page", "https://example.invalid/page"],
    ["HTTP://Example.invalid", "http://example.invalid/"],
    ["mailto:a@example.invalid", "mailto:a@example.invalid"],
  ])("opens %s outside the app, also with a modifier key", async (link, url) => {
    const { anchor, open, fire } = await linked(link);
    expect(fire(anchor)).toBe(false);
    expect(fire(anchor, "click", { ctrlKey: true, shiftKey: true })).toBe(false);
    expect(open.mock.calls).toEqual([[url], [url]]);
  });

  it.each([
    "google.com",
    "about:blank",
    "javascript:alert(1)",
    "data:text/html,x",
    "file:///etc/passwd",
    "ftp://example.invalid",
    "/page",
    "//example.invalid",
    "#",
    "",
  ])("does nothing for %j", async (link) => {
    const { anchor, open, fire, dispatchEvent } = await linked(link);
    expect(fire(anchor)).toBe(false);
    expect(open).not.toHaveBeenCalled();
    expect(dispatchEvent).not.toHaveBeenCalled();
  });

  it.each(["Say &quot;hi&quot;", "#Say &quot;hi&quot;", "#Say%20%22hi%22"])("opens the note from %s", async (link) => {
    const { anchor, open, fire, dispatchEvent } = await linked(link);
    expect(fire(anchor)).toBe(false);
    expect(dispatchEvent).toHaveBeenCalledWith(expect.objectContaining({ navigateTo: 'Say "hi"' }));
    expect(open).not.toHaveBeenCalled();
  });

  it("keeps the click from a block around the drawing, which would open for editing", async () => {
    const { document, anchor, fire } = await linked("https://example.invalid/page");
    const block = vi.fn();
    document.body.addEventListener("click", block);
    fire(anchor);
    expect(block).not.toHaveBeenCalled();
  });

  it("opens nothing on a middle click, and does not let it navigate", async () => {
    const { anchor, open, fire } = await linked("https://example.invalid/page");
    expect(fire(anchor, "auxclick", { button: 1 })).toBe(false);
    expect(open).not.toHaveBeenCalled();
  });

  it("handles links in the editor and in its dialogs, until it closes", async () => {
    const { document, click, lib, open, fire } = await linked("#D");
    click(".tiddly-excalidraw-edit");
    const [overlay, props] = lib.mountEditor.mock.calls[0] as never as [
      Element,
      Record<string, (link: string) => void>,
    ];
    const modal = document.body.appendChild(document.createElement("div"));
    modal.className = "excalidraw-modal-container";
    for (const parent of [overlay, modal]) {
      const link = parent.appendChild(document.createElement("a"));
      link.href = "https://example.invalid/docs";
      expect(fire(link)).toBe(false);
      expect(fire(link, "auxclick", { button: 1 })).toBe(false);
    }
    expect(open).toHaveBeenCalledTimes(2);

    props.onOpenLink("https://example.invalid/page");
    expect(document.querySelector(".tiddly-excalidraw-overlay")).toBeTruthy();
    props.onOpenLink('Say "hi"');
    expect(document.querySelector(".tiddly-excalidraw-overlay")).toBeNull();
    expect(open).toHaveBeenCalledTimes(3);
    const link = modal.querySelector("a") as HTMLAnchorElement;
    link.href = "#x";
    expect(fire(link)).toBe(true);
  });
});

describe("a linked shape in a rich editor block", () => {
  it("keeps its press, so that the block does not open for editing before the click", () => {
    const { window } = new JSDOM('<div class="tiddly-excalidraw-preview"><svg><a href="#D"><path /></a></svg></div>');
    const target = window.document.querySelector("path");
    expect(blockControlEvents.mousedown(null, { target } as never)).toBe(true);
  });
});
