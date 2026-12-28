import { Editor } from "@tiptap/core";
import StarterKit from "@tiptap/starter-kit";
import { Markdown } from "tiptap-markdown";
import { afterEach, describe, expect, it } from "vitest";
import { EmbedBlockSchema, embedTitle } from "./markdown-embed";

let editor: Editor | null = null;
afterEach(() => editor?.destroy());

const load = (markdown: string) => {
  editor = new Editor({
    extensions: [StarterKit, Markdown.configure({ html: false, tightLists: true }), EmbedBlockSchema],
    content: markdown,
  });
  return editor;
};
const markdownOf = (e: Editor) =>
  (e.storage as unknown as { markdown: { getMarkdown(): string } }).markdown.getMarkdown();

describe("Markdown embeds", () => {
  it("parses a line holding {{Title}} or ![[Title]] into an embed of that tiddler", () => {
    const e = load("Intro\n\n{{Architecture}}\n\n![[My Diagram]]");
    const nodes = e.getJSON().content ?? [];
    expect(nodes.filter((node) => node.type === "embedBlock").map((node) => node.attrs)).toEqual([
      { title: "Architecture", syntax: "curly" },
      { title: "My Diagram", syntax: "wikilink" },
    ]);
  });

  it("writes each embed back in the syntax it was written in", () => {
    const source = "Intro\n\n{{Architecture}}\n\n![[My Diagram]]";
    expect(markdownOf(load(source))).toBe(source);
  });

  it("leaves inline mentions and Obsidian heading/size suffixes as text", () => {
    const e = load("See {{Architecture}} here\n\n![[Note#Heading]]\n\n![[Image.png|200]]\n\n![[Photo.png]]");
    expect((e.getJSON().content ?? []).some((node) => node.type === "embedBlock")).toBe(false);
  });

  it("keeps a cloze alone on its line as text", () => {
    const source = "Capital?\n\n{{c1::Cairo}}";
    const e = load(source);
    expect((e.getJSON().content ?? []).map((node) => node.type)).toEqual(["paragraph", "paragraph"]);
    expect(markdownOf(e)).toBe(source);
  });

  it("maps Obsidian's ![[Flow.excalidraw]] to the drawing tiddler Flow", () => {
    expect(embedTitle("Flow.excalidraw")).toBe("Flow");
    expect(embedTitle("Architecture")).toBe("Architecture");
  });
});
