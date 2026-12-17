import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { render, screen, waitFor } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import App from "../../../src/App";
import { twPutTiddler, twReloadWikiStore } from "../../../src/lib/api";
import { TestWiki, waitForTiddlerSynced } from "../../../tests/test-utils";
import { captureDocument } from "../capture";

type DragDropPayload =
  | { type: "enter"; paths: string[]; position: { x: number; y: number } }
  | { type: "drop"; paths: string[]; position: { x: number; y: number } };
type DragDropHandler = (event: { payload: DragDropPayload }) => void;

const dragDropHandlers = vi.hoisted(() => new Set<DragDropHandler>());
vi.mock("@tauri-apps/api/webview", () => ({
  getCurrentWebview: () => ({
    onDragDropEvent: (handler: DragDropHandler) => {
      dragDropHandlers.add(handler);
      return Promise.resolve(() => {
        dragDropHandlers.delete(handler);
      });
    },
  }),
}));

const emitDragDropEvent = (payload: DragDropPayload) => dragDropHandlers.forEach((handler) => handler({ payload }));

it("captures importing an Obsidian canvas by dropping it on the app", async () => {
  render(<App />);
  const wiki = new TestWiki();
  const { iframeDoc, iframeQueries, iframeWin, user } = await wiki.open();
  await twPutTiddler("Memory consolidation", { text: "Sleep moves new memories into the neocortex." });
  await twReloadWikiStore();
  await waitForTiddlerSynced(iframeWin, "Memory consolidation");

  const dropDir = mkdtempSync(join(tmpdir(), "tiddly-dropped-canvas-"));
  const droppedPath = join(dropDir, "Thesis map.canvas");
  writeFileSync(
    droppedPath,
    JSON.stringify({
      nodes: [
        { id: "a", type: "file", file: "Notes/Memory consolidation.md", x: 20, y: 20, width: 250, height: 60 },
        { id: "t", type: "text", text: "# Do naps count?\nCheck Mednick 2003.", x: 20, y: 220, width: 250, height: 80 },
        { id: "g", type: "group", label: "Literature", x: 0, y: 0, width: 400, height: 400 },
      ],
      edges: [{ id: "e", fromNode: "t", toNode: "a" }],
    }),
    "utf8",
  );

  emitDragDropEvent({ type: "drop", paths: [droppedPath], position: { x: 100, y: 100 } });
  await screen.findByText("Import 1 file?");
  await user.click(await screen.findByRole("button", { name: "Import" }));
  await screen.findByText("Imported 2 tiddlers");

  await waitForTiddlerSynced(iframeWin, "Thesis map");
  await user.click(await iframeQueries.findByText("Canvas", { selector: "button *" }));
  await iframeQueries.findByRole("button", { name: /^Do naps count\?/ }, { timeout: 10000 });
  await iframeQueries.findByTestId("edge Do naps count?→Memory consolidation");
  await waitFor(() => expect(iframeDoc.body.textContent).toContain("Sleep moves new memories"));
  await captureDocument(iframeDoc, {
    name: "obsidian-canvas-01-imported",
    expectations: [
      "The canvas pane shows a 'Thesis map' canvas with cards for Memory consolidation and Do naps count?",
      "A solid line joins Do naps count? to Memory consolidation.",
    ],
  });

  wiki.disposeWikiShellIframe();
}, 60000);
