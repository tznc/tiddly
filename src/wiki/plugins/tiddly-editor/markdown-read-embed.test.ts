// @vitest-environment node
import { createRequire } from "node:module";
import type MarkdownIt from "markdown-it";
import { beforeAll, describe, expect, it } from "vitest";
import { relink, type RelinkWiki } from "./link-relinker";
import { addReadEmbeds } from "./markdown-read-embed";

describe("Markdown embeds in the read view (TiddlyWiki's parser)", () => {
  type Tw = {
    boot: { argv: string[]; boot(done: () => void): void };
    Wiki: { parsers: Record<string, { prototype: { md: MarkdownIt } }> };
    wiki: {
      addTiddler(fields: Record<string, string>): void;
      renderText(output: string, type: string, text: string): string;
    };
  };
  let tw: Tw;
  beforeAll(async () => {
    tw = createRequire(import.meta.url)("tiddlywiki").TiddlyWiki() as Tw;
    tw.boot.argv = ["+plugins/tiddlywiki/markdown", "--version"];
    await new Promise<void>((resolve) => tw.boot.boot(resolve));
    tw.wiki.addTiddler({ title: "Flow", text: "the flow" });
    tw.wiki.addTiddler({ title: "My Note", text: "the note" });
    addReadEmbeds(tw.Wiki.parsers["text/x-markdown"].prototype.md);
  });
  const render = (text: string) => tw.wiki.renderText("text/html", "text/x-markdown", text);

  it.each([
    ["![[My Note]]", "{{My Note}}"],
    ["![[Flow.excalidraw]]", "{{Flow}}"],
    ["Intro\n![[Flow]]\nafter", "Intro\n\n{{Flow}}\n\nafter"],
    ["- ![[My Note]]\n- ![[Flow]]", "- {{My Note}}\n- {{Flow}}"],
    ["> ![[Flow]]", "> {{Flow}}"],
  ])("shows %j as %j shows", (embed, transclusion) => {
    expect(render(transclusion)).toMatch(/the (flow|note)/);
    expect(render(embed)).toBe(render(transclusion));
  });

  it("shows a link while the target does not exist, and its text once it does", () => {
    expect(render("a\n\n![[Not yet]]\n\nb")).toMatch(/<a[^>]*missing[^>]*>Not yet<\/a>/);
    expect(render("![[Sketch.excalidraw]]")).toContain(">Sketch.excalidraw</a>");
    tw.wiki.addTiddler({ title: "Not yet", text: "written now" });
    expect(render("![[Not yet]]")).toBe(render("{{Not yet}}"));
    expect(render("![[Flow.excalidraw]]")).not.toContain("<a");
  });

  it("still counts as a link, so backlinks and renames keep working", () => {
    const wiki = tw.wiki as unknown as RelinkWiki & typeof tw.wiki & { getTiddlerText(title: string): string };
    Object.assign(wiki, { getModificationFields: () => ({}) });
    wiki.addTiddler({ title: "Old", text: "old" });
    wiki.addTiddler({ title: "Host", type: "text/x-markdown", text: "![[Old]]\n\n[[Old]]\n\n`![[Old]]`" });
    wiki.addTiddler({ title: "Only", type: "text/x-markdown", text: "![[Old]]" });
    expect(wiki.getTiddlerBacklinks("Old").sort()).toEqual(["Host", "Only"]);

    relink(wiki, "Old", "New");

    expect(wiki.getTiddlerText("Host")).toBe("![[New]]\n\n[[New]]\n\n`![[Old]]`");
    expect(wiki.getTiddlerText("Only")).toBe("![[New]]");
  });

  it.each([
    "`![[Flow]]`",
    "```\n![[Flow]]\n```",
    "    ![[Flow]]",
    "See ![[Flow]] here",
    "![[My Note#Heading]]",
    "![[Flow|200]]",
    "![[Photo.png]]",
    "![[a}}b]]",
  ])("leaves %j as it was", (text) => {
    expect(render(text)).not.toMatch(/the (flow|note)/);
    expect(render(text)).toContain("!");
  });
});
