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

  it("has only the More button, and keeps the stage button of a Zettel in its menu", async () => {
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
    expect(titles()).toEqual(["More actions"]);
    expect([...button("More actions")!.classList]).toContain("tc-btn-invisible");

    await user.click(button("More actions")!);
    await waitFor(() => expect(titles()).toContain("Change note stage"));
  });

  it("shows the state of a task, which the menu then leaves out", async () => {
    render(<App />);
    wiki = new TestWiki();
    const { iframeBody, iframeWin, user } = await wiki.open();
    const tw = (iframeWin as unknown as { $tw: { wiki: { addTiddler(fields: Record<string, string>): void } } }).$tw;
    tw.wiki.addTiddler({ title: "Thesis", text: "x", todo: "TODO" });
    tw.wiki.addTiddler({ title: "$:/StoryList", list: "Thesis" });
    const buttons = () => [
      ...iframeBody.querySelectorAll<HTMLElement>('[data-tiddler-title="Thesis"] .tc-tiddler-controls button'),
    ];
    await waitFor(() => expect(buttons().map((button) => button.title)).toContain("Cycle task state"));
    await user.click(buttons().find((button) => button.title === "More actions")!);
    await waitFor(() => expect(buttons().map((button) => button.title)).toContain("Mark done"));
    expect(buttons().filter((button) => button.title === "Cycle task state")).toHaveLength(1);
  });
});
