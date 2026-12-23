import { render, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import App from "../../src/App";
import { twPutTiddler, twReloadWikiStore } from "../../src/lib/api";
import { ZETTELKASTEN_VIEW_TITLE } from "../../src/wiki/plugins/tiddly-zettelkasten/zettel-core";
import { INBOX_VIEW_TITLE } from "../../src/wiki/plugins/tiddly-trash/trash-core";
import { HOME_VIEW_TITLE } from "../../src/wiki/template-src/shell-home";
import { openTitles, TestWiki, waitForTiddlerSynced } from "../test-utils";

describe("home integration", () => {
  let wiki: TestWiki | undefined;

  afterEach(() => {
    wiki?.disposeWikiShellIframe();
    wiki = undefined;
  });

  function notesWidget(iframeDoc: Document) {
    const el = iframeDoc.querySelector(".home-notes-widget");
    if (!el) throw new Error("Notes widget not found on Home");
    return within(el as HTMLElement);
  }

  it("navigates to Home and shows recent notes in the grid", async () => {
    render(<App />);
    wiki = new TestWiki();
    const { iframeDoc, iframeQueries, iframeWin, user } = await wiki.open();
    await twPutTiddler("Home Visible Note", { text: "home listing marker" });
    await twReloadWikiStore();
    await waitForTiddlerSynced(iframeWin, "Home Visible Note");

    await user.click(await iframeQueries.findByText("Home", { selector: "button *" }));

    const homeButton = (await iframeQueries.findByText("Home", { selector: "button *" })).closest("button");
    expect(homeButton?.className ?? "").toContain("active");
    await notesWidget(iframeDoc).findByText("Home Visible Note");
  });

  it("clicking a note card opens that note in place of Home", async () => {
    render(<App />);
    wiki = new TestWiki();
    const { iframeDoc, iframeQueries, iframeWin, user } = await wiki.open();
    await twPutTiddler("Home Card Note", { text: "home card body" });
    await twReloadWikiStore();
    await waitForTiddlerSynced(iframeWin, "Home Card Note");

    await user.click(await iframeQueries.findByText("Home", { selector: "button *" }));
    await user.click(await notesWidget(iframeDoc).findByText("home card body"));

    await waitFor(() => expect(openTitles(iframeDoc)).toEqual(["Home Card Note"]));
  });

  it.each([
    ["Open Zettelkasten", ZETTELKASTEN_VIEW_TITLE],
    ["Open Inbox", INBOX_VIEW_TITLE],
  ])("%s on Home opens that page", async (label, viewTitle) => {
    render(<App />);
    wiki = new TestWiki();
    const { iframeDoc, iframeQueries, user } = await wiki.open();

    await user.click(await iframeQueries.findByText("Home", { selector: "button *" }));
    await user.click(await iframeQueries.findByRole("button", { name: label }));

    await waitFor(() => expect(openTitles(iframeDoc)).toEqual([viewTitle]));
  });

  it("pinning a note moves it into the Pinned section, out of Recent", async () => {
    render(<App />);
    wiki = new TestWiki();
    const { iframeDoc, iframeQueries, iframeWin, user } = await wiki.open();
    await twPutTiddler("Older Note", { text: "older note body" });
    await twPutTiddler("Newest Note", { text: "newest note body" });
    await twReloadWikiStore();
    await waitForTiddlerSynced(iframeWin, "Older Note");
    await waitForTiddlerSynced(iframeWin, "Newest Note");

    await user.click(await iframeQueries.findByText("Home", { selector: "button *" }));
    await notesWidget(iframeDoc).findByText("Older Note");
    await notesWidget(iframeDoc).findByText("Newest Note");
    expect(notesWidget(iframeDoc).queryByText("Pinned")).toBeNull();

    const olderCard = Array.from(iframeDoc.querySelectorAll(".home-note-card")).find((el) =>
      el.textContent?.includes("Older Note"),
    ) as HTMLElement | undefined;
    expect(olderCard).toBeTruthy();
    const pinBtn = olderCard!.querySelector(".home-note-pin-btn") as HTMLElement;
    await user.click(pinBtn);

    await notesWidget(iframeDoc).findByText("Pinned");
    const pinnedGrid = iframeDoc.querySelector(".home-note-grid-pinned");
    expect(pinnedGrid?.textContent).toContain("Older Note");
    const recentGrid = iframeDoc.querySelector(".home-note-grid-recent");
    expect(recentGrid?.textContent ?? "").not.toContain("Older Note");
    expect(recentGrid?.textContent).toContain("Newest Note");
    const { $tw } = iframeWin as unknown as { $tw: { wiki: { getTiddlerList(title: string): string[] } } };
    expect($tw.wiki.getTiddlerList("$:/StoryList")).toEqual([HOME_VIEW_TITLE]);
  });

  it("Customize panel can hide the Notes widget from Home", async () => {
    render(<App />);
    wiki = new TestWiki();
    const { iframeDoc, iframeQueries, iframeWin, user } = await wiki.open();
    await twPutTiddler("Toggle Note", { text: "toggle marker" });
    await twReloadWikiStore();
    await waitForTiddlerSynced(iframeWin, "Toggle Note");

    await user.click(await iframeQueries.findByText("Home", { selector: "button *" }));
    await notesWidget(iframeDoc).findByText("Toggle Note");

    await user.click(await iframeQueries.findByText("⚙ Customize"));
    const panel = await iframeQueries.findByText("Show on Home");
    const notesCheckbox = within(panel.parentElement as HTMLElement).getByText("Notes")
      .previousElementSibling as HTMLInputElement;
    expect(notesCheckbox.checked).toBe(true);
    await user.click(notesCheckbox);

    expect(iframeDoc.querySelector(".home-notes-widget")).toBeNull();
  });
});
