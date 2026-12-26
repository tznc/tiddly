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

  it("in the plain Markdown forms follow the note, which has its new title by then", () => {
    tw.wiki.addTiddler({ title: "New note.png", text: "" });
    expect(
      relinkText(
        tw.wiki,
        {
          text: "[a](Old%20note.png) ![b](<Old note.png>) [c](<Old note.png>) `[d](Old%20note.png)`",
          type: "text/markdown",
        },
        "Old note.png",
        "New note.png",
      ),
    ).toBe("[a](<#New note.png>) ![b](New%20note.png) [c](<#New note.png>) `[d](Old%20note.png)`");
  });

  it("change in a note that has only plain forms, which TiddlyWiki no longer reads as links", () => {
    tw.wiki.addTiddler({ title: "Links", text: "![](Old) [a](Old)", type: "text/x-markdown" });
    tw.wiki.addTiddler({ title: "New", text: "" });
    relink(tw.wiki, "Old", "New");
    expect(tw.wiki.getTiddlerText("Links")).toBe("![](New) [a](<#New>)");
  });

  it.each([
    ["![p](Old%20\\(2\\).png)", "![p](New.png)"],
    ["![m](Old%20(2).png)", "![m](New.png)"],
    ["[![i](Old%20(2).png)](<#Old (2).png>)", "[![i](New.png)](<#New.png>)"],
    ["[o](<#Old (2).png>) [m](Old%20(2).png)", "[o](<#New.png>) [m](<#New.png>)"],
  ])("follow a name with parentheses: %s", (text, expected) => {
    tw.wiki.addTiddler({ title: "New.png", text: "" });
    expect(relinkText(tw.wiki, { text, type: "text/x-markdown" }, "Old (2).png", "New.png")).toBe(expected);
  });

  it.each([
    ["Plan (2).png", "![p](Plan%20\\(2\\).png)"],
    ["2) Plan.png", "![p](2\\)%20Plan.png)"],
    ["a)b", "![p](a\\)b)"],
    ["a\\b.png", "![p](a%5Cb.png)"],
  ])("write a picture that the next rename finds again: %s", (title, written) => {
    tw.wiki.addTiddler({ title, text: "" });
    expect(markdown("![p](Old)", title)).toBe(written);
    tw.wiki.addTiddler({ title: "Next", text: "" });
    expect(relinkText(tw.wiki, { text: written, type: "text/x-markdown" }, title, "Next")).toBe("![p](Next)");
  });

  it.each([
    ["[x](Old 'tip')", "[x](<#New> 'tip')"],
    ["[x](Old (tip))", "[x](<#New> (tip))"],
    ["[see [1]](Old)", "[see [1]](<#New>)"],
    ["[x]( Old )", "[x](<#New>)"],
    ["[x][r]\n\n[r]: Old", "[x][r]\n\n[r]: New"],
    ["[x][r]\n\n[r]: #Old 'tip'", "[x][r]\n\n[r]: <#New> 'tip'"],
    ["![x][r]\n\n[r]: Old", "![x][r]\n\n[r]: New"],
  ])("follow %s", (text, expected) => {
    tw.wiki.addTiddler({ title: "New", text: "" });
    expect(markdown(text)).toBe(expected);
  });

  it("follow where they can, past a plain link with a two-line title that stays", () => {
    tw.wiki.addTiddler({ title: "New", text: "" });
    expect(markdown('[a](Old "two\nlines") [o](<#Old>)')).toBe('[a](Old "two\nlines") [o](<#New>)');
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
