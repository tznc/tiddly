import { act, cleanup, render, within } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";

import App from "../src/App";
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

const LABEL = "Publish to the web…";
let wiki: TestWiki;

const openApp = async () => {
  render(<App />);
  wiki = new TestWiki();
  const session = await wiki.open();
  const posted = vi.spyOn(session.iframeWin.parent, "postMessage").mockImplementation(() => {});
  const openMenu = async () => {
    await session.user.click(session.iframeBody.querySelector(".tb-title") as HTMLButtonElement);
    return within(await session.iframeQueries.findByRole("menu", { name: "Wiki selector" }));
  };
  const openPalette = async () => {
    act(
      () => void session.iframeWin.dispatchEvent(new (session.iframeWin as typeof window).Event("tiddly-ui-cmdk-open")),
    );
    return within(await session.iframeQueries.findByRole("dialog", { name: "Command Menu" }));
  };
  return { ...session, posted, openMenu, openPalette };
};

afterEach(() => {
  cleanup();
  wiki.disposeWikiShellIframe();
  vi.unstubAllEnvs();
});

it("opens Publish from the wiki menu and from the command palette", async () => {
  const { posted, openMenu, openPalette, iframeQueries, user } = await openApp();

  await user.click((await openMenu()).getByRole("button", { name: LABEL }));
  expect(posted).toHaveBeenLastCalledWith({ type: "tiddly:open-publish" }, "*");
  expect(iframeQueries.queryByRole("menu", { name: "Wiki selector" })).toBeNull();

  posted.mockClear();
  const palette = await openPalette();
  await user.type(palette.getByPlaceholderText("Search, jump, or run a command…"), "publish{Enter}");
  expect(posted).toHaveBeenLastCalledWith({ type: "tiddly:open-publish" }, "*");
  expect(iframeQueries.queryByRole("dialog", { name: "Command Menu" })).toBeNull();
}, 90000);

it("hides both entries on the web app, where publishing does not work yet", async () => {
  vi.stubEnv("MODE", "web");
  const { openMenu, openPalette } = await openApp();
  expect((await openMenu()).queryByRole("button", { name: LABEL })).toBeNull();
  const palette = await openPalette();
  expect(palette.getByRole("option", { name: "New note" })).toBeTruthy();
  expect(palette.queryByRole("option", { name: LABEL })).toBeNull();
}, 90000);
