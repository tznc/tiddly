import { describe, expect, it } from "vitest";

import { buildDocRequest, docTitles, leadingPragmas, sectionFormat, splitBlocks, type DocWiki } from "./assemble";

type Fields = Record<string, unknown>;

function fakeWiki(tiddlers: Record<string, Fields>): DocWiki {
  return {
    getTiddler: (title) => (tiddlers[title] ? { fields: { title, ...tiddlers[title] } } : undefined),
    renderText: (_out, _type, text, options) =>
      `<html of="${String(options?.variables?.currentTiddler)}">${text}</html>`,
  };
}

describe("sectionFormat", () => {
  it("maps tiddler types to Weavon readers, rendering wikitext and unknown types to html", () => {
    expect(sectionFormat("text/x-markdown")).toBe("markdown");
    expect(sectionFormat("text/markdown")).toBe("markdown");
    expect(sectionFormat("text/x-latex")).toBe("latex");
    expect(sectionFormat("application/x-tex")).toBe("latex");
    expect(sectionFormat("text/x-typst")).toBe("typst");
    expect(sectionFormat("text/x-org")).toBe("org");
    expect(sectionFormat("text/vnd.tiddlywiki")).toBe("html");
    expect(sectionFormat(undefined)).toBe("html");
    expect(sectionFormat("text/plain")).toBe("html");
  });
});

describe("splitBlocks", () => {
  it("splits a body at block-level transclusions, keeping the text between them", () => {
    expect(splitBlocks("Intro\ntext\n\n{{A}}\n  {{B||Tpl}}  \nInline {{C}} stays\n\n")).toEqual([
      { kind: "text", text: "Intro\ntext" },
      { kind: "transclude", title: "A", template: null },
      { kind: "transclude", title: "B", template: "Tpl" },
      { kind: "text", text: "Inline {{C}} stays" },
    ]);
    expect(splitBlocks("  \n")).toEqual([]);
  });
});

describe("leadingPragmas", () => {
  it("returns the pragma lines at the top of a wikitext body, including multi-line definitions", () => {
    const body = "\\whitespace trim\n\\define greet(name)\nHi $name$\n\\end\n\\define one() 1\n\nBody";
    expect(leadingPragmas(body)).toBe("\\whitespace trim\n\\define greet(name)\nHi $name$\n\\end\n\\define one() 1");
    expect(leadingPragmas("Body\n\\define late() x")).toBe("");
  });
});

describe("buildDocRequest", () => {
  it("exports a plain tiddler as one section in its own format", () => {
    const wiki = fakeWiki({ Note: { type: "text/x-markdown", text: "# Hi" } });
    expect(buildDocRequest(wiki, "Note")).toEqual({
      title: "Note",
      authors: [],
      sections: [{ title: null, format: "markdown", source: "# Hi" }],
    });
  });

  it("passes each transcluded tiddler in its own format and the text between in the host's format", () => {
    const wiki = fakeWiki({
      Paper: {
        type: "text/x-markdown",
        text: "Abstract *a*\n{{Intro}}\nBridge\n{{Proof}}",
        "doc-title": "A Study",
      },
      Intro: { type: "text/x-typst", text: "= Intro" },
      Proof: { type: "text/x-latex", text: "$x^2$" },
    });
    expect(buildDocRequest(wiki, "Paper")).toEqual({
      title: "A Study",
      authors: [],
      sections: [
        { title: null, format: "markdown", source: "Abstract *a*" },
        { title: null, format: "typst", source: "= Intro" },
        { title: null, format: "markdown", source: "Bridge" },
        { title: null, format: "latex", source: "$x^2$" },
      ],
    });
  });

  it("renders wikitext blocks through TiddlyWiki with the body's pragmas and its own currentTiddler", () => {
    const wiki = fakeWiki({
      Paper: {
        text: "\\define who() Ada\nBy <<who>>\n{{Part}}",
        "doc-authors": "[[Ada Lovelace]]",
      },
      Part: { text: "Part text" },
    });
    expect(buildDocRequest(wiki, "Paper")).toEqual({
      title: "Paper",
      authors: ["Ada Lovelace"],
      sections: [
        {
          title: null,
          format: "html",
          source: '<html of="Paper">\\define who() Ada\nBy <<who>></html>',
        },
        {
          title: null,
          format: "html",
          source: '<html of="Part">Part text</html>',
        },
      ],
    });
  });

  it("expands nested transclusions and renders templated ones through TiddlyWiki", () => {
    const wiki = fakeWiki({
      Book: {
        type: "text/x-markdown",
        text: "{{Chapter}}\n{{Fig||ImageTemplate}}",
      },
      Chapter: { type: "text/x-markdown", text: "Ch\n{{Section}}" },
      Section: { type: "text/x-markdown", text: "Sec" },
      Fig: { type: "image/png" },
    });
    expect(buildDocRequest(wiki, "Book").sections).toEqual([
      { title: null, format: "markdown", source: "Ch" },
      { title: null, format: "markdown", source: "Sec" },
      {
        title: null,
        format: "html",
        source: '<html of="Book">{{Fig||ImageTemplate}}</html>',
      },
    ]);
  });

  it("exports a canvas as a list of its cards, with only the links drawn on it between cards below each card", () => {
    const layout = { "A b": "0,0", C: "1,1", "<G> & |": "2,2" };
    const wiki = fakeWiki({
      Map: { tags: ["$:/tags/Canvas"], type: "application/json", text: JSON.stringify(layout) },
      "A b": {
        text: '<div class="tiddly-canvas-links" data-canvas="Map">[[C]] [[A b]] [[Off]]</div>',
      },
      C: { type: "text/x-markdown", text: "Canvas links (Other): [A b](<#A b>)" },
    });
    const [ab, c, odd] = [
      '<a href="#A%20b">A b</a>',
      '<a href="#C">C</a>',
      '<a href="#%3CG%3E%20%26%20%7C">&#60;G&#62; &#38; |</a>',
    ];
    expect(buildDocRequest(wiki, "Map").sections).toEqual([
      {
        title: null,
        format: "html",
        source: `<ul><li>${ab}<ul><li>${c}</li></ul></li><li>${c}</li><li>${odd}</li></ul>`,
      },
    ]);
    expect(docTitles(wiki, "Map")).toEqual(["Map", "A b", "C", "<G> & |"]);
  });

  it("says so when a canvas has no cards or cannot be read", () => {
    const canvas = (text: string) =>
      buildDocRequest(fakeWiki({ Map: { tags: "$:/tags/Canvas", type: "application/json", text } }), "Map").sections;
    expect(canvas("{}")).toEqual([{ title: null, format: "html", source: "<p>This canvas has no cards.</p>" }]);
    expect(canvas("{oops")).toEqual([{ title: null, format: "html", source: "<p>This canvas could not be read.</p>" }]);
  });

  it("names missing and circular transclusions in the error", () => {
    expect(() => buildDocRequest(fakeWiki({}), "Gone")).toThrow(/Gone/);
    expect(() => buildDocRequest(fakeWiki({ P: { text: "{{Missing section}}" } }), "P")).toThrow(/Missing section/);
    const loop = fakeWiki({ A: { text: "{{B}}" }, B: { text: "{{A}}" } });
    expect(() => buildDocRequest(loop, "A")).toThrow(/A → B → A/);
  });
});

describe("docTitles", () => {
  it("lists the tiddler and every tiddler it transcludes, without rendering", () => {
    const wiki = fakeWiki({
      Book: { text: "{{Chapter}}\n{{Fig||Tpl}}\n{{Gone}}" },
      Chapter: { text: "{{Book}}\n{{Section}}" },
      Section: { text: "x" },
    });
    expect(docTitles(wiki, "Book")).toEqual(["Book", "Chapter", "Section", "Fig", "Tpl", "Gone"]);
  });
});
