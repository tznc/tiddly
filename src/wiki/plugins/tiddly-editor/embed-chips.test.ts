import { Editor, Node } from "@tiptap/core";
import StarterKit from "@tiptap/starter-kit";
import { afterEach, describe, expect, it, vi } from "vitest";

import { EmbedChips } from "./embed-chips";
import { noteClickEvents } from "./link-popover";

let editor: Editor;
afterEach(() => {
  editor.destroy();
  vi.unstubAllGlobals();
});

const chips = (content: string, nodes: Node[] = []) => {
  vi.stubGlobal("$tw", {
    wiki: {
      getTiddler: (title: string) =>
        title === "Sketch" ? { fields: { type: "application/vnd.excalidraw+json" } } : undefined,
    },
  });
  editor = new Editor({
    element: document.body.appendChild(document.createElement("div")),
    extensions: [StarterKit, EmbedChips, ...nodes],
    content,
  });
  editor.commands.setTextSelection(1);
  return Array.from(editor.view.dom.querySelectorAll(".tiddly-embed-chip"), (chip) => chip.textContent);
};

describe("embed chips", () => {
  it("shows the note's name for {{Title}} in a list or quote", () => {
    expect(
      chips("<p>Top</p><ul><li><p>Plan {{Plain note}}</p></li></ul><blockquote><p>{{Other}}</p></blockquote>"),
    ).toEqual(["Plain note", "Other"]);
    expect(editor.getText()).toContain("{{Plain note}}");
  });

  it.each(["quoteblock", "definitionTerm", "definitionItem"])("shows the name in a %s", (name) => {
    const Block = Node.create({
      name,
      group: "block",
      content: "inline*",
      parseHTML: () => [{ tag: "aside" }],
      renderHTML: () => ["aside", 0],
    });
    expect(chips("<p>Top</p><aside>{{Plain note}}</aside>", [Block])).toEqual(["Plain note"]);
  });

  it("leaves source text outside them, in code, and for drawings, templates, fields, filters and clozes", () => {
    const item = (text: string) => `<li><p>${text}</p></li>`;
    const sources = [
      "{{Sketch}}",
      "{{A||Template}}",
      "{{A!!field}}",
      "{{A##index}}",
      "{{{ [tag[x]] }}}",
      "{{c1::cell}}",
      "<code>{{Code}}</code>",
    ];
    expect(chips(`<p>{{Top}}</p><ul>${sources.map(item).join("")}</ul><pre><code>{{Block}}</code></pre>`)).toEqual([]);
  });

  it("looks up the place of a text only when it has braces, so that a long table stays quick to type in", () => {
    const items = Array.from({ length: 50 }, (_, row) => `<li><p>row ${row} {a} c{1}</p></li>`).join("");
    expect(chips(`<ul>${items}<li><p>{{Plain note}}</p></li></ul>`)).toEqual(["Plain note"]);
    const resolve = vi.spyOn(editor.state.doc, "resolve");
    editor.view.updateState(editor.state);
    expect(resolve).toHaveBeenCalledTimes(1);
  });

  it("gives the source back while the cursor touches it", () => {
    chips("<ul><li><p>{{Plain note}}</p></li></ul>");
    editor.commands.setTextSelection(4);
    expect(editor.view.dom.querySelector(".tiddly-embed-chip")).toBeNull();
  });

  it("opens the note on a Mod+click, and keeps the chip", () => {
    chips("<p>Top</p><ul><li><p>{{Plain note}}</p></li></ul>");
    const chip = editor.view.dom.querySelector(".tiddly-embed-chip")!;
    const opened = vi.fn();
    const events = noteClickEvents(false, opened);
    for (const held of [{ ctrlKey: true }, { metaKey: true }]) {
      const press = new MouseEvent("mousedown", { bubbles: true, cancelable: true, ...held });
      chip.dispatchEvent(press);
      expect(editor.view.dom.querySelector(".tiddly-embed-chip")).toBe(chip);
      const click = new MouseEvent("click", { bubbles: true, cancelable: true, ...held });
      Object.defineProperty(click, "target", { value: chip });
      expect(events.click(editor.view, click)).toBe(true);
    }
    expect(opened.mock.calls).toEqual([["Plain note"], ["Plain note"]]);
    const plain = new MouseEvent("click", { bubbles: true });
    Object.defineProperty(plain, "target", { value: chip });
    expect(events.click(editor.view, plain)).toBe(false);
  });
});
