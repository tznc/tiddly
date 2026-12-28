import { EditorContent, useEditor, type Editor } from "@tiptap/react";
import { TextSelection } from "@tiptap/pm/state";
import StarterKit from "@tiptap/starter-kit";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import { userEvent } from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { WIKITEXT_SLASH_ITEMS } from "./Editor";
import { OutlineBlock } from "./wikitext/nodes/outlineBlock";

type Fields = Record<string, unknown> & { title: string };
const store = new Map<string, { fields: Fields }>();
let editor: Editor;

function Note() {
  editor = useEditor({ extensions: [StarterKit, OutlineBlock.configure({ tiddlerTitle: "Host" })] })!;
  return <EditorContent editor={editor} />;
}

async function slashOutline(): Promise<void> {
  render(<Note />);
  editor.view.focus();
  const outline = WIKITEXT_SLASH_ITEMS.find((item) => item.id === "outlineBlock")!;
  outline.run(editor, { from: 1, to: 1 });
}

describe("typing after /outline", () => {
  beforeEach(() => {
    store.set("Host", { fields: { title: "Host" } });
    vi.stubGlobal("$tw", {
      Tiddler: class {
        fields: Fields;
        constructor(...parts: ({ fields?: Fields } & Record<string, unknown>)[]) {
          this.fields = Object.assign({}, ...parts.map((part) => part?.fields ?? part));
        }
      },
      wiki: {
        getTiddler: (title: string) => store.get(title),
        getTiddlerList: (title: string) =>
          store.get(title)?.fields.list ? String(store.get(title)!.fields.list).split(" ") : [],
        getTiddlerText: () => "",
        tiddlerExists: (title: string) => store.has(title),
        filterTiddlers: () => [...store.keys()],
        addTiddler: (tiddler: { fields: Fields }) => store.set(tiddler.fields.title, tiddler),
        addEventListener: () => {},
        removeEventListener: () => {},
      },
    });
  });

  afterEach(() => {
    cleanup();
    store.clear();
    vi.unstubAllGlobals();
  });

  it("adds the first line and types into it", async () => {
    await slashOutline();
    const line = (await waitFor(() => screen.getByPlaceholderText("Untitled"))) as HTMLInputElement;
    await waitFor(() => expect(document.activeElement).toBe(line));

    await userEvent.keyboard("Buy");
    expect(line.value).toBe("Buy");
    expect(editor.getJSON().content?.[0]?.type).toBe("outlineBlock");
  });

  it("types after an outline that has lines, not into a line", async () => {
    store.set("Host", { fields: { title: "Host", list: "one two" } });
    store.set("one", { fields: { title: "one" } });
    store.set("two", { fields: { title: "two" } });
    await slashOutline();
    await waitFor(() => screen.getByDisplayValue("one"));
    await new Promise((resolve) => setTimeout(resolve, 50));

    expect(document.activeElement).toBe(editor.view.dom);
    const { selection } = editor.state;
    expect(selection).toBeInstanceOf(TextSelection);
    expect(selection.from).toBeGreaterThan(0);
    expect(editor.getJSON().content?.map((node) => node.type)).toEqual(["outlineBlock", "paragraph"]);
    expect(store.get("Host")!.fields.list).toBe("one two");
  });
});
