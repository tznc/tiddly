import { execFileSync } from "node:child_process";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { render, screen, waitFor } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import App from "../../../src/App";
import { TestWiki } from "../../../tests/test-utils";
import { captureDocument } from "../capture";

type DropHandler = (event: { payload: { type: "drop"; paths: string[]; position: { x: number; y: number } } }) => void;

const dropHandlers = vi.hoisted(() => new Set<DropHandler>());
vi.mock("@tauri-apps/api/webview", () => ({
  getCurrentWebview: () => ({
    onDragDropEvent: (handler: DropHandler) => {
      dropHandlers.add(handler);
      return Promise.resolve(() => {
        dropHandlers.delete(handler);
      });
    },
  }),
}));

it("captures importing an Anki package and reviewing its cards", async () => {
  render(<App />);
  const wiki = new TestWiki();
  const { iframeBody, iframeDoc, iframeQueries, iframeWin, user } = await wiki.open();
  const tw = (iframeWin as unknown as { $tw: { wiki: { tiddlerExists(title: string): boolean } } }).$tw;

  const apkg = join(mkdtempSync(join(tmpdir(), "tiddly-apkg-")), "Spanish.apkg");
  execFileSync("python3", [resolve("scripts/screenshot/fixtures/make_apkg.py"), apkg]);
  dropHandlers.forEach((handler) => handler({ payload: { type: "drop", paths: [apkg], position: { x: 100, y: 100 } } }));
  await screen.findByText("Import 1 file?");
  await user.click(await screen.findByRole("button", { name: "Import" }));
  await screen.findByText(/Imported/);
  await waitFor(() => expect(tw.wiki.tiddlerExists("gato means cat")).toBe(true));

  await user.click(await iframeQueries.findByText("All", { selector: "button *" }));
  await iframeQueries.findAllByText("Days of the week");
  await captureDocument(iframeDoc, {
    name: "srs-apkg-import-01-notes",
    expectations: [
      "The All list shows the imported notes 'perro', 'gato means cat' and 'Days of the week'.",
    ],
  });

  await user.click(await iframeQueries.findByRole("button", { name: "Review view" }));
  await waitFor(() => expect(iframeBody.querySelector(".tiddly-srs-question")?.textContent).toBe("Days of the week"));
  await user.keyboard(" ");
  await waitFor(() => expect(iframeBody.querySelector(".tiddly-srs-answer")?.textContent).toContain("martes"));
  await captureDocument(iframeDoc, {
    name: "srs-apkg-import-02-review",
    expectations: [
      "The review view reads '4 due' and asks 'Days of the week' from the imported note; the answer shows 'lunes' and 'martes' on separate lines.",
      "Four grade buttons (Again, Hard, Good, Easy) are visible below the answer.",
    ],
  });

  wiki.disposeWikiShellIframe();
}, 60000);
