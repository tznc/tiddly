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
  ])("closing the tag picker %s", async (_behaviour, before, clicks, after) => {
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
    for (const name of clicks) await user.click(await iframeQueries.findByRole("option", { name }));
    await user.keyboard("{Escape}{Escape}");

    await waitFor(() => {
      const fields = $tw.wiki.getTiddler("Seeds").getFieldStrings();
      expect({ tags: fields.tags, tag: fields.tag }).toEqual(after);
    });
    if (after.tag !== "archive") {
      for (const tag of $tw.utils.parseStringArray(after.tags).filter((t: string) => t !== "inbox")) {
        expect((await card()).getByText(tag)).toBeTruthy();
      }
    }
  });

  it("finds or creates tags, keeps two added at once, and returns to the card on Escape", async () => {
    render(<App />);
    wiki = new TestWiki();
    const { iframeDoc, iframeWin, iframeQueries, user } = await wiki.open();
    const { $tw } = iframeWin as Window & { $tw?: any };
    $tw.wiki.addTiddler({ title: "Seeds", text: "basil", tag: "inbox" });
    $tw.wiki.addTiddler({ title: "Beds", text: "other", tags: "garden $:/tags/Keep" });
    await user.click(await iframeQueries.findByText("Inbox", { selector: "button *" }));
    const card = async () =>
      within((await iframeQueries.findByText("Seeds")).closest("[data-tiddly-title]") as HTMLElement);
    await user.click((await card()).getByRole("button", { name: "Tags" }));
    await iframeQueries.findByRole("option", { name: "garden" });
    expect(iframeQueries.queryByRole("option", { name: /\$:/ })).toBeNull();

    await user.keyboard("$:/mine{Enter}gard{Enter}herbs{Enter}");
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
    const { iframeDoc, iframeWin, iframeQueries, user } = await wiki.open();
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
    const { iframeDoc, iframeWin, iframeQueries, user } = await wiki.open();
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
    const { iframeWin, iframeQueries, user } = await wiki.open();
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
    const { iframeDoc, iframeWin, iframeQueries, user } = await wiki.open();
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
});
