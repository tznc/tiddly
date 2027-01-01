import { render, screen, waitFor } from "@testing-library/react";
import type { RefObject } from "react";
import { expect, it } from "vitest";
import { NotesLoading } from "../src/NotesLoading";

it("moves the start-up bar on as the wiki loads, boots and gets its notes", async () => {
  const page: { $tw?: object } = {};
  const frame = { contentWindow: page, contentDocument: null, toggleAttribute: () => {}, focus: () => {} };
  render(<NotesLoading frame={{ current: frame } as unknown as RefObject<HTMLIFrameElement>} />);
  const value = () => Number(screen.getByRole("progressbar").getAttribute("aria-valuenow"));

  screen.getByText("Loading the wiki…");
  const loading = value();

  page.$tw = {};
  await screen.findByText("Starting the wiki…");
  const starting = value();
  expect(starting).toBeGreaterThan(loading);

  const syncadaptor = { hasStatus: true, loadFailed: false, openNotesLoaded: false, isLoading: () => true };
  page.$tw = { pageWidgetNode: {}, syncer: { syncadaptor } };
  await screen.findByText("Loading your notes…");
  expect(value()).toBeGreaterThan(starting);

  syncadaptor.isLoading = () => false;
  await waitFor(() => expect(screen.queryByRole("progressbar")).toBeNull());
});
