import { act, cleanup, render, waitFor, within } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";

import App from "../src/App";
import { TRASH_VIEW_TITLE } from "../src/wiki/plugins/tiddly-trash/trash-core";
import { TestWiki } from "./test-utils";

vi.mock("@tauri-apps/plugin-deep-link", () => ({
  getCurrent: vi.fn(async () => null),
  onOpenUrl: vi.fn(async () => () => {}),
}));
vi.mock("../src/sync/auth", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  supabase: {
    auth: {
      getSession: async () => ({ data: { session: null } }),
      onAuthStateChange: () => ({ data: { subscription: { unsubscribe() {} } } }),
    },
  },
}));

let wiki: TestWiki;

afterEach(() => {
  cleanup();
  wiki.disposeWikiShellIframe();
  localStorage.clear();
});

it("goes to a page, opens Settings and switches the theme from the command palette", async () => {
  render(<App />);
  wiki = new TestWiki();
  const session = await wiki.open();
  const win = session.iframeWin as typeof window & { $tw: { wiki: { filterTiddlers(filter: string): string[] } } };
  const posted = vi.spyOn(win.parent, "postMessage").mockImplementation(() => {});
  const openPalette = async () => {
    act(() => void win.dispatchEvent(new win.Event("tiddly-ui-cmdk-open")));
    const clickable = await waitFor(() => {
      const dialog = session.iframeQueries.getByRole("dialog", { name: "Command Menu" });
      expect(dialog.style.pointerEvents).toBe("auto");
      return dialog;
    });
    return within(clickable);
  };
  const run = async (query: string, row: string) => {
    const palette = await openPalette();
    await session.user.type(palette.getByRole("combobox"), query);
    expect(palette.getAllByRole("option")[0].textContent).toBe(row);
    await session.user.keyboard("{Enter}");
  };

  const unfiltered = await openPalette();
  expect(unfiltered.queryByRole("option", { name: "Trash" })).toBeNull();
  await session.user.keyboard("{Escape}");

  await run("trash", "Trash");
  await waitFor(() => expect(win.$tw.wiki.filterTiddlers("[list[$:/StoryList]]")).toEqual([TRASH_VIEW_TITLE]));

  await run("journal", "Journal");

  await run("settings", "Settings");
  expect(posted).toHaveBeenCalledWith({ type: "tiddly:open-settings" }, "*");

  await run("dark", "Switch to dark");
  await waitFor(() => expect(win.document.documentElement.dataset.theme).toBe("dark"));
  await run("light", "Switch to light");
  await waitFor(() => expect(win.document.documentElement.dataset.theme).toBe("light"));
}, 90000);
