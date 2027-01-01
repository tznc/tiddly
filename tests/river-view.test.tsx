import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { render, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import App from "../src/App";
import { openTitles, TestWiki } from "./test-utils";

const ALL_VIEW = "$:/plugins/tiddly-app-all/ui/AllView";

type Wiki = {
  addTiddler(fields: Record<string, unknown>): void;
  getTiddler(title: string): unknown;
};

/** The dated notes go on disk before the wiki opens: a note added in the window is saved with the date of the save. */
describe("the filter and sort menus of the open notes", () => {
  let testWiki: TestWiki;
  let seeded: string[];

  beforeEach(() => {
    render(<App />);
    testWiki = new TestWiki();
    seeded = [];
  });
  afterEach(() => testWiki.disposeWikiShellIframe());

  const note = (title: string, day: number, status = "") => {
    seeded.push(title);
    mkdirSync(testWiki.tiddlersDir, { recursive: true });
    writeFileSync(
      join(testWiki.tiddlersDir, `${title}.tid`),
      `title: ${title}\nstatus: ${status}\nmodified: 2026010${day}000000000\n\n${title}`,
    );
  };

  const open = async () => {
    const session = await testWiki.open();
    const { iframeDoc, iframeWin, iframeQueries, user } = session;
    const { wiki } = (iframeWin as unknown as { $tw: { wiki: Wiki } }).$tw;
    await waitFor(() => expect(seeded.filter((title) => !wiki.getTiddler(title))).toEqual([]));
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
    return { ...session, setStory, shows, sortByNewest, filterBy };
  };

  it("keeps a built-in page open when it sorts", async () => {
    note("Older note", 1);
    note("Newer note", 2);
    const { setStory, shows, sortByNewest, iframeQueries } = await open();
    await setStory([ALL_VIEW]);
    await sortByNewest();
    await shows([ALL_VIEW]);
    await setStory([ALL_VIEW, "Older note", "Newer note"]);
    await sortByNewest();
    await shows(["Newer note", "Older note", ALL_VIEW]);
    expect(iframeQueries.getByText("3 open", { exact: false })).toBeTruthy();
  });

  it("sorts the notes that are open now, not the ones of an earlier sort", async () => {
    note("A", 1);
    note("B", 2);
    note("C", 3);
    const { setStory, shows, sortByNewest } = await open();
    await setStory(["A", "B"]);
    await sortByNewest();
    await shows(["B", "A"]);
    await setStory(["B", "C"]);
    await sortByNewest();
    await shows(["C", "B"]);
  });

  it("gives back on All the hidden notes, with later opens and without closed ones", async () => {
    note("Kept", 1, "draft");
    note("Closed", 2, "draft");
    note("Hidden note", 3);
    note("Hidden then closed", 4);
    note("Opened later", 5, "draft");
    const { setStory, shows, filterBy, sortByNewest, iframeQueries } = await open();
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
    note("Shown", 2, "draft");
    note("Hidden note", 1);
    const { setStory, shows, filterBy } = await open();
    await setStory(["Shown", "Hidden note"]);
    await filterBy("draft");
    await shows(["Shown"]);
    await setStory([]);
    await filterBy();
    await shows(["Hidden note"]);
  });

  it("names the sort menu after what it sorts", async () => {
    note("A", 1);
    const { setStory, iframeQueries, user } = await open();
    await setStory(["A"]);
    await user.click(iframeQueries.getByRole("button", { name: "Sort" }));
    expect(await iframeQueries.findByText("Sort open notes")).toBeTruthy();
  });
});
