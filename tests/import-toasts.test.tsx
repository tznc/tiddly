import { act, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { toast } from "sonner";
import { afterEach, describe, expect, it, vi } from "vitest";
import * as api from "../src/lib/api";
import TiddlerImportDropzone from "../src/TiddlerImportDropzone";

type Drop = (event: { payload: { type: string; paths: string[] } }) => void;
const webview = vi.hoisted(() => ({ drop: undefined as unknown }));

vi.mock("@tauri-apps/api/webview", () => ({
  getCurrentWebview: () => ({
    onDragDropEvent: async (handler: unknown) => {
      webview.drop = handler;
      return () => {};
    },
  }),
}));

afterEach(() => vi.restoreAllMocks());

/* The newest message covers the older ones, so the one with the Review button comes last. */
describe("messages after a dropped file is imported", () => {
  const importing = async (imported: string[], notices: string[] = []) => {
    vi.spyOn(api, "importTiddlerFiles").mockResolvedValue({ imported, errors: [], notices });
    const shown: string[] = [];
    vi.spyOn(toast, "info").mockImplementation((text) => shown.push(`info: ${String(text)}`));
    vi.spyOn(toast, "success").mockImplementation((text) => shown.push(`success: ${String(text)}`));
    const onImported = vi.fn();
    render(<TiddlerImportDropzone onImported={onImported} />);
    await act(async () => (webview.drop as Drop)({ payload: { type: "drop", paths: ["/tmp/file.json"] } }));
    await userEvent.click(await screen.findByRole("button", { name: "Import" }));
    await vi.waitFor(() => expect(onImported).toHaveBeenCalledOnce());
    return shown;
  };

  it("asks for a review of a plugin, and says no more", async () => {
    expect(await importing(["$:/plugins/acme/hello"])).toEqual(["info: Plugin imported"]);
  });

  it("asks for the review last when notes came with the plugin", async () => {
    expect(await importing(["A", "$:/plugins/acme/hello"])).toEqual(['success: Imported "A"', "info: Plugin imported"]);
  });

  it("says what the file held that was not imported", async () => {
    const warning = vi.spyOn(toast, "warning");
    await importing(["A"], ["deck.apkg: 2 Anki cards were not imported."]);
    expect(warning).toHaveBeenCalledWith("deck.apkg: 2 Anki cards were not imported.", { duration: 10000 });
  });

  it("says how many canvas cards were skipped", async () => {
    vi.spyOn(api, "readCanvasFile").mockResolvedValue('{"nodes":[{"type":"link","url":" $:/SiteTitle"}]}');
    vi.spyOn(api, "twGetTiddler").mockRejectedValue(new Error("missing"));
    vi.spyOn(api, "twPutTiddler").mockResolvedValue(undefined as never);
    const warning = vi.spyOn(toast, "warning");
    render(<TiddlerImportDropzone onImported={vi.fn()} />);
    await act(async () => (webview.drop as Drop)({ payload: { type: "drop", paths: ["/tmp/Map.canvas"] } }));
    await userEvent.click(await screen.findByRole("button", { name: "Import" }));
    await vi.waitFor(() =>
      expect(warning).toHaveBeenCalledWith("Skipped 1 card with a title that starts with $:/.", { duration: 10000 }),
    );
  });

  it("says that the import is running, until it ends", async () => {
    const loading = vi.spyOn(toast, "loading").mockReturnValue(7);
    const dismiss = vi.spyOn(toast, "dismiss");
    await importing(["A", "B"]);
    expect(loading).toHaveBeenCalledWith("Importing…");
    await vi.waitFor(() => expect(dismiss).toHaveBeenCalledWith(7));
  });
});

describe("a dropped .org file", () => {
  it("is imported only after the user confirms", async () => {
    const importFiles = vi.spyOn(api, "importTiddlerFiles").mockResolvedValue({ imported: ["Plan"], errors: [] });
    render(<TiddlerImportDropzone />);
    await act(async () => (webview.drop as Drop)({ payload: { type: "drop", paths: ["/tmp/Plan.org"] } }));
    expect(await screen.findByRole("button", { name: "Import" })).toBeTruthy();
    expect(importFiles).not.toHaveBeenCalled();
    await userEvent.click(screen.getByRole("button", { name: "Import" }));
    await vi.waitFor(() => expect(importFiles).toHaveBeenCalledWith(["/tmp/Plan.org"]));
  });
});
