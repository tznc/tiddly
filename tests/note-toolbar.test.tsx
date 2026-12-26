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

  it.each<Record<string, string>>([{}, { todo: "TODO" }])(
    "leaves tasks of an .org note to its headings (%o)",
    async (fields) => {
      render(<App />);
      wiki = new TestWiki();
      const { iframeBody, iframeWin, iframeQueries, user } = await wiki.open();
      const tw = (iframeWin as unknown as { $tw: { wiki: { addTiddler(fields: Record<string, string>): void } } }).$tw;
      tw.wiki.addTiddler({ title: "Plan", text: "* TODO Call", type: "text/x-org", ...fields });
      tw.wiki.addTiddler({ title: "$:/StoryList", list: "Plan" });
      const note = () => iframeBody.querySelector('[data-tiddler-title="Plan"] .tc-tiddler-controls')!;
      const titles = () => [...note().querySelectorAll("button")].map((button) => button.title);

      await waitFor(() => expect(titles()).toContain("More actions"));
      await user.click(note().querySelector<HTMLElement>('button[title="More actions"]')!);
      await waitFor(() => expect(note().querySelectorAll(".tiddly-note-menu-row").length).toBeGreaterThan(0));
      expect(titles()).not.toContain("Cycle task state");
      expect(titles()).not.toContain("Cycle priority");

      await user.keyboard("{Meta>}k{/Meta}");
      const input = await iframeQueries.findByPlaceholderText("Search, jump, or run a command…");
      const rows = () => iframeQueries.queryAllByRole("option").map((row: HTMLElement) => row.textContent);
      await user.type(input, "task");
      await waitFor(() => expect(input).toHaveProperty("value", "task"));
      expect(rows().join()).not.toContain("Set task state");
      expect(rows().includes("Clear task")).toBe("todo" in fields);
      for (const [query, label] of [
        ["priority", "Cycle priority"],
        ["schedule", "Schedule…"],
        ["deadline", "Set deadline…"],
      ]) {
        await user.clear(input);
        await user.type(input, query);
        expect(rows().join()).not.toContain(label);
      }
      if (!("todo" in fields)) return;

      // A task set on the note before can still be removed, and the command goes with it.
      await user.clear(input);
      await user.type(input, "clear task");
      await user.click(await iframeQueries.findByRole("option", { name: "Clear task" }));
      const todo = () =>
        (iframeWin as unknown as { $tw: { wiki: { getTiddler(t: string): { fields: { todo?: string } } } } }).$tw.wiki
          .getTiddler("Plan").fields.todo;
      await waitFor(() => expect(todo()).toBeUndefined());
      await user.keyboard("{Meta>}k{/Meta}");
      await user.type(await iframeQueries.findByPlaceholderText("Search, jump, or run a command…"), "clear task");
      expect(rows()).not.toContain("Clear task");
    },
  );
});
