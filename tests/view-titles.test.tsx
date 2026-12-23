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
    const calendarOff = encodeURIComponent(JSON.stringify(["$:/plugins/tiddly-calendar"]));
    const { iframeBody, iframeQueries, user } = await wiki.open({ search: `?disabledPlugins=${calendarOff}` });

    await user.click(await iframeQueries.findByText("Reminders", { selector: "button *" }));
    const frame = await waitFor(() => {
      const element = iframeBody.querySelector(
        '.tc-tiddler-frame[data-tiddler-title="$:/plugins/tiddly-reminders/ui/RemindersView"]',
      );
      expect(element).toBeTruthy();
      return element as HTMLElement;
    });
    expect(frame.querySelector(".tc-title")?.textContent?.trim()).toBe("Reminders");
    expect(frame.textContent).not.toContain("$:/");
    expect(iframeBody.querySelector("nav.tb-crumb")?.textContent?.trim()).toBe("Reminders");
  }, 20000);
});
