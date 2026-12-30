import { describe, expect, it, vi } from "vitest";
import { installNoteWindow } from "./note-window";

const STORY = "$:/StoryList";
const HIDDEN = "$:/state/tiddly-shell/hidden-buttons";
const CORE_EXPORT = "$:/core/ui/Buttons/export-tiddler";

const start = (shell: { note?: string; canOpenWindows: boolean }) => {
  const tiddlers = new Map<string, Record<string, unknown>>();
  const listeners: ((changes: Record<string, unknown>) => void)[] = [];
  const tw = {
    hooks: { addHook: (_name: string, callback: () => void) => callback() },
    rootWidget: { eventListeners: {} as Record<string, ((event: { tiddlerTitle?: string }) => void)[]> },
    wiki: {
      addTiddler: (fields: { title: string }) => void tiddlers.set(fields.title, { ...fields }),
      getTiddler: (title: string) => (tiddlers.has(title) ? { fields: tiddlers.get(title)! } : undefined),
      getTiddlerList: (title: string) => (tiddlers.get(title)?.list as string[]) ?? [],
      addEventListener: (_type: "change", listener: (changes: Record<string, unknown>) => void) =>
        void listeners.push(listener),
    },
  };
  const openWindow = vi.fn();
  const closeWindow = vi.fn();
  installNoteWindow(tw, { ...shell, openWindow, closeWindow });
  const show = (...list: string[]) => {
    tw.wiki.addTiddler({ title: STORY, list } as { title: string });
    for (const listener of listeners) listener({ [STORY]: {} });
  };
  return { tw, tiddlers, openWindow, closeWindow, show, story: () => tw.wiki.getTiddlerList(STORY) };
};

describe("open in new window", () => {
  it("asks the app for a window, in place of the browser window of TiddlyWiki", () => {
    const { tw, openWindow } = start({ canOpenWindows: true });
    tw.rootWidget.eventListeners["tm-open-window"].forEach((listener) => listener({ tiddlerTitle: "Ana" }));
    expect(openWindow).toHaveBeenCalledExactlyOnceWith("Ana");
    expect(tw.wiki.getTiddlerList(HIDDEN)).toEqual([CORE_EXPORT]);
  });

  it("is not offered where the app cannot open windows", () => {
    const { tw } = start({ canOpenWindows: false });
    expect(tw.wiki.getTiddlerList(HIDDEN)).toEqual([CORE_EXPORT, "$:/core/ui/Buttons/open-window"]);
  });
});

describe("a window for one note", () => {
  const noteWindow = () => {
    const opened = start({ note: "Ana", canOpenWindows: true });
    opened.show("Ana");
    return opened;
  };

  it("closes with its note", () => {
    const { closeWindow, show } = noteWindow();
    expect(closeWindow).not.toHaveBeenCalled();
    show();
    expect(closeWindow).toHaveBeenCalledOnce();
  });

  it("stays open while the note is edited and renamed", () => {
    const { tw, closeWindow, openWindow, show, story } = noteWindow();
    tw.wiki.addTiddler({ title: "Draft of 'Ana'", "draft.of": "Ana" } as { title: string });
    show("Draft of 'Ana'");
    show("Ana Maria");
    expect(story()).toEqual(["Ana Maria"]);
    expect(openWindow).not.toHaveBeenCalled();
    expect(closeWindow).not.toHaveBeenCalled();
  });

  it("opens the first link in another window, when the story did not change at start", () => {
    const { openWindow, show, story } = start({ note: "Ana", canOpenWindows: true });
    show("Le Guin", "Ana");
    expect(openWindow).toHaveBeenCalledExactlyOnceWith("Le Guin");
    expect(story()).toEqual(["Ana"]);
  });

  it("opens a link in another window", () => {
    const { openWindow, show, story } = noteWindow();
    show("Ana", "Le Guin");
    expect(openWindow).toHaveBeenCalledExactlyOnceWith("Le Guin");
    expect(story()).toEqual(["Ana"]);
  });
});
