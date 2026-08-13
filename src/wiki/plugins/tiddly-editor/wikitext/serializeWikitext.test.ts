import { describe, expect, it } from "vitest";

import { parseWikitextToDoc } from "./parseWikitext";
import { serializeDocToWikitext } from "./serializeWikitext";
import type { WikiDocJSON } from "./types";

function roundTrip(text: string): string {
  return serializeDocToWikitext(parseWikitextToDoc(text));
}

describe("serializeDocToWikitext", () => {
  it("round-trips a paragraph with inline marks", () => {
    expect(roundTrip("Hello ''world'' and //friends//.")).toBe("Hello ''world'' and //friends//.");
  });

  it("round-trips headings", () => {
    expect(roundTrip("!! Section Title")).toBe("!! Section Title");
  });

  it("round-trips a horizontal rule", () => {
    expect(roundTrip("---")).toBe("---");
  });

  it("round-trips a code block with language", () => {
    expect(roundTrip("```js\nconst a = 1;\n```")).toBe("```js\nconst a = 1;\n```");
  });

  it("round-trips a flat bullet list", () => {
    expect(roundTrip("* one\n* two")).toBe("* one\n* two");
  });

  it("round-trips nested lists across mixed marker types", () => {
    expect(roundTrip("* parent\n*# child")).toBe("* parent\n*# child");
  });

  it("round-trips definition lists", () => {
    expect(roundTrip("; Term\n: Description")).toBe("; Term\n: Description");
  });

  it("round-trips list-style blockquotes", () => {
    expect(roundTrip("> quoted line")).toBe("> quoted line");
  });

  it("round-trips a fenced quoteblock", () => {
    expect(roundTrip("<<<\n! Nested heading\n<<<")).toBe("<<<\n! Nested heading\n<<<");
  });

  it("round-trips a table with a header row", () => {
    expect(roundTrip("|!Name|!Age|\n|Alice|30|")).toBe("|!Name|!Age|\n|Alice|30|");
  });

  // TipTap's table extension represents a merged cell (from the toolbar's "Merge cells"
  // command) as a single tableCell node carrying colspan/rowspan attrs, with the other
  // constituent cell nodes removed from the row's content -- it does not add any placeholder
  // node for them. TiddlyWiki's own wikitext table syntax has a real mechanism for this
  // (a lone `<` cell means "merge left", a lone `~` cell means "merge with the cell above"),
  // but serializeTable (in serializeWikitext.ts) does not emit it: it just joins whatever
  // cells remain in row.content with "|", silently losing both the colspan/rowspan
  // information and the row's column count. This test documents that gap directly against
  // the merged-cell doc shape TipTap actually produces, without needing to drive a mouse
  // drag through a CellSelection in a UI test.
  it("silently drops colspan when serializing a merged table cell (documents a known gap)", () => {
    const mergedDoc: WikiDocJSON = {
      type: "doc",
      content: [
        {
          type: "table",
          content: [
            {
              type: "tableRow",
              attrs: { rowType: null },
              content: [
                { type: "tableHeader", content: [{ type: "paragraph", content: [{ type: "text", text: "Name" }] }] },
                { type: "tableHeader", content: [{ type: "paragraph", content: [{ type: "text", text: "Age" }] }] },
              ],
            },
            {
              type: "tableRow",
              attrs: { rowType: null },
              content: [
                {
                  type: "tableCell",
                  attrs: { colspan: 2, rowspan: 1 },
                  content: [{ type: "paragraph", content: [{ type: "text", text: "Alice" }] }],
                },
              ],
            },
          ],
        },
      ],
    };

    const wikitext = serializeDocToWikitext(mergedDoc);

    // What ships today: the merged row serializes with only 1 cell instead of 2, so its
    // column count no longer matches the header row -- a malformed wikitext table -- and
    // the colspan is nowhere in the output, so re-parsing it can never restore the merge.
    expect(wikitext).toBe("|!Name|!Age|\n|Alice|");
    expect(wikitext).not.toContain("colspan");

    // Round-tripping that output back through the parser both loses the merge AND
    // silently reinterprets the row as a single-column "Alice" cell, rather than
    // failing loudly -- confirming this is a silent data-loss path, not just a
    // one-way gap.
    const reparsed = parseWikitextToDoc(wikitext) as WikiDocJSON;
    const reparsedFirstDataRow = (reparsed.content[0].content as typeof mergedDoc.content[0]["content"])![1];
    expect(reparsedFirstDataRow.content).toHaveLength(1);
  });

  it("round-trips a raw HTML block verbatim", () => {
    const html = '<div class="callout">\n<p>Hi</p>\n</div>';
    expect(roundTrip(html)).toBe(html);
  });

  it("round-trips a widget block with nested content", () => {
    const wikitext = '<$list filter="[tag[done]]">\n* nested item\n</$list>';
    expect(roundTrip(wikitext)).toBe(wikitext);
  });

  it("expands a self-closing widget block to an explicit open/close pair", () => {
    expect(roundTrip('<$macrocall $name="my-macro"/>')).toBe('<$macrocall $name="my-macro">\n</$macrocall>');
  });

  it("round-trips a macro call block", () => {
    expect(roundTrip('<<now "YYYY">>')).toBe('<<now "YYYY">>');
  });

  it("round-trips a transclusion block", () => {
    expect(roundTrip("{{MyTiddler||MyTemplate}}")).toBe("{{MyTiddler||MyTemplate}}");
  });

  it("round-trips a leading pragma prefix", () => {
    const wikitext = "\\define my-macro(a)\n$a$\n\\end\n\n! Body";
    expect(roundTrip(wikitext)).toBe(wikitext);
  });

  it("round-trips an inline image", () => {
    expect(roundTrip("[img[Alt text|images/logo.png]]")).toBe("[img[Alt text|images/logo.png]]");
  });

  it("round-trips a link", () => {
    expect(roundTrip("[[Some Page]]")).toBe("[[Some Page]]");
    expect(roundTrip("[[Label|Some Page]]")).toBe("[[Label|Some Page]]");
  });
});
