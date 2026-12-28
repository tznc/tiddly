import { createRequire } from "node:module";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { Editor } from "@tiptap/core";
import { EditorContent, useEditor } from "@tiptap/react";
import StarterKit from "@tiptap/starter-kit";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { TranscludeBlock } from "./transcludeBlock";

type Wiki = {
  addTiddler(fields: Record<string, string>): void;
  deleteTiddler(title: string): void;
  renameTiddler(from: string, to: string): void;
};
type Tw = { boot: { boot(): void }; wiki: Wiki };

const require = createRequire(import.meta.url);
const { bootprefix } = require("tiddlywiki/boot/bootprefix.js");

const NoteWithCard = () => {
  const editor = useEditor({
    extensions: [StarterKit, TranscludeBlock],
    content: { type: "doc", content: [{ type: "transcludeBlock", attrs: { title: "Appendix" } }] },
  });
  return <EditorContent editor={editor} />;
};

describe("a transclusion card", () => {
  let wiki: Wiki;

  beforeEach(() => {
    const nodeOnly = { browser: null, boot: { argv: ["--version"] } };
    const tw = require("tiddlywiki").TiddlyWiki(bootprefix(nodeOnly)) as Tw;
    tw.boot.boot();
    (globalThis as { $tw?: Tw }).$tw = tw;
    wiki = tw.wiki;
  });

  afterEach(() => {
    cleanup();
    delete (globalThis as { $tw?: Tw }).$tw;
  });

  it("shows a note that is created, changed and deleted after the card was drawn", async () => {
    render(<NoteWithCard />);
    await screen.findByText("Missing tiddler");

    wiki.addTiddler({ title: "Appendix", text: "Field notes", type: "text/x-markdown" });
    await screen.findByText("Field notes");
    expect(screen.getByText("Markdown")).toBeTruthy();
    expect(screen.queryByText("Missing tiddler")).toBeNull();

    wiki.addTiddler({ title: "Appendix", text: "Site photos", type: "text/x-markdown" });
    await screen.findByText("Site photos");

    wiki.deleteTiddler("Appendix");
    await screen.findByText("Missing tiddler");
  });

  it("shows the note as missing once it is renamed", async () => {
    wiki.addTiddler({ title: "Appendix", text: "Field notes" });
    render(<NoteWithCard />);
    await screen.findByText("Field notes");

    wiki.renameTiddler("Appendix", "Annex");
    await waitFor(() => expect(screen.queryByText("Field notes")).toBeNull());
    expect(screen.getByText("Missing tiddler")).toBeTruthy();
  });
});

describe("a drawing in a wikitext note", () => {
  let editor: Editor;

  const NoteWithDrawing = ({ template, next }: { template: string | null; next?: boolean }) => {
    const created = useEditor({
      extensions: [StarterKit, TranscludeBlock],
      content: {
        type: "doc",
        content: [
          { type: "transcludeBlock", attrs: { title: "Drawing", template } },
          ...(next ? [{ type: "transcludeBlock", attrs: { title: "Drawing", template: "Frame" } }] : []),
        ],
      },
      onCreate: (event) => {
        editor = event.editor;
      },
    });
    return <EditorContent editor={created} />;
  };

  const select = () =>
    act(async () => {
      editor.view.focus();
      editor.commands.setNodeSelection(0);
    });

  beforeEach(() => {
    const nodeOnly = { browser: null, boot: { argv: ["--version"] } };
    const tw = require("tiddlywiki").TiddlyWiki(bootprefix(nodeOnly)) as Tw;
    tw.boot.boot();
    (globalThis as { $tw?: Tw }).$tw = tw;
    tw.wiki.addTiddler({ title: "Drawing", type: "application/vnd.excalidraw+json", text: "{}" });
  });

  afterEach(() => {
    cleanup();
    delete (globalThis as { $tw?: Tw }).$tw;
  });

  it("stays a picture with a ring when selected, and Backspace removes it", async () => {
    render(<NoteWithDrawing template={null} />);
    const preview = await screen.findByTestId("wikitext-preview");

    fireEvent.click(preview);
    await select();
    expect(screen.queryByPlaceholderText("Tiddler title")).toBeNull();
    expect(screen.getByTestId("wikitext-preview")).toBe(preview);
    expect(preview.closest('[data-block="transcludeBlock"]')!.className).toContain("ring-3");

    act(() => void editor.commands.keyboardShortcut("Backspace"));
    expect(screen.queryByTestId("wikitext-preview")).toBeNull();
    expect(editor.getJSON().content?.some((node) => node.type === "transcludeBlock")).toBe(false);
  });

  it("keeps the keys in the note after a click on an already selected drawing and Backspace", async () => {
    render(<NoteWithDrawing template={null} next />);
    const [preview] = await screen.findAllByTestId("wikitext-preview");
    await select();
    await act(async () => void fireEvent.click(preview));

    await act(async () => void editor.commands.keyboardShortcut("Backspace"));
    screen.getByPlaceholderText("Tiddler title");
    expect(document.activeElement).toBe(editor.view.dom);
  });

  it("leaves the form open while a title typed into it names a drawing", async () => {
    render(<NoteWithDrawing template={null} />);
    await screen.findByTestId("wikitext-preview");
    await select();
    act(() => void editor.commands.updateAttributes("transcludeBlock", { title: "" }));
    await select();
    const input = screen.getByPlaceholderText("Tiddler title");
    act(() => input.focus());
    fireEvent.change(input, { target: { value: "Drawing" } });
    expect(screen.getByPlaceholderText("Tiddler title")).toBe(input);
  });

  it("keeps the form of a field that names no note", async () => {
    render(<NoteWithDrawing template={null} />);
    await screen.findByTestId("wikitext-preview");
    act(() => void editor.commands.command(({ tr }) => Boolean(tr.setNodeAttribute(0, "title", "!!caption"))));
    await select();
    screen.getByPlaceholderText("Tiddler title");
  });

  it("keeps the form when it has a template", async () => {
    render(<NoteWithDrawing template="Frame" />);
    await screen.findByTestId("wikitext-preview");
    await select();
    screen.getByPlaceholderText("Tiddler title");
  });
});
