import { render, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import App from "../src/App";
import { twPutTiddler } from "../src/lib/api";
import { TestWiki, waitForTiddlerSynced } from "./test-utils";

const STORE = "$:/plugins/tiddly-app-reminders/Store";

describe("a reminder's linked note", () => {
  let wiki: TestWiki | undefined;

  afterEach(() => {
    wiki?.disposeWikiShellIframe();
    wiki = undefined;
  });

  it("is a link while the note or shadow exists, and says when it is not found", async () => {
    render(<App />);
    wiki = new TestWiki();
    const { iframeDoc, iframeQueries, iframeWin, user } = await wiki.open();
    const reminder = (id: string, linkedTiddler: string) => ({
      id,
      text: `Follow up ${id}`,
      linkedTiddler,
      schedule: { type: "once", at: new Date(Date.now() + 48 * 3_600_000).toISOString() },
      createdAt: new Date().toISOString(),
      done: false,
    });
    const items = {
      note: reminder("note", "Plain note"),
      shadow: reminder("shadow", "$:/core/ui/PageTemplate"),
      gone: reminder("gone", "Never written"),
    };
    await twPutTiddler("Plain note", { text: "Keep me" });
    await twPutTiddler(STORE, { type: "application/json", text: JSON.stringify({ version: 1, items }) });
    await waitForTiddlerSynced(iframeWin, "Plain note");
    await waitForTiddlerSynced(iframeWin, STORE);

    await user.click(await iframeQueries.findByLabelText("Calendar view"));
    await user.click(
      await iframeQueries.findByText("Reminders", { selector: '[data-tiddly-part="calendar:tabs"] button' }),
    );

    await iframeQueries.findByText("Never written (not found)");
    expect(iframeQueries.queryByRole("button", { name: /Never written/ })).toBeNull();
    expect(iframeQueries.getByRole("button", { name: "Plain note" })).toBeTruthy();
    expect(iframeQueries.getByRole("button", { name: "$:/core/ui/PageTemplate" })).toBeTruthy();

    (iframeWin as unknown as { $tw: { wiki: { deleteTiddler(title: string): void } } }).$tw.wiki.deleteTiddler(
      "Plain note",
    );
    await waitFor(() => expect(iframeDoc.body.textContent).toContain("Plain note (not found)"));
    expect(iframeQueries.queryByRole("button", { name: "Plain note" })).toBeNull();
  }, 30000);
});
