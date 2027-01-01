import { cleanup, render, screen } from "@testing-library/react";
import { it } from "vitest";
import App from "../../../src/App";
import { BrowserWikisHost } from "../../../src/web/BrowserWikisHost";
import { TestWiki } from "../../../tests/test-utils";
import { captureDocument } from "../capture";

it("captures the wiki switcher chevron closed and rotated open", async () => {
  render(<App />);
  const wiki = new TestWiki();
  const { iframeDoc, iframeQueries, user } = await wiki.open();
  await iframeQueries.findByText("Changes are persisted in the selected wiki folder.");
  const switcher = iframeDoc.querySelector(".tb-title") as HTMLButtonElement;
  await captureDocument(iframeDoc, {
    name: "wiki-switcher-01-closed",
    expectations: [
      "At the top left, the wiki name is followed by a small down-pointing chevron icon (no '▾' character).",
    ],
  });
  await user.click(switcher);
  await iframeQueries.findByRole("menu", { name: "Wiki selector" });
  await captureDocument(iframeDoc, {
    name: "wiki-switcher-02-open",
    expectations: ["The wiki selector menu is open below the name, and the chevron next to the name now points up."],
  });
  wiki.disposeWikiShellIframe();
}, 60000);

const browserWiki = {
  type: "tiddly:save-state",
  state: { status: "Saved in this browser", action: "Save to account" },
};

it("captures the top bar's save status and the wiki switcher menu", async () => {
  render(<App />);
  const wiki = new TestWiki();
  const { iframeDoc, iframeQueries, iframeWin, user } = await wiki.open();

  iframeWin.postMessage(browserWiki, "*");
  await iframeQueries.findByRole("button", { name: "Save to account" });
  await captureDocument(iframeDoc, {
    name: "wiki-switcher-03-save-to-account",
    viewport: { width: 1280, height: 400 },
    expectations: [
      '"Saved in this browser" and a filled "Save to account" button sit at the right end of the top bar.',
      "The wiki switcher (mark, title, chevron) is at least 200px wide, with its chevron at its right edge.",
      "A full-height vertical divider separates the switcher from the breadcrumb.",
    ],
  });

  await user.click(iframeDoc.querySelector(".tb-title") as HTMLButtonElement);
  await iframeQueries.findByRole("button", { name: "New sub-wiki…" });
  await captureDocument(iframeDoc, {
    name: "wiki-switcher-04-menu-layout",
    viewport: { width: 1280, height: 400 },
    expectations: [
      "The menu's left edge lines up with the left edge of the wiki mark (the square letter icon).",
      "A horizontal divider separates the wiki name from the actions below it.",
      'The action reads "New sub-wiki…".',
    ],
  });

  wiki.disposeWikiShellIframe();
}, 60000);

it("captures Rename wiki… and its dialog", async () => {
  render(<App />);
  const wiki = new TestWiki();
  const { iframeDoc, iframeQueries, user } = await wiki.open();
  await user.click(iframeDoc.querySelector(".tb-title") as HTMLButtonElement);
  await iframeQueries.findByRole("button", { name: "New sub-wiki…" });
  await captureDocument(iframeDoc, {
    name: "wiki-switcher-11-rename-item",
    viewport: { width: 1280, height: 400 },
    expectations: ['Below the divider, "Rename wiki…" comes first, then "New sub-wiki…".'],
  });
  await user.click(iframeQueries.getByRole("button", { name: "Rename wiki…" }));
  await iframeQueries.findByRole("dialog", { name: "Rename wiki" });
  await captureDocument(iframeDoc, {
    name: "wiki-switcher-12-rename-dialog",
    viewport: { width: 1280, height: 500 },
    expectations: [
      'A centered dialog titled "Rename wiki" has a Name field that holds the current name.',
      '"Cancel" and "Rename" sit at the bottom right.',
    ],
  });
  wiki.disposeWikiShellIframe();
}, 60000);

it("captures the save status on a phone", async () => {
  render(<App />);
  const wiki = new TestWiki();
  const { iframeDoc, iframeQueries, iframeWin } = await wiki.open({ phone: true });

  iframeWin.postMessage(browserWiki, "*");
  await iframeQueries.findByRole("button", { name: "Save to account" });
  await captureDocument(iframeDoc, {
    name: "wiki-switcher-05-save-to-account-phone",
    viewport: { width: 390, height: 844 },
    expectations: [
      'A second row of the top bar holds "Saved in this browser" and the "Save to account" button.',
      "Nothing is cut off at the right edge.",
    ],
  });

  wiki.disposeWikiShellIframe();
}, 60000);

it("captures the sync status and the account's wikis", async () => {
  render(<App />);
  const wiki = new TestWiki();
  const { iframeDoc, iframeQueries, iframeWin, user } = await wiki.open();
  const show = async (status: string, icon: string) => {
    iframeWin.postMessage({ type: "tiddly:save-state", state: { status, icon } }, "*");
    await iframeQueries.findByRole("button", { name: `Sync: ${status}` });
  };

  await show("Synced", "synced");
  iframeWin.postMessage(
    {
      type: "tiddly:wiki-list",
      activeId: "1",
      wikis: [
        { id: "local-1", name: "Recipes" },
        { id: "1", name: "My wiki", account: true },
        { id: "2", name: "testing123123", account: true },
      ],
    },
    "*",
  );
  await user.click(iframeDoc.querySelector(".tb-title") as HTMLButtonElement);
  await iframeQueries.findByRole("button", { name: "testing123123" });
  await captureDocument(iframeDoc, {
    name: "wiki-switcher-08-account-wikis",
    viewport: { width: 1280, height: 400 },
    expectations: [
      'The menu lists "Recipes", the open wiki (highlighted) and "testing123123", and has no "Delete wiki…".',
      'A "Synced" button with a cloud and a check sits left of Graph at the right end of the top bar.',
    ],
  });
  await user.click(iframeDoc.querySelector(".tb-title") as HTMLButtonElement);

  await show("Sync paused", "stopped");
  await captureDocument(iframeDoc, {
    name: "wiki-switcher-09-sync-paused-narrow",
    viewport: { width: 768, height: 300 },
    expectations: ['"Sync paused" with a crossed-out cloud fits in the top bar, and nothing overlaps or is cut off.'],
  });
  wiki.disposeWikiShellIframe();
}, 60000);

it("captures the sync status on a phone", async () => {
  render(<App />);
  const wiki = new TestWiki();
  const { iframeDoc, iframeQueries, iframeWin } = await wiki.open({ phone: true });
  iframeWin.postMessage({ type: "tiddly:save-state", state: { status: "Synced", icon: "synced" } }, "*");
  await iframeQueries.findByRole("button", { name: "Sync: Synced" });
  await captureDocument(iframeDoc, {
    name: "wiki-switcher-10-synced-phone",
    viewport: { width: 390, height: 844 },
    expectations: ["The top bar stays one row, with a cloud icon (no text) before Graph, and nothing is cut off."],
  });
  wiki.disposeWikiShellIframe();
}, 60000);

it("captures the browser's wikis in the switcher and the New wiki dialog", async () => {
  render(<App />);
  const wiki = new TestWiki();
  const { iframeDoc, iframeQueries, iframeWin, user } = await wiki.open();

  iframeWin.postMessage(
    {
      type: "tiddly:wiki-list",
      activeId: "unsaved",
      wikis: [
        { id: "unsaved", name: "Unsaved wiki" },
        { id: "local-6f1c2a8e-9b3d-4c5e-8f7a-1b2c3d4e5f60", name: "Recipes" },
      ],
    },
    "*",
  );
  await user.click(iframeDoc.querySelector(".tb-title") as HTMLButtonElement);
  await iframeQueries.findByRole("button", { name: "Recipes" });
  await iframeQueries.findByRole("button", { name: "New wiki…" });
  await captureDocument(iframeDoc, {
    name: "wiki-switcher-06-browser-wikis",
    viewport: { width: 1280, height: 400 },
    expectations: [
      'The menu lists the open wiki (highlighted) and then "Recipes".',
      'Below a divider, "New wiki…" comes first, then "New sub-wiki…".',
    ],
  });
  wiki.disposeWikiShellIframe();
  cleanup();

  const frame = { current: null };
  render(<BrowserWikisHost frame={frame} activeId="unsaved" go={() => {}} />);
  window.dispatchEvent(new MessageEvent("message", { data: { type: "tiddly:new-wiki" } }));
  await screen.findByRole("dialog", { name: "New wiki" });
  await captureDocument(document, {
    name: "wiki-switcher-07-new-wiki-dialog",
    viewport: { width: 1280, height: 500 },
    expectations: [
      'A centered dialog titled "New wiki" with a Name field.',
      'A note says the wiki is kept in this browser until saved, and "Cancel" and "Create wiki" sit at the bottom right.',
    ],
  });
}, 60000);
