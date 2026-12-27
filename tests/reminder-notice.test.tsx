import { render, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import App from "../src/App";
import {
  emptyStore,
  parseStore,
  REMINDERS_STORE_TITLE,
  serializeStore,
  upsertReminder,
} from "../src/wiki/plugins/tiddly-reminders/reminders-core";
import { TestWiki } from "./test-utils";

describe("Remind me about this", () => {
  let wiki: TestWiki | undefined;

  afterEach(() => {
    wiki?.disposeWikiShellIframe();
    wiki = undefined;
  });

  it("says what it set, and Undo removes only that reminder", async () => {
    render(<App />);
    wiki = new TestWiki();
    const { iframeBody, iframeWin, user } = await wiki.open();
    const { $tw } = iframeWin as Window & { $tw?: any };
    const texts = () =>
      Object.values(parseStore($tw.wiki.getTiddlerText(REMINDERS_STORE_TITLE, "")).items).map((r) => r.text);

    const earlier = upsertReminder(emptyStore(), {
      id: "earlier",
      text: "Pay rent",
      schedule: { type: "once", at: "2030-01-01T09:00:00.000Z" },
      createdAt: "2020-01-01T00:00:00.000Z",
      done: false,
    });
    $tw.wiki.addTiddler({ title: REMINDERS_STORE_TITLE, type: "application/json", text: serializeStore(earlier) });
    $tw.wiki.addTiddler({ title: "My note", text: "first" });
    $tw.wiki.addTiddler({ title: "$:/StoryList", list: ["My note"] });
    const frame = await waitFor(() => {
      const element = iframeBody.querySelector('.tc-tiddler-frame[data-tiddler-title="My note"]');
      expect(element).toBeTruthy();
      return within(element as HTMLElement);
    });

    await user.click(await frame.findByTitle("More actions"));
    await user.click(await frame.findByTitle("Remind me about this"));

    const notice = within(await within(iframeBody).findByRole("status"));
    await notice.findByText(/^Reminder set for tomorrow, 9:00\sAM$/);
    expect(texts()).toEqual(["Pay rent", "Follow up: My note"]);

    await user.click(notice.getByRole("button", { name: "Undo" }));
    expect(texts()).toEqual(["Pay rent"]);
  });
});
