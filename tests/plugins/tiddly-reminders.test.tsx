import { render, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import App from "../../src/App";
import { TestWiki } from "../test-utils";

const STORE = "$:/plugins/tiddly-app-reminders/Store";

describe("reminders quick add late in the day", () => {
  let wiki: TestWiki | undefined;

  afterEach(() => {
    wiki?.disposeWikiShellIframe();
    wiki = undefined;
  });

  it("saves for tomorrow morning on Enter and offers no preset for today", async () => {
    render(<App />);
    wiki = new TestWiki();
    const { iframeQueries, iframeWin, user } = await wiki.open();
    const frame = iframeWin as unknown as {
      Date: DateConstructor;
      $tw: { wiki: { getTiddlerText(title: string, fallback: string): string } };
    };
    const RealDate = frame.Date;
    const evening = new RealDate(2026, 11, 26, 22, 40).getTime();
    frame.Date = class extends RealDate {
      constructor(...args: unknown[]) {
        super(...((args.length ? args : [evening]) as [number]));
      }
      static now() {
        return evening;
      }
    } as DateConstructor;

    await user.click(await iframeQueries.findByLabelText("Calendar view"));
    await user.click(
      await iframeQueries.findByText("Reminders", { selector: '[data-tiddly-part="calendar:tabs"] button' }),
    );
    const box = await iframeQueries.findByPlaceholderText(/^Remind me to…/);
    await user.type(box, "Water plants{Enter}");
    await waitFor(() => {
      const items = Object.values<{ schedule: { at: string } }>(
        JSON.parse(frame.$tw.wiki.getTiddlerText(STORE, '{"items":{}}')).items,
      );
      expect(items.map((item) => item.schedule.at)).toEqual([new RealDate(2026, 11, 27, 9, 0).toISOString()]);
    });

    await waitFor(() => expect(box.getAttribute("placeholder")).toBe("Remind me to…"));
    const hint = await iframeQueries.findByText("Enter saves for tomorrow morning");
    expect(hint.classList).toContain("hidden");
    expect(hint.classList).toContain("pointer-fine:block");
    expect(box.getAttribute("aria-describedby")).toBe(hint.id);
    await iframeQueries.findByText("Save for tomorrow morning", { selector: "button" });
    expect(iframeQueries.queryByText("Later today")).toBeNull();
    expect(iframeQueries.queryByText("This evening")).toBeNull();
  });
});

describe("reminders page text", () => {
  let wiki: TestWiki | undefined;

  afterEach(() => {
    wiki?.disposeWikiShellIframe();
    wiki = undefined;
  });

  it("has no instructions, and an empty list says that no notifications are sent", async () => {
    render(<App />);
    wiki = new TestWiki();
    const { iframeQueries, iframeWin } = await wiki.open();
    const frame = iframeWin as unknown as { $tw: { wiki: { addTiddler(fields: Record<string, unknown>): void } } };
    frame.$tw.wiki.addTiddler({ title: "$:/StoryList", list: "$:/plugins/tiddly-app-reminders/ui/RemindersView" });

    await iframeQueries.findByText("No reminders. Add one above. Tiddly does not send notifications yet.");
    expect(iframeQueries.queryByText(/Schedule a one-off/)).toBeNull();
  });
});
