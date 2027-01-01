import { describe, expect, it, vi } from "vitest";
import { installNoteLinks } from "./note-links";

const STORY = "$:/StoryList";

const setUp = (open: string[]) => {
  const stories: string[][] = [];
  const send: { shell: (message: Record<string, unknown>) => void } = { shell: () => {} };
  const listeners = new Set<() => void>();
  const tw = {
    syncer: undefined as { tiddlerInfo: Record<string, unknown> } | undefined,
    utils: {
      getLocationPath: () => "about:srcdoc",
      decodeURIComponentSafe: decodeURIComponent,
      parseStringArray: (text: string) =>
        text.match(/(?<!\S)\[\[.+?\]\](?!\S)|\S+/g)?.map((t) => t.replace(/^\[\[(.+)\]\]$/, "$1")) ?? [],
    },
    wiki: {
      addTiddler: vi.fn((fields: { list: string[] }) => stories.push(fields.list)),
      addToHistory: vi.fn(),
      getTiddlerList: () => open,
      getTiddlerText: (_: string, fallback = "") => fallback,
      addEventListener: (_: "change", listener: () => void) => listeners.add(listener),
      removeEventListener: (_: "change", listener: () => void) => listeners.delete(listener),
    },
  };
  const post = vi.fn();
  const address: { current?: string } = {};
  installNoteLinks(tw, {
    address: () => address.current,
    onMessage: (handler) => {
      send.shell = handler;
    },
    post,
  });
  const loadStory = () => {
    tw.syncer = { tiddlerInfo: { [STORY]: {} } };
    for (const listener of listeners) listener();
  };
  const openLink = (hash: string) => send.shell({ type: "tiddly:open-notes", hash });
  return { address, loadStory, openLink, post, send, stories, tw };
};

describe("links to notes", () => {
  it("copies the address of the wiki, not of its iframe", () => {
    const { address, tw } = setUp([]);
    expect(tw.utils.getLocationPath()).toBe("about:srcdoc");
    address.current = "tiddly://local/desktop-1";
    expect(tw.utils.getLocationPath()).toBe("tiddly://local/desktop-1");
  });

  it("brings an open note of a link to the top", () => {
    const { openLink, stories, tw } = setUp(["A", "B", "C"]);
    tw.wiki.getTiddlerText = () => "top";
    openLink("#C");
    expect(stories).toEqual([["C", "A", "B"]]);
  });

  it("asks for the notes of a link only once TiddlyWiki has opened its own", () => {
    const { loadStory, post, send } = setUp([]);
    send.shell({ type: "tiddly:notes-waiting" });
    expect(post).not.toHaveBeenCalled();
    loadStory();
    loadStory();
    expect(post).toHaveBeenCalledTimes(1);
    expect(post).toHaveBeenCalledWith({ type: "tiddly:request-notes" });
    send.shell({ type: "tiddly:notes-waiting" });
    expect(post).toHaveBeenCalledTimes(2);
  });

  it("opens a permalink's note above the open notes, and shows one that is open where it is", () => {
    const { openLink, stories, tw } = setUp(["Ana", "Le Guin"]);
    openLink("#Reading%20list");
    openLink("#Le%20Guin");
    expect(stories).toEqual([
      ["Reading list", "Ana", "Le Guin"],
      ["Ana", "Le Guin"],
    ]);
    expect(tw.wiki.addToHistory).toHaveBeenLastCalledWith("Le Guin");
  });

  it("opens a permaview's notes in place of the open notes", () => {
    const { openLink, stories } = setUp(["Old"]);
    openLink(`#Ana:${encodeURIComponent("[[Reading list]] Ana")}`);
    expect(stories).toEqual([["Reading list", "Ana"]]);
  });

  it("reads the notes as titles, so a link cannot run a filter", () => {
    const { openLink, stories } = setUp([]);
    openLink(`#Ana:${encodeURIComponent("[tag[secret]]")}`);
    expect(stories).toEqual([["Ana", "[tag[secret]]"]]);
  });

  it("leaves the graph page, which allows no other note beside it", () => {
    const { openLink, stories } = setUp(["$:/plugins/tiddly-app-graph/ui/GraphView"]);
    openLink("#Ana");
    expect(stories).toEqual([["Ana"]]);
  });

  it("ignores a link without a note", () => {
    const { openLink, stories } = setUp([]);
    openLink("#");
    expect(stories).toEqual([]);
  });
});
