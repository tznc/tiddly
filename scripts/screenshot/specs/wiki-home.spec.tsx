import { render } from "@testing-library/react";
import { it, expect } from "vitest";
import App from "../../../src/App";
import { TestWiki } from "../../../tests/test-utils";
import { twPutTiddler } from "../../../src/lib/api";
import { captureDocument } from "../capture";

it("captures the wiki home page on a freshly opened wiki", async () => {
  render(<App />);
  const wiki = new TestWiki();
  const { iframeDoc, iframeQueries } = await wiki.open();

  // wiki.open() only waits for the static sidebar (Home/Settings) -- wait for the
  // real disk-backed GettingStarted body to sync in before capturing, not the
  // template's baked-in shadow content.
  await iframeQueries.findByText("Changes are persisted in the selected wiki folder.");

  await captureDocument(iframeDoc, {
    name: "wiki-home-01-default",
    expectations: [
      "The sidebar lists Home, Inbox, Journal, All, Trash, and Settings buttons, with no Archive button.",
      "The main content area shows the GettingStarted tiddler's welcome text on the freshly seeded wiki.",
    ],
  });

  wiki.disposeWikiShellIframe();
}, 60000);

it("checks whether the Home page lists recently edited notes", async () => {
  render(<App />);
  const wiki = new TestWiki();
  // Two user notes on disk before boot, so a recency-sorted Home river (if wired up)
  // would be expected to list both once Home is opened.
  await twPutTiddler("Older Note", { text: "older note body" });
  await twPutTiddler("Newest Note", { text: "newest note body" });
  const { iframeDoc, iframeQueries, user } = await wiki.open();

  await user.click(await iframeQueries.findByText("Home", { selector: "button *" }));
  await iframeQueries.findByText("Use this page as your launchpad.");

  // The story river is the actual mechanism a "recently edited" list would use --
  // check it directly (data-tiddler-title) rather than relying on rendered body text,
  // which sidesteps an unrelated shadow-tiddler content bug this run also surfaced.
  const riverTitles = Array.from(
    iframeDoc.querySelectorAll(".tc-tiddler-frame[data-tiddler-title]"),
  ).map((frame) => frame.getAttribute("data-tiddler-title"));
  expect(riverTitles).not.toContain("Older Note");
  expect(riverTitles).not.toContain("Newest Note");

  await captureDocument(iframeDoc, {
    name: "wiki-home-02-recent-notes-gap",
    expectations: [
      "The Home page shows only the static 'Welcome to your wiki. Use this page as your launchpad.' text -- no list of other tiddlers.",
      "The sidebar is present but the main content area contains a single note frame, not a list of recently edited notes.",
    ],
  });

  wiki.disposeWikiShellIframe();
}, 60000);
