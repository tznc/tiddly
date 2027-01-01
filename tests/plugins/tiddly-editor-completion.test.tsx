import { render, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";

import App from "../../src/App";
import { TestWiki } from "../test-utils";

type Tw = {
  wiki: {
    addTiddler(fields: Record<string, unknown>): void;
    getTiddler(title: string): { fields: { text: string } } | undefined;
  };
};

describe("completion of the code in a note", () => {
  let wiki: TestWiki | undefined;

  afterEach(() => {
    wiki?.disposeWikiShellIframe();
    wiki = undefined;
  });

  const openNote = async (title: string, text: string) => {
    render(<App />);
    wiki = new TestWiki();
    const { iframeBody, iframeWin, user } = await wiki.open();
    const tw = (iframeWin as unknown as { $tw: Tw }).$tw;
    tw.wiki.addTiddler({ title, text });
    tw.wiki.addTiddler({ title: "$:/StoryList", list: title });
    const find = <T extends HTMLElement>(selector: string) =>
      waitFor(
        () => {
          const element = iframeBody.querySelector<T>(`[data-tiddler-title="${title}"] ${selector}`);
          expect(element === null).toBe(false);
          return element!;
        },
        { timeout: 15000 },
      );
    const rows = () => [...iframeBody.querySelectorAll("[role=option]")].map((row) => row.textContent);
    const saved = () => tw.wiki.getTiddler(title)?.fields.text;
    return { find, user, rows, saved };
  };

  it("completes the plain source of a note", async () => {
    const { find, user, rows, saved } = await openNote("Source", "A ''<<now>>'' b.");
    await user.click(await find(".tiddly-source-button"));
    const source = await find<HTMLTextAreaElement>("textarea");
    await user.clear(source);
    await user.type(source, "<det{Enter}More");
    await waitFor(() => expect(saved()).toBe("<details>\n<summary>More</summary>\n\n</details>"), { timeout: 3000 });
    await user.type(source, "<$butt");
    expect(rows()[0]).toBe("$button");
  });
});
