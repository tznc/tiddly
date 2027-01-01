import { fireEvent, render, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import App from "../../src/App";
import { twGetTiddler, twPutTiddler } from "../../src/lib/api";
import { openTitles, TestWiki, waitForStartupSync, waitForTiddlerSynced } from "../test-utils";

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

  const openWiki = async () => {
    const session = await wiki!.open();
    await waitForStartupSync(session.iframeWin);
    return session;
  };

  it("shows inbox items and triages one item as done", async () => {
    render(<App />);
    wiki = new TestWiki();

    const title = "Inbox Candidate";
    const { iframeWin, iframeBody, iframeQueries, user } = await openWiki();
    await twPutTiddler(title, { text: "needs triage", tag: "inbox" });
    await waitForTiddlerSynced(iframeWin, title);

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
    const { iframeQueries, user } = await openWiki();

    await user.click(await iframeQueries.findByText(page, { selector: "button *" }));

    await iframeQueries.findByText("Inbox is empty. New notes appear here until you sort them.");
  });

  it("lists the lines typed in an outline and not its empty lines", async () => {
    render(<App />);
    wiki = new TestWiki();
    const { iframeBody, iframeWin, iframeQueries, user } = await openWiki();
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
    const { iframeWin, iframeQueries, user } = await openWiki();
    await twPutTiddler(title, { text: "archive target", tag: "inbox" });
    await waitForTiddlerSynced(iframeWin, title);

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
    const { iframeWin, iframeBody, iframeQueries, user } = await openWiki();
    await twPutTiddler(title, { text: "trash me", tag: "inbox" });
    await waitForTiddlerSynced(iframeWin, title);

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
    const { iframeWin, iframeBody, iframeQueries, user } = await openWiki();
    await twPutTiddler(title, { text: "snooze me", tag: "inbox" });
    await waitForTiddlerSynced(iframeWin, title);

    await user.click(await iframeQueries.findByText("Inbox", { selector: "button *" }));
    await iframeQueries.findByText(title);
    await clickInboxItemAction(iframeBody, title, "Snooze");

    await user.click(await iframeQueries.findByRole("tab", { name: "Snoozed" }));
    await iframeQueries.findByText("1 snoozed item");
  });

  it.each([["{Enter}"], [" "]])("expands and closes a line with the key %j", async (key) => {
    render(<App />);
    wiki = new TestWiki();
    const { iframeWin, iframeDoc, iframeQueries, user } = await openWiki();
    await twPutTiddler("Inbox Keys", { text: "read me", tag: "inbox" });
    await waitForTiddlerSynced(iframeWin, "Inbox Keys");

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
    const { iframeWin, iframeDoc, iframeQueries, user } = await openWiki();
    await twPutTiddler("Inbox Open Target", { text: "open ''me''", tag: "inbox", tags: "garden" });
    await waitForTiddlerSynced(iframeWin, "Inbox Open Target");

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
    const { iframeWin, iframeDoc, iframeQueries, user } = await openWiki();
    await twPutTiddler("Inbox Open Target", { text: "open me", tag: "inbox" });
    await waitForTiddlerSynced(iframeWin, "Inbox Open Target");

    await user.click(await iframeQueries.findByText("Home", { selector: "button *" }));
    await user.click(await iframeQueries.findByText("Inbox Open Target", { selector: ".home-inbox-widget *" }));

    await waitFor(() => expect(openTitles(iframeDoc)).toEqual(["Inbox Open Target"]));
  });

  it("keeps a line open and focuses the next one when another item is triaged", async () => {
    render(<App />);
    wiki = new TestWiki();
    const { iframeWin, iframeDoc, iframeQueries, user } = await openWiki();
    for (const title of ["Item A", "Item B", "Item C"]) await twPutTiddler(title, { text: "x", tag: "inbox" });
    await waitForTiddlerSynced(iframeWin, "Item C");

    await user.click(await iframeQueries.findByText("Inbox", { selector: "button *" }));
    await iframeQueries.findByText("3 items in inbox");
    const lines = () => Array.from(iframeDoc.querySelectorAll<HTMLElement>(".tiddly-inbox-manager li"));
    const titles = lines().map((line) => line.dataset.tiddlyTitle);
    const toggle = (index: number) => lines()[index].querySelector<HTMLElement>("[aria-expanded]")!;
    const actions = within(lines()[0]).getAllByRole("button").slice(1);
    expect(actions.map((button) => button.getAttribute("aria-label"))).toEqual(["Trash", "Snooze", "Tags", "Done"]);
    const quiet = actions.filter((button) => button.matches(".tiddly-inbox-quiet"));
    expect(quiet.map((button) => button.getAttribute("aria-label"))).toEqual(["Trash", "Snooze", "Tags"]);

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
    const { iframeWin, iframeDoc, iframeQueries, user } = await openWiki();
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
    const { iframeWin, iframeQueries, user } = await openWiki();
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
    const { iframeBody, iframeWin, user } = await openWiki();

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
    expect($tw.wiki.getTiddlerList("$:/StoryList")).toEqual(["$:/plugins/tiddly-app-inbox/ui/InboxView"]);
    expect($tw.wiki.getTiddler("Call the bank").fields.tag).toBe("inbox");
  });

  it("stays with the other open notes after Mark done", async () => {
    render(<App />);
    wiki = new TestWiki();
    const { iframeBody, iframeDoc, iframeWin, user } = await openWiki();
    const { $tw } = iframeWin as Window & { $tw?: any };
    $tw.wiki.addTiddler({ title: "Seeds", text: "basil", tag: "inbox" });
    $tw.wiki.addTiddler({ title: "Soup", text: "a recipe" });
    $tw.wiki.addTiddler({ title: "$:/StoryList", list: ["Seeds", "Soup"] });
    const note = await waitFor(() => {
      const frame = iframeBody.querySelector<HTMLElement>('[data-tiddler-title="Seeds"]');
      expect(frame).toBeTruthy();
      return within(frame!);
    });

    await user.click(await note.findByTitle("More actions"));
    await user.click(await note.findByTitle("Mark done"));

    await waitFor(() => expect(openTitles(iframeDoc)).toEqual(["Soup"]));
  });

  it.each([
    ["Mark done", "Mark done", /^Marked done$/],
    ["Snooze", "Snooze note", /^Snoozed until /],
  ])("%s on the only open note opens Inbox, and Undo goes back to the note", async (_name, button, message) => {
    render(<App />);
    wiki = new TestWiki();
    const { iframeBody, iframeDoc, iframeWin, iframeQueries, user } = await openWiki();
    const { $tw } = iframeWin as Window & { $tw?: any };
    $tw.wiki.addTiddler({ title: "Seeds", text: "basil", tag: "inbox" });
    $tw.wiki.addTiddler({ title: "$:/StoryList", list: ["Seeds"] });
    const note = await waitFor(() => {
      const frame = iframeBody.querySelector<HTMLElement>('[data-tiddler-title="Seeds"]');
      expect(frame).toBeTruthy();
      return within(frame!);
    });

    await user.click(await note.findByTitle("More actions"));
    await user.click(await note.findByTitle(new RegExp(`^${button}`)));

    await waitFor(() => expect(openTitles(iframeDoc)).toEqual(["$:/plugins/tiddly-app-inbox/ui/InboxView"]));
    const notice = (await iframeQueries.findByText(message)).closest("[role=status]");
    await user.click(within(notice as HTMLElement).getByRole("button", { name: "Undo" }));

    await waitFor(() => expect(openTitles(iframeDoc)).toEqual(["Seeds"]));
    expect($tw.wiki.getTiddler("Seeds").fields.tag).toBe("inbox");
  });

  it.each([
    ["Done", /^Marked done$/],
    ["Snooze", /^Snoozed until tomorrow, \d{1,2}:\d{2}\s[AP]M$/],
    ["Trash", /^Moved “Seeds” to Trash$/],
  ] as const)("%s says what happened, and Undo brings the card back", async (action, message) => {
    render(<App />);
    wiki = new TestWiki();
    const { iframeBody, iframeDoc, iframeWin, iframeQueries, user } = await openWiki();
    const { $tw } = iframeWin as Window & { $tw?: any };
    $tw.wiki.addTiddler({ title: "Seeds", text: "basil", tag: "inbox" });
    await user.click(await iframeQueries.findByText("Inbox", { selector: "button *" }));
    await iframeQueries.findByText("Seeds");
    await waitFor(() => expect(openTitles(iframeDoc)).toHaveLength(1));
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
    expect($tw.wiki.getTiddler("Seeds").getFieldStrings({ exclude: ["modified"] })).toEqual({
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
  ])("closing the tag picker %s", async (_behaviour, before, clicks, after) => {
    render(<App />);
    wiki = new TestWiki();
    const { iframeWin, iframeQueries, user } = await openWiki();
    const { $tw } = iframeWin as Window & { $tw?: any };
    $tw.wiki.addTiddler({ title: "Seeds", text: "basil", ...before });
    $tw.wiki.addTiddler({ title: "Beds", text: "other", tags: "garden" });

    await user.click(await iframeQueries.findByText("Inbox", { selector: "button *" }));
    const card = async () =>
      within((await iframeQueries.findByText("Seeds")).closest("[data-tiddly-title]") as HTMLElement);
    await user.click((await card()).getByRole("button", { name: "Tags" }));
    for (const name of clicks) await user.click(await iframeQueries.findByRole("option", { name }));
    await user.keyboard("{Escape}{Escape}");

    await waitFor(() => {
      const fields = $tw.wiki.getTiddler("Seeds").getFieldStrings();
      expect({ tags: fields.tags, tag: fields.tag }).toEqual(after);
    });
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
    const opened = await openWiki();
    const { $tw } = opened.iframeWin as Window & { $tw?: any };
    const fields = (title: string) => $tw.wiki.getTiddler(title)?.getFieldStrings({ exclude: ["modified"] });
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
      list: ["Seed 04", "Soup", "Seed 02", "$:/plugins/tiddly-app-inbox/ui/InboxView"],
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
    expect($tw.wiki.getTiddlerList("$:/StoryList")).toEqual(["Soup", "$:/plugins/tiddly-app-inbox/ui/InboxView"]);

    const notice = (await iframeQueries.findByText(`Marked ${listed.length} notes done`)).closest(
      "[role=status]",
    ) as HTMLElement;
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
    const notice = iframeQueries.getByText("Marked 4 notes done").closest("[role=status]") as HTMLElement;
    await user.click(within(notice).getByRole("button", { name: "Undo" }));

    await waitFor(() => expect(fields("Plain").tag).toBe("inbox"));
    expect(fields("Edited")).toEqual({ title: "Edited", text: "new", tags: "garden", tag: "inbox" });
    expect(fields("Refiled").tag).toBe("someday");
    expect(fields("Deleted")).toBeUndefined();
  });

  it("offers Mark all done only on the Inbox tab and from 2 notes", async () => {
    const { iframeQueries, user, $tw, show } = await openInbox();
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

  it("comes back to the tab, the expanded note and the line you opened a note from", async () => {
    render(<App />);
    wiki = new TestWiki();
    const { iframeWin, iframeDoc, iframeQueries, user } = await openWiki();
    const { $tw } = iframeWin as Window & { $tw?: any };
    const until = new Date(Date.now() + 86_400_000).toISOString();
    for (const title of ["Later A", "Later B", "Later C"]) {
      $tw.wiki.addTiddler(
        new $tw.Tiddler({ title, text: "* one\n* two\n* three", tag: "inbox", "inbox-snooze-until": until }),
      );
    }
    await waitFor(() => {
      for (const title of ["Later A", "Later B", "Later C"]) {
        expect($tw.wiki.getTiddler(title).fields.modified).toBeTruthy();
      }
    });
    const scrolled: string[] = [];
    (iframeWin as unknown as typeof globalThis).HTMLElement.prototype.scrollIntoView = function (this: HTMLElement) {
      if (this.tagName === "LI") scrolled.push(this.dataset.tiddlyTitle ?? `bullet ${this.textContent}`);
    };
    let grow = () => {};
    Object.assign(iframeWin, {
      ResizeObserver: class {
        constructor(private readonly onResize: () => void) {}
        observe(target: Element) {
          if (!target.matches(".tiddly-inbox-manager")) return;
          this.inbox = true;
          grow = this.onResize;
          setTimeout(() => grow());
        }
        unobserve() {}
        disconnect() {
          if (this.inbox) grow = () => {};
        }
        private inbox = false;
      },
    });
    const openInbox = async () => user.click(await iframeQueries.findByText("Inbox", { selector: "button *" }));
    const openNote = async (title: string) => {
      const item = within(iframeDoc.querySelector<HTMLElement>(`li[data-tiddly-title="${title}"]`)!);
      await user.click(item.getByRole("button", { name: "Open note" }));
      await waitFor(() => expect(openTitles(iframeDoc)).toEqual([title]));
    };

    await openInbox();
    await user.click(await iframeQueries.findByRole("tab", { name: "Snoozed" }));
    await user.click(await iframeQueries.findByRole("button", { name: /^Later B/ }));
    await openNote("Later B");
    expect(scrolled).toEqual([]);

    await openInbox();
    await waitFor(() => expect(scrolled).toEqual(["Later B"]));
    expect(iframeQueries.getByRole("tab", { name: "Snoozed" }).getAttribute("aria-selected")).toBe("true");
    const toggle = iframeQueries.getByRole("button", { name: /^Later B/ });
    expect(toggle.getAttribute("aria-expanded")).toBe("true");

    grow();
    expect(scrolled).toEqual(["Later B", "Later B"]);
    await user.click(iframeDoc.querySelector(".tiddly-inbox-manager")!);
    grow();
    expect(scrolled).toHaveLength(2);

    await user.click(await iframeQueries.findByRole("button", { name: /^Later A/ }));
    await openNote("Later B");
    $tw.wiki.deleteTiddler("Later B");
    await openInbox();
    await waitFor(() => expect(scrolled).toEqual(["Later B", "Later B", "Later C"]));
  });

  it("keeps a press on a line when another note changes before the release", async () => {
    render(<App />);
    wiki = new TestWiki();
    const { iframeWin, iframeQueries, user } = await openWiki();
    const { $tw } = iframeWin as Window & { $tw?: any };
    const add = (title: string) => $tw.wiki.addTiddler({ title, text: "* one", tag: "inbox" });
    const redraw = () => new Promise((resolve) => setTimeout(resolve, 100));
    const line = (name: RegExp) => iframeQueries.findByRole("button", { name });
    add("Seeds");
    await user.click(await iframeQueries.findByText("Inbox", { selector: "button *" }));

    await user.pointer({ keys: "[MouseLeft>]", target: await line(/^Seeds/) });
    add("Synced");
    await redraw();
    await user.pointer("[/MouseLeft]");
    await line(/^Synced/);
    expect((await line(/^Seeds/)).getAttribute("aria-expanded")).toBe("true");

    await user.pointer({ keys: "[MouseLeft>]", target: await line(/^Seeds/) });
    add("Dragged");
    await redraw();
    await user.pointer([{ target: iframeWin.document.body }, "[/MouseLeft]"]);
    await line(/^Dragged/);
    expect((await line(/^Seeds/)).getAttribute("aria-expanded")).toBe("true");
  });

  it("keeps a press of Space on a line when another note changes before the release", async () => {
    render(<App />);
    wiki = new TestWiki();
    const { iframeWin, iframeQueries, user } = await openWiki();
    const { $tw } = iframeWin as Window & { $tw?: any };
    const add = (title: string) => $tw.wiki.addTiddler({ title, text: "* one", tag: "inbox" });
    const line = (name: RegExp) => iframeQueries.findByRole("button", { name });
    add("Seeds");
    await user.click(await iframeQueries.findByText("Inbox", { selector: "button *" }));

    const seeds = await line(/^Seeds/);
    seeds.focus();
    await user.keyboard("[Space>]");
    add("Synced");
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(seeds.isConnected).toBe(true);
    await user.keyboard("[/Space]");
    await line(/^Synced/);
    expect((await line(/^Seeds/)).getAttribute("aria-expanded")).toBe("true");

    await user.keyboard("[Space>]");
    add("Away");
    fireEvent.blur(iframeWin);
    await line(/^Away/);
  });

  it("still updates the list after a press that opens the context menu", async () => {
    render(<App />);
    wiki = new TestWiki();
    const { iframeWin, iframeQueries, user } = await openWiki();
    const { $tw } = iframeWin as Window & { $tw?: any };
    $tw.wiki.addTiddler({ title: "Seeds", text: "basil", tag: "inbox" });
    await user.click(await iframeQueries.findByText("Inbox", { selector: "button *" }));
    const seeds = await iframeQueries.findByRole("button", { name: /^Seeds/ });

    await user.pointer({ keys: "[MouseLeft>]", target: seeds });
    fireEvent.contextMenu(seeds);
    $tw.wiki.addTiddler({ title: "Synced", text: "late", tag: "inbox" });
    await iframeQueries.findByRole("button", { name: /^Synced/ });
  });

  it("lists the newest note first and dates each line", async () => {
    render(<App />);
    wiki = new TestWiki();
    const { iframeWin, iframeBody, iframeQueries, user } = await openWiki();
    const { $tw } = iframeWin as Window & { $tw?: any };
    const later = new Date(Date.now() + 86_400_000).toISOString();
    const add = (title: string, created?: string, extra = {}) =>
      $tw.wiki.addTiddler({ title, text: "body", tag: "inbox", created, ...extra });
    add("Apple", "20200105120000000");
    add("Mango", $tw.utils.stringifyDate(new Date()));
    add("Banana");
    add("Old nap", "20200105120000000", { "inbox-snooze-until": later });
    add("Zed nap", "20210105120000000", { "inbox-snooze-until": later });

    await user.click(await iframeQueries.findByText("Inbox", { selector: "button *" }));
    const lines = () =>
      Array.from(iframeBody.querySelectorAll<HTMLElement>(".tiddly-inbox-manager li")).map((item) => [
        item.dataset.tiddlyTitle,
        item.querySelector(".tiddly-inbox-date")?.textContent ?? "",
      ]);
    await waitFor(() =>
      expect(lines().filter(([title]) => ["Apple", "Mango", "Banana"].includes(title!))).toEqual([
        ["Mango", expect.stringMatching(/^Today, /)],
        ["Apple", "Jan 5, 2020"],
        ["Banana", ""],
      ]),
    );

    await user.click(iframeQueries.getByRole("tab", { name: "Snoozed" }));
    await waitFor(() =>
      expect(lines()).toEqual([
        ["Zed nap", ""],
        ["Old nap", ""],
      ]),
    );
  });

  it("brings a snoozed note back to Inbox, and Undo restores its snooze time", async () => {
    render(<App />);
    wiki = new TestWiki();
    const { iframeDoc, iframeWin, iframeQueries, user } = await openWiki();
    const { $tw } = iframeWin as Window & { $tw?: any };
    const until = "2099-03-04T05:06:07.008Z";
    for (const [title, created] of [
      ["Seeds", "20210105120000000"],
      ["Bulbs", "20200105120000000"],
    ]) {
      $tw.wiki.addTiddler({ title, text: "body", tag: "inbox", created, "inbox-snooze-until": until });
    }
    const line = (title: string) => iframeDoc.querySelector<HTMLElement>(`li[data-tiddly-title="${title}"]`)!;
    const back = (title: string) => within(line(title)).getByRole("button", { name: "Back to inbox" });

    await user.click(await iframeQueries.findByText("Inbox", { selector: "button *" }));
    await user.click(await iframeQueries.findByRole("tab", { name: "Snoozed" }));
    await iframeQueries.findByText("2 snoozed items");
    const actions = within(line("Seeds")).getAllByRole("button").slice(1);
    expect(actions.map((button) => button.getAttribute("aria-label"))).toEqual([
      "Trash",
      "Tags",
      "Back to inbox",
      "Done",
    ]);

    await user.click(back("Seeds"));
    const notice = (await iframeQueries.findByText("Moved back to Inbox")).closest("[role=status]") as HTMLElement;
    await iframeQueries.findByText("1 snoozed item");
    expect($tw.wiki.getTiddler("Seeds").fields["inbox-snooze-until"]).toBeUndefined();
    await waitFor(() => expect(iframeDoc.activeElement).toBe(line("Bulbs").querySelector("[aria-expanded]")));

    await user.click(within(notice).getByRole("button", { name: "Undo" }));
    await iframeQueries.findByText("2 snoozed items");
    expect($tw.wiki.getTiddler("Seeds").getFieldStrings()).toMatchObject({ tag: "inbox", "inbox-snooze-until": until });

    await user.click(back("Seeds"));
    await user.click(back("Bulbs"));
    await iframeQueries.findByText("0 snoozed items");
    await waitFor(() => expect(iframeDoc.activeElement).toBe(iframeQueries.getByRole("tab", { name: "Snoozed" })));
  });

  it("puts a snoozed note that lost its inbox tag back in Inbox", async () => {
    render(<App />);
    wiki = new TestWiki();
    const { iframeWin, iframeQueries, user } = await openWiki();
    const { $tw } = iframeWin as Window & { $tw?: any };
    $tw.wiki.addTiddler({ title: "Seeds", text: "basil", tag: "archive", "inbox-snooze-until": "2099-01-01" });

    await user.click(await iframeQueries.findByText("Inbox", { selector: "button *" }));
    await user.click(await iframeQueries.findByRole("tab", { name: "Snoozed" }));
    await user.click(await iframeQueries.findByRole("button", { name: "Back to inbox" }));
    await user.click(iframeQueries.getByRole("tab", { name: "Inbox" }));

    await iframeQueries.findByRole("button", { name: /^Seeds/ });
  });

  it("finds or creates tags, keeps two added at once, and returns to the card on Escape", async () => {
    render(<App />);
    wiki = new TestWiki();
    const { iframeDoc, iframeWin, iframeQueries, user } = await openWiki();
    const { $tw } = iframeWin as Window & { $tw?: any };
    $tw.wiki.addTiddler({ title: "Seeds", text: "basil", tag: "inbox" });
    $tw.wiki.addTiddler({ title: "Beds", text: "other", tags: "garden $:/tags/Keep" });
    await user.click(await iframeQueries.findByText("Inbox", { selector: "button *" }));
    const card = async () =>
      within((await iframeQueries.findByText("Seeds")).closest("[data-tiddly-title]") as HTMLElement);
    await user.click((await card()).getByRole("button", { name: "Tags" }));
    await iframeQueries.findByRole("option", { name: "garden" });
    expect(iframeQueries.queryByRole("option", { name: /\$:/ })).toBeNull();

    await user.keyboard("$:/mine{Enter}");
    expect(iframeQueries.getByText(/belong to the app/)).toBeTruthy();
    await user.clear(iframeDoc.activeElement as HTMLInputElement);
    await user.keyboard("gard{Enter}herbs{Enter}");
    expect(iframeQueries.queryByRole("button", { name: "Remove $:/mine" })).toBeNull();
    expect(iframeQueries.getByRole("button", { name: "Remove garden" })).toBeTruthy();
    expect(iframeQueries.getByRole("button", { name: "Remove herbs" })).toBeTruthy();
    await user.keyboard("{Escape}{Escape}");

    await waitFor(() => expect($tw.wiki.getTiddler("Seeds").getFieldStrings().tags).toBe("garden herbs"));
    expect(iframeDoc.querySelector(".tiddly-inbox-tag-popover")).toBeNull();
    await waitFor(async () =>
      expect(iframeDoc.activeElement).toBe((await card()).getByRole("button", { name: "Tags" })),
    );
  });

  it("opens the next picker under its own button when the first save redraws the list", async () => {
    render(<App />);
    wiki = new TestWiki();
    const { iframeDoc, iframeWin, iframeQueries, user } = await openWiki();
    const { $tw, HTMLElement: WikiElement } = iframeWin as unknown as Window & {
      $tw: any;
      HTMLElement: typeof HTMLElement;
    };
    for (const title of ["Alpha", "Beta", "Gamma"]) $tw.wiki.addTiddler({ title, text: "x" });
    await user.click(await iframeQueries.findByText("Inbox", { selector: "button *" }));
    await iframeQueries.findByText("Gamma");

    const cards = () =>
      Array.from(iframeDoc.querySelectorAll<HTMLElement>(".tiddly-inbox-manager [data-tiddly-title]"));
    const tagsButton = (card: HTMLElement) => within(card).getByRole("button", { name: "Tags" });
    const original = WikiElement.prototype.getBoundingClientRect;
    WikiElement.prototype.getBoundingClientRect = function (this: HTMLElement) {
      const card = this.closest("[data-tiddly-title]");
      const row = card ? Array.from(card.parentElement!.children).indexOf(card) : 0;
      return new DOMRect(0, row * 100, 20, 20);
    };
    try {
      const [first, , last] = cards();
      const target = last!.dataset.tiddlyTitle;
      await user.click(tagsButton(first!));
      await user.keyboard("garden{Enter}");
      await user.click(tagsButton(last!));

      await waitFor(() =>
        expect(cards().map((card) => card.dataset.tiddlyTitle)).not.toContain(first!.dataset.tiddlyTitle),
      );
      await waitFor(() =>
        expect(iframeDoc.querySelector<HTMLElement>(".tiddly-inbox-tag-popover")!.style.top).toBe("126px"),
      );
      await user.keyboard("herbs{Enter}{Escape}{Escape}");
      await waitFor(() => expect($tw.wiki.getTiddler(target).getFieldStrings().tags).toBe("herbs"));
    } finally {
      WikiElement.prototype.getBoundingClientRect = original;
    }
  });

  it("closes the picker when its own button is clicked and the note leaves the Inbox", async () => {
    render(<App />);
    wiki = new TestWiki();
    const { iframeDoc, iframeWin, iframeQueries, user } = await openWiki();
    const { $tw } = iframeWin as Window & { $tw?: any };
    $tw.wiki.addTiddler({ title: "Seeds", text: "basil" });
    await user.click(await iframeQueries.findByText("Inbox", { selector: "button *" }));
    const button = await iframeQueries.findByRole("button", { name: "Tags" });
    await user.click(button);
    await user.keyboard("herbs{Enter}");
    await user.click(button);

    await waitFor(() =>
      expect(iframeDoc.querySelector(".tiddly-inbox-manager [data-tiddly-title]") === null).toBe(true),
    );
    await waitFor(() => expect(iframeDoc.querySelector(".tiddly-inbox-tag-popover") === null).toBe(true));
    const { tags, tag } = $tw.wiki.getTiddler("Seeds").getFieldStrings();
    expect({ tags, tag }).toEqual({ tags: "herbs", tag: "archive" });
  });

  it("keeps a tag the note gets elsewhere while the picker is open", async () => {
    render(<App />);
    wiki = new TestWiki();
    const { iframeWin, iframeQueries, user } = await openWiki();
    const { $tw } = iframeWin as Window & { $tw?: any };
    const tags = () => $tw.wiki.getTiddler("Seeds").getFieldStrings().tags;
    const openPicker = async () => {
      const card = (await iframeQueries.findByText("Seeds")).closest("[data-tiddly-title]") as HTMLElement;
      await user.click(within(card).getByRole("button", { name: "Tags" }));
    };
    $tw.wiki.addTiddler({ title: "Seeds", text: "basil", tags: "herbs dry", tag: "inbox" });
    await user.click(await iframeQueries.findByText("Inbox", { selector: "button *" }));
    await openPicker();
    $tw.wiki.addTiddler({ title: "Seeds", text: "basil", tags: "herbs dry garden", tag: "inbox" });
    await user.keyboard("{Escape}{Escape}");
    await waitFor(() => expect(iframeQueries.queryByRole("combobox", { name: "Tags" })).toBeNull());
    expect(tags()).toBe("herbs dry garden");

    await openPicker();
    $tw.wiki.addTiddler({ title: "Seeds", text: "basil", tags: "herbs dry garden shed", tag: "inbox" });
    await user.click(iframeQueries.getByRole("button", { name: "Remove dry" }));
    await user.keyboard("pots{Enter}{Escape}{Escape}");
    await waitFor(() => expect(tags()).toBe("herbs garden shed pots"));
  });

  it("saves the picked tags on a click outside", async () => {
    render(<App />);
    wiki = new TestWiki();
    const { iframeDoc, iframeWin, iframeQueries, user } = await openWiki();
    const { $tw } = iframeWin as Window & { $tw?: any };
    $tw.wiki.addTiddler({ title: "Seeds", text: "basil", tag: "inbox" });
    await user.click(await iframeQueries.findByText("Inbox", { selector: "button *" }));
    await user.click(await iframeQueries.findByRole("button", { name: "Tags" }));
    await user.keyboard("herbs{Enter}");
    await user.click(iframeQueries.getByRole("tab", { name: "Snoozed" }));

    await iframeQueries.findByText("0 snoozed items");
    expect($tw.wiki.getTiddler("Seeds").getFieldStrings().tags).toBe("herbs");
    expect(iframeDoc.querySelector(".tiddly-inbox-tag-popover")).toBeNull();
  });

  const lines = (doc: Document) => Array.from(doc.querySelectorAll<HTMLElement>(".tiddly-inbox-manager li"));
  const manyNotes = ($tw: any, count: number) => {
    for (let i = 1; i <= count; i++) {
      const title = `Note ${String(i).padStart(3, "0")}`;
      const created = new $tw.Tiddler({ title, text: "x", tag: "inbox", created: `2020010100${1000000 - i}` });
      $tw.wiki.addTiddler(created);
    }
  };
  const countRedraws = (doc: Document) => {
    const view = doc.defaultView as unknown as typeof globalThis;
    const seen = { redraws: 0 };
    new view.MutationObserver((records) => {
      for (const node of records.flatMap((record) => Array.from(record.addedNodes))) {
        if ((node as HTMLElement).classList?.contains("river-tabs")) seen.redraws++;
      }
    }).observe(doc.querySelector(".tiddly-inbox-manager")!, { childList: true });
    return seen;
  };
  const settle = () => new Promise((resolve) => setTimeout(resolve, 200));

  it("draws 100 lines, and the rest with Show more", async () => {
    const { iframeDoc, iframeQueries, user, $tw, show } = await openInbox();
    manyNotes($tw, 250);
    await show();
    await iframeQueries.findByText("250 items in inbox");
    expect(lines(iframeDoc)).toHaveLength(100);

    await user.click(iframeQueries.getByRole("button", { name: "Show more (150 left)" }));
    expect(lines(iframeDoc)).toHaveLength(200);
    expect(iframeDoc.activeElement).toBe(lines(iframeDoc)[100].querySelector("[aria-expanded]"));
    await user.click(iframeQueries.getByRole("button", { name: "Show more (50 left)" }));
    expect(lines(iframeDoc)).toHaveLength(250);
    expect(iframeQueries.queryByRole("button", { name: /^Show more/ })).toBeNull();
  });

  it("redraws once for each click, and not for a change that does not concern it, apart from saves", async () => {
    const { iframeDoc, iframeQueries, user, $tw, show } = await openInbox();
    vi.spyOn($tw.syncer, "processTaskQueue").mockReturnValue(undefined);
    manyNotes($tw, 120);
    $tw.wiki.addTiddler({ title: "Filed", text: "a", tag: "archive" });
    await show();
    await iframeQueries.findByText("120 items in inbox");
    await settle();
    const seen = countRedraws(iframeDoc);
    const click = async (line: number, name: string) => {
      seen.redraws = 0;
      await user.click(within(lines(iframeDoc)[line]).getByRole("button", { name }));
      await settle();
      return seen.redraws;
    };

    expect(await click(99, "Done")).toBe(1);
    expect(lines(iframeDoc)).toHaveLength(100);
    expect(iframeDoc.activeElement).toBe(lines(iframeDoc)[99].querySelector("[aria-expanded]"));
    expect(lines(iframeDoc)[99].dataset.tiddlyTitle).toBe("Note 101");
    expect(await click(0, "Snooze")).toBe(1);
    expect(await click(0, "Trash")).toBe(1);

    seen.redraws = 0;
    $tw.wiki.addTiddler({ title: "$:/state/tab", text: "1" });
    $tw.wiki.addTiddler({ title: "Filed", text: "b", tag: "archive" });
    $tw.wiki.addTiddler({ title: "Draft of 'Note 003'", "draft.of": "Note 003", text: "y" });
    const saveWithNewDate = (title: string) =>
      $tw.wiki.addTiddler({ ...$tw.wiki.getTiddler(title).fields, modified: new Date() });
    saveWithNewDate("Note 005");
    await settle();
    expect(seen.redraws).toBe(0);

    $tw.wiki.addTiddler({ ...$tw.wiki.getTiddler("Note 004").fields, text: "new words" });
    await iframeQueries.findByText("new words");
    expect(seen.redraws).toBe(1);
  });

  it("keeps the last line drawn when a capture arrives, and marks all notes done", async () => {
    const { iframeDoc, iframeQueries, user, $tw, show } = await openInbox();
    manyNotes($tw, 101);
    await show();
    await iframeQueries.findByText("101 items in inbox");
    $tw.wiki.addTiddler({ title: "Capture", tag: "inbox", created: $tw.utils.stringifyDate(new Date()) });
    await iframeQueries.findByText("Capture");
    expect(lines(iframeDoc)).toHaveLength(101);
    expect(lines(iframeDoc)[100].dataset.tiddlyTitle).toBe("Note 100");

    await user.click(iframeQueries.getByRole("button", { name: "Mark all 102 done" }));
    await iframeQueries.findByText(/^Inbox is empty/);
    expect($tw.wiki.getTiddler("Note 101").fields.tag).toBe("archive");
  });

  it("moves the focus on from the last line after a capture made the list longer", async () => {
    const { iframeDoc, iframeQueries, user, $tw, show } = await openInbox();
    manyNotes($tw, 120);
    await show();
    await iframeQueries.findByText("120 items in inbox");
    $tw.wiki.addTiddler({ title: "Capture", tag: "inbox", created: $tw.utils.stringifyDate(new Date()) });
    await iframeQueries.findByText("Capture");

    await user.click(within(lines(iframeDoc)[100]).getByRole("button", { name: "Done" }));
    expect(lines(iframeDoc)[100].dataset.tiddlyTitle).toBe("Note 101");
    expect(iframeDoc.activeElement).toBe(lines(iframeDoc)[100].querySelector("[aria-expanded]"));
  });

  it("lists a note when its snooze ends, with the page left open", async () => {
    const { iframeQueries, $tw, show } = await openInbox();
    const until = new Date(Date.now() + 2000).toISOString();
    $tw.wiki.addTiddler({ title: "Nap", tag: "inbox", "inbox-snooze-until": until });
    await show();
    await iframeQueries.findByText(/^Inbox is empty/);
    await iframeQueries.findByText("1 item in inbox", undefined, { timeout: 4000 });
  });
});
