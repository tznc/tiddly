// @vitest-environment node
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { Editor, type JSONContent } from "@tiptap/core";
import { beforeAll, describe, expect, it } from "vitest";

import { docsRender } from "../src/lib/api";
import { markCodeLanguages } from "../src/wiki/plugins/tiddly-editor/drawn";
import { buildDocRequest, type DocWiki } from "../src/wiki/plugins/tiddly-docs/assemble";
import { noteExtensions, readRichNote } from "../src/wiki/plugins/tiddly-editor/Editor";

const WIKITEXT = "text/vnd.tiddlywiki";
const MARKDOWN = "text/x-markdown";

type Tw = {
  wiki: DocWiki & { addTiddler(fields: Record<string, string>): void };
  preloadTiddlers: Record<string, string>[];
  boot: { argv: string[]; boot(callback: () => void): void };
};
let tw: Tw;

beforeAll(async () => {
  tw = createRequire(import.meta.url)("tiddlywiki").TiddlyWiki() as Tw;
  const pragma = readFileSync("src/wiki/template/tiddlers/$__config_markdown_renderWikiTextPragma.tid", "utf8");
  tw.preloadTiddlers = [
    { title: "$:/config/markdown/renderWikiText", text: "true" },
    { title: "$:/config/markdown/renderWikiTextPragma", text: pragma.split("\n\n")[1] },
  ];
  tw.boot.argv = ["+plugins/tiddlywiki/markdown", "--version"];
  await new Promise<void>((resolve) => tw.boot.boot(resolve));
  const require = createRequire(import.meta.url);
  const { window } = new (require("jsdom").JSDOM)("", { pretendToBeVisual: true });
  const names = ["MutationObserver", "getSelection", "requestAnimationFrame", "KeyboardEvent", "HTMLTextAreaElement"];
  const bound = (name: string) => (/^[a-z]/.test(name) ? window[name].bind(window) : window[name]);
  for (const name of names) Object.assign(globalThis, { [name]: bound(name) });
  Object.assign(globalThis, { $tw: tw, window, document: window.document, Node: window.Node });
  const { modules } = tw as unknown as { modules: { execute(title: string): { codeblock: { prototype: object } } } };
  markCodeLanguages(modules.execute("$:/core/modules/widgets/codeblock.js").codeblock.prototype);
  tw.wiki.addTiddler({ title: "Fenced note", text: "```js\nlet a;\nlet b;\n```" });
  tw.wiki.addTiddler({ title: "Other note", text: "A ''short'' note." });
  tw.wiki.addTiddler({ title: "Long note", text: "<h2>Part</h2><ul><li>one</li><li>two</li></ul>" });
});

function firstTable(text: string, type: string): JSONContent {
  const note = readRichNote("Note", { text, type });
  expect(note, "opens in the rich editor").toBeDefined();
  const markdown = type === MARKDOWN;
  const editor = new Editor({
    element: document.createElement("div"),
    extensions: noteExtensions("Note", markdown),
    content: markdown ? text : note!.content,
  });
  const found = editor.getJSON().content!.find((node) => node.type === "table");
  editor.destroy();
  return JSON.parse(JSON.stringify(found).replace(/"href":"#/g, '"href":"'));
}

async function exported(text: string, type: string): Promise<string> {
  tw.wiki.addTiddler({ title: "Note", text, type });
  return docsRender(buildDocRequest(tw.wiki, "Note"), "markdown");
}

const CONTENT = [
  ["marks", "''bold'' //italic// `code` a&#124;b ~~out~~", "**bold** *italic* `code` a\\|b ~~out~~"],
  ["lines", "first<br>second<br>third", "first<br>second<br>third"],
  ["lists", '<ul><li>a<ul><li>b</li></ul></li></ul><ol start="3"><li>c</li></ol>'],
  ["tasks", "<ul><li>[ ] open</li><li>[x] done</li></ul>"],
  ["headings and quotes", "<h2>Head</h2><blockquote>quoted<br>twice</blockquote>"],
  ["code", '<pre><code class="language-c++">a &#124;&#124; b&#59;<br>  camel&#67;ase&#40;&#41;</code></pre>'],
  ["a divider", "above<hr>below"],
  ["text around a list", "before<ul><li>in</li></ul>after"],
];

describe.each([WIKITEXT, MARKDOWN])("the Markdown export of a %s table", (type) => {
  const note = (kind: string, cell: string) =>
    kind === MARKDOWN ? `| Head |\n| --- |\n| ${cell} |` : `|!Head|\n|${cell}|`;

  it.each(CONTENT)("is a pipe table that keeps %s", async (_name, wikitext, markdown = wikitext) => {
    const source = note(type, type === MARKDOWN ? markdown : wikitext);
    const out = await exported(source, type);
    expect(out).toMatch(/^\| *Head *\|$/m);
    expect(out.split("\n").filter((line) => line.startsWith("|"))).toHaveLength(3);
    expect(firstTable(out.slice(out.indexOf("|")), MARKDOWN)).toEqual(firstTable(note(MARKDOWN, markdown), MARKDOWN));
  });

  it("keeps the code in a cell of a note with footnotes", async () => {
    if (type === WIKITEXT) return;
    const source = note(type, "<pre><code>a &#124;&#124; &#42;b&#42;&#59;<br>    two  spaces</code></pre>");
    const out = await exported(`${source}\n\nText[^1]\n\n[^1]: A footnote.`, type);
    expect(out).toContain("[^1]: A footnote.");
    const rows = out.split("\n").filter((line) => line.startsWith("|"));
    expect(firstTable(rows.join("\n"), MARKDOWN)).toEqual(firstTable(source, type));
  });

  it("writes marks that Markdown has no syntax for as tags", async () => {
    if (type === MARKDOWN) return;
    const out = await exported(note(type, "__under__ @@marked@@ ^^up^^ ,,down,,"), type);
    expect(out).toContain("<u>under</u> <mark>marked</mark> <sup>up</sup> <sub>down</sub>");
  });

  it("holds none of the marks that the read view adds", async () => {
    const source = note(type, "<ul><li>[x] done</li></ul>{{Fenced note}}");
    const out = await exported(source, type);
    expect(JSON.stringify(buildDocRequest(tw.wiki, "Note"))).not.toMatch(/data-(language|task)|role=/);
    expect(out).not.toMatch(/data-(language|task)|role=|checkbox/);
    expect(out).toContain("<li>[x] done</li>");
  });

  it("writes what a cell embeds on its row", async () => {
    const out = await exported(note(type, "see {{Other note}}<br>{{Long note}}"), type);
    const rows = out.split("\n").filter((line) => line.startsWith("|"));
    expect(rows).toHaveLength(3);
    expect(rows[2]).toContain("**short**");
    expect(rows[2]).toContain("<h2>Part</h2><ul><li>one</li><li>two</li></ul>");
  });
});
