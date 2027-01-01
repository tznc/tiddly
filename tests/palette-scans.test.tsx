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

it("reads the notes once per opening, and not for a key, on closing or while closed", async () => {
  render(<App />);
  wiki = new TestWiki();
  const { iframeWin, iframeQueries, user } = await wiki.open();
  const { $tw } = iframeWin as unknown as { $tw: any };
  const settle = () => act(() => new Promise<void>((resolve) => setTimeout(resolve, 250)));
  let found = 0;
  const filter = $tw.wiki.filterTiddlers.bind($tw.wiki);
  $tw.wiki.filterTiddlers = (...args: [string, ...unknown[]]) => {
    if (args[0].startsWith("[all[tiddlers]!is[system]!has[draft") && new Error().stack?.includes("tiddly-app-cmdk"))
      found++;
    return filter(...args);
  };
  const count = () => {
    const calls = found;
    found = 0;
    return calls;
  };
  const openPalette = async () => {
    await user.keyboard("{Control>}k{/Control}");
    return within(await iframeQueries.findByRole("dialog", { name: "Command Menu" }));
  };
  const close = async () => {
    await user.keyboard("{Escape}");
    await settle();
    expect(iframeQueries.queryByRole("dialog", { name: "Command Menu" })).toBeNull();
  };

  $tw.wiki.addTiddler({ title: "Scan note", text: "plum", modified: new Date() });
  await settle();
  count();

  let palette = await openPalette();
  await settle();
  expect(count()).toBe(2);
  await user.type(palette.getByRole("combobox"), "plum");
  await settle();
  expect(await palette.findByRole("option", { name: /Scan note/ })).toBeTruthy();
  expect(count()).toBe(0);
  await close();
  expect(count()).toBe(0);
  await settle();
  expect(count()).toBe(0);

  $tw.wiki.addTiddler({ title: "Scan note", text: "quince", modified: new Date() });
  await settle();
  count();
  palette = await openPalette();
  await user.type(palette.getByRole("combobox"), "quince");
  await settle();
  expect(await palette.findByRole("option", { name: /Scan note/ })).toBeTruthy();
  expect(count()).toBe(2);
  await close();
}, 90000);
