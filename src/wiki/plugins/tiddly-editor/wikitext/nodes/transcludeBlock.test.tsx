import { createRequire } from "node:module";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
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
