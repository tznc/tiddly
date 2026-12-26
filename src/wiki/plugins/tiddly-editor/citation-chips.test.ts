import { Editor as TiptapEditor } from "@tiptap/core";
import StarterKit from "@tiptap/starter-kit";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { CiteItem, CiteRendered } from "../../bridge";
import { citationRanges, createCitationChipsExtension } from "./citation-chips";

const render = vi.fn(
  async (groups: CiteItem[][]): Promise<CiteRendered> => ({
    citations: groups.map(
      (group) => `<span class="citation">(${group.map((item) => item.key).join("; ")} 2024)</span>`,
    ),
    bibliography: [],
    missing: [],
    warning: null,
  }),
);

let editor: TiptapEditor | null = null;
afterEach(() => {
  editor?.destroy();
  editor = null;
  render.mockClear();
});

const makeEditor = (content: string) => {
  editor = new TiptapEditor({
    extensions: [StarterKit, createCitationChipsExtension({ render, delayMs: 0 })],
    content: `<p>${content}</p>`,
  });
  return editor;
};

const chips = (target: TiptapEditor) =>
  [...target.view.dom.querySelectorAll(".tiddly-cite-chip")].map((chip) => chip.textContent);

describe("citationRanges", () => {
  it("finds each citation with its document positions", () => {
    const target = makeEditor("See [@a; @b] and @c.");
    const ranges = citationRanges(target.state.doc);
    expect(ranges.map((range) => [range.source, target.state.doc.textBetween(range.from, range.to)])).toEqual([
      ["[@a; @b]", "[@a; @b]"],
      ["@c", "@c"],
    ]);
  });

  it("skips inline code and code blocks", () => {
    const target = makeEditor("<code>[@a]</code> then @b</p><pre><code>@c and [@d]</code></pre><p>");
    expect(citationRanges(target.state.doc).map((range) => range.source)).toEqual(["@b"]);
  });
});

describe("citation chips", () => {
  it("shows formatted citations in place of the Pandoc source, in one render call", async () => {
    const target = makeEditor("See [@a; @b] and [@c].");
    await vi.waitFor(() => expect(chips(target)).toEqual(["(a; b 2024)", "(c 2024)"]));
    expect(render).toHaveBeenCalledTimes(1);
    expect(render).toHaveBeenCalledWith([[{ key: "a" }, { key: "b" }], [{ key: "c" }]]);
    const hidden = [...target.view.dom.querySelectorAll<HTMLElement>(".tiddly-cite-source")];
    expect(hidden.map((element) => element.textContent)).toEqual(["[@a; @b]", "[@c]"]);
  });

  it("shows the source again while the cursor is inside a citation", async () => {
    const target = makeEditor("See [@a] here.");
    await vi.waitFor(() => expect(chips(target)).toEqual(["(a 2024)"]));
    const [range] = citationRanges(target.state.doc);
    target.commands.setTextSelection(range.from + 2);
    expect(chips(target)).toEqual([]);
    expect(target.view.dom.querySelector(".tiddly-cite-source")).toBeNull();
  });

  it("never changes the saved text", async () => {
    const target = makeEditor("See [@a] here.");
    await vi.waitFor(() => expect(chips(target)).toEqual(["(a 2024)"]));
    expect(target.getText()).toBe("See [@a] here.");
  });

  it("leaves a bare @word that is not a source as plain text", async () => {
    render.mockImplementationOnce(async () => ({
      citations: ["(everyone?)"],
      bibliography: [],
      missing: ["everyone"],
      warning: null,
    }));
    const target = makeEditor("Hello @everyone.");
    await vi.waitFor(() => expect(render).toHaveBeenCalled());
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(chips(target)).toEqual([]);
  });
});
