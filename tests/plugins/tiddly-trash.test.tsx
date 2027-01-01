import path from "node:path";
import { render, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import App from "../../src/App";
import { openTitles, TestWiki, Verifier, waitForTiddlerSynced } from "../test-utils";
import { twPutTiddler } from "../../src/lib/api";
import { HOME_VIEW_TITLE } from "../../src/wiki/template-src/shell-home";

const HOME_START = `[[${HOME_VIEW_TITLE}]]`;
const confirmOnMacOs = () => false;

describe("trash integration", () => {
  let wiki: TestWiki | undefined;
  const trashTidPath = () => path.join(wiki!.tiddlersDir, "$__TiddlyTrash.tid");
  const toTrashTidPath = () => path.join(wiki!.tiddlersDir, "ToTrash.tid");
  const openWiki = async () => {
    for (let attempt = 0; attempt < 3; attempt += 1) {
      try {
        return await wiki!.open();
      } catch (error) {
        const message = String(error);
        if (!message.includes("Unable to find an element with the title: TiddlyWiki") || attempt === 2) {
          throw error;
        }
        await new Promise((resolve) => setTimeout(resolve, 100));
      }
    }
    throw new Error("unreachable");
  };

  afterEach(() => {
    wiki?.disposeWikiShellIframe();
    wiki = undefined;
  });

  it("moves to trash and restores from Trash view", async () => {
    render(<App />);
    wiki = new TestWiki();
    const body = `trash-target-body-${Date.now()}`;
    const { iframeBody, iframeQueries, user } = await openWiki();

    twPutTiddler("ToTrash", { text: body });
    await user.click(await iframeQueries.findByText("All", { selector: "button *" }));
    await user.click(await iframeQueries.findByText("ToTrash"));
    const note = await waitFor(() => within(iframeBody.querySelector<HTMLElement>('[data-tiddler-title="ToTrash"]')!));
    await user.click(await note.findByTitle("More actions"));
    await user.click(await note.findByTitle("Move to trash"));
    await user.click(await iframeQueries.findByText("Trash", { selector: "button *" }));
    const restoreButton = await iframeQueries.findByRole("button", { name: "Restore “ToTrash”" });
    expect(iframeQueries.getByRole("button", { name: "Delete “ToTrash” forever" }).dataset.variant).toBe("destructive");
    expect(restoreButton.dataset.variant).toBeUndefined();

    await waitFor(() => {
      expect(Verifier.tiddlerContains(trashTidPath(), body)).toBeTruthy();
    });

    await user.click(restoreButton);

    await waitFor(() => {
      expect(Verifier.tiddlerContains(toTrashTidPath(), body)).toBeTruthy();
      expect(Verifier.tiddlerContains(trashTidPath(), body)).toBeFalsy();
    });
  });

  it("says that it moved a note to Trash, and Undo puts it back where it was", async () => {
    render(<App />);
    wiki = new TestWiki();
    const { iframeBody, iframeDoc, iframeQueries, iframeWin, user } = await openWiki();
    const { $tw } = iframeWin as Window & { $tw?: any };
    $tw.wiki.addTiddler({ title: "ToTrash", text: "undo me" });
    $tw.wiki.addTiddler({ title: "Keep me", text: "still open" });
    $tw.wiki.addTiddler({ title: "$:/StoryList", list: ["Keep me", "ToTrash"] });
    const note = await waitFor(() => {
      const frame = iframeBody.querySelector<HTMLElement>('[data-tiddler-title="ToTrash"]');
      expect(frame).toBeTruthy();
      return within(frame!);
    });
    await user.click(await note.findByTitle("More actions"));
    await user.click(await note.findByTitle("Move to trash"));

    const notice = (await iframeQueries.findByText("Moved “ToTrash” to Trash")).closest("[role=status]");
    await user.click(within(notice as HTMLElement).getByRole("button", { name: "Undo" }));

    await waitFor(() => expect(openTitles(iframeDoc)).toEqual(["Keep me", "ToTrash"]));
    expect($tw.wiki.getTiddlerText("ToTrash")).toBe("undo me");
    expect(JSON.parse($tw.wiki.getTiddlerText("$:/TiddlyTrash")).items).toEqual({});
    await waitFor(() => expect(Verifier.tiddlerContains(toTrashTidPath(), "undo me")).toBeTruthy());
  });

  it.each([
    ["puts back the", "[[My dashboard]]", "[[My dashboard]]"],
    ["does not replace a newer", "[[Another page]]", "[[Another page]]"],
  ])("Undo of a trashed dashboard %s start page", async (_name, chosen, expected) => {
    render(<App />);
    wiki = new TestWiki();
    const { iframeQueries, iframeWin, user } = await openWiki();
    const { $tw } = iframeWin as Window & { $tw?: any };
    const start = () => $tw.wiki.getTiddlerText("$:/DefaultTiddlers");
    $tw.wiki.addTiddler({ title: "My dashboard", tags: "$:/tags/Dashboard", text: "<$tiddly-dashboard/>" });
    $tw.wiki.addTiddler({ title: "$:/DefaultTiddlers", text: "[[My dashboard]]" });
    $tw.rootWidget.invokeActionString('<$action-movetotrash $tiddler="My dashboard"/>');
    expect(start()).toBe(HOME_START);
    if (chosen !== "[[My dashboard]]") $tw.wiki.addTiddler({ title: "$:/DefaultTiddlers", text: chosen });

    const notice = (await iframeQueries.findByText("Moved “My dashboard” to Trash")).closest("[role=status]");
    await user.click(within(notice as HTMLElement).getByRole("button", { name: "Undo" }));
    expect($tw.wiki.tiddlerExists("My dashboard")).toBe(true);
    expect(start()).toBe(expected);
  });

  it("makes a dashboard the start page again when it is restored from the list", async () => {
    render(<App />);
    wiki = new TestWiki();
    const { iframeQueries, iframeWin, user } = await openWiki();
    const { $tw } = iframeWin as Window & { $tw?: any };
    const start = () => $tw.wiki.getTiddlerText("$:/DefaultTiddlers");
    $tw.wiki.addTiddler({ title: "My dashboard", tags: "$:/tags/Dashboard", text: "<$tiddly-dashboard/>" });
    $tw.wiki.addTiddler({ title: "$:/DefaultTiddlers", text: "[[My dashboard]]" });
    $tw.rootWidget.invokeActionString('<$action-movetotrash $tiddler="My dashboard"/>');
    expect(start()).toBe(HOME_START);
    await user.click(await iframeQueries.findByText("Trash", { selector: "button *" }));
    await user.click(await iframeQueries.findByRole("button", { name: "Restore “My dashboard”" }));
    expect(start()).toBe("[[My dashboard]]");
  });

  it.each([
    [[HOME_VIEW_TITLE], ["My dashboard"]],
    [["Another"], ["My dashboard", "Another"]],
  ])("Undo shows a dashboard as it was, with %j open since", async (now, expected) => {
    render(<App />);
    wiki = new TestWiki();
    const { iframeQueries, iframeWin, user } = await openWiki();
    const { $tw } = iframeWin as Window & { $tw?: any };
    $tw.wiki.addTiddler({ title: "My dashboard", tags: "$:/tags/Dashboard", text: "<$tiddly-dashboard/>" });
    $tw.wiki.addTiddler({ title: "Another", text: "note" });
    $tw.wiki.addTiddler({ title: "$:/StoryList", list: ["My dashboard"] });
    $tw.rootWidget.invokeActionString('<$action-movetotrash $tiddler="My dashboard"/>');
    $tw.wiki.addTiddler({ title: "$:/StoryList", list: now });
    const notice = (await iframeQueries.findByText("Moved “My dashboard” to Trash")).closest("[role=status]");
    await user.click(within(notice as HTMLElement).getByRole("button", { name: "Undo" }));
    expect($tw.wiki.getTiddlerList("$:/StoryList")).toEqual(expected);
  });

  it("moves a note to Trash from edit mode without a question, and Undo brings back the unsaved edit", async () => {
    render(<App />);
    wiki = new TestWiki();
    const { iframeBody, iframeQueries, iframeWin, user } = await openWiki();
    const { $tw } = iframeWin as Window & { $tw?: any };
    $tw.wiki.addTiddler({ title: "ToTrash", text: "saved body" });
    $tw.wiki.addTiddler({ title: "Keep me", text: "still open" });
    $tw.wiki.addTiddler({ title: "$:/StoryList", list: ["ToTrash", "Keep me"] });
    const frame = (title: string) =>
      waitFor(() => {
        const found = iframeBody.querySelector<HTMLElement>(`[data-tiddler-title="${title}"]`);
        expect(found).toBeTruthy();
        return within(found!);
      });
    const note = await frame("ToTrash");
    await user.click(await note.findByTitle("More actions"));
    await user.click(await note.findByTitle("Edit this tiddler"));
    const draft = await waitFor(() => {
      const found = $tw.wiki.findDraft("ToTrash");
      expect(found).toBeTruthy();
      return found as string;
    });
    const editor = await frame(draft);
    $tw.wiki.addTiddler(new $tw.Tiddler($tw.wiki.getTiddler(draft), { text: "unsaved edit" }));

    await user.click(await editor.findByRole("button", { name: "Move to trash" }));

    expect(iframeQueries.queryByRole("alertdialog")).toBeNull();
    const notice = (await iframeQueries.findByText("Moved “ToTrash” to Trash")).closest("[role=status]");
    expect($tw.wiki.tiddlerExists("ToTrash")).toBe(false);
    expect($tw.wiki.tiddlerExists(draft)).toBe(false);
    expect($tw.wiki.getTiddlerList("$:/StoryList")).toEqual(["Keep me"]);
    await waitFor(() => expect(Verifier.tiddlerContains(trashTidPath(), "saved body")).toBeTruthy());

    await user.click(within(notice as HTMLElement).getByRole("button", { name: "Undo" }));
    await waitFor(() => expect($tw.wiki.getTiddlerList("$:/StoryList")).toEqual([draft, "Keep me"]));
    expect($tw.wiki.getTiddlerText("ToTrash")).toBe("saved body");
    expect($tw.wiki.getTiddlerText(draft)).toBe("unsaved edit");
  });

  it.each([
    [false, "ToTrash", "Restored “ToTrash”. Unsaved changes are back too."],
    [
      true,
      "ToTrash (from trash)",
      "Restored as “ToTrash (from trash)”. Another note is already named “ToTrash”. Unsaved changes are back too.",
    ],
  ])("keeps an unsaved edit in Trash and restores it (title taken: %s)", async (taken, title, text) => {
    render(<App />);
    wiki = new TestWiki();
    const { iframeQueries, iframeWin, user } = await openWiki();
    const { $tw } = iframeWin as Window & { $tw?: any };
    const draft = "Draft of 'ToTrash'";
    $tw.wiki.addTiddler({ title: "ToTrash", text: "saved body" });
    $tw.wiki.addTiddler({ title: draft, "draft.of": "ToTrash", "draft.title": "ToTrash", text: "unsaved edit" });
    $tw.rootWidget.invokeActionString(`<$action-movetotrash $tiddler="${draft}"/>`);
    expect($tw.wiki.tiddlerExists(draft)).toBe(false);
    if (taken) $tw.wiki.addTiddler({ title: "ToTrash", text: "a newer note" });

    await user.click(await iframeQueries.findByText("Trash", { selector: "button *" }));
    await user.click(await iframeQueries.findByRole("button", { name: /^Restore “/ }));

    const notice = (await iframeQueries.findByText(text)).closest("[role=status]");
    expect($tw.wiki.getTiddlerText(title)).toBe("saved body");
    expect($tw.wiki.getTiddler(draft).fields).toMatchObject({
      text: "unsaved edit",
      "draft.of": title,
      "draft.title": title,
    });
    await user.click(within(notice as HTMLElement).getByRole("button", { name: "Open" }));
    await waitFor(() => expect($tw.wiki.getTiddlerList("$:/StoryList")).toContain(draft));
  });

  it("keeps the unsaved edit of every note that goes to Trash at once", async () => {
    render(<App />);
    wiki = new TestWiki();
    const { iframeQueries, iframeWin, user } = await openWiki();
    const { $tw } = iframeWin as Window & { $tw?: any };
    const drafts = ["One", "Two"].map((title) => {
      const draft = `Draft of '${title}'`;
      $tw.wiki.addTiddler({ title, text: `saved ${title}` });
      $tw.wiki.addTiddler({ title: draft, "draft.of": title, "draft.title": title, text: `unsaved ${title}` });
      return draft;
    });
    $tw.wiki.addTiddler({ title: "$:/StoryList", list: drafts });
    $tw.rootWidget.invokeActionString('<$action-movetotrash $filter="[has[draft.of]]"/>');

    const { items } = JSON.parse($tw.wiki.getTiddlerText("$:/TiddlyTrash"));
    expect([items.One.draft.text, items.Two.draft.text]).toEqual(["unsaved One", "unsaved Two"]);
    expect(drafts.map((title) => $tw.wiki.tiddlerExists(title))).toEqual([false, false]);
    expect($tw.wiki.getTiddlerList("$:/StoryList")).toEqual([]);

    const notice = (await iframeQueries.findByText("Moved 2 notes to Trash")).closest("[role=status]");
    await user.click(within(notice as HTMLElement).getByRole("button", { name: "Undo" }));
    await waitFor(() => expect($tw.wiki.getTiddlerList("$:/StoryList")).toEqual(drafts));
    expect(drafts.map((title) => $tw.wiki.getTiddlerText(title))).toEqual(["unsaved One", "unsaved Two"]);
  });

  it("stores no draft for an edit that changed nothing", async () => {
    render(<App />);
    wiki = new TestWiki();
    const { iframeWin } = await openWiki();
    const { $tw } = iframeWin as Window & { $tw?: any };
    const draft = "Draft of 'ToTrash'";
    $tw.wiki.addTiddler({ title: "ToTrash", text: "saved body" });
    $tw.wiki.addTiddler({ title: draft, "draft.of": "ToTrash", "draft.title": "ToTrash", text: "saved body" });
    $tw.rootWidget.invokeActionString(`<$action-movetotrash $tiddler="${draft}"/>`);
    expect(JSON.parse($tw.wiki.getTiddlerText("$:/TiddlyTrash")).items.ToTrash.draft).toBeUndefined();
  });

  it("keeps Delete in edit mode for a note that was never saved and for a system note", async () => {
    render(<App />);
    wiki = new TestWiki();
    const { iframeBody, iframeWin } = await openWiki();
    const { $tw } = iframeWin as Window & { $tw?: any };
    for (const title of ["Brand new", "$:/config/Mine"]) {
      const draft = `Draft of '${title}'`;
      if (title.startsWith("$:/")) $tw.wiki.addTiddler({ title, text: "system" });
      $tw.wiki.addTiddler({ title: draft, "draft.of": title, "draft.title": title, text: "typed" });
      $tw.wiki.addTiddler({ title: "$:/StoryList", list: [draft] });
      const editor = await waitFor(() => {
        const found = iframeBody.querySelector<HTMLElement>(`[data-tiddler-title="${draft}"]`);
        expect(found).toBeTruthy();
        return within(found!);
      });
      expect(await editor.findByRole("button", { name: "Delete this tiddler" })).toBeTruthy();
      expect(editor.queryByRole("button", { name: "Move to trash" })).toBeNull();
    }
  });

  const TREE = {
    Book: { tags: "$:/tags/TreeRoot" },
    "Book/Card 1": { text: "one", "tree-root": "Book", "tree-parent": "Book", "tree-order": "1000" },
    "Book/Card 2": { text: "two", "tree-root": "Book", "tree-parent": "Book/Card 1", "tree-order": "1000" },
  };
  type Fields = Record<string, unknown>;
  const openTree = async () => {
    render(<App />);
    wiki = new TestWiki();
    const session = await openWiki();
    for (const [title, fields] of Object.entries(TREE)) await twPutTiddler(title, fields);
    for (const title of Object.keys(TREE)) await waitForTiddlerSynced(session.iframeWin, title);
    const tw = (
      session.iframeWin as unknown as {
        $tw: {
          wiki: { getTiddler(title: string): { fields: Fields } | undefined; addTiddler(fields: Fields): void };
          rootWidget: { invokeActionString(actions: string): void };
        };
      }
    ).$tw;
    return {
      ...session,
      fields: (title: string) => tw.wiki.getTiddler(title)?.fields,
      add: (fields: Fields) => tw.wiki.addTiddler(fields),
      act: (actions: string) => tw.rootWidget.invokeActionString(actions),
    };
  };

  it("takes a tree's cards to Trash with it and brings them back", async () => {
    const { act, fields, iframeQueries, user } = await openTree();
    act('<$action-movetotrash $tiddler="Book"/>');
    for (const title of Object.keys(TREE)) expect(fields(title)).toBeUndefined();

    await user.click(await iframeQueries.findByText("Trash", { selector: "button *" }));
    await user.click(await iframeQueries.findByRole("button", { name: "Restore “Book”" }));
    for (const [title, original] of Object.entries(TREE)) {
      expect(fields(title)).toMatchObject({ ...original, ...("tags" in original ? { tags: [original.tags] } : {}) });
    }
  });

  it("keeps two trashed trees of the same name apart, and leaves a live one alone", async () => {
    const { act, add, fields } = await openTree();
    act('<$action-movetotrash $tiddler="Book"/>');
    add({ title: "Book", tags: "$:/tags/TreeRoot", text: "second" });
    add({ title: "Book/Card 1", text: "new", "tree-root": "Book", "tree-parent": "Book" });
    act('<$action-movetotrash $tiddler="Book"/>');
    add({ title: "Book", text: "third" });

    act('<$action-restorefromtrash $tiddler="Book"/>');
    expect(fields("Book")?.text).toBe("third");
    expect(fields("Book/Card 1")).toMatchObject({ text: "one", "tree-root": "Book (from trash)" });
    expect(fields("Book/Card 2")).toMatchObject({ "tree-root": "Book (from trash)", "tree-parent": "Book/Card 1" });

    act('<$action-restorefromtrash $tiddler="Book (from trash)"/>');
    expect(fields("Book (from trash) 2")?.text).toBe("second");
    expect(fields("Book/Card 1 (from trash)")).toMatchObject({
      text: "new",
      "tree-root": "Book (from trash) 2",
      "tree-parent": "Book (from trash) 2",
    });

    act('<$action-movetotrash $tiddler="Book"/>');
    add({ title: "Book", text: "live" });
    act('<$action-deleteforeverfromtrash $tiddler="Book"/>');
    expect(fields("Book")?.text).toBe("live");
  });

  it("moves a card to Trash with the cards under it", async () => {
    const { act, fields } = await openTree();
    act('<$action-movetotrash $tiddler="Book/Card 1"/>');
    expect(fields("Book")).toBeTruthy();
    expect(fields("Book/Card 2")).toBeUndefined();
    act('<$action-restorefromtrash $tiddler="Book/Card 1"/>');
    expect(fields("Book/Card 2")).toMatchObject({ "tree-root": "Book", "tree-parent": "Book/Card 1" });
  });

  it("renames a tree and keeps its cards", async () => {
    const { add, fields, iframeQueries, user } = await openTree();
    add({ title: "$:/StoryList", list: ["Book"] });
    const title = await iframeQueries.findByText("Book", { selector: ".tc-title" });
    await user.clear(title);
    await user.type(title, "Novel{Enter}");
    await waitFor(() => expect(fields("Novel")).toBeTruthy());
    expect(fields("Book")).toBeUndefined();
    expect(fields("Book/Card 1")).toMatchObject({ text: "one", "tree-root": "Novel", "tree-parent": "Novel" });
    expect(fields("Book/Card 2")).toMatchObject({ "tree-root": "Novel", "tree-parent": "Book/Card 1" });
  });

  it("brings a card back to its tree after the tree is renamed", async () => {
    const { act, add, fields, iframeQueries, user } = await openTree();
    act('<$action-movetotrash $tiddler="Book"/>');
    for (const [title, original] of Object.entries(TREE)) add({ title, ...original });
    act('<$action-movetotrash $tiddler="Book/Card 1"/>');
    add({ title: "$:/StoryList", list: ["Book"] });
    const title = await iframeQueries.findByText("Book", { selector: ".tc-title" });
    await user.clear(title);
    await user.type(title, "Novel{Enter}");
    await waitFor(() => expect(fields("Novel")).toBeTruthy());

    act('<$action-restorefromtrash $tiddler="Book/Card 1"/>');
    expect(fields("Book/Card 1")).toMatchObject({ "tree-root": "Novel", "tree-parent": "Novel" });
    expect(fields("Book/Card 2")).toMatchObject({ "tree-root": "Novel", "tree-parent": "Book/Card 1" });

    act('<$action-restorefromtrash $tiddler="Book"/>');
    expect(fields("Book/Card 1 (from trash)")).toMatchObject({ "tree-root": "Book", "tree-parent": "Book" });
  });

  it("says so when a new title is already taken, and stays in the title to try another", async () => {
    const { add, fields, iframeDoc, iframeQueries, iframeWin, user } = await openTree();
    add({ title: "Novel", text: "mine" });
    add({ title: "$:/StoryList", list: ["Book"] });
    const title = await iframeQueries.findByText("Book", { selector: ".tc-title" });
    await user.clear(title);
    await user.type(title, "Novel{Enter}");
    expect((await iframeQueries.findByRole("alert")).textContent).toBe(
      "“Novel” is already taken. Choose another title.",
    );
    expect(title.textContent).toBe("Book");
    expect(fields("Novel")?.text).toBe("mine");
    expect(iframeDoc.activeElement).toBe(title);
    expect(iframeWin.getSelection()?.toString()).toBe("Book");

    await user.tab();
    expect(iframeDoc.activeElement).not.toBe(title);
    expect(iframeQueries.getByRole("alert")).toBeTruthy();
    await user.type(title, "s");
    await waitFor(() => expect(iframeQueries.queryByRole("alert")).toBeNull());
  });

  const openTrashWith = async (titles: string[]) => {
    render(<App />);
    wiki = new TestWiki();
    const session = await openWiki();
    session.iframeWin.confirm = confirmOnMacOs;
    const { $tw } = session.iframeWin as Window & { $tw?: any };
    const items = Object.fromEntries(
      titles.map((title) => [
        title,
        { fields: { title, text: `body of ${title}` }, trashedAt: "2026-01-01T00:00:00Z" },
      ]),
    );
    const setTrash = (next: object) =>
      $tw.wiki.addTiddler({
        title: "$:/TiddlyTrash",
        type: "application/json",
        text: JSON.stringify({ version: 1, items: next }),
      });
    setTrash(items);
    await session.user.click(await session.iframeQueries.findByText("Trash", { selector: "button *" }));
    await session.iframeQueries.findAllByRole("button", { name: /^Restore “/ });
    const trashed = () => Object.keys(JSON.parse($tw.wiki.getTiddlerText("$:/TiddlyTrash")).items);
    return { ...session, $tw, items, setTrash, trashed };
  };

  it("shows icon buttons on each row, named after the note", async () => {
    const { iframeQueries, user, $tw, trashed } = await openTrashWith(["Draft", "Plan"]);
    const restore = iframeQueries.getByRole("button", { name: "Restore “Draft”" });
    const remove = iframeQueries.getByRole("button", { name: "Delete “Draft” forever" });
    expect([restore.textContent, restore.title]).toEqual(["", "Restore"]);
    expect([remove.textContent, remove.title]).toEqual(["", "Delete forever"]);

    await user.click(remove);
    const dialog = await iframeQueries.findByRole("alertdialog", { name: "Delete “Draft” forever?" });
    await user.click(within(dialog).getByRole("button", { name: "Cancel" }));
    expect(trashed()).toEqual(["Draft", "Plan"]);

    await user.click(restore);
    expect(trashed()).toEqual(["Plan"]);
    expect($tw.wiki.getTiddlerText("Draft")).toBe("body of Draft");
  });

  const tick = async (session: Awaited<ReturnType<typeof openTrashWith>>, ...titles: string[]) => {
    for (const title of titles) {
      await session.user.click(session.iframeQueries.getByRole("checkbox", { name: `Select “${title}”` }));
    }
  };

  it("restores from the list without opening the note, and the notice offers to open it", async () => {
    const { iframeDoc, iframeQueries, user, $tw, trashed } = await openTrashWith(["Draft", "Plan"]);
    await waitFor(() => expect(openTitles(iframeDoc)).toHaveLength(1));
    const story = $tw.wiki.getTiddlerList("$:/StoryList");
    const open = openTitles(iframeDoc);
    await user.click(iframeQueries.getAllByRole("button", { name: /^Restore “/ })[0]);

    expect(trashed()).toEqual(["Plan"]);
    expect($tw.wiki.getTiddlerText("Draft")).toBe("body of Draft");
    expect($tw.wiki.getTiddlerList("$:/StoryList")).toEqual(story);
    expect(openTitles(iframeDoc)).toEqual(open);

    const notice = (await iframeQueries.findByText("Restored “Draft”")).closest("[role=status]");
    await user.click(within(notice as HTMLElement).getByRole("button", { name: "Open" }));
    await waitFor(() => expect(openTitles(iframeDoc)).toContain("Draft"));
  });

  it("opens all the notes restored together from one notice", async () => {
    const { iframeDoc, iframeQueries, user } = await openTrashWith(["Draft", "Plan"]);
    for (const box of iframeQueries.getAllByRole("checkbox")) await user.click(box);
    await user.click(iframeQueries.getAllByRole("button", { name: "Restore 2 selected notes" })[0]);

    expect(openTitles(iframeDoc)).not.toContain("Draft");
    const notice = (await iframeQueries.findByText("Restored 2 notes")).closest("[role=status]");
    await user.click(within(notice as HTMLElement).getByRole("button", { name: "Open" }));
    await waitFor(() => expect(openTitles(iframeDoc)).toEqual(expect.arrayContaining(["Draft", "Plan"])));
  });

  it("keeps the search and the hidden selections when it restores", async () => {
    const titles = Array.from({ length: 12 }, (_, i) => `Note ${i + 1}`);
    const { iframeBody, iframeQueries, user, trashed } = await openTrashWith(titles);
    const box = (title: string) =>
      within(iframeQueries.getByText(title, { selector: "td" }).closest("tr")!).getByRole<HTMLInputElement>("checkbox");
    await user.click(box("Note 3"));
    const search = iframeQueries.getByRole("searchbox", { name: "Search trash" }) as HTMLInputElement;
    await user.type(search, "Note 1");
    await user.click(box("Note 1"));
    await user.click(iframeQueries.getByRole("button", { name: "Restore “Note 1”" }));

    expect(trashed()).toEqual(titles.slice(1));
    expect(search.value).toBe("Note 1");
    expect(iframeQueries.getAllByRole("searchbox")).toHaveLength(1);
    expect(iframeBody.querySelectorAll("table.tiddly-trash-table")).toHaveLength(1);
    await user.clear(search);
    expect(box("Note 3").checked).toBe(true);
  });

  it("says why a restored note got a new name", async () => {
    const { iframeDoc, iframeQueries, user, $tw } = await openTrashWith(["Draft"]);
    $tw.wiki.addTiddler({ title: "Draft", text: "a new note with the same title" });
    await user.click(iframeQueries.getByRole("button", { name: "Restore “Draft”" }));

    const notice = (
      await iframeQueries.findByText("Restored as “Draft (from trash)”. Another note is already named “Draft”.")
    ).closest("[role=status]");
    await user.click(within(notice as HTMLElement).getByRole("button", { name: "Open" }));
    await waitFor(() => expect(openTitles(iframeDoc)).toContain("Draft (from trash)"));
  });

  it.each([
    [["Draft", "Plan"], "2 notes were restored under new names because their names were taken."],
    [["Plan"], "Restored 2 notes. 1 has a new name because its name was taken."],
  ])("counts the new names when %j are taken", async (taken, text) => {
    const { iframeQueries, user, $tw } = await openTrashWith(["Draft", "Plan"]);
    for (const title of taken) $tw.wiki.addTiddler({ title, text: "newer" });
    for (const box of iframeQueries.getAllByRole("checkbox")) await user.click(box);
    await user.click(iframeQueries.getAllByRole("button", { name: "Restore 2 selected notes" })[0]);

    await iframeQueries.findByText(text);
  });

  it("shortens a very long title in the notice, and keeps both its ends", async () => {
    const long = `Minutes ${"of the long meeting ".repeat(10)}in March`;
    const { iframeQueries, user, $tw } = await openTrashWith([long]);
    $tw.wiki.addTiddler({ title: long, text: "newer" });
    await user.click(iframeQueries.getByRole("button", { name: /^Restore “/ }));
    await iframeQueries.findByText(
      "Restored as “Minutes of the long meeting of the long…n March (from trash)”. Another note is already named “Minutes of the long meeting of the long…ong meeting in March”.",
    );
    $tw.rootWidget.invokeActionString(`<$action-movetotrash $tiddler="${long}"/>`);
    await iframeQueries.findByText("Moved “Minutes of the long meeting of the long…ong meeting in March” to Trash");
  });

  it("names the card that a search found, unless the note itself matches", async () => {
    const titles = Array.from({ length: 10 }, (_, i) => `Note ${i + 1}`);
    const { iframeQueries, user, items, setTrash } = await openTrashWith(titles);
    const cards = [
      { title: "Tree/One", text: "nothing" },
      { title: "Tree/Two", text: "a walrus" },
    ];
    const tree = { fields: { title: "Tree", text: "roots" }, trashedAt: "2026-01-01T00:00:00Z", cards };
    setTrash({ ...items, Tree: tree });
    const row = () => iframeQueries.getByText("Tree", { selector: "td" }).textContent;
    const search = iframeQueries.getByRole("searchbox", { name: "Search trash" });
    await user.type(search, "walrus");
    await waitFor(() => expect(row()).toContain("matches card “Tree/Two”"));
    await user.clear(search);
    await user.type(search, "roots");
    await waitFor(() => expect(row()).not.toContain("matches card"));
  });

  it("shows the first words or the kind of each trashed note, and its tags", async () => {
    const { iframeQueries, setTrash } = await openTrashWith(["Plan"]);
    const trashedAt = "2026-01-01T00:00:00Z";
    const note = (title: string, fields: object) => ({ fields: { title, ...fields }, trashedAt });
    setTrash({
      Plan: note("Plan", {
        type: "text/x-markdown",
        text: "# Budget\n\n**Cut** [costs](#Costs)",
        tags: "[[two words]] $:/x",
      }),
      Scan: note("Scan", { type: "application/pdf", text: "JVBERi0=" }),
      Blank: note("Blank", { text: "" }),
    });
    const line = (title: string) =>
      [...iframeQueries.getByText(title, { selector: "td" }).querySelectorAll("span")]
        .filter((part) => !part.childElementCount)
        .map((part) => part.textContent);
    await waitFor(() => expect(line("Plan")).toEqual(["Budget Cut costs", "two words"]));
    expect(line("Scan")).toEqual(["PDF"]);
    expect(line("Blank")).toEqual(["(No text)"]);
  });

  it.each(['{"version":1,"items":{"Lost":', '{"version":2,"items":{}}'])(
    "keeps a Trash it cannot read: %s",
    async (text) => {
      render(<App />);
      wiki = new TestWiki();
      const { iframeQueries, iframeWin, user } = await openWiki();
      const { $tw } = iframeWin as Window & { $tw?: any };
      $tw.wiki.addTiddler({ title: "$:/TiddlyTrash", type: "application/json", text });
      $tw.wiki.addTiddler({ title: "ToTrash", text: "body" });
      await user.click(await iframeQueries.findByText("Trash", { selector: "button *" }));
      await iframeQueries.findByText(/^Trash is damaged/);

      $tw.rootWidget.invokeActionString('<$action-movetotrash $tiddler="ToTrash"/>');

      await iframeQueries.findByText(/^Trash was damaged\. A copy from .+ is kept\.$/);
      await iframeQueries.findByRole("button", { name: "Restore “ToTrash”" });
      const copies = () => $tw.wiki.filterTiddlers("[prefix[$:/TiddlyTrash/damaged/]]");
      expect(copies().map((title: string) => $tw.wiki.getTiddlerText(title))).toEqual([text]);

      await user.click(iframeQueries.getByRole("button", { name: "Delete copy" }));
      const dialog = await iframeQueries.findByRole("alertdialog");
      await user.click(within(dialog).getByRole("button", { name: "Delete forever" }));
      await waitFor(() => expect(copies()).toEqual([]));
      expect(iframeQueries.queryByText(/^Trash was damaged/)).toBeNull();
    },
  );

  it("empties trash from the Trash view", async () => {
    const session = await openTrashWith(["Plan", "Draft"]);
    const { iframeQueries, user } = session;
    await waitFor(() => expect(Verifier.tiddlerContains(trashTidPath(), "body of Plan")).toBeTruthy());
    await tick(session, "Plan", "Draft");

    await user.click(iframeQueries.getByRole("button", { name: "Empty trash" }));
    const dialog = await iframeQueries.findByRole("alertdialog", { name: "Delete 2 notes in the trash?" });
    await user.click(within(dialog).getByRole("button", { name: "Empty trash" }));
    await iframeQueries.findByText("Trash is empty.");
    expect(iframeQueries.queryByRole("button", { name: "Empty trash" })).toBeNull();
    expect(iframeQueries.queryByText(/^Items below/)).toBeNull();

    await waitFor(() => {
      expect(Verifier.tiddlerContains(trashTidPath(), "body of")).toBeFalsy();
    });
  });

  it("deletes one note forever, and nothing on Cancel", async () => {
    const { iframeQueries, user, $tw, trashed } = await openTrashWith(["Draft", "Plan"]);
    $tw.wiki.addTiddler({ title: "Draft", text: "a new note with the same title" });
    const ask = async () => {
      await user.click(iframeQueries.getByRole("button", { name: "Delete “Draft” forever" }));
      return within(await iframeQueries.findByRole("alertdialog", { name: "Delete “Draft” forever?" }));
    };

    await user.click((await ask()).getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(iframeQueries.queryByRole("alertdialog")).toBeNull());
    expect(trashed()).toEqual(["Draft", "Plan"]);

    await user.click((await ask()).getByRole("button", { name: "Delete forever" }));
    await waitFor(() => expect(trashed()).toEqual(["Plan"]));
    expect($tw.wiki.getTiddlerText("Draft")).toBe("a new note with the same title");
  });

  it("offers Empty trash only while two or more notes are ticked, and no bulk buttons", async () => {
    const session = await openTrashWith(["Draft", "Memo"]);
    const { iframeQueries } = session;
    const empty = () => iframeQueries.queryByRole("button", { name: "Empty trash" });
    expect(iframeQueries.queryByRole("button", { name: /selected/ })).toBeNull();
    expect(empty()).toBeNull();
    const box = iframeQueries.getByRole("checkbox", { name: "Select “Draft”" });
    await tick(session, "Draft");
    expect(empty()).toBeNull();
    await tick(session, "Memo");
    expect(empty()?.dataset.variant).toBe("destructive");
    expect(iframeQueries.getByRole("checkbox", { name: "Select “Draft”" })).toBe(box);
    await tick(session, "Memo");
    expect(empty()).toBeNull();
    expect(session.iframeDoc.activeElement?.getAttribute("aria-label")).toBe("Select “Memo”");
  });

  it("shows Empty trash in the place of the intro, so that neither leaves a gap", async () => {
    const session = await openTrashWith(["Draft", "Memo"]);
    const { iframeQueries, iframeWin } = session;
    const intro = iframeQueries.getByText(/^Items below/);
    const shown = () => iframeWin.getComputedStyle(intro).visibility !== "hidden";
    await tick(session, "Draft");
    expect(shown()).toBe(true);
    await tick(session, "Memo");
    expect(shown()).toBe(false);
    expect(iframeQueries.getByRole("button", { name: "Empty trash" }).parentElement).toBe(intro.parentElement);
    await tick(session, "Memo");
    expect(shown()).toBe(true);
  });

  it("restores every ticked note from any of them, and a note that is not ticked alone", async () => {
    const session = await openTrashWith(["Draft", "Memo", "Plan", "Recipe", "Song"]);
    const { iframeQueries, user, trashed } = session;
    await tick(session, "Draft", "Memo", "Plan");

    await user.click(iframeQueries.getByRole("button", { name: "Restore “Song”" }));
    expect(trashed()).toEqual(["Draft", "Memo", "Plan", "Recipe"]);

    const restore = iframeQueries.getAllByRole("button", { name: "Restore 3 selected notes" });
    expect(restore).toHaveLength(3);
    expect(restore[1].title).toBe("Restore 3 selected notes");
    await user.click(restore[1]);
    expect(trashed()).toEqual(["Recipe"]);
  });

  it("asks before it deletes every ticked note forever", async () => {
    const session = await openTrashWith(["Draft", "Memo", "Plan", "Recipe"]);
    const { iframeQueries, user, trashed } = session;
    await tick(session, "Draft", "Memo", "Plan");
    const name = "Delete 3 selected notes forever";
    const ask = async () => {
      const button = iframeQueries.getAllByRole("button", { name })[2];
      expect(button.title).toBe(name);
      await user.click(button);
      return within(await iframeQueries.findByRole("alertdialog", { name: "Delete 3 notes forever?" }));
    };

    await user.click((await ask()).getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(iframeQueries.queryByRole("alertdialog")).toBeNull());
    expect(trashed()).toEqual(["Draft", "Memo", "Plan", "Recipe"]);

    await user.click((await ask()).getByRole("button", { name: "Delete forever" }));
    await waitFor(() => expect(trashed()).toEqual(["Recipe"]));
  });

  it("deletes only what was in the trash when it asked and still is", async () => {
    const session = await openTrashWith(["Draft", "Plan"]);
    const { iframeQueries, user, items, setTrash, trashed } = session;
    await tick(session, "Draft", "Plan");
    await user.click(iframeQueries.getByRole("button", { name: "Empty trash" }));
    const dialog = await iframeQueries.findByRole("alertdialog");
    setTrash({ Plan: items.Plan, "Trashed meanwhile": items.Plan });
    await user.click(within(dialog).getByRole("button", { name: "Empty trash" }));
    await waitFor(() => expect(trashed()).toEqual(["Trashed meanwhile"]));
  });

  it("closes a page that has no note yet and leaves the other notes alone", async () => {
    render(<App />);
    wiki = new TestWiki();
    const { iframeBody, iframeWin, user } = await openWiki();

    const { $tw } = iframeWin as Window & { $tw?: any };

    $tw.wiki.addTiddler({ title: "Keep me", text: "still needed" });
    $tw.wiki.addTiddler({ title: "$:/StoryList", list: ["Not written yet", "Keep me"] });
    const page = await waitFor(() => {
      const frame = iframeBody.querySelector<HTMLElement>('[data-tiddler-title="Not written yet"]');
      expect(frame).toBeTruthy();
      return within(frame!);
    });
    await user.click(await page.findByTitle("More actions"));
    await user.click(await page.findByTitle("Move to trash"));

    await waitFor(() => expect($tw.wiki.getTiddlerList("$:/StoryList")).toEqual(["Keep me"]));
    expect($tw.wiki.tiddlerExists("Keep me")).toBe(true);
  });

  describe("notes that share a title", () => {
    const openWithTwoTrashed = async () => {
      render(<App />);
      wiki = new TestWiki();
      const session = await openWiki();
      const { $tw } = session.iframeWin as Window & { $tw?: any };
      const text = (title: string): string | undefined => $tw.wiki.getTiddler(title)?.fields.text;
      const add = (title: string, body: string) => $tw.wiki.addTiddler({ title, text: body });
      const act = (actions: string) => $tw.rootWidget.invokeActionString(actions);
      for (const body of ["first", "second"]) {
        add("Untitled", body);
        act('<$action-movetotrash $tiddler="Untitled"/>');
        await new Promise((resolve) => setTimeout(resolve, 5));
      }
      await session.user.click(await session.iframeQueries.findByText("Trash", { selector: "button *" }));
      await waitFor(() => expect(session.iframeQueries.getAllByRole("button", { name: /^Restore “/ }).length).toBe(2));
      return { ...session, text, add, act };
    };

    it("restores each one without touching the other or a live note", async () => {
      const { iframeQueries, user, text, add } = await openWithTwoTrashed();
      await user.click(iframeQueries.getAllByRole("button", { name: /^Restore “/ })[0]);
      expect(text("Untitled")).toBe("second");
      add("Untitled", "live");
      await user.click(await iframeQueries.findByRole("button", { name: /^Restore “/ }));
      expect(text("Untitled")).toBe("live");
      expect(text("Untitled (from trash)")).toBe("first");
      await iframeQueries.findByText("Trash is empty.");
    });

    it("restores both at once", async () => {
      const { act, text } = await openWithTwoTrashed();
      act('<$action-restorefromtrash $filter="[[Untitled]] [[Untitled (from trash)]]"/>');
      expect(text("Untitled")).toBe("first");
      expect(text("Untitled (from trash)")).toBe("second");
    });

    it("deletes stored copies forever and keeps live notes of the same name", async () => {
      const { act, add, iframeQueries, user, text } = await openWithTwoTrashed();
      add("Untitled", "live");
      add("Untitled (from trash)", "also live");
      act('<$action-deleteforeverfromtrash $tiddler="Untitled (from trash)"/>');
      await waitFor(() => expect(iframeQueries.getAllByRole("button", { name: /^Restore “/ }).length).toBe(1));
      await user.click(iframeQueries.getByRole("button", { name: "Delete “Untitled” forever" }));
      const dialog = await iframeQueries.findByRole("alertdialog");
      await user.click(within(dialog).getByRole("button", { name: "Delete forever" }));
      await iframeQueries.findByText("Trash is empty.");
      expect(text("Untitled")).toBe("live");
      expect(text("Untitled (from trash)")).toBe("also live");
    });
  });
});
