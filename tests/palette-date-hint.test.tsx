import { act, cleanup, render, waitFor, within } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";

import App from "../src/App";
import { readDates } from "../src/wiki/plugins/tiddly-org/natural-date";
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
  "%s sets a date typed in words, and gives examples for text it cannot read",
  async (command) => {
    render(<App />);
    wiki = new TestWiki();
    const { iframeWin, iframeQueries, user } = await wiki.open();
    const tw = (
      iframeWin as unknown as {
        $tw: {
          wiki: {
            addTiddler(fields: Record<string, string>): void;
            getTiddler(title: string): { fields: Record<string, string> };
          };
        };
      }
    ).$tw;
    tw.wiki.addTiddler({ title: "Rent", text: "x" });
    tw.wiki.addTiddler({ title: "$:/StoryList", list: "Rent" });
    act(() => void iframeWin.dispatchEvent(new (iframeWin as typeof window).Event("tiddly-ui-cmdk-open")));
    const dialog = await iframeQueries.findByRole("dialog", { name: "Command Menu" });
    await waitFor(() => expect(dialog.style.pointerEvents).toBe("auto"));
    const palette = within(dialog);
    await user.type(palette.getByRole("combobox"), command.replace("…", ""));
    await user.click(await palette.findByRole("option", { name: command }));

    await user.type(palette.getByRole("combobox"), "purple");
    const hint = await palette.findByText(/^That is not a day yet/);
    expect(palette.queryByText("No results found.")).toBeNull();
    const examples = [...(hint.textContent ?? "").matchAll(/“(.+?)”/g)].map(([, example]) => example);
    expect(examples.length).toBeGreaterThan(1);
    for (const example of examples) expect(readDates(example, "2026-01-01T10:00", false)).not.toEqual([]);

    await user.clear(palette.getByRole("combobox"));
    await user.type(palette.getByRole("combobox"), "every friday at 3pm");
    await user.click(await palette.findByRole("option", { name: /^Set to Fri.* 15:00 · every week$/ }));
    const field = command === "Schedule…" ? "scheduled" : "deadline";
    await waitFor(() => expect(tw.wiki.getTiddler("Rent").fields[field]).toMatch(/^\d{4}-\d{2}-\d{2}T15:00 \+1w$/));
  },
  90000,
);
