import { render, within } from "@testing-library/react";
import { it, expect } from "vitest";
import App from "../../../src/App";
import { TestWiki, waitForTiddlerSynced } from "../../../tests/test-utils";
import { twPutTiddler, twReloadWikiStore } from "../../../src/lib/api";
import { captureDocument } from "../capture";

it("captures the Home grid on a freshly opened wiki", async () => {
  render(<App />);
  const wiki = new TestWiki();
  const { iframeDoc, iframeQueries, user } = await wiki.open();

  await user.click(await iframeQueries.findByText("Home", { selector: "button *" }));
  await iframeQueries.findByRole("link", { name: "Notes" });

  await captureDocument(iframeDoc, {
    name: "wiki-home-01-default",
    expectations: [
      "The sidebar lists Home, Inbox, Journal, All, Trash, and Settings buttons, with no Archive button.",
      "The main content area shows a 'Home' heading, an Edit tiles button, and a Notes widget card listing the seeded GettingStarted note.",
    ],
  });

  wiki.disposeWikiShellIframe();
}, 60000);

it("pins a note to the top of Home, Google-Keep style", async () => {
  render(<App />);
  const wiki = new TestWiki();
  const { iframeDoc, iframeQueries, iframeWin, user } = await wiki.open();
  await twPutTiddler("Older Note", { text: "older note body" });
  await twPutTiddler("Newest Note", { text: "newest note body" });
  await twReloadWikiStore();
  await waitForTiddlerSynced(iframeWin, "Older Note");
  await waitForTiddlerSynced(iframeWin, "Newest Note");

  await user.click(await iframeQueries.findByText("Home", { selector: "button *" }));
  const notesWidget = () => within(iframeDoc.querySelector(".home-notes-widget") as HTMLElement);
  await notesWidget().findByText("Older Note");
  await notesWidget().findByText("Newest Note");
  expect(notesWidget().queryByText("Pinned")).toBeNull();

  await captureDocument(iframeDoc, {
    name: "wiki-home-02-before-pin",
    expectations: [
      "The Home page's Notes widget shows a 'Recent' section listing 'Newest Note' above 'Older Note' (and the seeded GettingStarted note), with no 'Pinned' section.",
    ],
  });

  const olderCard = Array.from(iframeDoc.querySelectorAll(".home-note-card")).find((el) =>
    el.textContent?.includes("Older Note"),
  ) as HTMLElement;
  const pinBtn = olderCard.querySelector(".home-note-pin-btn") as HTMLElement;
  await user.click(pinBtn);
  await notesWidget().findByText("Pinned");

  await captureDocument(iframeDoc, {
    name: "wiki-home-03-after-pin",
    expectations: [
      "The Home page now shows a 'Pinned' section above 'Recent', and 'Older Note' appears under Pinned (with a filled pin icon) rather than under Recent.",
      "'Newest Note' still appears under the 'Recent' section.",
    ],
  });

  wiki.disposeWikiShellIframe();
}, 60000);
