import { describe, expect, it } from "vitest";

import { parseWikitextToDoc } from "./parseWikitext";
import { serializeDocToWikitext } from "./serializeWikitext";

describe("parseWikitextToDoc", () => {
  it("parses a plain paragraph with inline marks", () => {
    const doc = parseWikitextToDoc("Hello ''world'' and //friends//.");
    expect(doc.content).toEqual([
      {
        type: "paragraph",
        content: [
          { type: "text", text: "Hello " },
          { type: "text", text: "world", marks: [{ type: "bold" }] },
          { type: "text", text: " and " },
          { type: "text", text: "friends", marks: [{ type: "italic" }] },
          { type: "text", text: "." },
        ],
      },
    ]);
  });

  it("parses headings by level", () => {
    const doc = parseWikitextToDoc("!! Section Title");
    expect(doc.content[0]).toEqual({
      type: "heading",
      attrs: { level: 2 },
      content: [{ type: "text", text: "Section Title" }],
    });
  });

  it("parses a horizontal rule", () => {
    const doc = parseWikitextToDoc("---");
    expect(doc.content[0]).toEqual({ type: "horizontalRule" });
  });

  it("parses a code block with language", () => {
    const doc = parseWikitextToDoc("```js\nconst a = 1;\n```");
    expect(doc.content[0]).toEqual({
      type: "codeBlock",
      attrs: { language: "js" },
      content: [{ type: "text", text: "const a = 1;" }],
    });
  });

  it("parses a flat bullet list", () => {
    const doc = parseWikitextToDoc("* one\n* two");
    expect(doc.content[0]).toEqual({
      type: "bulletList",
      content: [
        { type: "listItem", content: [{ type: "paragraph", content: [{ type: "text", text: "one" }] }] },
        { type: "listItem", content: [{ type: "paragraph", content: [{ type: "text", text: "two" }] }] },
      ],
    });
  });

  it("parses nested lists across mixed marker types", () => {
    const doc = parseWikitextToDoc("* parent\n*# child");
    const bulletList = doc.content[0];
    expect(bulletList.type).toBe("bulletList");
    const [item] = bulletList.content!;
    expect(item.content).toHaveLength(2);
    expect(item.content![1]).toMatchObject({
      type: "orderedList",
      content: [{ type: "listItem", content: [{ type: "paragraph", content: [{ type: "text", text: "child" }] }] }],
    });
  });

  it("opens indented list lines, and reads them by their markers alone as TiddlyWiki does", () => {
    const plain = parseWikitextToDoc("* One\n* Two\n** Three");
    expect(parseWikitextToDoc("  * One\n  * Two\n  ** Three")).toEqual(plain);
    expect(parseWikitextToDoc("* One\n  * Two\n\t** Three")).toEqual(plain);
    for (const marker of ["#", ">", ";", ":"]) {
      expect(parseWikitextToDoc(` ${marker} One`)).toEqual(parseWikitextToDoc(`${marker} One`));
    }
  });

  it("parses definition list items", () => {
    const doc = parseWikitextToDoc("; Term\n: Description");
    expect(doc.content[0]).toEqual({
      type: "definitionList",
      content: [
        { type: "definitionTerm", content: [{ type: "text", text: "Term" }] },
        { type: "definitionItem", content: [{ type: "text", text: "Description" }] },
      ],
    });
  });

  it("parses list-style blockquotes", () => {
    const doc = parseWikitextToDoc("> quoted line");
    expect(doc.content[0]).toEqual({
      type: "blockquote",
      content: [{ type: "paragraph", content: [{ type: "text", text: "quoted line" }] }],
    });
  });

  it("parses a fenced quoteblock with nested content", () => {
    const doc = parseWikitextToDoc("<<<\n! Nested heading\n<<<");
    expect(doc.content[0]).toEqual({
      type: "quoteblock",
      content: [{ type: "heading", attrs: { level: 1 }, content: [{ type: "text", text: "Nested heading" }] }],
    });
  });

  it("parses a table with a header cell", () => {
    const doc = parseWikitextToDoc("|!Name|!Age|\n|Alice|30|");
    expect(doc.content[0]).toMatchObject({
      type: "table",
      content: [
        {
          type: "tableRow",
          content: [
            { type: "tableHeader", content: [{ type: "paragraph", content: [{ type: "text", text: "Name" }] }] },
            { type: "tableHeader", content: [{ type: "paragraph", content: [{ type: "text", text: "Age" }] }] },
          ],
        },
        {
          type: "tableRow",
          content: [
            { type: "tableCell", content: [{ type: "paragraph", content: [{ type: "text", text: "Alice" }] }] },
            { type: "tableCell", content: [{ type: "paragraph", content: [{ type: "text", text: "30" }] }] },
          ],
        },
      ],
    });
  });

  it("parses a raw HTML block as one opaque block", () => {
    const doc = parseWikitextToDoc('<div class="callout">\n<p>Hi</p>\n</div>');
    expect(doc.content[0]).toEqual({
      type: "htmlBlock",
      attrs: { source: '<div class="callout">\n<p>Hi</p>\n</div>' },
    });
  });

  it("parses a widget block with nested wikitext content", () => {
    const doc = parseWikitextToDoc('<$list filter="[tag[done]]">\n* nested item\n</$list>');
    expect(doc.content[0]).toEqual({
      type: "widgetBlock",
      attrs: { tag: "list", attrsSource: 'filter="[tag[done]]"' },
      content: [
        {
          type: "bulletList",
          content: [
            { type: "listItem", content: [{ type: "paragraph", content: [{ type: "text", text: "nested item" }] }] },
          ],
        },
      ],
    });
  });

  it("parses a self-closing widget block", () => {
    const doc = parseWikitextToDoc('<$macrocall $name="my-macro"/>');
    expect(doc.content[0]).toEqual({
      type: "widgetBlock",
      attrs: { tag: "macrocall", attrsSource: '$name="my-macro"' },
      content: [],
    });
  });

  it("parses an outline block as its own node type, not a generic widget block", () => {
    const doc = parseWikitextToDoc("<$tiddly-bullets-outline/>");
    expect(doc.content[0]).toEqual({ type: "outlineBlock" });
  });

  it("parses a macro call block", () => {
    const doc = parseWikitextToDoc('<<now "YYYY">>');
    expect(doc.content[0]).toEqual({
      type: "macroCallBlock",
      attrs: { name: "now", argsSource: '"YYYY"' },
    });
  });

  it("parses a transclusion block", () => {
    const doc = parseWikitextToDoc("{{MyTiddler||MyTemplate}}");
    expect(doc.content[0]).toEqual({
      type: "transcludeBlock",
      attrs: { title: "MyTiddler", template: "MyTemplate" },
    });
  });

  it("extracts a leading pragma prefix into one block", () => {
    const doc = parseWikitextToDoc("\\define my-macro(a)\n$a$\n\\end\n\n! Body");
    expect(doc.content[0]).toEqual({
      type: "pragmaBlock",
      attrs: { source: "\\define my-macro(a)\n$a$\n\\end" },
    });
    expect(doc.content[1]).toMatchObject({ type: "heading", attrs: { level: 1 } });
  });

  it("parses an inline image", () => {
    const doc = parseWikitextToDoc("[img[Alt text|images/logo.png]]");
    expect(doc.content[0]).toEqual({
      type: "paragraph",
      content: [{ type: "image", attrs: { src: "images/logo.png", alt: "Alt text" } }],
    });
  });

  it("returns an empty paragraph for empty input", () => {
    const doc = parseWikitextToDoc("");
    expect(doc.content).toEqual([{ type: "paragraph", content: [] }]);
  });
});

describe("opening a note never hides part of it", () => {
  it("shows every list when different kinds follow each other", () => {
    const { content } = parseWikitextToDoc("* bullet\n\n# number\n\n> quote");
    expect(content.map((node) => node.type)).toEqual(["bulletList", "orderedList", "blockquote"]);
  });

  it.each([
    ["a quote with a citation", "<<<\nTo be\n<<< Hamlet"],
    ["a quote with a class", "<<<.tc-big-quote\nTo be\n<<<"],
    ["a quote that is never closed", "<<<\nTo be"],
    ["text after a widget", '<$link to="Home"/> then text'],
    ["a widget tag on several lines", '<$list\n  filter="[tag[x]]"\n>\n\nitem\n\n</$list>'],
  ])("keeps %s as a block of its source", (_name, source) => {
    const doc = parseWikitextToDoc(source);
    expect(doc.content).toEqual([{ type: "htmlBlock", attrs: { source } }]);
    expect(serializeDocToWikitext(doc)).toBe(source);
  });
});
