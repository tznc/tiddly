import { render, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import App from "../src/App";
import { TestWiki } from "./test-utils";

/* First-party views show their caption, never a raw $:/plugins/... title. */
describe("first-party view titles", () => {
  let wiki: TestWiki | undefined;

  afterEach(() => {
    wiki?.disposeWikiShellIframe();
    wiki = undefined;
  });

  it("shows 'Reminders' in the card title and the header crumb", async () => {
    render(<App />);
    wiki = new TestWiki();
    const calendarOff = encodeURIComponent(JSON.stringify(["$:/plugins/tiddly-app-calendar"]));
    const { iframeBody, iframeQueries, user } = await wiki.open({ search: `?disabledPlugins=${calendarOff}` });

    await user.click(await iframeQueries.findByText("Reminders", { selector: "button *" }));
    const frame = await waitFor(() => {
      const element = iframeBody.querySelector(
        '.tc-tiddler-frame[data-tiddler-title="$:/plugins/tiddly-app-reminders/ui/RemindersView"]',
      );
      expect(element).toBeTruthy();
      return element as HTMLElement;
    });
    expect(frame.querySelector(".tc-title")?.textContent?.trim()).toBe("Reminders");
    expect(frame.textContent).not.toContain("$:/");
    expect(iframeBody.querySelector("nav.tb-crumb")?.textContent?.trim()).toBe("Reminders");
  });

  it("keeps the title on screen when the note is saved", async () => {
    render(<App />);
    wiki = new TestWiki();
    const { iframeBody, iframeWin } = await wiki.open();
    const { $tw } = iframeWin as Window & { $tw?: any };

    $tw.wiki.addTiddler({ title: "My note", text: "first" });
    $tw.wiki.addTiddler({ title: "$:/StoryList", list: ["My note"] });
    const title = await waitFor(() => {
      const element = iframeBody.querySelector('[data-tiddler-title="My note"] .tc-title');
      expect(element?.textContent).toBe("My note");
      return element!;
    });

    $tw.wiki.addTiddler({ title: "My note", text: "second", tags: ["saved"] });
    await waitFor(() => expect(iframeBody.textContent).toContain("saved"));
    expect(title.isConnected).toBe(true);
  });

  it("shows the caption of a user plugin's page in the header crumb and the card title", async () => {
    render(<App />);
    wiki = new TestWiki();
    const { iframeBody, iframeWin } = await wiki.open();
    const { $tw } = iframeWin as Window & { $tw?: any };

    const page = "$:/plugins/user/reading-list/page";
    $tw.wiki.addTiddler({ title: page, caption: "Reading list", text: "Books" });
    $tw.wiki.addTiddler({ title: "$:/StoryList", list: [page] });

    await waitFor(() => {
      expect(iframeBody.querySelector(`[data-tiddler-title="${page}"] .tc-title`)?.textContent?.trim()).toBe(
        "Reading list",
      );
      expect(iframeBody.querySelector("nav.tb-crumb")?.textContent?.trim()).toBe("Reading list");
    });
  });
});
