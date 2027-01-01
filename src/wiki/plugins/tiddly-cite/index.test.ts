// @vitest-environment node
import { createRequire } from "node:module";
import path from "node:path";
import { buildSync } from "esbuild";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { CiteItem } from "../../bridge";

const { JSDOM } = createRequire(import.meta.url)("jsdom");
const code = buildSync({
  entryPoints: [path.join(__dirname, "index.ts")],
  bundle: true,
  format: "cjs",
  write: false,
  external: ["$:/core/modules/widgets/widget.js"],
}).outputFiles[0].text;

const warning = "Cannot read /lib.json; using saved copies of your sources";

const renderMissing = async (source: string, item: CiteItem) => {
  const { window } = new JSDOM("<div id=root></div>");
  const cite_render = async () => ({ citations: ["(late2020?)"], bibliography: [], missing: [item.key], warning });
  vi.stubGlobal("window", Object.assign(window, { __TW_TAURI_BRIDGE__: { cite_render } }));
  vi.stubGlobal("document", window.document);
  vi.stubGlobal("DOMParser", window.DOMParser);
  vi.stubGlobal("Text", window.Text);
  const attributes: Record<string, string> = { source, items: JSON.stringify([item]) };
  class Widget {
    document = window.document;
    domNodes: Node[] = [];
    wiki = { getTiddler: () => undefined, getTiddlerText: () => "" };
    computeAttributes = () => ({});
    execute = () => {};
    getAttribute = (name: string, fallback: string) => attributes[name] ?? fallback;
    getVariable = () => "Note";
  }
  const exports: Record<string, new () => { render(parent: Element, next: null): void }> = {};
  new Function("exports", "require", "$tw", code)(exports, () => ({ widget: Widget }), { browser: true });
  const root = window.document.getElementById("root");
  new exports["tiddly-cite"]().render(root, null);
  const span = root.firstElementChild as HTMLSpanElement;
  await vi.waitFor(() => expect(span.title).not.toBe(""));
  return span;
};

describe("citation of a missing key while a library file cannot be read", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("names the file as well as the key", async () => {
    const span = await renderMissing("[@late2020]", { key: "late2020" });
    expect(span.title).toBe(`Not in your library: late2020\n${warning}`);
    expect([...span.classList]).toEqual(["tiddly-cite", "tiddly-cite-missing", "tiddly-cite-saved"]);
  });

  it("leaves a bare @word unmarked", async () => {
    const span = await renderMissing("@everyone", { key: "everyone", authorInText: true });
    expect(span.textContent).toBe("@everyone");
    expect([...span.classList]).toEqual(["tiddly-cite", "tiddly-cite-missing"]);
  });
});
