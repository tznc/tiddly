import { render, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";

import App from "../../src/App";
import { TestWiki } from "../test-utils";

type Tw = { wiki: { addTiddler(fields: Record<string, unknown>): void } };

describe("Embed a note", () => {
  let wiki: TestWiki | undefined;

  afterEach(() => {
    wiki?.disposeWikiShellIframe();
    wiki = undefined;
  });

  it("lists the last changed notes first and counts the ones that are left out", async () => {
    render(<App />);
    wiki = new TestWiki();
    const { iframeBody, iframeWin, user } = await wiki.open();
    const tw = (iframeWin as unknown as { $tw: Tw }).$tw;
    for (let day = 1; day <= 52; day++) {
      const modified = `2025${String(Math.ceil(day / 28)).padStart(2, "0")}${String(((day - 1) % 28) + 1).padStart(2, "0")}000000000`;
      tw.wiki.addTiddler({ title: `Meeting ${String(day).padStart(2, "0")}`, modified });
    }
    tw.wiki.addTiddler({ title: "Writing", text: "Words", modified: "20240101000000000" });
    tw.wiki.addTiddler({ title: "$:/StoryList", list: "Writing" });

    const button = await waitFor(
      () => {
        const element = iframeBody.querySelector<HTMLElement>('[aria-label="Asset / Tiddler Embed"]');
        expect(element).toBeTruthy();
        return element!;
      },
      { timeout: 15000 },
    );
    await user.click(button);
    const dialog = within(await waitFor(() => within(iframeBody).getByRole("dialog")));

    const names = () => dialog.getAllByRole("option").map((option) => option.textContent);
    expect(
      names()
        .filter((name) => name?.startsWith("Meeting"))
        .slice(0, 2),
    ).toEqual(["Meeting 52", "Meeting 51"]);
    expect(dialog.getByText(/more notes?\. Type more of the title\./).textContent).toMatch(/^\d+ more notes\./);

    await user.keyboard("meeting");
    expect(dialog.getByText("2 more notes. Type more of the title.")).toBeTruthy();
    await user.keyboard(" 5");
    expect(dialog.queryByText(/Type more of the title/)).toBeNull();
  });
});
