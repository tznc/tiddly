import { Editor as TiptapEditor } from "@tiptap/core";
import StarterKit from "@tiptap/starter-kit";
import { Markdown } from "tiptap-markdown";
import { describe, expect, it, vi } from "vitest";

import {
  citationText,
  createCitationExtension,
  insertCitation,
  itemLabel,
  keepCitations,
  openCitationSettings,
  rankItems,
} from "./citation-picker";
import { OPEN_SETTINGS_EVENT } from "../tiddly-cite/config";
import { createSlashExtension } from "./Editor";
import { parseWikitextToDoc } from "./wikitext/parseWikitext";
import { serializeDocToWikitext } from "./wikitext/serializeWikitext";
import { wikitextExtensions } from "./wikitext/extensions";

const smith = {
  id: "smith2024",
  title: "Spaced Repetition at Scale",
  author: [{ family: "Smith", given: "Jane" }, { family: "Müller" }],
  issued: { "date-parts": [[2024]] },
};
const lee = {
  id: "lee2020",
  title: "Writing with Sources",
  author: [{ family: "Lee" }],
  issued: { "date-parts": [[2020]] },
};

describe("citation picker helpers", () => {
  it("writes Pandoc citation text", () => {
    expect(citationText(["smith2024"])).toBe("[@smith2024]");
    expect(citationText(["a", "b"])).toBe("[@a; @b]");
  });

  it("labels an item by authors, year and title", () => {
    expect(itemLabel(smith)).toBe("Smith, Müller 2024 · Spaced Repetition at Scale");
    expect(itemLabel({ id: "x" })).toBe("x");
  });

  it("ranks items whose key, authors, year or title match every word", () => {
    expect(rankItems([lee, smith], "smith 2024").map((item) => item.id)).toEqual(["smith2024"]);
    expect(rankItems([lee, smith], "writ").map((item) => item.id)).toEqual(["lee2020"]);
    expect(rankItems([lee, smith], "lee").map((item) => item.id)).toEqual(["lee2020"]);
    expect(rankItems([smith, lee], "").map((item) => item.id)).toEqual(["smith2024", "lee2020"]);
  });
});

describe("insertCitation", () => {
  it("replaces the typed [@query with a citation that survives wikitext saving", () => {
    const editor = new TiptapEditor({
      extensions: [StarterKit, ...wikitextExtensions("Note")],
      content: parseWikitextToDoc("See [@spa") as never,
    });
    const end = editor.state.doc.content.size - 1;
    insertCitation(editor, { from: end - "[@spa".length, to: end }, "[@smith2024]");
    expect(serializeDocToWikitext(editor.getJSON() as never)).toBe("See [@smith2024]");
    editor.destroy();
  });

  it("survives Markdown saving", () => {
    const editor = new TiptapEditor({
      extensions: [StarterKit, Markdown],
      content: "See [@spa",
    });
    const end = editor.state.doc.content.size - 1;
    insertCitation(editor, { from: end - "[@spa".length, to: end }, "[@smith2024; @lee2020]");
    const markdown = (editor.storage as unknown as { markdown: { getMarkdown(): string } }).markdown.getMarkdown();
    expect(keepCitations(markdown)).toBe("See [@smith2024; @lee2020]");
    editor.destroy();
  });
});

describe("keepCitations", () => {
  it("undoes Markdown escaping inside Pandoc citations only", () => {
    expect(keepCitations(String.raw`A \[@smith_2024, p. 3\] and \[-@lee2020\]. Not \[a link\] or \*x\*.`)).toBe(
      String.raw`A [@smith_2024, p. 3] and [-@lee2020]. Not \[a link\] or \*x\*.`,
    );
  });
});

describe("escaped @ in a Markdown note", () => {
  it("stays in the editor, so it cites nothing, and survives saving", () => {
    const source = String.raw`Not \@smith or [\@lee], unlike [@doe]. Code \`\\@x\` stays.`;
    const editor = new TiptapEditor({ extensions: [StarterKit, Markdown, createCitationExtension()], content: source });
    const markdown = () =>
      (editor.storage as unknown as { markdown: { getMarkdown(): string } }).markdown.getMarkdown();
    expect(editor.getText()).toContain(String.raw`Not \@smith or [\@lee]`);
    expect(keepCitations(markdown())).toBe(source);
    editor.commands.setContent(keepCitations(markdown()));
    expect(keepCitations(markdown())).toBe(source);
    editor.destroy();
  });
});

describe("createCitationExtension", () => {
  it("lives next to the slash menu in one editor", () => {
    const editor = new TiptapEditor({
      extensions: [StarterKit, createSlashExtension(), createCitationExtension()],
      content: "x",
    });
    expect(editor.isDestroyed).toBe(false);
    editor.destroy();
  });
});

describe("openCitationSettings", () => {
  it("asks tiddly-cite to open its settings dialog", () => {
    const listener = vi.fn();
    window.addEventListener(OPEN_SETTINGS_EVENT, listener);
    openCitationSettings();
    window.removeEventListener(OPEN_SETTINGS_EVENT, listener);
    expect(listener).toHaveBeenCalledTimes(1);
  });
});
