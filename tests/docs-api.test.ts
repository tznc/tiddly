import { beforeEach, describe, expect, it, vi } from "vitest";

const invoke = vi.fn(async (..._args: unknown[]) => undefined);
vi.mock("../src/lib/tauri-invoke", () => ({ tauriInvoke: invoke }));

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

  it("map saving a note's data to its shell command", async () => {
    await bridge.docs_save_data("tid", "title: Ana", "/out", "Ana");
    expect(invoke).toHaveBeenCalledExactlyOnceWith("docs_save_data", {
      target: "tid",
      data: "title: Ana",
      folder: "/out",
      fileStem: "Ana",
    });
  });

  it("are exposed to the wiki iframe through the bridge", async () => {
    await bridge.docs_formats();
    await bridge.docs_render(request, "html");
    await bridge.docs_export(request, ["pdf"], "/out", "Paper");
    expect(invoke.mock.calls.map(([name]) => name)).toEqual(["docs_formats", "docs_render", "docs_export"]);
  });
});
