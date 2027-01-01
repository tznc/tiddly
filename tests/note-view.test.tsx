import { render, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import App from "../src/App";
import { TestWiki } from "./test-utils";

const INSIDE = "$:/config/Navigation/openLinkFromInsideRiver";
const OUTSIDE = "$:/config/Navigation/openLinkFromOutsideRiver";
const FOCUSED = "$:/config/Tiddly/FocusedNote";

const LINKS = `<$link to="B">to B</$link> <$link to="C">to C</$link> <$link to="D">to D</$link>
<$button><$action-sendmessage $message="tm-new-tiddler"/>add</$button>`;

describe("note viewing style", () => {
  let wiki: TestWiki | undefined;

  afterEach(() => {
    wiki?.disposeWikiShellIframe();
    wiki = undefined;
    delete window.__TIDDLY_NOTE__;
    delete window.__TIDDLY_NOTE_WINDOWS__;
  });

  async function openStory(config: Record<string, string> = {}, noteWindow?: string) {
    render(<App />);
    wiki = new TestWiki();
    const { iframeBody, iframeQueries, iframeDoc, iframeWin, user } = await wiki.open({
      note: noteWindow && "GettingStarted",
    });
    const { $tw } = iframeWin as Window & { $tw?: any };
    const scrolled = vi.fn();
    (iframeWin as unknown as typeof globalThis).HTMLElement.prototype.scrollIntoView = function (this: Element) {
      scrolled(this.getAttribute("data-tiddler-title"));
    };
    const card = (title: string) => iframeBody.querySelector<HTMLElement>(`[data-tiddler-title="${title}"]`);
    const story = () => $tw.wiki.getTiddlerList("$:/StoryList") as string[];
    const shown = () =>
      Array.from(iframeDoc.querySelectorAll(".tc-tiddler-frame"), (frame) => frame.getAttribute("data-tiddler-title"));

    $tw.wiki.addTiddler({ title: "$:/StoryList", list: [] });
    for (const [title, text] of Object.entries(config)) $tw.wiki.addTiddler({ title, text });
    for (const title of ["A", "B", "C", "D"])
      $tw.wiki.addTiddler({ title, text: title === "A" ? LINKS : `${title} body` });
    const notes = noteWindow === undefined ? ["A", "B", "C"] : [noteWindow];
    $tw.wiki.addTiddler({ title: "$:/StoryList", list: notes });
    await waitFor(() => expect(card("A")?.textContent).toContain("to C"));
    await waitFor(() => expect(shown()).toEqual(notes));
    const startAbove = (title: string, top: number) => {
      card(title)!.getBoundingClientRect = () => ({ top }) as DOMRect;
    };

    const follow = async (label: string) => {
      const link = [...card("A")!.querySelectorAll<HTMLElement>("a, button")].find((el) => el.textContent === label)!;
      await user.click(link);
    };
    const river = () => iframeDoc.querySelector("main")!;
    return {
      $tw,
      iframeBody,
      iframeQueries,
      iframeDoc,
      iframeWin,
      user,
      card,
      story,
      shown,
      follow,
      scrolled,
      river,
      startAbove,
    };
  }

  it("moves an open note to the top by default, and keeps every open card", async () => {
    const { card, story, shown, follow, river } = await openStory();
    const before = ["A", "B", "C"].map(card);
    river().scrollTop = 300;

    await follow("to C");

    await waitFor(() => expect(shown()).toEqual(["C", "A", "B"]));
    expect(story()).toEqual(["C", "A", "B"]);
    ["A", "B", "C"].forEach((title, i) => expect(card(title)).toBe(before[i]));
    await waitFor(() => expect(river().scrollTop).toBe(0));

    await follow("to D");
    await waitFor(() => expect(shown()).toEqual(["D", "C", "A", "B"]));
  });

  it("does not scroll when the note is already at the top", async () => {
    const { $tw, shown, river } = await openStory();
    river().scrollTop = 300;

    $tw.wiki.addToHistory("A");
    await new Promise((resolve) => setTimeout(resolve, 600));

    expect(shown()).toEqual(["A", "B", "C"]);
    expect(river().scrollTop).toBe(300);
  });

  it("puts a new note first by default", async () => {
    const { story, follow } = await openStory();

    await follow("add");

    await waitFor(() => expect(story()).toHaveLength(4));
    expect(story().slice(1)).toEqual(["A", "B", "C"]);
  });

  it("adds notes at the bottom and scrolls to them in the bottom style", async () => {
    const { story, shown, follow, scrolled } = await openStory({ [INSIDE]: "bottom", [OUTSIDE]: "bottom" });

    await follow("to D");
    await waitFor(() => expect(shown()).toEqual(["A", "B", "C", "D"]));
    await waitFor(() => expect(scrolled).toHaveBeenLastCalledWith("D"));

    await follow("to B");
    await waitFor(() => expect(scrolled).toHaveBeenLastCalledWith("B"));
    expect(story()).toEqual(["A", "B", "C", "D"]);

    await follow("add");
    await waitFor(() => expect(story()).toHaveLength(5));
    expect(story().slice(0, 4)).toEqual(["A", "B", "C", "D"]);
  });

  it("shows one note in the focused style, and the one seen before it after a close", async () => {
    const { $tw, iframeBody, story, follow } = await openStory({ [FOCUSED]: "yes" });
    const focused = () => iframeBody.classList.contains("tiddly-focused-note");
    await waitFor(() => expect(focused()).toBe(true));

    await follow("to C");
    await waitFor(() => expect(story()).toEqual(["C", "A", "B"]));
    $tw.wiki.addTiddler({ title: "$:/StoryList", list: story().slice(1) });
    expect(story()[0]).toBe("A");

    $tw.wiki.addTiddler({ title: FOCUSED, text: "no" });
    await waitFor(() => expect(focused()).toBe(false));
  });

  it("keeps TiddlyWiki's own placement for a setting that is none of the three", async () => {
    const { shown, follow } = await openStory({ [INSIDE]: "below" });

    await follow("to D");
    await waitFor(() => expect(shown()).toEqual(["A", "D", "B", "C"]));
    await follow("to C");
    await new Promise((resolve) => setTimeout(resolve, 300));
    expect(shown()).toEqual(["A", "D", "B", "C"]);
  });

  it.each([
    ["top", {}],
    ["focused", { [FOCUSED]: "yes" }],
  ])("brings the first note back into view in the %s style", async (_, config) => {
    const { $tw, river, startAbove } = await openStory(config);
    startAbove("A", -200);
    river().scrollTop = 300;

    $tw.wiki.addToHistory("A");

    await waitFor(() => expect(river().scrollTop).toBe(0));
  });

  it("moves the focus to the note a link opens in the focused style", async () => {
    const { iframeDoc, user, card, story } = await openStory({ [FOCUSED]: "yes" });
    const link = [...card("A")!.querySelectorAll<HTMLElement>("a")].find((el) => el.textContent === "to C")!;
    link.focus();

    await user.keyboard("{Enter}");

    await waitFor(() => expect(story()[0]).toBe("C"));
    await waitFor(() => expect((iframeDoc.activeElement as HTMLElement).dataset.tiddlerTitle).toBe("C"));
    expect(card("C")!.getAttribute("aria-label")).toBe("C");

    await user.tab();
    expect(card("C")!.contains(iframeDoc.activeElement)).toBe(true);
    expect(card("C")!.hasAttribute("tabindex")).toBe(false);
  });

  it("leaves the focus outside the wiki, as in the Settings dialog", async () => {
    const { $tw, iframeDoc, iframeWin, card, user } = await openStory({ [INSIDE]: "bottom", [OUTSIDE]: "bottom" });
    iframeDoc.hasFocus = () => outside.ownerDocument.activeElement !== outside;
    card("A")!.querySelector<HTMLElement>("a")!.focus();
    const outside = iframeWin.parent.document.body.appendChild(iframeWin.parent.document.createElement("button"));
    await user.click(outside);

    $tw.wiki.addTiddler({ title: "$:/StoryList", list: ["B", "A", "C"] });
    for (const title of [INSIDE, OUTSIDE]) $tw.wiki.addTiddler({ title, text: "top" });
    $tw.wiki.addTiddler({ title: FOCUSED, text: "yes" });
    $tw.wiki.addTiddler({ title: "$:/StoryList", list: ["C", "A", "B"] });

    await waitFor(() => expect(card("C")).not.toBeNull());
    await new Promise((resolve) => setTimeout(resolve, 300));
    expect(card("C")!.hasAttribute("tabindex")).toBe(false);
    outside.remove();
  });

  it.each([
    ["top", {}],
    ["focused", { [FOCUSED]: "yes" }],
  ])("opens a Ctrl-clicked link after its note without going there, %s style", async (_, config) => {
    const { $tw, story, shown, follow, user, river } = await openStory(config);
    const visited = () => $tw.wiki.getTiddlerText("$:/HistoryList", "");
    const history = visited();
    river().scrollTop = 300;
    await user.keyboard("{Control>}");

    await follow("to D");

    await waitFor(() => expect(shown()).toEqual(["A", "D", "B", "C"]));
    await follow("to C");
    await new Promise((resolve) => setTimeout(resolve, 600));
    expect(story()).toEqual(["A", "D", "B", "C"]);
    expect(river().scrollTop).toBe(300);
    expect(visited()).toBe(history);

    $tw.wiki.addTiddler({ title: "$:/StoryList", list: ["B", "A", "C"] });
    await waitFor(() => expect(shown()).toEqual(["B", "A", "C"]));
    await follow("to D");
    await waitFor(() => expect(shown()).toEqual(["B", "A", "D", "C"]));
    await user.keyboard("{/Control}");
  });

  it.each([
    ["top", {}],
    ["focused", { [FOCUSED]: "yes" }],
  ])("keeps the reader's place in a note window when a link opens another, %s style", async (_, config) => {
    const { iframeWin, follow, story, river } = await openStory(config, "A");
    const opened = vi.fn();
    const onMessage = (event: MessageEvent) => {
      if (event.data?.type === "tiddly:open-note-window") opened(event.data.title);
    };
    iframeWin.parent.addEventListener("message", onMessage);
    river().scrollTop = 300;

    await follow("to B");

    await waitFor(() => expect(opened).toHaveBeenCalledWith("B"));
    await new Promise((resolve) => setTimeout(resolve, 600));
    iframeWin.parent.removeEventListener("message", onMessage);
    expect(story()).toEqual(["A"]);
    expect(river().scrollTop).toBe(300);
  });

  it.each([
    ["top", {}],
    ["focused", { [FOCUSED]: "yes" }],
  ])("keeps the note you are on in view after a change from bottom to %s", async (_, config) => {
    const { $tw, story, follow } = await openStory({ [INSIDE]: "bottom", [OUTSIDE]: "bottom" });
    await follow("to C");
    await waitFor(() => expect($tw.wiki.getTiddlerText("$:/HistoryList")).toContain('"C"'));
    expect(story()).toEqual(["A", "B", "C"]);

    for (const [title, text] of Object.entries(config)) $tw.wiki.addTiddler({ title, text });
    $tw.wiki.addTiddler({ title: INSIDE, text: "top" });
    $tw.wiki.addTiddler({ title: OUTSIDE, text: "top" });

    await waitFor(() => expect(story()).toEqual(["C", "A", "B"]));
  });

  it("goes back to the place kept on the All page in the bottom style", async () => {
    const { $tw, card, shown, scrolled, river, iframeWin } = await openStory({
      [INSIDE]: "bottom",
      [OUTSIDE]: "bottom",
    });
    const ALL = "$:/plugins/tiddly-app-all/ui/AllView";
    const open = (title: string) => new $tw.Story().navigateTiddler(title);
    let above = 0;
    Object.defineProperty((iframeWin as unknown as typeof globalThis).HTMLElement.prototype, "offsetTop", {
      configurable: true,
      get(this: HTMLElement) {
        return this.tagName === "SECTION" ? above : 0;
      },
    });
    open(ALL);
    $tw.wiki.addToHistory(ALL);
    await waitFor(() => expect(card(ALL)?.querySelector("section button[aria-expanded]")).not.toBeNull());
    await waitFor(() => expect(scrolled).toHaveBeenLastCalledWith(ALL));
    river().scrollTop = 300;
    river().dispatchEvent(new (iframeWin as unknown as typeof globalThis).Event("scroll"));
    $tw.wiki.addTiddler({ title: "$:/StoryList", list: ["A", "B", "C"] });
    await waitFor(() => expect(shown()).toEqual(["A", "B", "C"]));
    scrolled.mockClear();
    river().scrollTop = 0;
    above = 500;

    open(ALL);
    $tw.wiki.addToHistory(ALL);

    await waitFor(() => expect(river().scrollTop).toBe(800));
    await new Promise((resolve) => setTimeout(resolve, 600));
    expect(scrolled).not.toHaveBeenCalled();
  });

  const TRASH = "$:/plugins/tiddly-app-trash/ui/TrashView";
  const trashed = {
    title: "$:/TiddlyTrash",
    text: JSON.stringify({ version: 1, items: { Gone: { fields: { title: "Gone", text: "x" }, trashedAt: "" } } }),
  };
  const button = async (root: Element, name: string) => {
    let found: HTMLElement | undefined;
    await waitFor(() => {
      found = [...root.querySelectorAll("button")].find((el) => (el.ariaLabel || el.textContent!.trim()) === name);
      expect(found).toBeDefined();
    });
    return found!;
  };

  it.each([
    ["a random Zettel", "random", "<$button><$action-randomzettel/>random</$button>"],
    ["a line of an outline", "Open page", "<$tiddly-bullets-outline/>"],
  ])("opens %s at the bottom in the bottom style", async (_, name, widget) => {
    const { $tw, card, story, user, scrolled } = await openStory({ [INSIDE]: "bottom", [OUTSIDE]: "bottom" });
    $tw.wiki.addTiddler({ title: "D", text: "D body", tags: "Zettel" });
    $tw.wiki.addTiddler({ title: "A", text: widget, list: "D" });

    await user.click(await button(card("A")!, name));

    await waitFor(() => expect(story()).toEqual(["A", "B", "C", "D"]));
    await waitFor(() => expect(scrolled).toHaveBeenLastCalledWith("D"));
  });

  it.each([
    ["bottom", { [INSIDE]: "bottom", [OUTSIDE]: "bottom" }, ["A", "B", "C", TRASH, "Gone"]],
    ["focused", { [FOCUSED]: "yes" }, ["Gone", "A", "B", "C", TRASH]],
  ])("keeps the Trash page on Restore and then opens the note, %s style", async (_, config, after) => {
    const { $tw, iframeBody, card, story, user } = await openStory(config);
    $tw.wiki.addTiddler(trashed);
    const open = after[0] === "Gone" ? [TRASH, "A", "B", "C"] : ["A", "B", "C", TRASH];
    $tw.wiki.addTiddler({ title: "$:/StoryList", list: open });
    await waitFor(() => expect(card(TRASH)).not.toBeNull());

    await user.click(await button(card(TRASH)!, "Restore “Gone”"));
    expect(story()).toEqual(open);
    await user.click(await button(iframeBody, "Open"));

    await waitFor(() => expect(story()).toEqual(after[0] === "Gone" ? ["Gone", ...open] : after));
  });

  it.each([
    ["top", {}],
    ["bottom", { [INSIDE]: "bottom", [OUTSIDE]: "bottom" }],
    ["focused", { [FOCUSED]: "yes" }],
  ])("opens a restored draft once, without the note, %s style", async (style, config) => {
    const { $tw, iframeBody, card, story, user } = await openStory(config);
    const DRAFT = "Draft of 'Gone'";
    const draft = { title: DRAFT, text: "unsaved words", "draft.of": "Gone", "draft.title": "Gone" };
    const item = { fields: { title: "Gone", text: "saved" }, draft, trashedAt: "" };
    $tw.wiki.addTiddler({ title: trashed.title, text: JSON.stringify({ version: 1, items: { Gone: item } }) });
    $tw.wiki.addTiddler({ title: "$:/StoryList", list: ["A", "B", "C", TRASH] });
    await waitFor(() => expect(card(TRASH)).not.toBeNull());

    await user.click(await button(card(TRASH)!, "Restore “Gone”"));
    await user.click(await button(iframeBody, "Open"));

    await waitFor(() => expect(card(DRAFT)?.textContent).toContain("unsaved words"));
    expect(story().filter((title) => title === DRAFT)).toHaveLength(1);
    expect(story()).not.toContain("Gone");
    expect(card("Gone")).toBeNull();
    expect($tw.wiki.getTiddlerData("$:/HistoryList", []).at(-1).title).toBe(DRAFT);
    expect(story()[style === "bottom" ? story().length - 1 : 0]).toBe(DRAFT);
    expect(iframeBody.classList.contains("tiddly-focused-note")).toBe(style === "focused");
  });

  it("goes back to the line kept on the Inbox page in the bottom style", async () => {
    const { $tw, card, shown, scrolled, user } = await openStory({ [INSIDE]: "bottom", [OUTSIDE]: "bottom" });
    const INBOX = "$:/plugins/tiddly-app-inbox/ui/InboxView";
    const open = () => {
      new $tw.Story().navigateTiddler(INBOX);
      $tw.wiki.addToHistory(INBOX);
    };
    open();
    const line = () => card(INBOX)?.querySelector<HTMLElement>('li[data-tiddly-title="D"]');
    await waitFor(() => expect(line()).toBeTruthy());
    await user.click(line()!.querySelector("button")!);
    await user.click(await button(line()!, "Open note"));
    $tw.wiki.addTiddler({ title: "$:/StoryList", list: ["A", "B", "C"] });
    await waitFor(() => expect(shown()).toEqual(["A", "B", "C"]));
    await waitFor(() => expect(scrolled).toHaveBeenLastCalledWith("D"));
    await new Promise((resolve) => setTimeout(resolve, 600));
    scrolled.mockClear();

    open();

    await waitFor(() => expect(card(INBOX)).not.toBeNull());
    await new Promise((resolve) => setTimeout(resolve, 600));
    expect(scrolled).not.toHaveBeenCalledWith(INBOX);
  });

  it("lets a scroll to a note move the river only", async () => {
    const { river } = await openStory();
    expect(river().closest(".tiddly-main")!.parentElement!.classList).toContain("overflow-clip");
  });

  it("names the note last gone to as the current one in the bottom style", async () => {
    const style = { [INSIDE]: "bottom", [OUTSIDE]: "bottom" };
    const { $tw, iframeBody, iframeQueries, story, shown, follow, user } = await openStory(style);
    const crumb = () => iframeBody.querySelector(".tb-crumb strong")?.textContent;
    await follow("to C");
    await follow("to D");
    await waitFor(() => expect(crumb()).toBe("D"));
    $tw.wiki.addTiddler({ title: "$:/StoryList", list: ["A", "B", "C"] });
    await waitFor(() => expect(shown()).toEqual(["A", "B", "C"]));

    await user.keyboard("{Control>}");
    await follow("to D");
    await user.keyboard("{/Control}");

    await waitFor(() => expect(story()).toEqual(["A", "B", "C", "D"]));
    await waitFor(() => expect(crumb()).toBe("C"));
    await user.keyboard("{Meta>}k{/Meta}");
    expect(await iframeQueries.findByText("This note: C")).toBeTruthy();
  });

  it("names the note, not its draft, in the top bar while it is edited", async () => {
    const { $tw, iframeBody } = await openStory({});
    const crumb = () => iframeBody.querySelector(".tb-crumb strong")?.textContent;
    const draft = { title: "Draft of 'A' by local", "draft.of": "A", "draft.title": "A" };
    $tw.wiki.addTiddler(draft);
    $tw.wiki.addTiddler({ title: "$:/StoryList", list: [draft.title] });
    await waitFor(() => expect(crumb()).toBe("A"));
    $tw.wiki.addTiddler({ ...draft, "draft.title": "Trip plan" });
    await waitFor(() => expect(crumb()).toBe("Trip plan"));
  });
});
