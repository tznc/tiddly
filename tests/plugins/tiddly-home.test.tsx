import { render, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import App from "../../src/App";
import { twPutTiddler, twReloadWikiStore } from "../../src/lib/api";
import { TestWiki, waitForTiddlerSynced } from "../test-utils";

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
