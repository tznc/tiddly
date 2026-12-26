// @vitest-environment node
import { createRequire } from "node:module";
import path from "node:path";
import { buildSync } from "esbuild";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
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
    addTiddler: vi.fn(),
    addEventListener: (_type: string, listener: typeof notify) => (notify = listener),
    removeEventListener: () => {},
    getCreationFields: () => ({}),
    getModificationFields: () => ({}),
  };
  const lib = {
    mountEditor: vi.fn(() => vi.fn()),
    renderSvg: vi.fn(() => new Promise(() => {})),
    renderPng: vi.fn(async () => Promise.reject(new Error("canvas failed"))),
    showExportError: vi.fn(),
  };
  const notifier = { display: vi.fn() };
  class Widget {
    domNodes: Node[] = [];
    computeAttributes = () => ({});
    getAttribute = (name: string) => (name === "tiddler" ? "D" : undefined);
    getVariable = () => "D";
  }
  const exports: Record<string, new () => { render(parent: Element, next: null): void }> = {};
  new Function("exports", "require", "$tw", code)(
    exports,
    (title: string) => (title.endsWith("widget.js") ? { widget: Widget } : lib),
    { browser: true, wiki, notifier, Tiddler: class {} },
  );
  const root = window.document.getElementById("root");
  new exports.excalidraw().render(root, null);
  const click = (selector: string) => window.document.querySelector(selector)?.click();
  return { window, document: window.document, wiki, lib, notifier, click, tiddlers, notify: () => notify({ D: {} }) };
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

  it("closes a failed editor, removes its layer and says so", () => {
    const { document, click, lib, notifier, tiddlers, notify } = renderWithStandInWiki(damaged);
    click(".tiddly-excalidraw-edit");
    tiddlers.set("D", { fields: { title: "D", type: EXCALIDRAW_TYPE, text: "" } });
    notify();
    const [, props] = lib.mountEditor.mock.calls[1] as never as [unknown, Record<string, (arg?: unknown) => void>];
    vi.spyOn(console, "error").mockImplementationOnce(() => {});
    props.onError(new Error("boom"));
    vi.runAllTimers();
    expect(document.querySelector(".tiddly-excalidraw-overlay")).toBeNull();
    expect(notifier.display).toHaveBeenCalledWith("$:/plugins/tiddly-excalidraw/notifications/editor-error");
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
