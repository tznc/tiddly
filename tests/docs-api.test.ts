import { beforeEach, describe, expect, it, vi } from "vitest";

const invoke = vi.fn(async (..._args: unknown[]) => undefined);
vi.mock("../src/lib/tauri-invoke", () => ({ tauriInvoke: invoke }));

const listeners = new Map<string, (event: { payload: unknown }) => void>();
vi.mock("@tauri-apps/api/event", () => ({
  listen: vi.fn(
    async (name: string, handler: (event: { payload: unknown }) => void) => {
      listeners.set(name, handler);
      return () => listeners.delete(name);
    },
  ),
}));

const { docsExport, docsFormats, docsRender } = await import("../src/lib/api");
const { bridge } = await import("../src/wiki/bridge");

const request = {
  title: "Paper",
  authors: ["Ada"],
  sections: [{ title: "Intro", format: "markdown", source: "Hi" }],
};

describe("tiddly-docs shell wrappers", () => {
  beforeEach(() => invoke.mockClear());

  it("map to the docs_* shell commands with camelCase args", async () => {
    await docsFormats();
    await docsRender(request, "html");
    await docsExport(request, ["pdf", "docx"], "/out", "Paper");
    expect(invoke.mock.calls).toEqual([
      ["docs_formats"],
      ["docs_render", { request, target: "html" }],
      [
        "docs_export",
        {
          request,
          targets: ["pdf", "docx"],
          folder: "/out",
          fileStem: "Paper",
        },
      ],
    ]);
  });

  it("are exposed to the wiki iframe through the bridge", async () => {
    await bridge.docs_formats();
    await bridge.docs_render(request, "html");
    await bridge.docs_export(request, ["pdf"], "/out", "Paper");
    expect(invoke.mock.calls.map(([name]) => name)).toEqual([
      "docs_formats",
      "docs_render",
      "docs_export",
    ]);
  });

  it("forwards docs-export-progress events to subscribers until unsubscribed", async () => {
    const seen: unknown[] = [];
    const unsubscribe = bridge.docs_export_subscribe((event) =>
      seen.push(event),
    );
    await vi.waitFor(() =>
      expect(listeners.has("docs-export-progress")).toBe(true),
    );
    listeners.get("docs-export-progress")!({
      payload: { target: "pdf", done: 0, total: 1 },
    });
    unsubscribe();
    listeners.get("docs-export-progress")!({
      payload: { target: "docx", done: 1, total: 2 },
    });
    expect(seen).toEqual([{ target: "pdf", done: 0, total: 1 }]);
  });
});
