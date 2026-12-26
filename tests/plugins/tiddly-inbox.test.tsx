import { render, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import App from "../../src/App";
import { twGetTiddler, twPutTiddler } from "../../src/lib/api";
import { openTitles, TestWiki } from "../test-utils";

const clickInboxItemAction = async (
  iframeBody: HTMLElement,
  title: string,
  actionLabel: "Done" | "Trash" | "Snooze",
) => {
  const card = iframeBody.querySelector(`.tiddly-inbox-manager li[data-tiddly-title="${title}"]`);
  if (!card) throw new Error(`Inbox card not found for ${title}`);
  const btn = Array.from(card.querySelectorAll("button")).find((el) => el.getAttribute("aria-label") === actionLabel) as
    | HTMLButtonElement
    | undefined;
  if (!btn) throw new Error(`${actionLabel} button not found for ${title}`);
  btn.click();
};

describe("inbox integration", () => {
  let wiki: TestWiki | undefined;

  afterEach(() => {
    wiki?.disposeWikiShellIframe();
    wiki = undefined;
  });

  it("shows inbox items and triages one item as done", async () => {
    render(<App />);
    wiki = new TestWiki();

    const title = "Inbox Candidate";
    const { iframeBody, iframeQueries, user } = await wiki.open();
    await twPutTiddler(title, { text: "needs triage", tag: "inbox" });

    await user.click(await iframeQueries.findByText("Inbox", { selector: "button *" }));
    await iframeQueries.findByText(title);

    await clickInboxItemAction(iframeBody, title, "Done");
    await waitFor(() => expect(iframeQueries.queryByText(title)).toBeNull());

    await waitFor(async () => {
      const after = await twGetTiddler(title);
      expect(String(after?.tag ?? "")).toContain("archive");
      expect(String(after?.tag ?? "")).not.toContain("inbox");
    });
  });

  it.each(["Inbox", "Home"])("says on %s that the inbox of a new wiki is empty", async (page) => {
    render(<App />);
    wiki = new TestWiki();
    const { iframeQueries, user } = await wiki.open();

    await user.click(await iframeQueries.findByText(page, { selector: "button *" }));

    await iframeQueries.findByText("Inbox is empty. New notes appear here until you sort them.");
  });

  it("lists the lines typed in an outline and not its empty lines", async () => {
    render(<App />);
    wiki = new TestWiki();
    const { iframeBody, iframeWin, iframeQueries, user } = await wiki.open();
    const { $tw } = iframeWin as Window & { $tw?: any };
    $tw.wiki.addTiddler({ title: "Plan", text: "<$tiddly-bullets-outline/>" });
    $tw.wiki.addTiddler({ title: "$:/StoryList", list: ["Plan"] });

    await user.click(await iframeQueries.findByText("+ Add your first bullet"));
    await user.keyboard("call the bank{Enter}");
    await waitFor(() => expect(wiki!.listTidBasenames()).toContain("Untitled 2.tid"));
    await user.click(await iframeQueries.findByText("Inbox", { selector: "button *" }));

    await waitFor(() =>
      expect(
        Array.from(iframeBody.querySelectorAll<HTMLElement>('[data-tiddly-part="inbox:item"]'), (card) => {
          return card.dataset.tiddlyTitle;
        }),
      ).toEqual(["call the bank", "Plan"]),
    );
    expect((await twGetTiddler("Untitled 2"))?.["outline-parent"]).toBe("");
  });

  it("shows archived items in All after triage", async () => {
    render(<App />);
    wiki = new TestWiki();

    const title = "Archived From Inbox";
    const { iframeQueries, user } = await wiki.open();
    await twPutTiddler(title, { text: "archive target", tag: "inbox" });

    await user.click(await iframeQueries.findByText("Inbox", { selector: "button *" }));
    await iframeQueries.findByText(title);
    await user.click((await iframeQueries.findAllByRole("button", { name: "Done" }))[0]);

    await user.click(await iframeQueries.findByText("All", { selector: "button *" }));
    await (await iframeQueries.findAllByText(title))[0];
  });

  it("trashes an item from Inbox", async () => {
    render(<App />);
    wiki = new TestWiki();

    const title = "Inbox Trash Target";
    const { iframeBody, iframeQueries, user } = await wiki.open();
    await twPutTiddler(title, { text: "trash me", tag: "inbox" });

    await user.click(await iframeQueries.findByText("Inbox", { selector: "button *" }));
    await iframeQueries.findByText(title);
    await clickInboxItemAction(iframeBody, title, "Trash");

    await user.click(await iframeQueries.findByText("Trash", { selector: "button *" }));
    await (await iframeQueries.findAllByText(title))[0];
  });

  it("snoozes an inbox item and shows it in Snoozed tab", async () => {
    render(<App />);
    wiki = new TestWiki();

    const title = "Inbox Snooze Target";
    const { iframeBody, iframeQueries, user } = await wiki.open();
    await twPutTiddler(title, { text: "snooze me", tag: "inbox" });

    await user.click(await iframeQueries.findByText("Inbox", { selector: "button *" }));
    await iframeQueries.findByText(title);
    await clickInboxItemAction(iframeBody, title, "Snooze");

    await user.click(await iframeQueries.findByRole("tab", { name: "Snoozed" }));
    await iframeQueries.findByText("1 snoozed item");
  });

  it.each([["{Enter}"], [" "]])("expands and closes a line with the key %j", async (key) => {
    render(<App />);
    wiki = new TestWiki();
    const { iframeDoc, iframeQueries, user } = await wiki.open();
    await twPutTiddler("Inbox Keys", { text: "read me", tag: "inbox" });

    await user.click(await iframeQueries.findByText("Inbox", { selector: "button *" }));
    const toggle = await iframeQueries.findByRole("button", { name: /^Inbox Keys/ });
    toggle.focus();
    await user.keyboard(key);
    expect(toggle.getAttribute("aria-expanded")).toBe("true");
    await user.keyboard(key);
    expect(toggle.getAttribute("aria-expanded")).toBe("false");
    expect(openTitles(iframeDoc)).not.toContain("Inbox Keys");
  });

  it("shows the rendered note on click and opens it only with Open note", async () => {
    render(<App />);
    wiki = new TestWiki();
    const { iframeDoc, iframeQueries, user } = await wiki.open();
    await twPutTiddler("Inbox Open Target", { text: "open ''me''", tag: "inbox", tags: "garden" });

    await user.click(await iframeQueries.findByText("Inbox", { selector: "button *" }));
    await user.click(await iframeQueries.findByText("open me"));
    const item = within(iframeDoc.querySelector<HTMLElement>('li[data-tiddly-title="Inbox Open Target"]')!);
    expect((await item.findByText("me", { selector: "strong" })).textContent).toBe("me");
    expect(item.getByText("garden")).toBeTruthy();
    expect(iframeDoc.querySelector(".tiddly-inbox-note [contenteditable=true]")).toBeNull();
    expect(openTitles(iframeDoc)).not.toContain("Inbox Open Target");

    await user.click(item.getByRole("button", { name: "Open note" }));
    await waitFor(() => expect(openTitles(iframeDoc)).toEqual(["Inbox Open Target"]));
  });

  it("clicking a row in the Inbox tile on Home opens the note", async () => {
    render(<App />);
    wiki = new TestWiki();
    const { iframeDoc, iframeQueries, user } = await wiki.open();
    await twPutTiddler("Inbox Open Target", { text: "open me", tag: "inbox" });

    await user.click(await iframeQueries.findByText("Home", { selector: "button *" }));
    await user.click(await iframeQueries.findByText("Inbox Open Target", { selector: ".home-inbox-widget *" }));

    await waitFor(() => expect(openTitles(iframeDoc)).toEqual(["Inbox Open Target"]));
  });

  it("keeps a line open and focuses the next one when another item is triaged", async () => {
    render(<App />);
    wiki = new TestWiki();
    const { iframeDoc, iframeQueries, user } = await wiki.open();
    for (const title of ["Item A", "Item B", "Item C"]) await twPutTiddler(title, { text: "x", tag: "inbox" });

    await user.click(await iframeQueries.findByText("Inbox", { selector: "button *" }));
    await iframeQueries.findByText("3 items in inbox");
    const lines = () => Array.from(iframeDoc.querySelectorAll<HTMLElement>(".tiddly-inbox-manager li"));
    const titles = lines().map((line) => line.dataset.tiddlyTitle);
    const toggle = (index: number) => lines()[index].querySelector<HTMLElement>("[aria-expanded]")!;
    const actions = within(lines()[0]).getAllByRole("button").slice(1);
    expect(actions.map((button) => button.getAttribute("aria-label"))).toEqual(["Trash", "Snooze", "Tags", "Done"]);

    await user.click(toggle(2));
    await user.click(within(lines()[0]).getByRole("button", { name: "Done" }));
    await iframeQueries.findByText("2 items in inbox");

    expect(lines().map((line) => line.dataset.tiddlyTitle)).toEqual(titles.slice(1));
    expect(toggle(0).getAttribute("aria-expanded")).toBe("false");
    expect(toggle(1).getAttribute("aria-expanded")).toBe("true");
    await waitFor(() => expect(lines()[1].querySelector(".tiddly-inbox-note .ProseMirror")?.textContent).toBe("x"));
    await waitFor(() => expect(iframeDoc.activeElement).toBe(toggle(0)));
  });

  it("keeps expanded notes on the page when the list changes, and still updates them", async () => {
    render(<App />);
    wiki = new TestWiki();
    const { iframeWin, iframeDoc, iframeQueries, user } = await wiki.open();
    const { $tw } = iframeWin as Window & { $tw?: any };
    for (const title of ["Item A", "Item B", "Item C"]) $tw.wiki.addTiddler({ title, text: title, tag: "inbox" });

    await user.click(await iframeQueries.findByText("Inbox", { selector: "button *" }));
    const note = (title: string) =>
      iframeDoc.querySelector(`li[data-tiddly-title="${title}"] .tiddly-inbox-note .ProseMirror`);
    for (const title of ["Item A", "Item B"]) {
      await user.click(await iframeQueries.findByRole("button", { name: new RegExp(`^${title}`) }));
      await waitFor(() => expect(note(title)?.textContent).toBe(title));
    }
    const [first, second] = [note("Item A"), note("Item B")];

    $tw.wiki.addTiddler({ title: "Item 0", text: "new", tag: "inbox" });
    await iframeQueries.findByText("4 items in inbox");
    const row = iframeDoc.querySelector<HTMLElement>('li[data-tiddly-title="Item C"]')!;
    await user.click(within(row).getByRole("button", { name: "Done" }));
    await iframeQueries.findByText("3 items in inbox");

    expect([note("Item A") === first, note("Item B") === second]).toEqual([true, true]);
    expect(iframeDoc.querySelectorAll(".tiddly-inbox-list")).toHaveLength(1);

    $tw.wiki.addTiddler({ title: "Item A", text: "edited outside", tag: "inbox", tags: "garden" });
    await waitFor(() => expect(note("Item A")?.textContent).toBe("edited outside"));
    expect(within(note("Item A")!.closest("li")!).getByText("garden")).toBeTruthy();
    expect(note("Item B")?.textContent).toBe("Item B");
  });

  it("says what a binary note is when its line is expanded", async () => {
    render(<App />);
    wiki = new TestWiki();
    const { iframeWin, iframeQueries, user } = await wiki.open();
    const { $tw } = iframeWin as Window & { $tw?: any };
    $tw.wiki.addTiddler({ title: "Backup", text: "UEsDBBQ=", type: "application/zip", tag: "inbox" });

    await user.click(await iframeQueries.findByText("Inbox", { selector: "button *" }));
    await user.click(await iframeQueries.findByRole("button", { name: /^Backup/ }));

    await iframeQueries.findByText(/contains binary data/);
    expect(iframeQueries.queryByText("UEsDBBQ=", { ignore: ".tiddly-inbox-preview" })).toBeNull();
  });

  it("marks only the open note as done when it is not in the inbox", async () => {
    render(<App />);
    wiki = new TestWiki();
    const { iframeBody, iframeWin, user } = await wiki.open();

    const { $tw } = iframeWin as Window & { $tw?: any };

    $tw.wiki.addTiddler({ title: "Call the bank", text: "waiting", tag: "inbox" });
    $tw.wiki.addTiddler({ title: "Soup", text: "a recipe", tag: "cooking" });
    $tw.wiki.addTiddler({ title: "$:/StoryList", list: ["Soup"] });
    const note = await waitFor(() => {
      const frame = iframeBody.querySelector<HTMLElement>('[data-tiddler-title="Soup"]');
      expect(frame).toBeTruthy();
      return within(frame!);
    });
    await user.click(await note.findByTitle("More actions"));
    await user.click(await note.findByTitle("Mark done"));

    await waitFor(() => expect($tw.wiki.getTiddler("Soup").fields.tag).toBe("cooking archive"));
    expect($tw.wiki.getTiddler("Call the bank").fields.tag).toBe("inbox");
  });

  it.each([
    ["Done", /^Marked done$/],
    ["Snooze", /^Snoozed until tomorrow, \d{1,2}:\d{2}\s[AP]M$/],
    ["Trash", /^Moved “Seeds” to Trash$/],
  ] as const)("%s says what happened, and Undo brings the card back", async (action, message) => {
    render(<App />);
    wiki = new TestWiki();
    const { iframeBody, iframeDoc, iframeWin, iframeQueries, user } = await wiki.open();
    const { $tw } = iframeWin as Window & { $tw?: any };
    $tw.wiki.addTiddler({ title: "Seeds", text: "basil", tag: "inbox" });
    await user.click(await iframeQueries.findByText("Inbox", { selector: "button *" }));
    await iframeQueries.findByText("Seeds");
    const open = openTitles(iframeDoc);

    await clickInboxItemAction(iframeBody, "Seeds", action);
    const notice = (await iframeQueries.findByText(message)).closest("[role=status]");
    if (action === "Snooze") {
      await user.click(iframeQueries.getByRole("tab", { name: "Snoozed" }));
      expect(iframeQueries.getByText(/^Back tomorrow, \d{1,2}:\d{2}\s[AP]M$/)).toBeTruthy();
      await user.click(iframeQueries.getByRole("tab", { name: "Inbox" }));
    }
    await user.click(within(notice as HTMLElement).getByRole("button", { name: "Undo" }));

    await iframeQueries.findByText("1 item in inbox");
    expect($tw.wiki.getTiddler("Seeds").getFieldStrings()).toEqual({
      title: "Seeds",
      text: "basil",
      tag: "inbox",
    });
    expect(openTitles(iframeDoc)).toEqual(open);
  });

  it.each([
    [
      "adds the chosen tag to the note's own tags and takes it out of Inbox",
      { tags: "[[two words]] $:/tags/Keep" },
      ["garden"],
      { tags: "[[two words]] $:/tags/Keep garden", tag: "archive" },
    ],
    ["keeps the note in Inbox when no tag is chosen", { tags: "garden" }, [], { tags: "garden", tag: undefined }],
    [
      "moves tags that an older version saved in `tag` to `tags`",
      { tags: "garden inbox", tag: "[[raised beds]] inbox" },
      [],
      { tags: "garden inbox [[raised beds]]", tag: "inbox" },
    ],
    [
      "takes the note out of Inbox when inbox is cleared and it has a tag",
      { tags: "garden", tag: "inbox" },
      ["inbox"],
      { tags: "garden", tag: "archive" },
    ],
  ])("Save tags %s", async (_behaviour, before, clicks, after) => {
    render(<App />);
    wiki = new TestWiki();
    const { iframeWin, iframeQueries, user } = await wiki.open();
    const { $tw } = iframeWin as Window & { $tw?: any };
    $tw.wiki.addTiddler({ title: "Seeds", text: "basil", ...before });
    $tw.wiki.addTiddler({ title: "Beds", text: "other", tags: "garden" });

    await user.click(await iframeQueries.findByText("Inbox", { selector: "button *" }));
    const card = async () =>
      within((await iframeQueries.findByText("Seeds")).closest("[data-tiddly-title]") as HTMLElement);
    await user.click((await card()).getByRole("button", { name: "Tags" }));
    for (const name of clicks) await user.click(iframeQueries.getByRole("checkbox", { name }));
    await user.click(iframeQueries.getByRole("button", { name: "Save tags" }));

    const fields = $tw.wiki.getTiddler("Seeds").getFieldStrings();
    expect({ tags: fields.tags, tag: fields.tag }).toEqual(after);
    if (after.tag !== "archive") {
      await user.click((await card()).getByRole("button", { name: /^Seeds/ }));
      for (const tag of $tw.utils.parseStringArray(after.tags).filter((t: string) => t !== "inbox")) {
        expect(await (await card()).findByText(tag)).toBeTruthy();
      }
    }
  });

  const openInbox = async () => {
    render(<App />);
    wiki = new TestWiki();
    const opened = await wiki.open();
    const { $tw } = opened.iframeWin as Window & { $tw?: any };
    const fields = (title: string) => $tw.wiki.getTiddler(title)?.getFieldStrings();
    const show = () => opened.user.click(opened.iframeQueries.getByText("Inbox", { selector: "button *" }));
    await opened.iframeQueries.findByText("Inbox", { selector: "button *" });
    return { ...opened, $tw, fields, show };
  };

  it("marks every listed note done with one save, and one Undo brings each one back", async () => {
    const { iframeDoc, iframeQueries, user, $tw, fields, show } = await openInbox();
    const titles = Array.from({ length: 50 }, (_, i) => `Seed ${String(i).padStart(2, "0")}`);
    for (const title of titles) $tw.wiki.addTiddler({ title, text: title, tag: "inbox" });
    $tw.wiki.addTiddler({ title: "Seed 01", text: "no tag" });
    $tw.wiki.addTiddler({ title: "Seed 02", text: "two", tag: "[[raised beds]] inbox", tags: "garden" });
    $tw.wiki.addTiddler({
      title: "Seed 03",
      text: "woke",
      tag: "inbox",
      "inbox-snooze-until": "2000-01-01T00:00:00.000Z",
    });
    $tw.wiki.addTiddler({
      title: "Later",
      text: "asleep",
      tag: "inbox",
      "inbox-snooze-until": "2999-01-01T00:00:00.000Z",
    });
    $tw.wiki.addTiddler({ title: "Soup", text: "a recipe", tag: "cooking" });
    await show();
    $tw.wiki.addTiddler({
      title: "$:/StoryList",
      list: ["Seed 04", "Soup", "Seed 02", "$:/plugins/tiddly-inbox/ui/InboxView"],
    });
    await iframeQueries.findByText(/^5\d items in inbox$/);
    await waitFor(() => expect(openTitles(iframeDoc)).toContain("Seed 02"));

    const listed = Array.from(iframeDoc.querySelectorAll<HTMLElement>(".tiddly-inbox-manager li")).map(
      (item) => item.dataset.tiddlyTitle!,
    );
    const all = [...titles, "Later", "Soup"];
    const before = all.map(fields);
    const story = $tw.wiki.getTiddlerList("$:/StoryList");
    const dispatch = vi.spyOn($tw.rootWidget, "dispatchEvent");
    await user.click(iframeQueries.getByRole("button", { name: "Mark all done" }));

    await iframeQueries.findByText(/^Inbox is empty/);
    const saves = dispatch.mock.calls.filter(([event]: any[]) => event.type === "tm-auto-save-wiki");
    expect(saves).toHaveLength(1);
    expect(titles.map((title) => fields(title).tag).filter((tag) => !tag.includes("archive"))).toEqual([]);
    expect(fields("Seed 02").tag).toBe("[[raised beds]] archive");
    expect(fields("Seed 03")["inbox-snooze-until"]).toBeUndefined();
    expect([fields("Later"), fields("Soup")]).toEqual(before.slice(-2));
    expect($tw.wiki.getTiddlerList("$:/StoryList")).toEqual(["Soup", "$:/plugins/tiddly-inbox/ui/InboxView"]);

    const notice = iframeQueries
      .getByText(`Marked ${listed.length} notes done`)
      .closest("[role=status]") as HTMLElement;
    await user.click(within(notice).getByRole("button", { name: "Undo" }));
    await iframeQueries.findByText(`${listed.length} items in inbox`);
    expect(all.map(fields)).toEqual(before);
    expect($tw.wiki.getTiddlerList("$:/StoryList")).toEqual(story);
  });

  it("keeps later edits and deletions when Mark all done is undone", async () => {
    const { iframeQueries, user, $tw, fields, show } = await openInbox();
    for (const title of ["Edited", "Deleted", "Refiled", "Plain"]) {
      $tw.wiki.addTiddler({ title, text: "old", tag: "inbox" });
    }
    await show();
    await user.click(await iframeQueries.findByRole("button", { name: "Mark all done" }));
    await iframeQueries.findByText(/^Inbox is empty/);

    $tw.wiki.addTiddler({ ...fields("Edited"), text: "new", tags: "garden" });
    $tw.wiki.addTiddler({ ...fields("Refiled"), tag: "someday" });
    $tw.wiki.deleteTiddler("Deleted");
    await user.click(iframeQueries.getByRole("button", { name: "Undo" }));

    await waitFor(() => expect(fields("Plain").tag).toBe("inbox"));
    expect(fields("Edited")).toEqual({ title: "Edited", text: "new", tags: "garden", tag: "inbox" });
    expect(fields("Refiled").tag).toBe("someday");
    expect(fields("Deleted")).toBeUndefined();
  });

  it("offers Mark all done only on the Inbox tab and from 2 notes", async () => {
    const { iframeQueries, user, $tw, show } = await openInbox();
    $tw.wiki.deleteTiddler("GettingStarted");
    $tw.wiki.addTiddler({ title: "One", tag: "inbox" });
    await show();
    await iframeQueries.findByText("1 item in inbox");
    const button = () => iframeQueries.queryByRole("button", { name: "Mark all done" });
    expect(button()).toBeNull();

    $tw.wiki.addTiddler({ title: "Two", tag: "inbox" });
    await iframeQueries.findByText("2 items in inbox");
    expect(button()).toBeTruthy();
    await user.click(iframeQueries.getByRole("tab", { name: "Snoozed" }));
    expect(button()).toBeNull();
  });
});
