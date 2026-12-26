import { createRequire } from "node:module";
import { Editor } from "@tiptap/core";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

import { noteExtensions, serializeEditorContent } from "./Editor";
import { startup } from "./note-links";
import { parseWikitextToDoc } from "./wikitext/parseWikitext";
import { serializeDocToWikitext } from "./wikitext/serializeWikitext";
import type { WikiDocJSON } from "./wikitext/types";

const require = createRequire(import.meta.url);
interface Tw {
  boot: { argv: string[]; boot(done: () => void): void };
  wiki: {
    addTiddler(fields: Record<string, string>): void;
    renderText(outputType: string, textType: string, text: string): string;
  };
}

const PNG = "iVBORw0KGgo=";
let tw: Tw;

beforeAll(async () => {
  vi.stubGlobal("window", undefined);
  tw = require("tiddlywiki").TiddlyWiki() as Tw;
  tw.boot.argv = ["+plugins/tiddlywiki/markdown", "--version"];
  await new Promise<void>((resolve) => tw.boot.boot(resolve));
  vi.unstubAllGlobals();
  vi.stubGlobal("$tw", tw);
  for (const title of ["Other", "My Note", "Café", "a@b.co", "https://a.co", "#top"]) {
    tw.wiki.addTiddler({ title, text: "x" });
  }
  tw.wiki.addTiddler({ title: "My Photo.png", type: "image/png", text: PNG });
  startup();
}, 60_000);
afterAll(() => vi.unstubAllGlobals());

const html = (text: string) => tw.wiki.renderText("text/html", "text/x-markdown", text);

describe("old links in a Markdown note, as TiddlyWiki draws them", () => {
  it.each([
    ["[a](Other)", "#Other"],
    ["[a](My%20Note)", "#My%20Note"],
    ["[a](<My Note>)", "#My%20Note"],
    ["[a](Café)", "#Caf%C3%A9"],
  ])("%s is a link to the note", (text, href) => {
    expect(html(text)).toContain(`class="tc-tiddlylink tc-tiddlylink-resolves _codified_" href="${href}"`);
  });

  it.each(["Nowhere", "https://a.co", "mailto:a@b.co", "files/report.pdf", "Other#part", "//a.co/x"])(
    "[a](%s) stays as it is",
    (target) => {
      expect(html(`[a](${target})`)).toContain(`tc-tiddlylink-external _codified_" href="${target}"`);
    },
  );

  it("shows the picture of an image note with a space in its name", () => {
    for (const text of ["![](My%20Photo.png)", "![](<My Photo.png>)"]) {
      expect(html(text)).toContain(`src="data:image/png;base64,${PNG}"`);
    }
    expect(html("![](No%20Photo.png)")).toContain('src="No%20Photo.png"');
  });

  it("keeps the brackets of a description", () => {
    expect(html("![a \\[b\\] &amp; c](u.png)")).toContain('alt="a [b] &amp; c"');
  });
});

const open = (content: string) =>
  new Editor({ element: document.createElement("div"), extensions: noteExtensions("Note", true), content });
const saved = (content: string) => {
  if (!content.startsWith("<")) return serializeEditorContent(open(content));
  const editor = open("");
  editor.view.pasteHTML(content, new Event("paste") as ClipboardEvent);
  return serializeEditorContent(editor);
};

describe("a Markdown note saved by the editor", () => {
  it.each([
    ['<a href="My Note">a</a>', "[a](<#My Note>)"],
    ['<a href="#Other">a</a>', "[a](<#Other>)"],
    ["[a](My%20Note)", "[a](<#My Note>)"],
    ['<a href="my file.pdf">a</a>', "[a](my%20file.pdf)"],
    ['<a href="#some part">a</a>', "[a](#some%20part)"],
    ['<a href="https://a.co/x">a</a>', "[a](https://a.co/x)"],
    ['<img src="my photo.png">', "![](my%20photo.png)"],
    ["![a \\[b\\]](u.png)", "![a \\[b\\]](u.png)"],
  ])("writes %s as %s", (content, markdown) => {
    expect(saved(content)).toBe(markdown);
  });

  it("shows the picture of an image note and saves its name", () => {
    const editor = open("![](My%20Photo.png)");
    expect(editor.view.dom.querySelector("img")?.getAttribute("src")).toBe(`data:image/png;base64,${PNG}`);
    expect(serializeEditorContent(editor)).toBe("![](My%20Photo.png)");
    editor.destroy();
  });
});

describe("a wikitext note in the editor", () => {
  const open = (text: string) =>
    new Editor({
      element: document.createElement("div"),
      extensions: noteExtensions("Note", false),
      content: parseWikitextToDoc(text),
    });
  const shown = (editor: Editor) => editor.view.dom.querySelector("img")?.getAttribute("src");

  it.each([
    ["[img[My Photo.png]]", `data:image/png;base64,${PNG}`],
    ["[img[A photo| My Photo.png ]]", `data:image/png;base64,${PNG}`],
    ["[img[Drawn.svg]]", "data:image/svg+xml,%3Csvg%2F%3E"],
    ["[img[A photo|Stored elsewhere]]", "files/photo.png"],
  ])("shows the picture of %s and saves it as written", (text, src) => {
    tw.wiki.addTiddler({ title: "Drawn.svg", type: "image/svg+xml", text: "<svg/>" });
    tw.wiki.addTiddler({ title: "Stored elsewhere", type: "image/png", text: "", _canonical_uri: "files/photo.png" });
    const editor = open(text);
    expect(shown(editor)).toBe(src);
    expect(serializeDocToWikitext(editor.getJSON() as WikiDocJSON)).toBe(text);
    editor.destroy();
  });

  it.each(["pictures/a.png", "My%20Photo.png", "#My Photo.png"])("leaves %s as the address", (target) => {
    const editor = open(`[img[${target}]]`);
    expect(shown(editor)).toBe(target);
    editor.destroy();
  });
});
