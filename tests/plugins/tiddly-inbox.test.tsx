import { render, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import App from "../../src/App";
import { twGetTiddler, twPutTiddler } from "../../src/lib/api";
import { openTitles, TestWiki } from "../test-utils";

const clickInboxItemAction = async (
  iframeBody: HTMLElement,
  title: string,
  actionLabel: "Done" | "Trash" | "Snooze",
) => {
  const cards = Array.from(iframeBody.querySelectorAll(".tiddly-inbox-manager div")) as HTMLElement[];
  const card = cards.find((el) => {
    const strong = el.querySelector("strong");
    return strong?.textContent?.trim() === title;
  });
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

  it.each([
    ["the title of a card in Inbox", "Inbox", "Inbox Open Target", ".tiddly-inbox-manager *"],
    ["the text of a card in Inbox", "Inbox", "open me", ".tiddly-inbox-manager *"],
    ["a row in the Inbox tile on Home", "Home", "Inbox Open Target", ".home-inbox-widget *"],
  ])("clicking %s opens the note", async (_control, page, text, selector) => {
    render(<App />);
    wiki = new TestWiki();

    const title = "Inbox Open Target";
    const { iframeDoc, iframeQueries, user } = await wiki.open();
    await twPutTiddler(title, { text: "open me", tag: "inbox" });

    await user.click(await iframeQueries.findByText(page, { selector: "button *" }));
    await user.click(await iframeQueries.findByText(text, { selector }));

    await waitFor(() => expect(openTitles(iframeDoc)).toEqual([title]));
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
    expect($tw.wiki.getTiddlerList("$:/StoryList")).toEqual(["$:/plugins/tiddly-inbox/ui/InboxView"]);
    expect($tw.wiki.getTiddler("Call the bank").fields.tag).toBe("inbox");
  });

  it("stays with the other open notes after Mark done", async () => {
    render(<App />);
    wiki = new TestWiki();
    const { iframeBody, iframeDoc, iframeWin, user } = await wiki.open();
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
    const { iframeBody, iframeDoc, iframeWin, iframeQueries, user } = await wiki.open();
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

    await waitFor(() => expect(openTitles(iframeDoc)).toEqual(["$:/plugins/tiddly-inbox/ui/InboxView"]));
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
      for (const tag of $tw.utils.parseStringArray(after.tags).filter((t: string) => t !== "inbox")) {
        expect((await card()).getByText(tag)).toBeTruthy();
      }
    }
  });
});
