import { createRequire } from "node:module";
import { Editor } from "@tiptap/core";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";

import { noteExtensions, serializeEditorContent } from "./Editor";
import { startup } from "./note-links";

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
  for (const title of ["Other", "My Note", "Café", "a@b.co", "https://a.co", "#top", "a%20b", "a|b"]) {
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

const editors: Editor[] = [];
const open = (content: string) => {
  const element = document.createElement("div");
  const editor = new Editor({ element, extensions: noteExtensions("Note", true), content });
  editors.push(editor);
  return editor;
};
const saved = (content: string) => {
  if (!content.startsWith("<")) return serializeEditorContent(open(content));
  const editor = open("");
  editor.view.pasteHTML(content, new Event("paste") as ClipboardEvent);
  return serializeEditorContent(editor);
};

describe("a Markdown note saved by the editor", () => {
  afterEach(() => editors.splice(0).forEach((editor) => editor.destroy()));

  it.each([
    "[a](Other)",
    "[a](My%20Note)",
    "[a](<My Note>)",
    "[a](<#My Note>)",
    "[a](#My%20Note)",
    "[a](Café)",
    "[a](report.pdf)",
    "![](My%20Photo.png)",
    "![](<My Photo.png>)",
    "![p](Café.png)",
    "![a \\[b\\]](u.png)",
    "| k |\n| --- |\n| [x](a%7Cb) |\n",
  ])("keeps %s as it was written after an edit", (text) => {
    const editor = open(text);
    const { doc, schema, tr } = editor.state;
    editor.view.dispatch(tr.insert(doc.content.size, schema.node("paragraph", null, schema.text("more"))));
    expect(serializeEditorContent(editor)).toBe(`${text.trimEnd()}\n\nmore`);
  });

  it.each([
    ['<a href="My Note">a</a>', "[a](<My Note>)"],
    ['<a href="#some part">a</a>', "[a](<#some part>)"],
    ['<a href="https://a.co/x">a</a>', "[a](https://a.co/x)"],
    ['<img src="my photo.png">', "![](<my photo.png>)"],
    ["[a](<a|b>)", "[a](a%7Cb)"],
  ])("writes %s as %s", (content, markdown) => {
    expect(saved(content)).toBe(markdown);
  });

  it.each([
    "<java\tscript:alert(1)>",
    "<\u0001javascript:alert(1)>",
    "<java&#9;script:alert(1)>",
    "<java&Tab;script:alert(1)>",
    "<java&NewLine;script:alert(1)>",
    "<&#1;javascript:alert(1)>",
    "<\u001fjavascript:alert(1)>",
    "java&#9;script:alert(1)",
  ])("gives no address that a browser would run for %j", (address) => {
    const runs = (value: string | null | undefined) =>
      /^(javascript|vbscript):$/.test(new URL(value ?? "", "https://wiki.invalid/").protocol);
    for (const text of [`[x](${address})`, `![x](${address})`, `[x][r]\n\n[r]: ${address}`]) {
      const editor = open(text);
      const resaved = serializeEditorContent(editor);
      for (const view of [editor, open(resaved)]) {
        view.state.doc.descendants((node) => {
          for (const { attrs } of [node, ...node.marks])
            expect([runs(attrs.href), runs(attrs.src)]).toEqual([false, false]);
        });
      }
      for (const shown of [html(text), html(resaved)]) {
        const holder = document.createElement("div");
        holder.innerHTML = shown;
        for (const element of holder.querySelectorAll("[href], [src]")) {
          expect([runs(element.getAttribute("href")), runs(element.getAttribute("src"))]).toEqual([false, false]);
        }
      }
    }
  });

  it("writes a pasted address that hides a scheme behind a control character as harmless", () => {
    const editor = open("");
    const image = { type: "image", attrs: { src: "java\tscript:alert(1)" } };
    editor.commands.insertContent({ type: "paragraph", content: [image] });
    expect(serializeEditorContent(editor)).toBe("![](java%09script:alert\\(1\\))");
  });

  it("shows the picture of an image note and saves its name", () => {
    const editor = open("![](My%20Photo.png)");
    expect(editor.view.dom.querySelector("img")?.getAttribute("src")).toBe(`data:image/png;base64,${PNG}`);
    expect(serializeEditorContent(editor)).toBe("![](My%20Photo.png)");
  });
});
