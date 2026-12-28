import { act, cleanup, render } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import Editor from "./Editor";

const NOTES = [
  [
    "wikitext",
    undefined,
    "[[Plain note]] [[Trip ideas]] [[$:/core/ui/About]] [[web|https://example.com]] and ''[[Packing list]]''",
  ],
  [
    "Markdown",
    "text/x-markdown",
    "[Plain note](#Plain%20note) [Trip ideas](#Trip%20ideas) [$:/core/ui/About](#$:/core/ui/About) " +
      "[web](https://example.com) and **[Packing list](#Packing%20list)**",
  ],
] as const;

describe.each(NOTES)("links to missing notes in a %s note", (_kind, type, text) => {
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it("marks them, follows the wiki, and leaves the text alone", async () => {
    const fields = { title: "Note", text, ...(type ? { type } : {}) };
    const notes = new Set(["Note", "Plain note", "$:/core/ui/About"]);
    const listeners = new Set<() => void>();
    const saved = vi.fn();
    vi.stubGlobal("$tw", {
      Wiki: { parsers: {} },
      utils: { isLinkExternal: (to: string) => to.startsWith("https:"), decodeURIComponentSafe: decodeURIComponent },
      Tiddler: class {},
      wiki: {
        getTiddler: (title: string) => (notes.has(title) ? { fields } : undefined),
        addTiddler: saved,
        addEventListener: (_type: string, listener: () => void) => listeners.add(listener),
        removeEventListener: (_type: string, listener: () => void) => listeners.delete(listener),
      },
    });
    const { container, unmount } = render(<Editor tiddler={{ fields }} tiddlerTitle="Note" />);
    const missing = () =>
      [...container.querySelectorAll("a")].filter((a) => a.querySelector(".tiddly-missing-link")).map((a) => a.text);
    const change = (edit: () => void) =>
      act(() => {
        edit();
        listeners.forEach((listener) => listener());
      });

    expect(missing()).toEqual(["Trip ideas", "Packing list"]);
    change(() => notes.add("Trip ideas"));
    expect(missing()).toEqual(["Packing list"]);
    change(() => notes.delete("Plain note"));
    expect(missing()).toEqual(["Plain note", "Packing list"]);
    expect(saved).not.toHaveBeenCalled();

    unmount();
    await vi.waitFor(() => expect(listeners.size).toBe(0));
  });
});
