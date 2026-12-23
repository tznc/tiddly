import { createRequire } from "node:module";
import { beforeEach, describe, expect, it } from "vitest";

import { relink, relinkText, type RelinkWiki } from "./link-relinker";

interface Tw {
  boot: { argv: string[]; boot(done: () => void): void };
  wiki: RelinkWiki & { getTiddlerText(title: string): string };
}

let tw: Tw;

beforeEach(async () => {
  tw = createRequire(import.meta.url)("tiddlywiki").TiddlyWiki() as Tw;
  tw.boot.argv = ["+plugins/tiddlywiki/markdown", "--version"];
  await new Promise<void>((resolve) => tw.boot.boot(resolve));
});

const wikitext = (text: string, to = "New") => relinkText(tw.wiki, { text, type: "" }, "Old", to);
const markdown = (text: string, to = "New") => relinkText(tw.wiki, { text, type: "text/x-markdown" }, "Old", to);

/** @vitest-environment node (boots real TiddlyWiki) */
describe("links to a renamed note", () => {
  it("point at the new title in wikitext and keep their labels", () => {
    expect(wikitext('[[Old]], [[my label|Old]]\n\n* <$link to="Old">x</$link>\n\n|[[Old]]|')).toBe(
      '[[New]], [[my label|New]]\n\n* <$link to="New">x</$link>\n\n|[[New]]|',
    );
  });

  it("leave code, longer titles and web links as they are", () => {
    const text = "`[[Old]]` [[Older]] [[Old|https://example.com]] Old\n\n```\n[[Old]]\n```\n";
    expect(wikitext(text)).toBe(text);
    const source = "`[a](#Old)` [b](#Older) Old\n\n```\n[c](#Old)\n```\n";
    expect(markdown(source)).toBe(source);
  });

  it("point at the new title in Markdown and keep their labels", () => {
    expect(markdown("[a](#Old) [Old](<#Old>)\n\n- [[Old]] [[c|Old]]\n", "New note")).toBe(
      "[a](<#New note>) [New note](<#New note>)\n\n- [[New note]] [[c|New note]]\n",
    );
  });

  it("find an encoded title in Markdown", () => {
    expect(relinkText(tw.wiki, { text: "[a](#Old%20plan)", type: "text/x-markdown" }, "Old plan", "New")).toBe(
      "[a](<#New>)",
    );
  });

  it("stay as they are when the link syntax cannot hold the new title", () => {
    expect(wikitext("[[x|Old]]", "A]]B")).toBe("[[x|Old]]");
    expect(wikitext("[[Old]]", "a|b")).toBe('<$link to="a|b"/>');
  });

  it("change in every note that links there, and in no other", () => {
    tw.wiki.addTiddler({ title: "Links", text: "See [[Old]]", tags: "x" });
    tw.wiki.addTiddler({ title: "Data", text: '{"a":"[[Old]]"}', type: "application/json" });
    tw.wiki.addTiddler({ title: "Plain", text: "Old", modified: "20200101000000000" });
    relink(tw.wiki, "Old", "New");
    expect(tw.wiki.getTiddlerText("Links")).toBe("See [[New]]");
    expect(tw.wiki.getTiddler("Links")?.fields.tags).toEqual(["x"]);
    expect(tw.wiki.getTiddlerText("Data")).toBe('{"a":"[[Old]]"}');
    expect((tw.wiki.getTiddler("Plain")?.fields.modified as Date).getUTCFullYear()).toBe(2020);
  });
});
