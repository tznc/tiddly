import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import TiddlerImportDropzone from "./TiddlerImportDropzone";

type Payload = { type: "enter" | "leave" } | { type: "drop"; paths: string[] };
const drag = vi.hoisted(() => ({ emit: (_event: { payload: unknown }) => {} }));
vi.mock("@tauri-apps/api/webview", () => ({
  getCurrentWebview: () => ({
    onDragDropEvent: (handler: typeof drag.emit) => {
      drag.emit = handler;
      return Promise.resolve(() => {});
    },
  }),
}));
const toastError = vi.hoisted(() => vi.fn());
vi.mock("sonner", () => ({ toast: { error: toastError } }));
vi.mock("./lib/api", () => ({
  readPluginAssetFile: async (path: string) => {
    if (path.endsWith(".exe")) throw "run.exe cannot be added.";
    return "YWFh";
  },
}));

const emit = (payload: Payload) => act(async () => drag.emit({ payload }));

describe("dropping files on the app window", () => {
  afterEach(cleanup);

  it("gives them to the plugin that is open in the workshop, and says which it cannot", async () => {
    const workshop = { postMessage: vi.fn() };
    render(<TiddlerImportDropzone getWorkshop={() => workshop as unknown as Window} />);
    await emit({ type: "enter" });
    expect(screen.getByText("Drop to add to the plugin")).toBeTruthy();
    await emit({ type: "drop", paths: ["/tmp/look.css", "/tmp/run.exe"] });
    await waitFor(() =>
      expect(workshop.postMessage).toHaveBeenCalledWith(
        { type: "tiddly:workshop-files", files: [{ name: "look.css", base64: "YWFh" }] },
        "*",
      ),
    );
    expect(toastError).toHaveBeenCalledWith("run.exe cannot be added.");
    expect(screen.queryByText("Drop to add to the plugin")).toBeNull();
  });

  it("imports them as notes when no plugin is open", async () => {
    render(<TiddlerImportDropzone getWorkshop={() => null} />);
    await emit({ type: "enter" });
    expect(screen.getByText("Drop to import")).toBeTruthy();
    await emit({ type: "drop", paths: ["/tmp/Note.tid"] });
    expect(screen.getByText("Import 1 file?")).toBeTruthy();
  });
});
