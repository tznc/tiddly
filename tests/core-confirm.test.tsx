import { render, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import App from "../src/App";
import { TestWiki, WITHOUT_TRASH } from "./test-utils";

const confirmOnMacOs = () => false;
const SHADOW = "$:/core/ui/ControlPanel/Info";

interface WidgetNode {
  parseTreeNode?: { type?: string };
  children?: WidgetNode[];
  dispatchEvent(event: Record<string, unknown>): void;
}

const findNavigator = (widget: WidgetNode): WidgetNode | undefined =>
  widget.parseTreeNode?.type === "navigator"
    ? widget
    : widget.children?.map(findNavigator).find((found) => found !== undefined);

describe("questions that TiddlyWiki core asks", () => {
  let wiki: TestWiki | undefined;

  afterEach(() => {
    wiki?.disposeWikiShellIframe();
    wiki = undefined;
  });

  const openWith = async (tiddlers: Record<string, unknown>[], options?: typeof WITHOUT_TRASH) => {
    render(<App />);
    wiki = new TestWiki();
    const session = await wiki.open(options);
    session.iframeWin.confirm = confirmOnMacOs;
    const { $tw } = session.iframeWin as Window & { $tw?: any };
    for (const fields of tiddlers) $tw.wiki.addTiddler(new $tw.Tiddler(fields));
    const { iframeQueries, user } = session;
    const send = (type: string, tiddlerTitle: string) =>
      findNavigator($tw.rootWidget)?.dispatchEvent({ type, tiddlerTitle, navigateTo: tiddlerTitle });
    const answer = async (name: string, button: string) => {
      const dialog = await iframeQueries.findByRole("alertdialog", { name });
      await waitFor(() => expect(dialog.style.pointerEvents).toBe("auto"));
      await user.click(within(dialog).getByRole("button", { name: button }));
      await waitFor(() => expect(iframeQueries.queryByRole("alertdialog")).toBeNull());
    };
    const quiet = () => expect(iframeQueries.queryByRole("alertdialog")).toBeNull();
    return { ...session, send, answer, quiet, wikiOf: $tw.wiki };
  };

  const draftOf = (title: string, text: string, newTitle = title) => ({
    title: `Draft of '${title}'`,
    "draft.of": title,
    "draft.title": newTitle,
    text,
  });

  it("deletes a note from More actions only after the dialog", async () => {
    const { answer, iframeQueries, send, user, wikiOf } = await openWith(
      [{ title: "Plan", text: "body" }],
      WITHOUT_TRASH,
    );
    send("tm-navigate", "Plan");
    const press = async () => {
      const frame = await waitFor(() => {
        const found = iframeQueries.getByText("Plan", { selector: ".tc-title" }).closest(".tc-tiddler-frame");
        return within(found as HTMLElement);
      });
      await user.click(await frame.findByTitle("More actions"));
      await user.click(await iframeQueries.findByTitle("Delete this tiddler", { selector: "button" }));
    };
    await press();
    await answer("Delete “Plan”?", "Cancel");
    expect(wikiOf.tiddlerExists("Plan")).toBe(true);
    send("tm-delete-tiddler", "Plan");
    await answer("Delete “Plan”?", "Delete note");
    expect(wikiOf.tiddlerExists("Plan")).toBe(false);
    expect(wikiOf.getTiddlerList("$:/StoryList")).not.toContain("Plan");
  });

  it("deletes a draft with its note, and discards a changed draft", async () => {
    const plan = { title: "Plan", text: "body" };
    const draft = draftOf("Plan", "changed");
    const { answer, send, wikiOf } = await openWith([plan, draft]);
    send("tm-cancel-tiddler", draft.title);
    await answer("Discard changes to “Plan”?", "Cancel");
    expect(wikiOf.getTiddlerText(draft.title)).toBe("changed");
    send("tm-cancel-tiddler", draft.title);
    await answer("Discard changes to “Plan”?", "Discard changes");
    expect(wikiOf.tiddlerExists(draft.title)).toBe(false);
    expect(wikiOf.getTiddlerText("Plan")).toBe("body");

    wikiOf.addTiddler(draft);
    send("tm-delete-tiddler", draft.title);
    await answer("Delete “Plan”?", "Delete note");
    expect(wikiOf.tiddlerExists(draft.title)).toBe(false);
    expect(wikiOf.tiddlerExists("Plan")).toBe(false);
  });

  it("edits a shadow tiddler, and replaces a note on save, only after the dialog", async () => {
    const draft = draftOf("Plan", "mine", "Taken");
    const { answer, send, wikiOf } = await openWith([
      { title: "Plan", text: "body" },
      { title: "Taken", text: "theirs" },
      draft,
    ]);
    send("tm-edit-tiddler", SHADOW);
    await answer(`Edit “${SHADOW}”?`, "Cancel");
    expect(wikiOf.findDraft(SHADOW)).toBeFalsy();
    send("tm-edit-tiddler", SHADOW);
    await answer(`Edit “${SHADOW}”?`, "Edit anyway");
    expect(wikiOf.findDraft(SHADOW)).toBeTruthy();

    send("tm-save-tiddler", draft.title);
    await answer("Replace “Taken”?", "Cancel");
    expect(wikiOf.getTiddlerText("Taken")).toBe("theirs");
    send("tm-save-tiddler", draft.title);
    await answer("Replace “Taken”?", "Replace note");
    expect(wikiOf.getTiddlerText("Taken")).toBe("mine");
    expect(wikiOf.tiddlerExists("Plan")).toBe(false);
  });

  it("asks nothing when core would not, asks once at a time, and skips a note that is gone", async () => {
    const { answer, iframeQueries, iframeWin, quiet, send, wikiOf } = await openWith([
      { title: "Empty", text: "" },
      { title: "Plan", text: "body" },
      { title: "Memo", text: "body" },
      draftOf("Memo", "body"),
    ]);
    send("tm-delete-tiddler", "Empty");
    expect(wikiOf.tiddlerExists("Empty")).toBe(false);
    send("tm-cancel-tiddler", "Draft of 'Memo'");
    expect(wikiOf.tiddlerExists("Draft of 'Memo'")).toBe(false);
    quiet();

    send("tm-delete-tiddler", "Plan");
    send("tm-delete-tiddler", "Memo");
    expect(await iframeQueries.findAllByRole("alertdialog")).toHaveLength(1);
    wikiOf.deleteTiddler("Plan");
    wikiOf.addTiddler({ title: "$:/StoryList", list: ["Plan"] });
    await answer("Delete “Plan”?", "Delete note");
    expect(wikiOf.getTiddlerList("$:/StoryList")).toEqual(["Plan"]);
    expect(wikiOf.tiddlerExists("Memo")).toBe(true);
    expect(iframeWin.confirm).toBe(confirmOnMacOs);
  });

  const tree = () => [
    { title: "Book", tags: "$:/tags/TreeRoot" },
    {
      title: "Book/Card 1",
      text: "one",
      "tree-root": "Book",
      "tree-parent": "Book",
    },
    {
      title: "Book/Card 2",
      text: "**two**",
      type: "text/x-markdown",
      "tree-root": "Book",
      "tree-parent": "Book/Card 1",
    },
  ];
  const cardTitles = (wikiOf: any) => wikiOf.filterTiddlers("[has[tree-root]sort[title]]");

  it("deletes a card and a tree with their cards, and names the count", async () => {
    const { answer, iframeQueries, send, wikiOf } = await openWith(tree(), WITHOUT_TRASH);
    send("tm-delete-tiddler", "Book");
    await iframeQueries.findByText(/^Its 2 cards go with it\./);
    await answer("Delete “Book”?", "Cancel");
    expect(cardTitles(wikiOf)).toHaveLength(2);

    send("tm-delete-tiddler", "Book/Card 1");
    await iframeQueries.findByText(/^Its card goes with it\./);
    await answer("Delete “Book/Card 1”?", "Delete note");
    expect(cardTitles(wikiOf)).toEqual([]);
    expect(wikiOf.tiddlerExists("Book")).toBe(true);

    for (const fields of tree().slice(1)) wikiOf.addTiddler(fields);
    send("tm-delete-tiddler", "Book");
    await answer("Delete “Book”?", "Delete note");
    expect(wikiOf.tiddlerExists("Book")).toBe(false);
    expect(cardTitles(wikiOf)).toEqual([]);
  });

  const cardDraft = (title: string, parent: string) => ({
    title: `Draft of '${title}'`,
    "draft.of": title,
    "draft.title": title,
    text: "typed",
    "tree-root": "Book",
    "tree-parent": parent,
  });

  it("keeps a card that was moved away while its draft was open", async () => {
    const moved = { title: "Moved", text: "keep me", "tree-root": "Book", "tree-parent": "Book" };
    const { answer, iframeQueries, send, wikiOf } = await openWith(
      [...tree(), moved, cardDraft("Moved", "Book/Card 1"), cardDraft("Book/Card 2", "Book/Card 1")],
      WITHOUT_TRASH,
    );
    send("tm-delete-tiddler", "Book/Card 1");
    await iframeQueries.findByText(/^Its card goes with it\./);
    await answer("Delete “Book/Card 1”?", "Delete note");
    await waitFor(() => expect(cardTitles(wikiOf)).toEqual(["Draft of 'Moved'", "Moved"]));
  });

  it("keeps a card that arrives while the question is open", async () => {
    const { answer, iframeQueries, send, wikiOf } = await openWith(tree(), WITHOUT_TRASH);
    send("tm-delete-tiddler", "Book");
    await iframeQueries.findByText(/^Its 2 cards go with it\./);
    wikiOf.addTiddler({ title: "Late", "tree-root": "Book", "tree-parent": "Book" });
    await answer("Delete “Book”?", "Delete note");
    await waitFor(() => expect(cardTitles(wikiOf)).toEqual(["Late"]));
  });

  it("deletes and copies the cards of a tree inside a tree", async () => {
    const nested = [
      { title: "Book", tags: "$:/tags/TreeRoot" },
      { title: "Part", tags: "$:/tags/TreeRoot", "tree-root": "Book", "tree-parent": "Book" },
      { title: "Deep", text: "deep", "tree-root": "Part", "tree-parent": "Part" },
    ];
    const { answer, iframeQueries, iframeWin, send, wikiOf } = await openWith(nested, WITHOUT_TRASH);
    const { $tw } = iframeWin as Window & { $tw?: any };
    findNavigator($tw.rootWidget)?.dispatchEvent({ type: "tm-new-tiddler", param: "Book" });
    send("tm-save-tiddler", wikiOf.findDraft("Book 1"));
    expect(wikiOf.getTiddler("Part 1").fields["tree-root"]).toBe("Book 1");
    expect(wikiOf.getTiddler("Deep 1").fields).toMatchObject({ "tree-root": "Part 1", "tree-parent": "Part 1" });

    send("tm-delete-tiddler", "Book");
    await iframeQueries.findByText(/^Its 2 cards go with it\./);
    await answer("Delete “Book”?", "Delete note");
    await waitFor(() => expect(cardTitles(wikiOf)).toEqual(["Deep 1", "Part 1"]));
  });

  it("copies the cards of a clone when the clone is saved, not before", async () => {
    const { send, wikiOf, iframeWin } = await openWith(tree());
    const { $tw } = iframeWin as Window & { $tw?: any };
    const clone = (param: string) => {
      findNavigator($tw.rootWidget)?.dispatchEvent({
        type: "tm-new-tiddler",
        param,
      });
      return wikiOf.findDraft(`${param} 1`) as string;
    };
    const originals = cardTitles(wikiOf);

    const draft = clone("Book");
    const { document } = iframeWin as Window;
    const editView = () => document.querySelector(`[data-tiddler-title="${draft}"]`)?.textContent ?? "";
    await waitFor(() => expect(editView()).toContain("Add a new field"));
    expect(editView()).not.toContain("tree-clone-of");
    send("tm-cancel-tiddler", draft);
    expect(cardTitles(wikiOf)).toEqual(originals);

    send("tm-save-tiddler", clone("Book"));
    const fields = (title: string) => wikiOf.getTiddler(title)?.fields;
    expect(fields("Book 1")["tree-clone-of"]).toBeUndefined();
    expect(fields("Book 1/Card 1")).toMatchObject({
      text: "one",
      "tree-root": "Book 1",
      "tree-parent": "Book 1",
    });
    expect(fields("Book 1/Card 2")).toMatchObject({
      text: "**two**",
      type: "text/x-markdown",
      "tree-root": "Book 1",
      "tree-parent": "Book 1/Card 1",
    });
    expect(fields("Book/Card 2")).toMatchObject({
      "tree-root": "Book",
      "tree-parent": "Book/Card 1",
    });

    send("tm-save-tiddler", clone("Book/Card 1"));
    expect(fields("Book/Card 1 1")).toMatchObject({
      "tree-root": "Book",
      "tree-parent": "Book",
    });
    expect(fields("Book/Card 2 1")).toMatchObject({
      "tree-root": "Book",
      "tree-parent": "Book/Card 1 1",
    });
    expect(cardTitles(wikiOf)).toHaveLength(6);
  });

  it("copies the cards when the original gets a new title before the clone is saved", async () => {
    const { iframeQueries, iframeWin, send, user, wikiOf } = await openWith(tree());
    const { $tw } = iframeWin as Window & { $tw?: any };
    send("tm-navigate", "Book");
    const title = await iframeQueries.findByText("Book", { selector: ".tc-title" });
    findNavigator($tw.rootWidget)?.dispatchEvent({ type: "tm-new-tiddler", param: "Book" });
    await user.clear(title);
    await user.type(title, "Novel{Enter}");
    await waitFor(() => expect(wikiOf.getTiddler("Novel")).toBeTruthy());

    send("tm-save-tiddler", wikiOf.findDraft("Book 1"));
    const copies = wikiOf.filterTiddlers("[tree-root[Book 1]]");
    expect(copies.map((card: string) => wikiOf.getTiddler(card).fields.text).sort()).toEqual(["**two**", "one"]);
  });

  it("runs the actions in $action-confirm only after the dialog", async () => {
    const act = `<$button actions="""<$action-confirm $message="Reset it?"><$action-setfield $tiddler="Plan" text="reset"/></$action-confirm>""">Reset</$button>
<$button actions="""<$action-confirm $prompt="no"><$action-setfield $tiddler="Plan" text="at once"/></$action-confirm>""">Now</$button>`;
    const { answer, iframeQueries, quiet, send, user, wikiOf } = await openWith([
      { title: "Plan", text: "body" },
      { title: "Tools", text: act, type: "text/vnd.tiddlywiki", tags: "$:/tags/AboveStory" },
    ]);
    send("tm-navigate", "Plan");
    const press = async (name: string) => user.click(await iframeQueries.findByRole("button", { name }));
    await press("Reset");
    await iframeQueries.findByText("Reset it?");
    await answer("Are you sure?", "Cancel");
    expect(wikiOf.getTiddlerText("Plan")).toBe("body");
    await press("Reset");
    await answer("Are you sure?", "Continue");
    expect(wikiOf.getTiddlerText("Plan")).toBe("reset");
    await press("Now");
    expect(wikiOf.getTiddlerText("Plan")).toBe("at once");
    quiet();
  });

  it("clears the password only after the dialog", async () => {
    const { answer, iframeWin } = await openWith([]);
    const { $tw } = iframeWin as Window & { $tw?: any };
    $tw.crypto.setPassword("secret");
    const clear = () => $tw.rootWidget.dispatchEvent({ type: "tm-clear-password" });
    clear();
    await answer("Clear the password?", "Cancel");
    expect($tw.crypto.hasPassword()).toBe(true);
    clear();
    await answer("Clear the password?", "Clear password");
    expect($tw.crypto.hasPassword()).toBe(false);
  });
});
