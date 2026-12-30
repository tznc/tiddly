import { readFileSync } from "node:fs";
import { fireEvent, render, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import App from "../../src/App";
import { parseTid } from "../../src/build/first-party-packs";
import { twPutTiddler, twReloadWikiStore } from "../../src/lib/api";
import { ZETTELKASTEN_VIEW_TITLE } from "../../src/wiki/plugins/tiddly-zettelkasten/zettel-core";
import { INBOX_VIEW_TITLE, TRASH_STORE_TITLE } from "../../src/wiki/plugins/tiddly-trash/trash-core";
import { HOME_VIEW_TITLE } from "../../src/wiki/template-src/shell-home";
import { openTitles, TestWiki, waitForStartupSync, waitForTiddlerSynced } from "../test-utils";

describe("home integration", () => {
  let wiki: TestWiki | undefined;

  afterEach(() => {
    wiki?.disposeWikiShellIframe();
    wiki = undefined;
  });

  function notesWidget(iframeDoc: Document) {
    const el = iframeDoc.querySelector(".home-notes-widget");
    if (!el) throw new Error("Notes widget not found on Home");
    return within(el as HTMLElement);
  }

  it("navigates to Home and shows recent notes in the grid", async () => {
    render(<App />);
    wiki = new TestWiki();
    const { iframeDoc, iframeQueries, iframeWin, user } = await wiki.open();
    await twPutTiddler("Home Visible Note", { text: "home listing marker" });
    await twReloadWikiStore();
    await waitForTiddlerSynced(iframeWin, "Home Visible Note");

    await user.click(await iframeQueries.findByText("Home", { selector: "button *" }));

    const homeButton = (await iframeQueries.findByText("Home", { selector: "button *" })).closest("button");
    expect(homeButton?.className ?? "").toContain("active");
    await notesWidget(iframeDoc).findByText("Home Visible Note");
  });

  it("clicking a note card opens that note in place of Home", async () => {
    render(<App />);
    wiki = new TestWiki();
    const { iframeDoc, iframeQueries, iframeWin, user } = await wiki.open();
    await twPutTiddler("Home Card Note", { text: "home card body" });
    await twReloadWikiStore();
    await waitForTiddlerSynced(iframeWin, "Home Card Note");

    await user.click(await iframeQueries.findByText("Home", { selector: "button *" }));
    await user.click(await notesWidget(iframeDoc).findByRole("button", { name: "Home Card Note" }));

    await waitFor(() => expect(openTitles(iframeDoc)).toEqual(["Home Card Note"]));
  });

  it.each([
    ["Zettelkasten", ZETTELKASTEN_VIEW_TITLE],
    ["Inbox", INBOX_VIEW_TITLE],
  ])("the %s tile title on Home opens that page", async (label, viewTitle) => {
    render(<App />);
    wiki = new TestWiki();
    const { iframeDoc, iframeQueries, iframeWin, user } = await wiki.open();
    await waitForStartupSync(iframeWin);

    await user.click(await iframeQueries.findByText("Home", { selector: "button *" }));
    await user.click(await iframeQueries.findByRole("link", { name: label }));

    await waitFor(() => expect(openTitles(iframeDoc)).toEqual([viewTitle]));
  });

  it("finishes a click on a tile title although a note changes while the pointer is down", async () => {
    render(<App />);
    wiki = new TestWiki();
    const { iframeDoc, iframeQueries, iframeWin, user } = await wiki.open();
    await waitForStartupSync(iframeWin);
    await user.click(await iframeQueries.findByText("Home", { selector: "button *" }));
    const target = await iframeQueries.findByRole("link", { name: "Inbox" });
    const tiddlers = (iframeWin as unknown as { $tw: { wiki: { addTiddler(fields: Record<string, string>): void } } })
      .$tw.wiki;

    await user.pointer({ keys: "[MouseLeft>]", target });
    tiddlers.addTiddler({ title: "Arrives During Click" });
    await new Promise((resolve) => setTimeout(resolve, 50));
    await user.pointer({ keys: "[/MouseLeft]", target });

    await waitFor(() => expect(openTitles(iframeDoc)).toEqual([INBOX_VIEW_TITLE]));
  });

  it("shows a change that came while the pointer was down once it is released", async () => {
    render(<App />);
    wiki = new TestWiki();
    const { iframeDoc, iframeQueries, iframeWin, user } = await wiki.open();
    await waitForStartupSync(iframeWin);
    await user.click(await iframeQueries.findByText("Home", { selector: "button *" }));
    const target = await iframeQueries.findByRole("heading", { name: "Inbox" });
    const tiddlers = (iframeWin as unknown as { $tw: { wiki: { addTiddler(fields: Record<string, string>): void } } })
      .$tw.wiki;

    await user.pointer({ keys: "[MouseLeft>]", target });
    tiddlers.addTiddler({ title: "Arrives During Press" });
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(notesWidget(iframeDoc).queryByRole("button", { name: "Arrives During Press" })).toBeNull();
    await user.pointer({ keys: "[/MouseLeft]", target });

    await notesWidget(iframeDoc).findByRole("button", { name: "Arrives During Press" });
  });

  it("pinning a note moves it into the Pinned section, out of Recent", async () => {
    render(<App />);
    wiki = new TestWiki();
    const { iframeDoc, iframeQueries, iframeWin, user } = await wiki.open();
    await twPutTiddler("Older Note", { text: "older note body" });
    await twPutTiddler("Newest Note", { text: "newest note body" });
    await twReloadWikiStore();
    await waitForTiddlerSynced(iframeWin, "Older Note");
    await waitForTiddlerSynced(iframeWin, "Newest Note");

    await user.click(await iframeQueries.findByText("Home", { selector: "button *" }));
    await notesWidget(iframeDoc).findByText("Older Note");
    await notesWidget(iframeDoc).findByText("Newest Note");
    expect(notesWidget(iframeDoc).queryByText("Pinned")).toBeNull();

    const olderCard = Array.from(iframeDoc.querySelectorAll(".home-note-card")).find((el) =>
      el.textContent?.includes("Older Note"),
    ) as HTMLElement | undefined;
    expect(olderCard).toBeTruthy();
    const pinBtn = olderCard!.querySelector(".home-note-pin-btn") as HTMLElement;
    await user.click(pinBtn);

    await notesWidget(iframeDoc).findByText("Pinned");
    const pinnedGrid = iframeDoc.querySelector(".home-note-grid-pinned");
    expect(pinnedGrid?.textContent).toContain("Older Note");
    const recentGrid = iframeDoc.querySelector(".home-note-grid-recent");
    expect(recentGrid?.textContent ?? "").not.toContain("Older Note");
    expect(recentGrid?.textContent).toContain("Newest Note");
    const { $tw } = iframeWin as unknown as { $tw: { wiki: { getTiddlerList(title: string): string[] } } };
    expect($tw.wiki.getTiddlerList("$:/StoryList")).toEqual([HOME_VIEW_TITLE]);
  });

  it("can remove the Notes tile from Home and add it again", async () => {
    render(<App />);
    wiki = new TestWiki();
    const { iframeDoc, iframeQueries, user } = await wiki.open();
    await user.click(await iframeQueries.findByText("Home", { selector: "button *" }));
    await user.click(await iframeQueries.findByRole("button", { name: "Edit tiles" }));
    await user.click(await iframeQueries.findByRole("button", { name: "Remove Notes" }));
    await waitFor(() => expect(iframeDoc.querySelector(".home-notes-widget")).toBeNull());

    await user.click(await iframeQueries.findByRole("button", { name: "Add tile" }));
    await user.click(await iframeQueries.findByRole("button", { name: "Notes" }));
    await waitFor(() => expect(iframeDoc.querySelector(".home-notes-widget")).toBeTruthy());
    expect(iframeQueries.queryByRole("button", { name: /^Undo/ })).toBeNull();
  });

  it("drops the Undo when Reset Home brings every card back", async () => {
    render(<App />);
    wiki = new TestWiki();
    const { iframeQueries, user } = await wiki.open();
    const button = (name: string | RegExp) => iframeQueries.findByRole("button", { name });
    await user.click(await iframeQueries.findByText("Home", { selector: "button *" }));
    await user.click(await button("Edit tiles"));
    await user.click(await button("Remove Notes"));
    await button("Undo: put back Notes");
    await user.click(await button("Dashboard menu"));
    await user.click(await iframeQueries.findByRole("menuitem", { name: "Reset Home…" }));
    await user.click(await button("Reset Home"));
    await button("Remove Notes");
    expect(iframeQueries.queryByRole("button", { name: /^Undo/ })).toBeNull();
  });

  const storyList = (iframeWin: Window): string[] =>
    (iframeWin as unknown as { $tw: { wiki: { getTiddlerList(title: string): string[] } } }).$tw.wiki.getTiddlerList(
      "$:/StoryList",
    );

  const openHome = async (tiddlers: Record<string, Record<string, string>> = {}) => {
    render(<App />);
    wiki = new TestWiki();
    const session = await wiki.open();
    for (const [title, fields] of Object.entries(tiddlers)) await twPutTiddler(title, fields);
    await twReloadWikiStore();
    for (const title of Object.keys(tiddlers)) await waitForTiddlerSynced(session.iframeWin, title);
    await session.user.click(await session.iframeQueries.findByText("Home", { selector: "button *" }));
    await waitFor(() => expect(session.iframeDoc.querySelector(".home-notes-widget")).toBeTruthy());
    return session;
  };

  it("links every built-in tile title to its page", async () => {
    const { iframeQueries, iframeWin, user } = await openHome();
    for (const name of ["Today", "Notes", "Flashcards", "Zettelkasten", "Inbox"]) {
      await iframeQueries.findByRole("link", { name });
    }
    await user.click(await iframeQueries.findByRole("link", { name: "Zettelkasten" }));
    await waitFor(() => expect(storyList(iframeWin)).toEqual(["$:/plugins/tiddly-zettelkasten/ui/ZettelkastenView"]));
  });

  it("opens a tile page with Enter, also from a tile copy saved before tile-page existed", async () => {
    const { iframeQueries, iframeWin, user } = await openHome({
      "$:/plugins/tiddly-inbox/ui/HomeWidget": {
        tags: "$:/tags/HomeWidget",
        caption: "Inbox",
        "home-widget-priority": "1",
        text: "<$tiddly-inbox-home-widget/>",
      },
    });
    (await iframeQueries.findByRole("link", { name: "Inbox" })).focus();
    await user.keyboard("{Enter}");
    await waitFor(() => expect(storyList(iframeWin)).toEqual(["$:/plugins/tiddly-inbox/ui/InboxView"]));
  });

  it("gives a third-party tile a linked title from tile-page and a plain one without it", async () => {
    const tile = { tags: "$:/tags/HomeWidget", text: "Body" };
    const { iframeQueries, iframeWin, user } = await openHome({
      "Reading page": { text: "All my books" },
      "Linked tile": { ...tile, caption: "Reading queue", "tile-page": "Reading page" },
      "Plain tile": { ...tile, caption: "Quote" },
      "Dead tile": { ...tile, caption: "Gone", "tile-page": "No such page" },
    });
    await iframeQueries.findByRole("heading", { name: "Quote" });
    await iframeQueries.findByRole("heading", { name: "Gone" });
    expect(iframeQueries.queryByRole("link", { name: "Quote" })).toBeNull();
    expect(iframeQueries.queryByRole("link", { name: "Gone" })).toBeNull();
    await user.click(await iframeQueries.findByRole("link", { name: "Reading queue" }));
    await waitFor(() => expect(storyList(iframeWin)[0]).toBe("Reading page"));
  });

  it("keeps a Home that was customised before the plugin was renamed", async () => {
    const { iframeDoc, iframeQueries, iframeWin, user } = await openHome({
      "$:/plugins/tiddly-home/widgets/notes": {
        tags: "$:/tags/HomeWidget",
        caption: "My notes",
        "home-widget-priority": "10",
        text: "<$tiddly-notes-home-widget/>",
      },
      "$:/plugins/tiddly-inbox/ui/HomeWidget": {
        tags: "$:/tags/HomeWidget $:/tags/HomeWidgetHidden",
        caption: "Inbox",
        "home-widget-priority": "20",
        text: "<$tiddly-inbox-home-widget/>",
      },
      "My page": { text: "<$tiddly-home-grid/>" },
    });
    await iframeQueries.findByRole("link", { name: "My notes" });
    expect(iframeDoc.querySelectorAll(".home-notes-widget")).toHaveLength(1);
    expect(iframeQueries.queryByRole("link", { name: "Inbox" })).toBeNull();

    await user.click(notesWidget(iframeDoc).getByRole("button", { name: "My page" }));
    await waitFor(() => expect(storyList(iframeWin)[0]).toBe("My page"));
    await waitFor(() =>
      expect(iframeDoc.querySelector('[data-tiddler-title="My page"] .home-notes-widget')).toBeTruthy(),
    );
  });

  const DASHBOARD_FIELDS = { tags: "$:/tags/Dashboard", type: "text/vnd.tiddlywiki" };
  const dashboardText = (...tiles: string[]) => ["<$tiddly-dashboard>", ...tiles, "</$tiddly-dashboard>"].join("\n");
  const frame = (iframeDoc: Document, title: string) => {
    const element = iframeDoc.querySelector<HTMLElement>(`[data-tiddler-title="${title}"]`);
    if (!element) throw new Error(`${title} is not open`);
    return within(element);
  };

  it("lists a tagged tiddler in the sidebar and shows only its own tiles", async () => {
    const { iframeDoc, iframeQueries, iframeWin, user } = await openHome({
      Reading: {
        ...DASHBOARD_FIELDS,
        text: dashboardText(
          '<$tile show="$:/plugins/tiddly-inbox/ui/HomeWidget"/>',
          '<$tile list="[tag[Book]] Gone" title="To read" size="wide"/>',
          '<$tile note="Weekly plan"/>',
          '<$tile links="[[Weekly plan]] https://example.com" title="Links"/>',
          '<$tile show="$:/plugins/gone/tile"/>',
        ),
      },
      Dune: { tags: "Book", text: "Sand" },
      "$:/TiddlyTrash": { text: '{"version":1,"items":{"Dune":{},"Gone":{}}}' },
      "Weekly plan": { text: "Call the printers" },
    });
    expect(notesWidget(iframeDoc).queryByText("Reading")).toBeNull();
    expect(within(iframeDoc.querySelector(".home-inbox-widget") as HTMLElement).queryByText("Reading")).toBeNull();

    await user.click(await iframeQueries.findByRole("button", { name: "Reading" }));
    await waitFor(() => expect(storyList(iframeWin)).toEqual(["Reading"]));
    const page = frame(iframeDoc, "Reading");
    const headings = iframeDoc.querySelectorAll('[data-tiddler-title="Reading"] .home-grid-page :is(h1, h2)');
    expect([...headings].map((heading) => heading.textContent)).toEqual([
      "Reading",
      "Inbox",
      "To read",
      "Weekly plan",
      "Links",
    ]);
    page.getByText("Call the printers");
    page.getByText(/plugin may be turned off/);
    expect(page.getByRole("link", { name: "example.com" }).getAttribute("href")).toBe("https://example.com");

    const list = page.getByRole("heading", { name: "To read" }).parentElement as HTMLElement;
    expect(within(list).queryByText("Gone")).toBeNull();
    await user.click(within(list).getByRole("button", { name: "Dune" }));
    await waitFor(() => expect(storyList(iframeWin)).toEqual(["Dune"]));
  });

  it("names a web link's whole address and marks a link to a note that does not exist", async () => {
    const links = "[[Weekly plan]] $:/core/ui/ViewTemplate/body [[Not yet]] https://example.com/minutes";
    const { iframeDoc, iframeQueries, user } = await openHome({
      Reading: { ...DASHBOARD_FIELDS, text: dashboardText(`<$tile links="${links}"/>`) },
      "Weekly plan": { text: "Call the printers" },
    });
    await user.click(await iframeQueries.findByRole("button", { name: "Reading" }));
    const page = await waitFor(() => frame(iframeDoc, "Reading"));
    expect(page.getByRole("link", { name: "example.com/minutes" }).title).toBe("example.com/minutes");
    const missing = page.getByRole("button", { name: "Not yet" });
    expect(missing.title).toBe("No note with this name yet");
    expect(missing.classList).toContain("tiddly-tile-missing");
    for (const name of ["Weekly plan", "$:/core/ui/ViewTemplate/body"]) {
      const row = page.getByRole("button", { name });
      expect(row.title).toBe(name);
      expect(row.classList).not.toContain("tiddly-tile-missing");
    }
  });

  const addTiddler = (iframeWin: Window, fields: Record<string, string>) =>
    (
      iframeWin as unknown as { $tw: { wiki: { addTiddler(fields: Record<string, string>): void } } }
    ).$tw.wiki.addTiddler(fields);

  it("shows a note tile's own outline and keeps the focus while its bullets are typed", async () => {
    const outline = { text: "<$tiddly-bullets-outline/>" };
    const { iframeDoc, iframeQueries, iframeWin, user } = await openHome({
      Reading: {
        ...DASHBOARD_FIELDS,
        text: dashboardText(
          '<$tile note="Packing"/>',
          '<$tile note="Empty plan"/>',
          '<$tile list="[list[Empty plan]]" title="Planned"/>',
        ),
      },
      Packing: { ...outline, list: "Passport" },
      Passport: {},
      "Empty plan": outline,
    });
    const list = (title: string) =>
      (
        iframeWin as unknown as { $tw: { wiki: { getTiddlerList(title: string, field: string): string[] } } }
      ).$tw.wiki.getTiddlerList(title, "list");
    await user.click(await iframeQueries.findByRole("button", { name: "Reading" }));
    await waitFor(() => frame(iframeDoc, "Reading").getByDisplayValue("Passport"));

    await user.click(frame(iframeDoc, "Reading").getByRole("button", { name: "+ Add your first bullet" }));
    await waitFor(() => expect(list("Empty plan")).toHaveLength(1));
    expect(list("Reading")).toEqual([]);
    expect(list("Packing")).toEqual(["Passport"]);

    const typed = () => (iframeDoc.activeElement as HTMLInputElement).value;
    await user.keyboard("milk{Enter}");
    await waitFor(() => expect(list("Empty plan")).toHaveLength(2));
    await frame(iframeDoc, "Reading").findByRole("button", { name: "milk" });
    await user.keyboard("eggs{Enter}");
    await waitFor(() => expect(list("Empty plan")).toHaveLength(3));
    await frame(iframeDoc, "Reading").findByRole("button", { name: "eggs" });
    await user.keyboard("jam");
    expect(typed()).toBe("jam");
  });

  it("shows the rest of a long list and keeps it open when a note changes", async () => {
    const books = Object.fromEntries([...Array(12)].map((_, index) => [`Book ${index + 10}`, { tags: "Book" }]));
    const { iframeDoc, iframeQueries, iframeWin, user } = await openHome({
      Reading: { ...DASHBOARD_FIELDS, text: dashboardText('<$tile list="[tag[Book]sort[]]" title="To read"/>') },
      ...books,
    });
    await user.click(await iframeQueries.findByRole("button", { name: "Reading" }));
    await waitFor(() => frame(iframeDoc, "Reading").getByRole("button", { name: "Show 2 more" }));
    expect(frame(iframeDoc, "Reading").queryByRole("button", { name: "Book 21" })).toBeNull();
    await user.click(frame(iframeDoc, "Reading").getByRole("button", { name: "Show 2 more" }));
    expect(iframeDoc.activeElement?.textContent).toBe("Book 20");

    addTiddler(iframeWin, { title: "Book 22", tags: "Book" });
    await waitFor(() => frame(iframeDoc, "Reading").getByRole("button", { name: "Book 22" }));
  });

  it("does not draw a dashboard inside a dashboard", async () => {
    const { iframeDoc, iframeQueries, user } = await openHome({
      Loop: { ...DASHBOARD_FIELDS, text: dashboardText('<$tile note="Loop"/>') },
    });
    await user.click(await iframeQueries.findByRole("button", { name: "Loop" }));
    await waitFor(() => frame(iframeDoc, "Loop").getByText("A dashboard cannot show another dashboard."));
  });

  it("draws a board in a note tile with the board's own template, and as a list with Boards off", async () => {
    const tiles = dashboardText('<$tile note="Kitchen"/>', '<$tile note="Draft plan"/>');
    const board = { tags: "$:/tags/Board", text: "! To do\n* [[Paint]]" };
    const { iframeDoc, iframeQueries, iframeWin, user } = await openHome({
      Reading: { ...DASHBOARD_FIELDS, text: tiles },
      Kitchen: board,
      "Draft plan": { text: "Not a board" },
    });
    await user.click(await iframeQueries.findByRole("button", { name: "Reading" }));
    await waitFor(() => frame(iframeDoc, "Reading").getByRole("heading", { name: "To do" }));

    const filter = parseTid(
      readFileSync("src/wiki/plugins/tiddly-board/tiddlers/ViewTemplateBodyFilter.tid", "utf8"),
    ) as Record<string, string>;
    addTiddler(iframeWin, filter);
    addTiddler(iframeWin, {
      title: "$:/plugins/tiddly-board/ViewTemplateBody",
      text: "Columns of <<currentTiddler>>",
    });
    await waitFor(() => frame(iframeDoc, "Reading").getByText("Columns of Kitchen"));
    expect(frame(iframeDoc, "Reading").queryByRole("heading", { name: "To do" })).toBeNull();
    frame(iframeDoc, "Reading").getByText("Not a board");
  });

  it("keeps a board tile mounted through changes that leave the tiles as they are", async () => {
    const { iframeDoc, iframeQueries, iframeWin, user } = await openHome({
      Reading: { ...DASHBOARD_FIELDS, text: dashboardText('<$tile note="Kitchen"/>', '<$tile list="[tag[Book]]"/>') },
      Kitchen: { tags: "$:/tags/Board", text: "! To do" },
    });
    addTiddler(iframeWin, {
      title: "$:/plugins/tiddly-board/ViewTemplateBodyFilter",
      tags: "$:/tags/ViewTemplateBodyFilter",
      text: "[all[current]tag[$:/tags/Board]then[$:/plugins/tiddly-board/ViewTemplateBody]]",
    });
    addTiddler(iframeWin, {
      title: "$:/plugins/tiddly-board/ViewTemplateBody",
      text: "<div data-testid='board'>{{!!text}}</div>",
    });
    await user.click(await iframeQueries.findByRole("button", { name: "Reading" }));
    const reading = () => frame(iframeDoc, "Reading");
    const board = await waitFor(() => reading().getByTestId("board"));

    addTiddler(iframeWin, { title: "Kitchen", tags: "$:/tags/Board", text: "! Done" });
    await waitFor(() => expect(board.textContent).toContain("Done"));
    addTiddler(iframeWin, { title: "From another device", tags: "Book" });
    await waitFor(() => reading().getByRole("button", { name: "From another device" }));
    expect(reading().getByTestId("board")).toBe(board);

    addTiddler(iframeWin, { title: "Kitchen", text: "No longer a board" });
    await waitFor(() => expect(reading().queryByTestId("board")).toBeNull());
    reading().getByText("No longer a board");
  });

  it("redraws only the tiles that a change alters", async () => {
    const tiles = dashboardText(
      '<$tile list="[tag[Book]sort[]]"/>',
      '<$tile links="Dune [[Not yet]]"/>',
      '<$tile show="$:/plugins/tiddly-home/widgets/notes"/>',
    );
    const { iframeDoc, iframeQueries, iframeWin, user } = await openHome({
      Reading: { ...DASHBOARD_FIELDS, text: tiles },
      Dune: { tags: "Book", text: "sand" },
    });
    await user.click(await iframeQueries.findByRole("button", { name: "Reading" }));
    const reading = () => frame(iframeDoc, "Reading");
    const rows = () => [...reading().getAllByRole("button", { name: "Dune" })];
    await waitFor(() => expect(rows()).toHaveLength(3));
    const drawn = rows();
    // Whether each of the first `count` rows is still the same element, not one that looks like it.
    const kept = (count: number) =>
      rows()
        .slice(0, count)
        .map((row, index) => row === drawn[index]);
    const { wiki: tw } = (
      iframeWin as unknown as { $tw: { wiki: { filterTiddlers: (...args: unknown[]) => unknown } } }
    ).$tw;
    const filterTiddlers = tw.filterTiddlers;
    let noteScans = 0;
    tw.filterTiddlers = (...args) => {
      if (new Error().stack?.includes("listNoteCandidates")) noteScans++;
      return filterTiddlers.apply(tw, args);
    };
    const settle = () => new Promise((resolve) => setTimeout(resolve, 100));

    // No note tile reads a system tiddler, so the notes are not even listed again.
    addTiddler(iframeWin, { title: "$:/state/sidebar/anything", text: "open" });
    await settle();
    expect([noteScans, kept(3)]).toEqual([0, [true, true, true]]);

    // A change to a note's text reaches its card and leaves the other tiles alone.
    addTiddler(iframeWin, { title: "Dune", tags: "Book", text: "more sand" });
    await waitFor(() => reading().getByText("more sand"));
    expect(noteScans).toBeGreaterThan(0);
    expect(kept(3)).toEqual([true, true, false]);

    addTiddler(iframeWin, { title: "Not yet", tags: "Book" });
    await waitFor(() => expect(reading().getAllByRole("button", { name: "Not yet" })).toHaveLength(3));
    expect(reading().getAllByRole("button", { name: "Not yet" })[1]?.classList).not.toContain("tiddly-tile-missing");
    tw.filterTiddlers = filterTiddlers;
  });

  it("updates the content of a note tile and keeps the other tiles", async () => {
    const tiles = dashboardText('<$tile note="Plan"/>', '<$tile list="[tag[Book]]"/>');
    const { iframeDoc, iframeQueries, iframeWin, user } = await openHome({
      Reading: { ...DASHBOARD_FIELDS, text: tiles },
      Plan: { text: "{{Source}}" },
      Source: { text: "first words" },
      Dune: { tags: "Book" },
    });
    await user.click(await iframeQueries.findByRole("button", { name: "Reading" }));
    const reading = () => frame(iframeDoc, "Reading");
    await waitFor(() => reading().getByText("first words"));
    const row = reading().getByRole("button", { name: "Dune" });

    addTiddler(iframeWin, { title: "Source", text: "second words" });
    await waitFor(() => reading().getByText("second words"));
    expect(reading().getByRole("button", { name: "Dune" })).toBe(row);
  });

  it("orders Home by its saved list and still shows a tile it does not list", async () => {
    const { iframeDoc } = await openHome({
      "$:/plugins/tiddly-home/ui/HomeView": {
        "editor.readonly": "yes",
        type: "text/vnd.tiddlywiki",
        text: '<$tiddly-home-grid>\n<$tile show="$:/plugins/tiddly-inbox/ui/HomeWidget"/>\n</$tiddly-home-grid>',
      },
    });
    await waitFor(() => {
      const names = [...iframeDoc.querySelectorAll(".home-widget-card > h2")].map((heading) => heading.textContent);
      expect(names).toEqual(["Inbox", "Today", "Notes", "Flashcards", "Zettelkasten"]);
    });
  });

  it("writes nothing to the wiki when Home and a dashboard open", async () => {
    const { iframeQueries, iframeWin, user } = await openHome({
      Empty: { ...DASHBOARD_FIELDS, text: dashboardText() },
    });
    await user.click(await iframeQueries.findByRole("button", { name: "Empty" }));
    await iframeQueries.findByText(/^Nothing here yet/);
    const { wiki: tw } = (iframeWin as unknown as { $tw: { wiki: { tiddlerExists(title: string): boolean } } }).$tw;
    expect(tw.tiddlerExists("$:/plugins/tiddly-home/ui/HomeView")).toBe(false);
  });

  const titleExists = (iframeWin: Window, title: string) =>
    (iframeWin as unknown as { $tw: { wiki: { tiddlerExists(title: string): boolean } } }).$tw.wiki.tiddlerExists(
      title,
    );

  const focusedText = (iframeWin: Window) => iframeWin.document.activeElement?.textContent;

  const newDashboardFromMenu = async ({ iframeQueries, user }: Awaited<ReturnType<typeof openHome>>) => {
    await user.click(await iframeQueries.findByRole("button", { name: "New…" }));
    await user.click(await iframeQueries.findByRole("menuitem", { name: "Dashboard" }));
  };

  it("creates a dashboard from the New… menu with its name ready to edit, then moves it to the Trash", async () => {
    const session = await openHome();
    const { iframeQueries, iframeWin, user } = session;
    await user.click(await iframeQueries.findByRole("button", { name: "New…" }));
    await iframeQueries.findByRole("menuitem", { name: "Dashboard" });
    const drawing = (name: string) => iframeQueries.getByRole("menuitem", { name }).querySelector("svg")?.innerHTML;
    expect(drawing("Dashboard")).not.toBe(drawing("Canvas"));
    expect(drawing("Dashboard")).not.toBe(drawing("Note"));
    await user.click(iframeQueries.getByRole("menuitem", { name: "Dashboard" }));
    const name = await iframeQueries.findByRole("textbox", { name: "Dashboard name" });
    await waitFor(() => expect(name.ownerDocument.activeElement).toBe(name));
    expect([name.textContent, name.getAttribute("aria-placeholder")]).toEqual(["", "New dashboard"]);
    await user.keyboard("GettingStarted{Enter}");
    expect((await iframeQueries.findByRole("alert")).textContent).toMatch(/already exists/);
    await user.keyboard("Reading{Enter}");
    await waitFor(() => expect(storyList(iframeWin)).toEqual(["Reading"]));
    expect(titleExists(iframeWin, "New dashboard")).toBe(false);
    await waitFor(() => expect(focusedText(iframeWin)).toBe("Reading"));
    await iframeQueries.findByRole("button", { name: "Reading" });
    expect(iframeQueries.queryByRole("button", { name: "New dashboard" })?.textContent).toBeUndefined();

    await user.click(await iframeQueries.findByRole("button", { name: "Dashboard menu" }));
    await user.click(await iframeQueries.findByRole("menuitem", { name: "Rename" }));
    await waitFor(() => expect(focusedText(iframeWin)).toBe("Reading"));
    expect(iframeWin.getSelection()?.toString()).toBe("Reading");
    await user.keyboard("Other{Escape}");
    expect((await iframeQueries.findByRole("textbox", { name: "Dashboard name" })).textContent).toBe("Reading");

    await user.click(await iframeQueries.findByRole("button", { name: "Dashboard menu" }));
    await user.click(await iframeQueries.findByRole("menuitem", { name: "Move to Trash" }));
    await waitFor(() => expect(storyList(iframeWin)).toEqual(["$:/plugins/tiddly-home/ui/HomeView"]));
    expect(titleExists(iframeWin, "Reading")).toBe(false);
  });

  it("creates a dashboard from the command palette", async () => {
    const { iframeQueries, iframeWin, user } = await openHome();
    iframeWin.dispatchEvent(new CustomEvent("tiddly-ui-cmdk-open"));
    await user.click(await iframeQueries.findByRole("option", { name: "New dashboard" }));
    await waitFor(() => expect(storyList(iframeWin)).toEqual(["New dashboard"]));
  });

  it("keeps the name of a new dashboard that is left blank", async () => {
    const session = await openHome();
    const { iframeQueries, iframeWin, user } = session;
    await newDashboardFromMenu(session);
    const name = await iframeQueries.findByRole("textbox", { name: "Dashboard name" });
    await waitFor(() => expect(name.ownerDocument.activeElement).toBe(name));
    await user.keyboard("{Enter}");
    expect([name.ownerDocument.activeElement, name.textContent]).toEqual([name, ""]);
    expect(storyList(iframeWin)).toEqual(["New dashboard"]);
    expect(iframeQueries.queryByRole("alert")).toBeNull();
  });

  it("moves, resizes and removes tiles on Home with the keyboard, and puts a removed tile back", async () => {
    const { iframeDoc, iframeQueries, iframeWin, user } = await openHome();
    const threeColumns = { display: "grid", gridTemplateColumns: "300px 300px 300px" } as CSSStyleDeclaration;
    const computed = iframeWin.getComputedStyle.bind(iframeWin);
    iframeWin.getComputedStyle = (element, pseudo) =>
      element.matches(".home-grid-body") ? threeColumns : computed(element, pseudo);
    const names = () => [...iframeDoc.querySelectorAll(".home-widget-card > h2")].map((heading) => heading.textContent);
    const control = (role: string, name: RegExp) => iframeQueries.findByRole(role, { name });
    await user.click(await control("button", /^Edit tiles$/));
    (await control("button", /^Move Notes/)).focus();
    await user.keyboard("{ArrowLeft}");
    await waitFor(() => expect(names().slice(0, 2)).toEqual(["Notes", "Today"]));
    expect(iframeDoc.activeElement).toBe(await control("button", /^Move Notes/));

    await user.selectOptions(await control("combobox", /^Size of Notes$/), "Full width");
    await waitFor(() => expect(iframeDoc.querySelector('[data-size="full"] .home-notes-widget')).toBeTruthy());

    await user.click(await control("button", /^Remove Today$/));
    await waitFor(() => expect(names()).not.toContain("Today"));
    await user.click(await control("button", /^Undo/));
    await waitFor(() => expect(names().slice(0, 2)).toEqual(["Notes", "Today"]));
    expect(iframeDoc.activeElement).toBe(await control("button", /^Move Today/));
    await user.click(await control("button", /^Done$/));
    await waitFor(() => expect(iframeQueries.queryByRole("button", { name: /^Move/ })).toBeNull());
  });

  const changeAnotherNote = async (iframeWin: Parameters<typeof addTiddler>[0]) => {
    addTiddler(iframeWin, { title: "From another device", text: "" });
    await new Promise((resolve) => setTimeout(resolve, 300));
  };

  const openTiles = async (...tiles: string[]) => {
    const session = await openHome({
      Reading: { ...DASHBOARD_FIELDS, text: dashboardText(...tiles) },
      Dune: { text: "Sand" },
    });
    const button = (name: string | RegExp) => session.iframeQueries.findByRole("button", { name });
    const headings = () =>
      [...session.iframeDoc.querySelectorAll(".home-widget-card > h2")].map((heading) => heading.textContent);
    await session.user.click(await button("Reading"));
    await session.user.click(await button("Edit tiles"));
    return { ...session, button, headings };
  };

  it("removes a tile whose note is gone from the tile itself", async () => {
    const session = await openHome({
      Reading: { ...DASHBOARD_FIELDS, text: dashboardText('<$tile note="Never"/>', '<$tile note="Binned"/>') },
      [TRASH_STORE_TITLE]: {
        type: "application/json",
        text: JSON.stringify({
          version: 1,
          items: { Binned: { trashedAt: "20260101000000000", fields: { title: "Binned", text: "old" } } },
        }),
      },
    });
    const { iframeDoc, iframeQueries, user } = session;
    await user.click(await iframeQueries.findByRole("button", { name: "Reading" }));
    await iframeQueries.findByText("This note is in Trash.");
    await iframeQueries.findByText("This note does not exist.");

    await user.click((await iframeQueries.findAllByRole("button", { name: "Remove tile" }))[0]);
    await waitFor(() => expect(iframeQueries.queryByText("This note does not exist.")).toBeNull());
    await iframeQueries.findByRole("button", { name: "Done" });
    expect(iframeQueries.queryByRole("button", { name: "Remove tile" })).toBeNull();
    const next = await iframeQueries.findByRole("button", { name: "Remove Binned" });
    await waitFor(() => expect(iframeDoc.activeElement).toBe(next));
    await user.click(await iframeQueries.findByRole("button", { name: "Undo: put back Never" }));
    await iframeQueries.findByText("This note does not exist.");
  });

  it("keeps an Undo for each removed tile until Done, through other changes", async () => {
    const { iframeQueries, user, button, headings } = await openTiles(
      '<$tile note="Dune"/>',
      '<$tile note="One"/>',
      '<$tile note="Two"/>',
    );
    await user.click(await button("Remove One"));
    await user.click(await button("Remove Two"));
    await waitFor(() => expect(headings()).toEqual(["Dune"]));
    await user.click(await button("Rename Dune"));
    await user.keyboard("Sand{Enter}");
    await waitFor(() => expect(headings()).toEqual(["Sand"]));

    const undo = await button("Undo: put back Two");
    expect([undo.textContent, undo.title]).toEqual(["Undo", "Undo: put back Two"]);
    await user.click(undo);
    await waitFor(() => expect(headings()).toEqual(["Sand", "Two"]));
    await user.click(await button("Undo: put back One"));
    await waitFor(() => expect(headings()).toEqual(["Sand", "One", "Two"]));
    expect(iframeQueries.queryByRole("button", { name: /^Undo/ })).toBeNull();

    await user.click(await button("Remove One"));
    await user.click(await button("Done"));
    await user.click(await button("Edit tiles"));
    await button("Done");
    expect(iframeQueries.queryByRole("button", { name: /^Undo/ })).toBeNull();
  });

  it("renames a tile in place, and an empty name brings back its own", async () => {
    const { iframeDoc, iframeQueries, iframeWin, user, button, headings } = await openTiles('<$tile note="Dune"/>');
    const field = () => iframeQueries.findByRole("textbox", { name: "Tile name" });
    await user.click(await button("Rename Dune"));
    await user.clear(await field());
    await user.keyboard("To read");
    await changeAnotherNote(iframeWin);
    await user.keyboard(" next{Enter}");
    await waitFor(() => expect(headings()).toEqual(["To read next"]));
    const renamed = await button("Rename To read next");
    await waitFor(() => expect(iframeDoc.activeElement).toBe(renamed));

    await user.click(renamed);
    await user.keyboard("Other{Escape}");
    await waitFor(() => expect(iframeQueries.queryByRole("textbox", { name: "Tile name" })).toBeNull());
    expect(headings()).toEqual(["To read next"]);

    await user.click(await button("Rename To read next"));
    await user.clear(await field());
    await user.keyboard("{Enter}");
    await waitFor(() => expect(headings()).toEqual(["Dune"]));
  });

  it("saves a typed tile name when another control is pressed, and that control still works", async () => {
    const { iframeQueries, user, button, headings } = await openTiles('<$tile note="Dune"/>', '<$tile note="Gone"/>');
    await user.click(await button("Rename Dune"));
    await user.keyboard("Sand");
    await user.click(await button("Remove Gone"));
    await waitFor(() => expect(headings()).toEqual(["Sand"]));

    await user.click(await button("Rename Sand"));
    await user.keyboard("Spice");
    await user.click(await button("Done"));
    await waitFor(() => expect(iframeQueries.queryByRole("button", { name: "Done" })).toBeNull());
    await waitFor(() => expect(headings()).toEqual(["Spice"]));
  });

  const openWideGrid = async () => {
    const session = await openTiles('<$tile note="Dune"/>');
    const { iframeDoc, iframeWin, user, button } = session;
    const inFrame = iframeWin as unknown as {
      HTMLElement: typeof HTMLElement;
      MouseEvent: typeof MouseEvent;
      $tw: { wiki: { getTiddlerText(title: string): string } };
    };
    inFrame.HTMLElement.prototype.setPointerCapture = () => {};
    Object.defineProperty(inFrame.HTMLElement.prototype, "offsetHeight", {
      configurable: true,
      get(this: HTMLElement) {
        return parseFloat(this.style.height) || 200;
      },
    });
    const readStyle = iframeWin.getComputedStyle.bind(iframeWin);
    iframeWin.getComputedStyle = (element, pseudo) =>
      element.classList.contains("home-grid-body")
        ? ({ gridTemplateColumns: "300px 300px 300px", columnGap: "16px" } as CSSStyleDeclaration)
        : readStyle(element, pseudo);
    await user.click(await button("Done"));
    await user.click(await button("Edit tiles"));
    const card = () => iframeDoc.querySelector<HTMLElement>(".home-widget-card")!;
    const corner = () => session.iframeQueries.findByRole("button", { name: /^Resize Dune/ });
    const point = async (type: string, clientX: number, clientY: number) =>
      fireEvent(await corner(), new inFrame.MouseEvent(type, { bubbles: true, button: 0, clientX, clientY }));
    const savesTile = (tile: string) =>
      waitFor(() => expect(inFrame.$tw.wiki.getTiddlerText("Reading")).toContain(tile));
    const shape = () => [card().dataset.size ?? "", card().style.height];
    return { ...session, corner, point, savesTile, shape };
  };

  it("resizes a tile by its corner, and Escape or a change elsewhere does not spoil it", async () => {
    const { iframeDoc, iframeWin, point, savesTile, shape } = await openWideGrid();
    await point("pointerdown", 300, 200);
    await point("pointermove", 420, 205);
    expect(shape()).toEqual(["", ""]);
    await point("pointermove", 500, 331);
    expect(shape()).toEqual(["wide", "340px"]);
    fireEvent.keyDown(iframeDoc.body, { key: "Escape" });
    expect(shape()).toEqual(["", ""]);

    await point("pointerdown", 300, 200);
    await point("pointermove", 500, 200);
    await changeAnotherNote(iframeWin);
    await point("pointermove", 900, 260);
    await point("pointerup", 900, 260);
    await savesTile('<$tile height="260" size="full" note="Dune"/>');

    await point("pointerdown", 900, 260);
    await point("pointermove", 300, 0);
    await point("pointerup", 300, 0);
    await savesTile('<$tile height="100" note="Dune"/>');
    await waitFor(() => expect(shape()).toEqual(["", "100px"]));
  });

  it("resizes a tile with the arrow keys, and Enter or a double click fits it to its content again", async () => {
    const { iframeDoc, user, corner, savesTile, shape } = await openWideGrid();
    const focusCorner = async () => (await corner()).focus();
    await focusCorner();
    await user.keyboard("{ArrowDown}");
    await savesTile('<$tile height="220" note="Dune"/>');
    await waitFor(async () => expect(iframeDoc.activeElement).toBe(await corner()));
    await user.keyboard("{ArrowRight}");
    await savesTile('<$tile size="wide" height="220" note="Dune"/>');
    await waitFor(async () => expect(iframeDoc.activeElement).toBe(await corner()));
    await user.keyboard("{Enter}");
    await savesTile('<$tile size="wide" note="Dune"/>');

    await focusCorner();
    await user.keyboard("{ArrowUp}");
    await savesTile('<$tile height="180" size="wide" note="Dune"/>');
    await user.dblClick(await corner());
    await savesTile('<$tile size="wide" note="Dune"/>');
    await waitFor(() => expect(shape()).toEqual(["wide", ""]));
  });

  it("fills an empty dashboard without anyone writing a filter", async () => {
    const { iframeDoc, iframeQueries, user } = await openHome({
      Reading: { ...DASHBOARD_FIELDS, text: dashboardText() },
      Dune: { tags: "Book", text: "Sand" },
      "$:/TiddlyTrash": { text: '{"version":1,"items":{"Dune":{}}}' },
    });
    await user.click(await iframeQueries.findByRole("button", { name: "Reading" }));
    const add = async (kind: string, ...options: string[]) => {
      await user.click(await iframeQueries.findByRole("button", { name: "Add tile" }));
      await user.click(await iframeQueries.findByRole("button", { name: kind }));
      for (const name of options) await user.click(await iframeQueries.findByRole("option", { name }));
    };
    await add("Notes with a tag", "Book");
    await user.click(await iframeQueries.findByRole("button", { name: "Add tile" }));
    await waitFor(() => frame(iframeDoc, "Reading").getByRole("button", { name: "Dune" }));
    await add("One note", "Dune");
    await waitFor(() => frame(iframeDoc, "Reading").getByText("Sand"));
    await add("Links", "Dune", "GettingStarted");
    await user.click(await iframeQueries.findByRole("button", { name: "Add 2 links" }));
    await waitFor(() =>
      frame(iframeDoc, "Reading").getByRole("button", { name: "Move Links. Use the arrow keys or drag." }),
    );
  });

  it("finishes a drag although a note changes meanwhile", async () => {
    const { iframeDoc, iframeQueries, iframeWin } = await openHome();
    const names = () => [...iframeDoc.querySelectorAll(".home-widget-card > h2")].map((heading) => heading.textContent);
    const { HTMLElement } = iframeWin as unknown as { HTMLElement: { prototype: Element } };
    HTMLElement.prototype.setPointerCapture = () => {};
    fireEvent.click(await iframeQueries.findByRole("button", { name: "Edit tiles" }));
    const handle = await iframeQueries.findByRole("button", { name: /^Move Notes/ });
    const [today, notes] = iframeDoc.querySelectorAll(".home-widget-card");
    iframeDoc.elementsFromPoint = () => [today];
    const { MouseEvent } = iframeWin as unknown as { MouseEvent: typeof globalThis.MouseEvent };
    const point = { bubbles: true, button: 0, clientX: 300, clientY: 300 };
    fireEvent(handle, new MouseEvent("pointerdown", point));
    await waitFor(() => expect((notes as HTMLElement).style.order).toBe("0"));
    addTiddler(iframeWin, { title: "From another device", text: "" });
    await new Promise((resolve) => setTimeout(resolve, 300));
    fireEvent(handle, new MouseEvent("pointerup", point));
    await waitFor(() => expect(names().slice(0, 2)).toEqual(["Notes", "Today"]));
    await notesWidget(iframeDoc).findByText("From another device");
  });

  it("lists the notes that have all of the picked tags, or any of them", async () => {
    const { iframeDoc, iframeQueries, user } = await openHome({
      Reading: { ...DASHBOARD_FIELDS, text: dashboardText() },
      Dune: { tags: "Book [[To read]]" },
      Emma: { tags: "Book" },
      Essay: { tags: "[[To read]]" },
    });
    await user.click(await iframeQueries.findByRole("button", { name: "Reading" }));
    const tile = (name: string) =>
      [...iframeDoc.querySelectorAll<HTMLElement>(".home-widget-card")].find(
        (card) => card.querySelector("h2")?.textContent === name,
      );
    const notes = (name: string) =>
      [...(tile(name)?.querySelectorAll(".tiddly-tile-row") ?? [])].map((row) => row.textContent).sort();
    const pick = async (...tags: string[]) => {
      await user.click(await iframeQueries.findByRole("button", { name: "Add tile" }));
      await user.click(await iframeQueries.findByRole("button", { name: "Notes with a tag" }));
      expect(iframeQueries.queryByRole("combobox", { name: "Notes to list" })).toBeNull();
      for (const name of tags) await user.click(await iframeQueries.findByRole("option", { name }));
    };
    const add = async () => user.click(await iframeQueries.findByRole("button", { name: "Add tile" }));

    await pick("Book", "To read");
    await add();
    await waitFor(() => expect(notes("Book and To read")).toEqual(["Dune"]));

    await pick("Book", "To read");
    await user.selectOptions(await iframeQueries.findByRole("combobox", { name: "Notes to list" }), "any");
    await add();
    await waitFor(() => expect(notes("Book or To read")).toEqual(["Dune", "Emma", "Essay"]));
  });

  it("says that no tag matches, takes a web address as typed, and keeps the picked links after Back", async () => {
    const { iframeDoc, iframeQueries, user } = await openHome({
      Reading: { ...DASHBOARD_FIELDS, text: dashboardText() },
      Dune: { tags: "Book", text: "Sand" },
    });
    const press = async (name: string) => user.click(await iframeQueries.findByRole("button", { name }));
    await press("Reading");
    await press("Add tile");
    await press("Notes with a tag");
    await user.type(await iframeQueries.findByRole("combobox"), "zzz");
    await iframeQueries.findByText("No tag matches.");

    await press("Back");
    await press("Links");
    await user.type(await iframeQueries.findByRole("combobox"), "example.com");
    await user.click(await iframeQueries.findByRole("option", { name: "Add https://example.com" }));
    await press("Back");
    await press("Links");
    await user.type(await iframeQueries.findByRole("combobox"), "https://tiddly.app/docs");
    await press("Add 2 links");
    await waitFor(() => frame(iframeDoc, "Reading").getByText("example.com"));
    frame(iframeDoc, "Reading").getByText("tiddly.app/docs");
  });

  it("undoes only the removal when the dashboard changed since, and moves the focus along", async () => {
    const { iframeDoc, iframeQueries, iframeWin, user } = await openHome({
      Reading: { ...DASHBOARD_FIELDS, text: dashboardText('<$tile note="A"/>') },
    });
    const button = (name: RegExp) => iframeQueries.findByRole("button", { name });
    await user.click(await button(/^Reading$/));
    await user.click(await button(/^Edit tiles$/));
    await user.click(await button(/^Remove A$/));
    const addTile = await button(/^Add tile$/);
    await waitFor(() => expect(iframeDoc.activeElement).toBe(addTile));

    addTiddler(iframeWin, { ...DASHBOARD_FIELDS, title: "Reading", text: dashboardText('<$tile note="B"/>') });
    await button(/^Move B/);
    await user.click(await button(/^Undo/));
    const moveA = await button(/^Move A/);
    await button(/^Move B/);
    await waitFor(() => expect(iframeDoc.activeElement).toBe(moveA));
  });

  const scrolledRiver = (iframeDoc: Document): Element => {
    const river = iframeDoc.querySelector("main") as Element;
    river.scrollTop = 400;
    return river;
  };

  it("opens New Zettel and a rediscovered note from the tile, at the top", async () => {
    const { iframeDoc, iframeQueries, iframeWin, user } = await openHome({ "Old idea": { text: "x", tags: "Zettel" } });
    let river = scrolledRiver(iframeDoc);
    await user.click(await iframeQueries.findByRole("button", { name: "Rediscover a note" }));
    await waitFor(() => expect(storyList(iframeWin)[0]).toBe("Old idea"));
    await waitFor(() => expect(river.scrollTop).toBe(0));

    await user.click(await iframeQueries.findByText("Home", { selector: "button *" }));
    river = scrolledRiver(iframeDoc);
    await user.click(await iframeQueries.findByRole("button", { name: "New Zettel" }));
    await waitFor(() => expect(storyList(iframeWin)[0]).toBe("Untitled"));
    await waitFor(() => expect(river.scrollTop).toBe(0));
  });

  it("shows a note although Trash holds a deleted one with the same title", async () => {
    const { iframeDoc } = await openHome({
      Untitled: { text: "the live one" },
      "$:/TiddlyTrash": {
        type: "application/json",
        text: JSON.stringify({
          version: 1,
          items: { Untitled: { trashedAt: "20260101000000000", fields: { title: "Untitled", text: "old" } } },
        }),
      },
    });
    await notesWidget(iframeDoc).findByRole("button", { name: "Untitled" });
  });

  it("offers the whole Inbox when the tile shows only a part of it", async () => {
    const waiting = Object.fromEntries(
      ["A", "B", "C", "D"].map((name) => [`Item ${name}`, { text: "", tags: "Inbox" }]),
    );
    const { iframeQueries, iframeWin, user } = await openHome(waiting);
    await user.click(await iframeQueries.findByRole("button", { name: /^See all \d+$/ }));
    await waitFor(() => expect(storyList(iframeWin)).toEqual(["$:/plugins/tiddly-inbox/ui/InboxView"]));
  });

  it("opens the agenda from the Today title", async () => {
    const { iframeDoc, iframeQueries, iframeWin, user } = await openHome();
    await user.click(await iframeQueries.findByRole("link", { name: "Today" }));
    await waitFor(() => expect(storyList(iframeWin)).toEqual(["$:/plugins/tiddly-calendar/ui/CalendarView"]));
    await waitFor(() => expect(iframeDoc.querySelector('[data-tiddly-part="org-agenda"]')).toBeTruthy());
  });

  it("keeps the keyboard focus on a note after pinning it", async () => {
    const { iframeDoc, iframeQueries, user } = await openHome();
    (await iframeQueries.findAllByRole("button", { name: "Pin note to top of Home" }))[0].focus();
    await user.keyboard("{Enter}");
    const unpin = await iframeQueries.findByRole("button", { name: "Unpin note" });
    await waitFor(() => expect(iframeDoc.activeElement).toBe(unpin));
  });

  it("has a Close button on Add tile, and still starts on the first choice", async () => {
    const { iframeDoc, iframeQueries, user, button } = await openTiles();
    await user.click(await button("Add tile"));
    const first = await button("Notes with a tag");
    await waitFor(() => expect(iframeDoc.activeElement).toBe(first));
    await user.click(await button("Close"));
    await waitFor(() => expect(iframeQueries.queryByRole("dialog")).toBeNull());
  });

  it("keeps picked tags in Add tile while the search does not match them", async () => {
    const session = await openHome({
      Reading: { ...DASHBOARD_FIELDS, text: dashboardText() },
      Dune: { tags: "trip work Zettel", text: "Sand" },
    });
    const { iframeDoc, iframeQueries, user } = session;
    await user.click(await iframeQueries.findByRole("button", { name: "Reading" }));
    await user.click(await iframeQueries.findByRole("button", { name: "Add tile" }));
    await user.click(await iframeQueries.findByRole("button", { name: "Notes with a tag" }));
    for (const name of ["trip", "work"]) await user.click(await iframeQueries.findByRole("option", { name }));
    const search = await iframeQueries.findByPlaceholderText("Search tags");
    await user.type(search, "Zet");
    const shown = () => [...iframeDoc.querySelectorAll('[role="dialog"] [aria-pressed], [role="option"]')];
    await waitFor(() => expect(shown().map((row) => row.textContent)).toEqual(["trip", "work", "Zettel"]));

    await user.keyboard("{Enter}");
    await iframeQueries.findByRole("option", { name: "Notes with all 3 tags" });

    (await iframeQueries.findByRole("button", { name: "trip" })).focus();
    await user.keyboard("{Enter}");
    await iframeQueries.findByRole("option", { name: "Notes with all 2 tags" });
    expect(iframeQueries.queryByRole("button", { name: "trip" })).toBeNull();
    expect(iframeDoc.activeElement).toBe(search);
  });

  it.each(["Cancel", "Escape", "Reset Home"])("returns the focus to the dashboard menu after %s", async (way) => {
    const { iframeDoc, iframeQueries, user } = await openHome();
    const menu = () => iframeQueries.findByRole("button", { name: "Dashboard menu" });
    (await menu()).focus();
    await user.keyboard("{Enter}");
    (await iframeQueries.findByRole("menuitem", { name: "Reset Home…" })).focus();
    await user.keyboard("{Enter}");
    const dialog = await iframeQueries.findByRole("dialog", { name: "Reset Home?" });
    if (way === "Escape") await user.keyboard("{Escape}");
    else {
      within(dialog).getByRole("button", { name: way }).focus();
      await user.keyboard("{Enter}");
    }
    await waitFor(() => expect(iframeQueries.queryByRole("dialog", { name: "Reset Home?" })).toBeNull());
    await waitFor(() => expect(iframeDoc.activeElement?.getAttribute("aria-label")).toBe("Dashboard menu"));
  });
});
