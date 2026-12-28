import { render, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import App from "../src/App";
import { openTitles, TestWiki } from "./test-utils";

const ALL_VIEW = "$:/plugins/tiddly-all/ui/AllView";

type Wiki = { addTiddler(fields: Record<string, unknown>): void };

describe("the filter and sort menus of the open notes", () => {
  let testWiki: TestWiki;

  beforeEach(() => {
    render(<App />);
    testWiki = new TestWiki();
  });
  afterEach(() => testWiki.disposeWikiShellIframe());

  const open = async () => {
    const session = await testWiki.open();
    const { iframeDoc, iframeWin, iframeQueries, user } = session;
    const { wiki } = (iframeWin as unknown as { $tw: { wiki: Wiki } }).$tw;
    const note = (title: string, day: number, status = "") =>
      wiki.addTiddler({
        title,
        status,
        modified: `2026010${day}000000000`,
        text: title,
      });
    const setStory = async (list: string[]) => {
      wiki.addTiddler({ title: "$:/StoryList", list });
      await shows(list);
    };
    const shows = (list: string[]) => waitFor(() => expect(openTitles(iframeDoc)).toEqual(list));
    const click = async (name: string) => user.click(await iframeQueries.findByRole("button", { name }));
    const sortByNewest = async () => {
      await click("Sort");
      await click("Updated: Newest → Oldest");
    };
    const filterBy = async (status?: string) => {
      await click("Filter");
      if (!status) {
        const menu = await iframeQueries.findByRole("menu", {
          name: "Filter options",
        });
        return user.click(within(menu).getByRole("button", { name: "All" }));
      }
      await click("Status");
      await click(status);
    };
    return { ...session, note, setStory, shows, sortByNewest, filterBy };
  };

  it("keeps a built-in page open when it sorts", async () => {
    const { note, setStory, shows, sortByNewest, iframeQueries } = await open();
    note("Older note", 1);
    note("Newer note", 2);
    await setStory([ALL_VIEW]);
    await sortByNewest();
    await shows([ALL_VIEW]);
    await setStory([ALL_VIEW, "Older note", "Newer note"]);
    await sortByNewest();
    await shows(["Newer note", "Older note", ALL_VIEW]);
    expect(iframeQueries.getByText("3 open", { exact: false })).toBeTruthy();
  });

  it("sorts the notes that are open now, not the ones of an earlier sort", async () => {
    const { note, setStory, shows, sortByNewest } = await open();
    note("A", 1);
    note("B", 2);
    note("C", 3);
    await setStory(["A", "B"]);
    await sortByNewest();
    await shows(["B", "A"]);
    await setStory(["B", "C"]);
    await sortByNewest();
    await shows(["C", "B"]);
  });

  it("gives back on All the hidden notes, with later opens and without closed ones", async () => {
    const { note, setStory, shows, filterBy, sortByNewest, iframeQueries } = await open();
    note("Kept", 1, "draft");
    note("Closed", 2, "draft");
    note("Hidden note", 3);
    note("Hidden then closed", 4);
    note("Opened later", 5, "draft");
    await setStory([ALL_VIEW, "Kept", "Closed", "Hidden note", "Hidden then closed"]);
    await filterBy("draft");
    await shows(["Closed", "Kept", ALL_VIEW]);
    await setStory(["Hidden then closed", "Kept", ALL_VIEW]);
    await setStory(["Opened later", "Kept", ALL_VIEW]);
    await sortByNewest();
    await shows(["Opened later", "Kept", ALL_VIEW]);
    await filterBy();
    await shows(["Opened later", "Hidden note", "Kept", ALL_VIEW]);
    expect(iframeQueries.getByRole("button", { name: "Filter" }).title).toBe("Filter: All");
  });

  it("can go back to All when every note the filter showed is closed", async () => {
    const { note, setStory, shows, filterBy } = await open();
    note("Shown", 2, "draft");
    note("Hidden note", 1);
    await setStory(["Shown", "Hidden note"]);
    await filterBy("draft");
    await shows(["Shown"]);
    await setStory([]);
    await filterBy();
    await shows(["Hidden note"]);
  });

  it("names the sort menu after what it sorts", async () => {
    const { note, setStory, iframeQueries, user } = await open();
    note("A", 1);
    await setStory(["A"]);
    await user.click(iframeQueries.getByRole("button", { name: "Sort" }));
    expect(await iframeQueries.findByText("Sort open notes")).toBeTruthy();
  });
});
