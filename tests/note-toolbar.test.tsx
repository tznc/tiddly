import { render, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import App from "../src/App";
import { TestWiki } from "./test-utils";

describe("note toolbar", () => {
  let wiki: TestWiki | undefined;

  afterEach(() => {
    wiki?.disposeWikiShellIframe();
    wiki = undefined;
  });

  it("keeps the stage button of a Zettel in the More menu, and styles every icon button", async () => {
    render(<App />);
    wiki = new TestWiki();
    const { iframeBody, iframeWin, user } = await wiki.open();
    const tw = (iframeWin as unknown as { $tw: { wiki: { addTiddler(fields: Record<string, string>): void } } }).$tw;
    tw.wiki.addTiddler({ title: "Slip", text: "x", "zettel-id": "202601010101", "note-stage": "fleeting" });
    tw.wiki.addTiddler({ title: "$:/StoryList", list: "Slip" });

    const toolbar = await waitFor(() => {
      const element = iframeBody.querySelector('[data-tiddler-title="Slip"] .tc-tiddler-controls');
      expect(element).toBeTruthy();
      return element as HTMLElement;
    });
    const button = (title: string) => toolbar.querySelector<HTMLElement>(`button[title="${title}"]`);
    const titles = () => [...toolbar.querySelectorAll("button")].map((element) => element.title);
    expect(titles()).toContain("Move to trash");
    expect(titles()).not.toContain("Change note stage");
    for (const title of ["Close this tiddler", "More actions"]) {
      expect([...(button(title)?.classList ?? [])], title).toContain("tc-btn-invisible");
    }

    await user.click(button("More actions")!);
    await waitFor(() => expect(titles()).toContain("Change note stage"));
  });
});
