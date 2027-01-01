import { render, waitFor, within } from "@testing-library/react";
import type { TiptapEditorHTMLElement } from "@tiptap/core";
import { afterEach, describe, expect, it, vi } from "vitest";

import App from "../../src/App";
import { moveCard, parseBoard } from "../../src/wiki/plugins/tiddly-board/board-core";
import { TestWiki } from "../test-utils";

const PLAN = "! To do\n* [[Buy paint]]\n\n! Done\n";
const BOARDS = [
  {
    syntax: "wikitext",
    text: PLAN,
    type: "text/vnd.tiddlywiki",
    card: "[zzCard]",
    written: {
      "a link list line": "<p>zzintro</p><ul><li><p>[[zzCard]]</p></li></ul>",
      "a heading": "<p>zzintro</p><h2>zzHead</h2>",
    },
  },
  {
    syntax: "Markdown",
    text: "## To do\n\n- [[Buy paint]]\n\n## Done\n",
    type: "text/x-markdown",
    card: "#zzCard",
    written: {
      "a link list line": "zzintro\n\n- [zzCard](#zzCard)",
      "a heading": "zzintro\n\n## zzHead",
    },
  },
];

let wiki: TestWiki | undefined;

afterEach(() => {
  wiki?.disposeWikiShellIframe();
  wiki = undefined;
});

const reload = (frame: Window, stays = false) => {
  const tiddlyWiki = frame.onbeforeunload!;
  frame.onbeforeunload = null;
  const { Event } = frame as unknown as typeof window;
  const event = new Event("beforeunload", { cancelable: true });
  const asked = Boolean(tiddlyWiki.call(frame, event as BeforeUnloadEvent));
  frame.dispatchEvent(event);
  if (!stays) frame.dispatchEvent(new Event("pagehide"));
  frame.onbeforeunload = tiddlyWiki;
  return asked || event.defaultPrevented;
};

const open = async (plugin: string, note: Record<string, unknown>, others: Record<string, unknown>[] = []) => {
  render(<App />);
  wiki = new TestWiki();
  const session = await wiki.open();
  const tw = (session.iframeWin as unknown as { $tw: any }).$tw;
  tw.wiki.deleteTiddler(`$:/config/Plugins/Disabled/$:/plugins/tiddly-app-${plugin}`);
  for (const fields of [...others, note]) tw.wiki.addTiddler(fields);
  tw.wiki.addTiddler({ title: "$:/StoryList", list: [note.title] });
  await waitFor(() => expect(tw.syncer.isDirty()).toBe(false), { timeout: 5000 });
  const puts = vi.spyOn(session.iframeWin.__TW_TAURI_BRIDGE__!, "tw_put_tiddler");
  const sent = (title: string) => puts.mock.calls.filter(([name]) => name === title).map(([, fields]) => fields.text);
  const temporary = () => puts.mock.calls.map(([name]) => name).filter((name) => name.startsWith("$:/temp/"));
  return { ...session, tw, sent, temporary };
};

/** Chromium runs TiddlyWiki's unload check before ours. Inserted text is HTML in wikitext, Markdown in Markdown. */
describe("Words typed just before the page reloads", () => {
  const openCard = async () => {
    const session = await open("tree", { title: "Thesis", tags: "$:/tags/TreeRoot" }, [
      { title: "Chapter", "tree-root": "Thesis", "tree-parent": "Thesis", "tree-order": "1", text: "Alpha" },
    ]);
    await session.user.dblClick(await session.iframeQueries.findByText("Alpha"));
    return session;
  };

  it("are sent from a tree card", async () => {
    const { user, iframeWin, sent } = await openCard();
    await user.keyboard(" typed");
    expect(reload(iframeWin)).toBe(true);
    expect(sent("Chapter")).toContain("Alpha typed");
  }, 60000);

  it("are not made up for a tree card that was only opened", async () => {
    const { iframeWin, sent } = await openCard();
    expect(reload(iframeWin)).toBe(false);
    expect(sent("Chapter")).toEqual([]);
  }, 60000);

  const openDescription = async (board = BOARDS[0]) => {
    const { text, type } = board;
    const session = await open("board", { title: "Plan", tags: "$:/tags/Board", text, type });
    const { user, iframeQueries, iframeDoc } = session;
    await user.click(await iframeQueries.findByRole("button", { name: "Column actions for To do" }));
    await user.click(await iframeQueries.findByRole("menuitem", { name: /(Add|Edit) description/ }));
    const field = () => iframeQueries.queryByLabelText("Description of To do") as TiptapEditorHTMLElement | null;
    await waitFor(() => expect(iframeDoc.activeElement).toBe(field()));
    const plan = () => String(session.tw.wiki.getTiddlerText("Plan"));
    const write = (value: string) => field()!.editor!.commands.insertContent(value);
    const close = async () => {
      if (field()) await user.type(field()!, "{Escape}", { skipClick: true });
      await waitFor(() => expect(field()).toBeNull());
      await waitFor(() => expect(session.tw.syncer.isDirty()).toBe(false), { timeout: 5000 });
    };
    const ready = () => waitFor(() => expect(session.iframeDoc.activeElement).toBe(field()));
    return { ...session, type: write, field, plan, close, ready };
  };

  it("go from a column description into the board, and no temporary note goes to disk", async () => {
    const { iframeWin, type, sent, temporary } = await openDescription();
    type("Max three");
    expect(reload(iframeWin)).toBe(true);
    expect(sent("Plan")).toContain("! To do\nMax three\n\n* [[Buy paint]]\n\n! Done\n");
    expect(temporary()).toEqual([]);
  }, 60000);

  it("are in the board as soon as the app asks to save, as before a wiki switch", async () => {
    const { iframeWin, tw, type } = await openDescription();
    type("Max three");
    iframeWin.dispatchEvent(new (iframeWin as unknown as typeof window).Event("tiddly:save-now"));
    expect(tw.wiki.getTiddlerText("Plan")).toContain("! To do\nMax three\n");
  }, 60000);

  it("include a list line of a description that the board cannot hold while it is typed", async () => {
    const { iframeWin, type, sent } = await openDescription();
    type("<ul><li>eggs</li></ul>");
    expect(reload(iframeWin)).toBe(true);
    expect(sent("Plan").at(-1)).toContain("* eggs");
  }, 60000);

  it("do not replace a description changed elsewhere when nothing was typed since", async () => {
    const { iframeWin, tw, sent, temporary, close } = await openDescription();
    const theirs = PLAN.replace("! To do\n", "! To do\nFrom elsewhere\n\n");
    tw.wiki.addTiddler({ title: "Plan", tags: "$:/tags/Board", text: theirs });
    reload(iframeWin, true);
    await close();
    expect(tw.wiki.getTiddlerText("Plan")).toBe(theirs);
    expect(sent("Plan").filter((text) => text !== theirs)).toEqual([]);
    expect(temporary()).toEqual([]);
  }, 60000);

  const copies = (text: string, word: string) => text.split(word).length - 1;
  const cases = BOARDS.flatMap((board) =>
    Object.entries(board.written).map(([what, content]) => ({
      ...board,
      what,
      content,
      mark: what === "a heading" ? "zzHead" : board.card,
    })),
  );

  it.each(cases)(
    "stay once after a cancelled reload: $what, $syntax",
    async (each) => {
      const { iframeWin, type, plan, close, ready } = await openDescription(each);
      type(each.content);
      expect(reload(iframeWin, true)).toBe(true);
      expect(copies(plan(), each.mark)).toBe(1);
      await ready();
      await close();
      expect(copies(plan(), each.mark)).toBe(1);
      expect(copies(plan(), "zzintro")).toBe(1);
    },
    60000,
  );

  it.each(cases)(
    "stay once after two cancelled reloads and more typing: $what, $syntax",
    async (each) => {
      const { iframeWin, type, plan, close, ready } = await openDescription(each);
      type(each.content);
      reload(iframeWin, true);
      await ready();
      type("aaa");
      reload(iframeWin, true);
      await ready();
      type("bbb");
      await close();
      expect(copies(plan(), each.mark)).toBe(1);
      expect(copies(plan(), "zzintro")).toBe(1);
      expect(plan()).toContain("aaabbb");
    },
    60000,
  );

  it.each(cases)(
    "are saved once when a save is asked for and the page then goes: $what, $syntax",
    async (each) => {
      const { iframeWin, type, sent } = await openDescription(each);
      type(each.content);
      iframeWin.dispatchEvent(new (iframeWin as unknown as typeof window).Event("tiddly:save-now"));
      reload(iframeWin);
      expect(copies(String(sent("Plan").at(-1)), each.mark)).toBe(1);
    },
    60000,
  );

  it.each(cases)(
    "are on disk when the wiki is left: $what, $syntax",
    async (each) => {
      const { iframeWin, type, sent } = await openDescription(each);
      type(each.content);
      const { __TIDDLY_LEAVE_WIKI__: leave } = iframeWin as unknown as {
        __TIDDLY_LEAVE_WIKI__(change: () => Promise<void>): Promise<void>;
      };
      await leave(async () => {});
      expect(copies(String(sent("Plan").at(-1)), each.mark)).toBe(1);
      expect(copies(String(sent("Plan").at(-1)), "zzintro")).toBe(1);
    },
    60000,
  );

  it("ask nothing and write no temporary note when the description is saved", async () => {
    const { iframeWin, tw, type, temporary } = await openDescription();
    type("Max three");
    await waitFor(() => expect(tw.wiki.getTiddlerText("Plan")).toContain("Max three"), { timeout: 5000 });
    await waitFor(() => expect(tw.syncer.isDirty()).toBe(false), { timeout: 5000 });
    expect(reload(iframeWin)).toBe(false);
    expect(temporary()).toEqual([]);
    expect(Object.keys(tw.syncer.tiddlerInfo).filter((title) => title.startsWith("$:/temp/"))).toEqual([]);
  }, 60000);

  const description = (plan: string, type: string) => parseBoard({ text: plan, type }).columns[0].text;
  const linked = BOARDS.map((board) => ({ ...board, content: board.written["a link list line"] }));
  const stayAfterReload = async (session: Awaited<ReturnType<typeof openDescription>>) => {
    reload(session.iframeWin, true);
    await waitFor(() => expect(session.field()!.textContent).not.toContain("zzCard"));
    expect(session.iframeDoc.activeElement).toBe(session.field());
  };

  it("add no line to the board at each save, with a note under the cards", async () => {
    const text = "## To do\n\n- [[Buy paint]]\n\nnote under the cards\n\n## Done\n";
    const { type, plan, close } = await openDescription({ ...BOARDS[1], text });
    for (let word = 0; word < 15; word++) {
      type(` w${word}`);
      await waitFor(() => expect(plan()).toContain(`w${word}`), { timeout: 4000 });
    }
    await close();
    expect(plan().split("\n")).toHaveLength(9);
  }, 60000);

  it.each(linked)(
    "go on into the description after a cancelled reload, $syntax",
    async (each) => {
      const session = await openDescription(each);
      session.type(each.content);
      await stayAfterReload(session);
      session.type(" zzlater");
      await session.close();
      expect(description(session.plan(), each.type)).toContain("zzlater");
      expect(copies(session.plan(), each.card)).toBe(1);
    },
    60000,
  );

  it.each(linked)(
    "give no second card when cards are moved while the editor is open, $syntax",
    async (each) => {
      const session = await openDescription(each);
      session.type(each.content);
      await stayAfterReload(session);
      for (const title of ["zzCard", "Buy paint"]) {
        const source = { text: session.plan(), type: each.type };
        const [from, done] = parseBoard(source).columns;
        const card = from.cards.find((entry) => entry.title === title)!;
        const text = moveCard(source, card.key, done.key, 0);
        session.tw.wiki.addTiddler({ title: "Plan", tags: "$:/tags/Board", type: each.type, text });
        session.type(` ${title[0]}moved`);
        await waitFor(() => expect(session.plan()).toContain(`${title[0]}moved`), { timeout: 4000 });
      }
      await session.close();
      expect(copies(session.plan(), each.card)).toBe(1);
      expect(copies(session.plan(), "Buy paint")).toBe(1);
    },
    60000,
  );

  it.each(linked)(
    "give no second card when the column changes elsewhere, $syntax",
    async (each) => {
      const session = await openDescription(each);
      session.type(each.content);
      await stayAfterReload(session);
      const text = session
        .plan()
        .replace(/^.*Buy paint.*$/m, (line) => `${line}\n${line.replace("Buy paint", "Theirs")}`);
      session.tw.wiki.addTiddler({ title: "Plan", tags: "$:/tags/Board", type: each.type, text });
      session.type(" zzlater");
      await session.close();
      expect(copies(session.plan(), each.card)).toBe(1);
      expect(copies(session.plan(), "Theirs")).toBe(1);
      expect(copies(session.plan(), "zzlater")).toBe(1);
    },
    60000,
  );

  it.each(BOARDS)(
    "repeat no column for a heading and an unclosed code fence, $syntax",
    async (each) => {
      const content =
        each.syntax === "wikitext" ? "<p>zzintro</p><h2>zzHead</h2><p>```</p>" : "zzintro\n\n## zzHead\n\n\\```";
      const { tw, iframeWin, type, field, plan } = await openDescription(each);
      type(content);
      reload(iframeWin, true);
      await new Promise((resolve) => setTimeout(resolve, 200));
      reload(iframeWin, true);
      tw.wiki.addTiddler({ title: "$:/StoryList", list: [] });
      await waitFor(() => expect(field() === null && !tw.syncer.isDirty()).toBe(true), { timeout: 5000 });
      for (const word of ["zzintro", "zzHead", "Done", "Buy paint"]) expect(copies(plan(), word)).toBe(1);
    },
    60000,
  );

  it.each(linked)(
    "are taken back in one step of Undo, $syntax",
    async (each) => {
      const session = await openDescription(each);
      const { user, iframeDoc, plan } = session;
      session.type(each.content);
      await stayAfterReload(session);
      session.type(" zzlater");
      await session.close();
      const board = iframeDoc.querySelector<HTMLElement>(".tiddly-board")!;
      await user.click(within(board).getAllByRole("button", { name: "Undo" })[0]);
      await waitFor(() => expect(plan()).toBe(each.text));
    },
    60000,
  );

  it("do not take the cursor from elsewhere when a save changes the editor", async () => {
    const { iframeWin, iframeDoc, type, field } = await openDescription();
    type("<ul><li><p>[[zzCard]]</p></li></ul>");
    const other = iframeDoc.body.appendChild(iframeDoc.createElement("input"));
    other.focus();
    iframeWin.dispatchEvent(new (iframeWin as unknown as typeof window).Event("tiddly:save-now"));
    await waitFor(() => expect(field()?.textContent).toBe(""));
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(iframeDoc.activeElement === other).toBe(true);
  }, 60000);

  it("leave the editor alone when the board holds the words as typed", async () => {
    const { iframeWin, tw, type, field, plan } = await openDescription();
    type("Max three");
    await waitFor(() => expect(plan()).toContain("Max three"), { timeout: 4000 });
    field()!.editor!.commands.setTextSelection(3);
    const [temp] = tw.wiki.filterTiddlers("[prefix[$:/temp/tiddly-board/]]");
    const changes = tw.wiki.getChangeCount(temp);
    const { doc, selection } = field()!.editor!.state;
    iframeWin.dispatchEvent(new (iframeWin as unknown as typeof window).Event("tiddly:save-now"));
    reload(iframeWin, true);
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(tw.wiki.getChangeCount(temp)).toBe(changes);
    expect(field()!.editor!.state.doc).toBe(doc);
    expect(field()!.editor!.state.selection).toBe(selection);
  }, 60000);
});
