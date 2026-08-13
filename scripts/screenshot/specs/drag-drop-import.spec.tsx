import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { render, screen, waitFor } from "@testing-library/react";
import { it, expect, vi } from "vitest";
import { toast } from "sonner";
import App from "../../../src/App";
import { TestWiki, Verifier } from "../../../tests/test-utils";
import { captureDocument } from "../capture";

type DragDropPayload =
  | { type: "enter"; paths: string[]; position: { x: number; y: number } }
  | { type: "over"; position: { x: number; y: number } }
  | { type: "drop"; paths: string[]; position: { x: number; y: number } }
  | { type: "leave" };
type DragDropHandler = (event: { payload: DragDropPayload }) => void;

// `TiddlerImportDropzone` drives its UI purely off `getCurrentWebview().onDragDropEvent`
// (`@tauri-apps/api/webview`). That, in turn, needs real Tauri IPC plumbing
// (`window.__TAURI_INTERNALS__.transformCallback`, `plugin:event|listen`, ...) this test
// harness doesn't provide -- so mock the module at the same boundary the component calls,
// the same way `tests/setup.ts` mocks `@tauri-apps/api/core`'s `invoke` and
// `@tauri-apps/api/event`'s `listen` for every other spec. This drives the exact handler
// logic the real app runs; only the OS/webview transport is faked.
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

function emitDragDropEvent(payload: DragDropPayload) {
  dragDropHandlers.forEach((handler) => handler({ payload }));
}

it("captures the tiddler drag-and-drop import flow", async () => {
  render(<App />);
  const wiki = new TestWiki();
  const { iframe, iframeDoc, iframeQueries, iframeWin, user } = await wiki.open();

  const dropDir = mkdtempSync(join(tmpdir(), "tiddly-dropped-tiddler-"));
  const droppedPath = join(dropDir, "Dropped From Browser.tid");
  writeFileSync(
    droppedPath,
    "title: Dropped From Browser\ntags: \n\nHello from a browser tab, imported via drag-and-drop.",
    "utf8",
  );

  // Drive the real flow first, verifying against the live wiki iframe: drag-enter shows the
  // overlay, the drop opens a confirmation dialog (dropped content is untrusted), confirming
  // imports the file via the real Rust backend, and the shell nudges the iframe to sync so
  // the tiddler shows up without a reload.
  emitDragDropEvent({ type: "enter", paths: [droppedPath], position: { x: 100, y: 100 } });
  await screen.findByText("Drop to import");

  emitDragDropEvent({ type: "drop", paths: [droppedPath], position: { x: 100, y: 100 } });
  await screen.findByText("Import 1 tiddler?");
  await user.click(await screen.findByRole("button", { name: "Import" }));
  await screen.findByText('Imported "Dropped From Browser"');

  // The toast confirms the Rust-side save; the wiki still needs its own postMessage-triggered
  // `$tw.syncer.syncFromServer()` round trip (getUpdatedTiddlers -> loadTiddler ->
  // wiki.addTiddler) to load the tiddler into $tw.wiki. Wait for that directly, rather than
  // navigating to "All" first -- the All-list view was observed to not pick up a tiddler that
  // lands after it's already on screen.
  const tw = (iframeWin as unknown as { $tw: { wiki: { getTiddler: (title: string) => unknown } } }).$tw;
  await waitFor(() => {
    expect(tw.wiki.getTiddler("Dropped From Browser")).toBeTruthy();
  });

  await user.click(await iframeQueries.findByText("All", { selector: "button *" }));
  await iframeQueries.findAllByText("Dropped From Browser");
  await captureDocument(iframeDoc, {
    name: "drag-drop-import-04-tiddler-in-list",
    expectations: [
      "A tiddler titled 'Dropped From Browser' is open in the story river.",
      "Its body reads 'Hello from a browser tab, imported via drag-and-drop.'",
    ],
  });

  const onDisk = wiki
    .listTidBasenames()
    .some((basename) =>
      Verifier.tiddlerContains(
        join(wiki.tiddlersDir, basename),
        "Hello from a browser tab, imported via drag-and-drop.",
      ),
    );
  expect(onDisk).toBe(true);

  // Cancelling the confirmation must actually block the import -- this dialog exists
  // specifically to stop untrusted content from reaching disk without explicit consent.
  const shouldNotImportPath = join(dropDir, "Should Not Import.tid");
  writeFileSync(
    shouldNotImportPath,
    "title: Should Not Import\n\nThis must never be written to the wiki folder.",
    "utf8",
  );
  emitDragDropEvent({ type: "drop", paths: [shouldNotImportPath], position: { x: 100, y: 100 } });
  await screen.findByText("Import 1 tiddler?");
  await user.click(await screen.findByRole("button", { name: "Cancel" }));
  await waitFor(() => {
    expect(screen.queryByText("Import 1 tiddler?")).toBeNull();
  });
  expect(
    wiki
      .listTidBasenames()
      .some((basename) => Verifier.tiddlerContains(join(wiki.tiddlersDir, basename), "must never be written")),
  ).toBe(false);

  // The overlay, confirmation dialog, and toast all render in the OUTER shell document, as
  // siblings of the wiki iframe -- but capturing the outer document with a live iframe still
  // attached makes Chromium re-boot a fresh, bridge-less TiddlyWiki instance inside it while
  // rasterizing (it re-fetches the iframe's `src` with none of jsdom's live JS context), which
  // paints TW's own "Internal JavaScript Error" screen over everything. Detach the iframe
  // first -- harmless here since the real assertions above already ran against the live wiki
  // -- then re-trigger the same states purely for these illustrative screenshots.
  iframe.remove();

  // Clear the toast from the real import above so it doesn't bleed into the "dragging" shot.
  toast.dismiss();
  await waitFor(() => {
    expect(screen.queryByText('Imported "Dropped From Browser"')).toBeNull();
  });

  emitDragDropEvent({ type: "enter", paths: [droppedPath], position: { x: 100, y: 100 } });
  await screen.findByText("Drop to import");
  await captureDocument(document, {
    name: "drag-drop-import-01-dragging",
    expectations: [
      "A dashed green border overlays the app window with a centered 'Drop to import' card.",
      "The card also reads '.tid or .json tiddler files'.",
    ],
  });

  emitDragDropEvent({ type: "drop", paths: [droppedPath], position: { x: 100, y: 100 } });
  await screen.findByText("Import 1 tiddler?");
  await captureDocument(document, {
    name: "drag-drop-import-02-confirm",
    expectations: [
      "A confirmation dialog titled 'Import 1 tiddler?' is visible, warning that the content is untrusted and may run scripts/macros inside the wiki.",
      "The dialog lists 'Dropped From Browser.tid' and has Cancel and Import buttons.",
    ],
  });

  await user.click(await screen.findByRole("button", { name: "Import" }));
  await screen.findByText('Imported "Dropped From Browser"');
  await captureDocument(document, {
    name: "drag-drop-import-03-toast",
    expectations: [
      "A success toast reading 'Imported \"Dropped From Browser\"' is visible.",
      "The confirmation dialog and drag overlay from the previous screenshots are gone.",
    ],
  });

  wiki.disposeWikiShellIframe();
}, 60000);
