import { render, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import App from "../src/App";
import { TestWiki } from "./test-utils";

const INSIDE = "$:/config/Navigation/openLinkFromInsideRiver";
const OUTSIDE = "$:/config/Navigation/openLinkFromOutsideRiver";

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
    const { iframeBody, iframeDoc, iframeWin, user } = await wiki.open({ note: noteWindow && "GettingStarted" });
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
    const follow = async (label: string) => {
      const link = [...card("A")!.querySelectorAll<HTMLElement>("a, button")].find((el) => el.textContent === label)!;
      await user.click(link);
    };
    const river = () => iframeDoc.querySelector("main")!;
    return { $tw, iframeBody, iframeDoc, iframeWin, user, card, story, shown, follow, scrolled, river };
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

  it("keeps TiddlyWiki's own placement for a setting that is neither top nor bottom", async () => {
    const { shown, follow } = await openStory({ [INSIDE]: "below" });

    await follow("to D");
    await waitFor(() => expect(shown()).toEqual(["A", "D", "B", "C"]));
    await follow("to C");
    await new Promise((resolve) => setTimeout(resolve, 300));
    expect(shown()).toEqual(["A", "D", "B", "C"]);
  });

  it("brings the first note back into view", async () => {
    const { $tw, card, river } = await openStory();
    card("A")!.getBoundingClientRect = () => ({ top: -200 }) as DOMRect;
    river().scrollTop = 300;

    $tw.wiki.addToHistory("A");

    await waitFor(() => expect(river().scrollTop).toBe(0));
  });

  it("opens a Ctrl-clicked link after its note without going there", async () => {
    const { $tw, story, shown, follow, user, river } = await openStory();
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

  it("keeps the reader's place in a note window when a link opens another", async () => {
    const { iframeWin, follow, story, river } = await openStory({}, "A");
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
});
