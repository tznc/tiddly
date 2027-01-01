import { Editor as TiptapEditor } from "@tiptap/core";
import { Node as PmNode } from "@tiptap/pm/model";
import StarterKit from "@tiptap/starter-kit";
import { afterEach, describe, expect, it, vi } from "vitest";

import { findCitations } from "../tiddly-cite/citations";
import { citationRanges, createCitationChipsExtension } from "./citation-chips";
import { EmbedChips } from "./embed-chips";

vi.mock("../tiddly-cite/citations", async (original) => {
  const real = await original<typeof import("../tiddly-cite/citations")>();
  return { ...real, findCitations: vi.fn(real.findCitations) };
});

let editor: TiptapEditor;
afterEach(() => {
  editor.destroy();
  vi.restoreAllMocks();
});

const long = (middle = "") =>
  Array.from({ length: 200 }, (_, i) => `<p>Paragraph ${i} ${i === 100 ? middle : ""}</p>`).join("");

const make = (content: string) => {
  editor = new TiptapEditor({
    extensions: [
      StarterKit,
      createCitationChipsExtension({ render: () => new Promise(() => undefined), delayMs: 100000 }),
      EmbedChips,
    ],
    content,
  });
  return editor;
};

const sources = () => citationRanges(editor.state.doc).map((range) => range.source);

describe("a long note", () => {
  it("is not scanned again when the cursor moves", () => {
    make(long("see [@a]"));
    sources();
    vi.mocked(findCitations).mockClear();
    const resolved = vi.spyOn(PmNode.prototype, "resolve");
    for (let pos = 1; pos <= 5; pos++) editor.commands.setTextSelection(pos);
    expect(findCitations).not.toHaveBeenCalled();
    expect(resolved.mock.calls.length).toBeLessThan(100);
  });

  it("is scanned only where it changed when a key is typed", () => {
    make(long("see [@a]"));
    sources();
    vi.mocked(findCitations).mockClear();
    editor.commands.insertContentAt(1, "x");
    expect(sources()).toEqual(["[@a]"]);
    expect(findCitations).toHaveBeenCalledTimes(1);
  });

  it("finds each citation at its place after edits above, inside and undo", () => {
    make(long("see [@a] and @b"));
    const places = () =>
      citationRanges(editor.state.doc).map((range) => editor.state.doc.textBetween(range.from, range.to));
    expect(places()).toEqual(["[@a]", "@b"]);
    editor.commands.insertContentAt(0, "<p>above [@c]</p>");
    expect(places()).toEqual(["[@c]", "[@a]", "@b"]);
    const [, a] = citationRanges(editor.state.doc);
    editor.commands.insertContentAt(a.from + 2, "z");
    expect(places()).toEqual(["[@c]", "[@za]", "@b"]);
    editor.commands.undo();
    expect(places()).toEqual(["[@c]", "[@a]", "@b"]);
  });
});
