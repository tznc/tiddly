import { render, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import App from "../src/App";
import { TestWiki } from "./test-utils";

type TwWindow = Window & { $tw: { wiki: { addTiddler(fields: Record<string, unknown>): void } } };

describe("tiddler inspector visibility", () => {
  let wiki: TestWiki | undefined;

  afterEach(() => {
    wiki?.disposeWikiShellIframe();
    wiki = undefined;
  });

  const inspectorTabs = (doc: Document) => doc.querySelectorAll(".insp-tab");

  it("shows for an open tiddler, and hides on a plugin page or with nothing open", async () => {
    render(<App />);
    wiki = new TestWiki();
    const { iframeDoc, iframeQueries, iframeWin, user } = await wiki.open();
    await iframeQueries.findByText("Changes are persisted in the selected wiki folder.");
    expect(inspectorTabs(iframeDoc).length).toBeGreaterThan(0);

    await user.click(await iframeQueries.findByLabelText("Calendar view"));
    await waitFor(() => expect(inspectorTabs(iframeDoc)).toHaveLength(0));
    expect(iframeQueries.queryByText("Open a tiddler to see its details.")).toBeNull();

    (iframeWin as unknown as TwWindow).$tw.wiki.addTiddler({ title: "$:/StoryList", list: "" });
    await waitFor(() => expect(iframeQueries.queryByText("Open a tiddler to see its details.")).toBeNull());
    expect(inspectorTabs(iframeDoc)).toHaveLength(0);
  }, 30000);

  it("stays open while a note is edited, and shows a new note by the title it will get", async () => {
    render(<App />);
    wiki = new TestWiki();
    const { iframeQueries, iframeWin } = await wiki.open();
    const { wiki: tw } = (iframeWin as unknown as TwWindow).$tw;
    const properties = async () =>
      within((await iframeQueries.findByText("Properties")).closest(".insp-sect") as HTMLElement);
    const edit = (title: string) => {
      const draft = `Draft of '${title}'`;
      tw.addTiddler({ title: draft, "draft.of": title, "draft.title": title, text: "" });
      tw.addTiddler({ title: "$:/StoryList", list: `[[${draft}]]` });
    };

    edit("GettingStarted");
    await iframeQueries.findByText("Draft of 'GettingStarted'", { selector: ".tb-crumb strong" });
    expect((await properties()).getAllByText("GettingStarted")).toHaveLength(2);

    edit("Groceries");
    await waitFor(async () => expect((await properties()).getAllByText("Groceries")).toHaveLength(2));
  }, 30000);

  it("counts the words of a tree with those of its cards", async () => {
    render(<App />);
    wiki = new TestWiki();
    const { iframeQueries, iframeWin } = await wiki.open();
    const { wiki: tw } = (iframeWin as unknown as TwWindow).$tw;
    const words = async () => (await iframeQueries.findByText("Words")).nextElementSibling?.textContent;
    const card = { "tree-root": "Trip", "tree-parent": "Trip" };
    tw.addTiddler({ title: "Trip", tags: "$:/tags/TreeRoot", text: "My plan" });
    tw.addTiddler({ title: "Trip/Card 1", text: "Book the ferry", ...card });
    tw.addTiddler({ title: "Draft of 'Trip/Card 1'", "draft.of": "Trip/Card 1", text: "Book the ferry", ...card });
    tw.addTiddler({ title: "$:/StoryList", list: "Trip" });
    await waitFor(async () => expect(await words()).toBe("5"));

    tw.addTiddler({ title: "$:/StoryList", list: "[[Trip/Card 1]]" });
    await waitFor(async () => expect(await words()).toBe("3"));
  }, 30000);

  it("offers no Details for a plugin page on a phone", async () => {
    render(<App />);
    wiki = new TestWiki();
    const { iframeQueries, iframeWin, user } = await wiki.open({ phone: true });
    const { wiki: tw } = (iframeWin as unknown as TwWindow).$tw;
    tw.addTiddler({ title: "$:/StoryList", list: "$:/plugins/tiddly-reminders/ui/RemindersView" });
    await iframeQueries.findByText(/No reminders/);

    await user.click(await iframeQueries.findByTitle("More actions", { selector: "button" }));
    expect(await iframeQueries.findByRole("menuitem", { name: "Copy" })).toBeTruthy();
    expect(iframeQueries.queryByRole("menuitem", { name: "Details" })).toBeNull();
  }, 30000);
});
