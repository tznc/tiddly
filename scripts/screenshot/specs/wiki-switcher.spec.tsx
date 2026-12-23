import { render } from "@testing-library/react";
import { it } from "vitest";
import App from "../../../src/App";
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
