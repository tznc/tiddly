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
  const importing = async (...imported: string[]) => {
    vi.spyOn(api, "importTiddlerFiles").mockResolvedValue({ imported, errors: [] });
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
    expect(await importing("$:/plugins/acme/hello")).toEqual(["info: Plugin imported"]);
  });

  it("asks for the review last when notes came with the plugin", async () => {
    expect(await importing("A", "$:/plugins/acme/hello")).toEqual(['success: Imported "A"', "info: Plugin imported"]);
  });
});
