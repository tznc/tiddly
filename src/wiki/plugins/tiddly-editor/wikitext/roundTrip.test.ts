// @vitest-environment node
import { createRequire } from "node:module";
import { beforeAll, describe, expect, it } from "vitest";

import { richEditorFits } from "../Editor";

const require = createRequire(import.meta.url);

type Tw = {
  preloadTiddlers: Record<string, string>[];
  boot: { argv: string[]; boot(callback: () => void): void };
};

const bootTiddlyWikiInNodeThenAddTheDomThatMarkdownNeeds = async () => {
  const tw = require("tiddlywiki").TiddlyWiki() as Tw;
  tw.preloadTiddlers = [{ title: "$:/config/markdown/renderWikiText", text: "true" }];
  tw.boot.argv = ["+plugins/tiddlywiki/markdown", "+plugins/tiddlywiki/katex", "--version"];
  await new Promise<void>((resolve) => tw.boot.boot(resolve));
  const { window } = new (require("jsdom").JSDOM)("");
  Object.assign(globalThis, { $tw: tw, window, document: window.document, Node: window.Node });
};

beforeAll(bootTiddlyWikiInNodeThenAddTheDomThatMarkdownNeeds);

const fits = (text: string, type = "text/vnd.tiddlywiki") => richEditorFits("Note", { text, type });

describe("richEditorFits", () => {
  it.each([
    ["a macro in a sentence", "Total <<sum 1 2>> today"],
    ["a macro in a heading", "! Notes for <<now YYYY>>"],
    ["a macro around marked words", "See <<ref \"''Dune'' p. 3\">> there"],
    ["two macros on one line", "<<tag one>> and <<tag two>>"],
    ["a transclusion in a list", "* {{Note!!status}}\n* other"],
    ["two transclusions on one line", "{{One}} and {{Two}}"],
    ["a filter", "{{{ [tag[x]] }}}"],
    ["a widget in a table", "|!Name|!Done|\n|a|<$checkbox tag='done'/>|"],
    ["HTML in a sentence", "Press <kbd>Enter</kbd> now"],
    ["an [ext[]] link", "Go to [ext[the site|https://example.com]]"],
    ["an image with a size", "[img width=32 [x.png]]"],
    ["a formula of the maths plugin", "Euler: $$e^{i\\pi}+1=0$$"],
    ["a macro inside bold words", "''it's <<x>>''"],
    ["a condition", "<% if [tag[x]] %>yes<% endif %>"],
    ["a white space rule", "\\whitespace trim\n\nText"],
  ])("refuses %s, which would show as source", (_label, text) => {
    expect(fits(text)).toBe(false);
  });

  it.each([
    ["a transclusion", "Status: {{Note!!status}}"],
    ["a formula of the maths plugin", "Euler: $$e^{i\\pi}$$"],
  ])("refuses %s in a Markdown sentence", (_label, text) => {
    expect(fits(text, "text/x-markdown")).toBe(false);
  });

  it.each([
    ["words that only look like syntax", "Use <name> -- 2 < 3 && 5 > 4 {x} [y] CamelCase ~NotALink $5 & co"],
    ["source in code", "Write `<<now>>` or:\n\n```\n{{Note}} <$list/>\n```"],
    ["other alphabets", "日本語のノート。 Привет, мир"],
    ["formatting inside formatting", "//''both''// and ''//both//''"],
  ])("keeps the rich editor for %s", (_label, text) => {
    expect(fits(text)).toBe(true);
  });

  it.each([
    ["buttons and text on one line", "Start\n\n<$button>One</$button> and <$button>Two</$button> KEEP-ME\n\nLast"],
    ["words after a list widget", "<$list filter='[tag[x]]'><$link/></$list> trailing words\n\nLast"],
    ["the author of a quote", "<<<\nQuoted\n<<< Author"],
    ["hard line breaks", '"""\nOne\nTwo\n"""'],
    ["a formula over several lines, with no maths plugin on", "$$\na\nb\n$$"],
    ["a widget that shows its title when empty", "<$link/>"],
    ["text that shows only after a click", '<$reveal state="$:/x" type="match" text="y">A</$reveal> hidden'],
    ["words in a comment", "Start <!-- one\ntwo --> end"],
    ["an empty link", "Before [[]] after"],
    ["a table class", "|striped|k\n|a|b|"],
    ["a filtered list block", '<$list filter="[tag[x]]">\n\n* <$link/>\n\n</$list>'],
  ])("refuses a note that would lose %s", (_label, text) => {
    expect(fits(text)).toBe(false);
  });

  it.each([
    ["prose", "! Title\nOne line\nand the next with ''bold'' and //italic// words\n\n\nLast   words\n\n"],
    ["two kinds of list", "* a\n** b\n* c\n# one\n# two"],
    ["lists with blank lines between them", "* a\n\n* b\n\n# one\n\n; term\n: meaning"],
    ["an indented list", "Start\n\n * a\n  * b"],
    ["a table with aligned cells", "|!Name | Age|\n|Alice| 30 |"],
    ["code", "```js\nlet a = 1;\n\n  let b;\n```"],
    ["links, images and an address", "[[Note]] [[a|b]] [img[Alt|x.png]] https://example.com"],
    ["blocks that the editor has its own form for", "{{Note||Card}}\n\n<<toc>>\n\n<div>\n<b>x</b>\n</div>"],
    ["definitions at the top", "\\define a(b) $b$\n\nText"],
    ["nothing", ""],
  ])("keeps the rich editor for %s", (_label, text) => {
    expect(fits(text)).toBe(true);
  });

  it.each([
    ["a macro", "Total <<sum 1 2>> end"],
    ["HTML", "Press <kbd>x</kbd>"],
    ["a comment", "<!-- note to self -->\n\nText"],
    ["the address of a link around code", "See [`setup`](https://example.com)"],
    ["a wiki link", "See [[Other note]]"],
    ["an unused link definition", "Text\n\n[later]: https://example.com"],
    ["column alignment", "| a | b |\n| :-- | --: |\n| 1 | 2 |"],
  ])("refuses a Markdown note that would lose %s", (_label, text) => {
    expect(fits(text, "text/x-markdown")).toBe(false);
  });

  it.each([
    ["source in code", "Write `<<now>>` or:\n\n```\n{{Note}} <$list/>\n```"],
    ["prose", "Title\n===\n\nOne **bold** word\nand the next, with `code`\nand 2 < 3 [sic] a_b"],
    ["lists and tasks", "* a\n    * b\n\n1. one\n2. two\n\n- [ ] open\n- [x] done"],
    ["links and a table", "[Note](<#Some Note>) <https://example.com>\n\n|a|b|\n|-|-|\n|1|2|"],
  ])("keeps the rich editor for Markdown %s", (_label, text) => {
    expect(fits(text, "text/x-markdown")).toBe(true);
  });
});
