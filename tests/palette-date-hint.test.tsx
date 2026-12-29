import { act, cleanup, render, within } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";

import App from "../src/App";
import { resolveDateInput } from "../src/wiki/plugins/tiddly-org/org-commands";
import { TestWiki } from "./test-utils";

vi.mock("@tauri-apps/plugin-deep-link", () => ({
  getCurrent: vi.fn(async () => null),
  onOpenUrl: vi.fn(async () => () => {}),
}));

let wiki: TestWiki;

afterEach(() => {
  cleanup();
  wiki.disposeWikiShellIframe();
});

it.each(["Schedule…", "Set deadline…"])(
  "says which dates %s accepts for text it cannot read",
  async (command) => {
    render(<App />);
    wiki = new TestWiki();
    const { iframeWin, iframeQueries, user } = await wiki.open();
    const tw = (iframeWin as unknown as { $tw: { wiki: { addTiddler(fields: Record<string, string>): void } } }).$tw;
    tw.wiki.addTiddler({ title: "Rent", text: "x" });
    tw.wiki.addTiddler({ title: "$:/StoryList", list: "Rent" });
    act(() => void iframeWin.dispatchEvent(new (iframeWin as typeof window).Event("tiddly-ui-cmdk-open")));
    const palette = within(await iframeQueries.findByRole("dialog", { name: "Command Menu" }));
    await user.type(palette.getByRole("combobox"), command.replace("…", ""));
    await user.click(await palette.findByRole("option", { name: command }));

    await user.type(palette.getByRole("combobox"), "next friday");
    const hint = await palette.findByText(/^Type a date like /);
    expect(palette.queryByText("No results found.")).toBeNull();
    const [, date, word, offset] = /like (\S+), (\S+) or (\S+)\.$/.exec(hint.textContent ?? "") ?? [];
    for (const example of [date, word, offset]) expect(resolveDateInput(example, "2026-01-01")).toBeTruthy();
  },
  90000,
);
