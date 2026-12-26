import { act, cleanup, render, within } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";

import App from "../src/App";
import { TestWiki } from "./test-utils";

vi.mock("@tauri-apps/plugin-deep-link", () => ({
  getCurrent: vi.fn(async () => null),
  onOpenUrl: vi.fn(async () => () => {}),
}));

let wiki: TestWiki;

afterEach(() => {
  cleanup();
  wiki.disposeWikiShellIframe();
});

it("closes the command menu from its Close button, by click and by Enter", async () => {
  render(<App />);
  wiki = new TestWiki();
  const { iframeWin, iframeQueries, user } = await wiki.open();
  const openPalette = async () => {
    act(() => void iframeWin.dispatchEvent(new (iframeWin as typeof window).Event("tiddly-ui-cmdk-open")));
    return within(await iframeQueries.findByRole("dialog", { name: "Command Menu" }));
  };
  const menu = () => iframeQueries.queryByRole("dialog", { name: "Command Menu" });
  const list = () => JSON.stringify((iframeWin as unknown as { $tw: any }).$tw.wiki.getTiddler("$:/StoryList").fields);
  const before = list();

  let palette = await openPalette();
  await user.type(palette.getByRole("combobox"), "new");
  await user.click(palette.getByRole("button", { name: "Close" }));
  expect(menu()).toBeNull();

  palette = await openPalette();
  expect((palette.getByRole("combobox") as HTMLInputElement).value).toBe("");
  palette.getByRole("button", { name: "Close" }).focus();
  await user.keyboard("{Enter}");
  expect(menu()).toBeNull();
  expect(list()).toBe(before);
}, 90000);
