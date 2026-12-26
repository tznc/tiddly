import { afterEach, describe, expect, it, vi } from "vitest";

import { openNote } from "./open-note";

const GRAPH = "$:/plugins/tiddly-graph/ui/GraphView";

const setup = (story: string[]) => {
  const navigateTiddler = vi.fn((title: string) => {
    const frame = document.createElement("div");
    frame.className = "tc-tiddler-frame";
    frame.dataset.tiddlerTitle = title;
    document.body.append(frame);
  });
  const invokeHook = vi.fn((_name: string, event: { navigateTo: string }) => event);
  vi.stubGlobal("$tw", {
    Story: class {
      navigateTiddler = navigateTiddler;
    },
    hooks: { invokeHook },
    wiki: { getTiddlerList: () => story },
    utils: { nextTick: (run: () => void) => run() },
  });
  const scrolled: (string | undefined)[] = [];
  Element.prototype.scrollIntoView = function (this: HTMLElement) {
    scrolled.push(this.dataset.tiddlerTitle);
  };
  return { navigateTiddler, invokeHook, scrolled };
};

describe("openNote", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    document.body.innerHTML = "";
  });

  it("opens a note as a link does and scrolls to it", () => {
    const { navigateTiddler, invokeHook, scrolled } = setup(["Other"]);
    openNote('Say "hi"');
    expect(invokeHook).toHaveBeenCalledWith("th-navigating", { navigateTo: 'Say "hi"' });
    expect(navigateTiddler).toHaveBeenCalledWith('Say "hi"');
    expect(scrolled).toEqual(['Say "hi"']);
  });

  it("scrolls to the note that a hook opens instead", () => {
    const { invokeHook, scrolled } = setup([]);
    invokeHook.mockReturnValue({ navigateTo: "Home" });
    openNote("Plan");
    expect(scrolled).toEqual(["Home"]);
  });

  it("asks the shell to leave the graph", () => {
    const { navigateTiddler } = setup([GRAPH]);
    const solo = vi.fn();
    window.addEventListener("tiddly-shell:navigate-open-solo", solo, { once: true });
    openNote("Plan");
    expect((solo.mock.calls[0]?.[0] as CustomEvent | undefined)?.detail).toEqual({ title: "Plan" });
    expect(navigateTiddler).not.toHaveBeenCalled();
  });
});
