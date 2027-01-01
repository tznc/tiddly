import { cleanup, render, screen } from "@testing-library/react";
import type { RefObject } from "react";
import { it, vi } from "vitest";
import App from "../../../src/App";
import * as api from "../../../src/lib/api";
import { NotesLoading } from "../../../src/NotesLoading";
import { captureDocument } from "../capture";

const viewport = { width: 390, height: 844 };

it("captures the start-up bar on a phone", async () => {
  vi.spyOn(api, "getSharedAppState").mockReturnValue(new Promise(() => {}));
  render(<App />);
  await screen.findByText("Opening your workspace…");
  await captureDocument(document, {
    name: "start-progress-01-workspace",
    viewport,
    expectations: ["The starting card has a bar about a fifth full, with the current step below it."],
  });
  cleanup();

  const page: { $tw?: object } = {};
  const frame = { contentWindow: page, contentDocument: null, toggleAttribute: () => {} };
  render(<NotesLoading frame={{ current: frame } as unknown as RefObject<HTMLIFrameElement>} />);
  await captureDocument(document, {
    name: "start-progress-02-page",
    viewport,
    expectations: ["A centered bar is two fifths full above 'Loading the wiki…'."],
  });

  const syncadaptor = { hasStatus: true, loadFailed: false, openNotesLoaded: false, isLoading: () => true };
  page.$tw = { pageWidgetNode: {}, syncer: { syncadaptor } };
  await screen.findByText("Loading your notes…");
  await captureDocument(document, {
    name: "start-progress-03-notes",
    viewport,
    expectations: ["The bar is four fifths full above 'Loading your notes…'."],
  });
}, 60000);
