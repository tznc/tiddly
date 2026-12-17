import { describe, expect, it } from "vitest";

import {
  buildDocRequest,
  DOC_TAG,
  sectionFormat,
  type DocWiki,
} from "./assemble";

type Fields = Record<string, unknown>;

function fakeWiki(tiddlers: Record<string, Fields>): DocWiki {
  return {
    getTiddler: (title) =>
      tiddlers[title] ? { fields: { title, ...tiddlers[title] } } : undefined,
    renderTiddler: (type, title) =>
      `<rendered type="${type}">${String(tiddlers[title]?.text ?? "")}</rendered>`,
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
    expect(sectionFormat("")).toBe("html");
    expect(sectionFormat("text/plain")).toBe("html");
  });
});

describe("buildDocRequest", () => {
  it("exports a single tiddler as is, rendering wikitext through TiddlyWiki so transclusions resolve", () => {
    const wiki = fakeWiki({ Note: { text: "Hello {{Other}}" } });
    expect(buildDocRequest(wiki, "Note")).toEqual({
      title: "Note",
      authors: [],
      sections: [
        {
          title: null,
          format: "html",
          source: '<rendered type="text/html">Hello {{Other}}</rendered>',
        },
      ],
    });
  });

  it("passes markdown, latex and typst sources through unrendered", () => {
    const wiki = fakeWiki({ Md: { type: "text/x-markdown", text: "# Hi" } });
    expect(buildDocRequest(wiki, "Md").sections).toEqual([
      { title: null, format: "markdown", source: "# Hi" },
    ]);
  });

  it("builds a document tiddler from its list, in order, with section headings and metadata", () => {
    const wiki = fakeWiki({
      Paper: {
        tags: [DOC_TAG],
        list: ["Intro", "Methods"],
        text: "Abstract text",
        "doc-title": "A Study",
        "doc-authors": "[[Ada Lovelace]] Turing",
      },
      Intro: { type: "text/x-markdown", text: "Intro body" },
      Methods: { type: "text/x-latex", text: "\\emph{m}" },
    });
    expect(buildDocRequest(wiki, "Paper")).toEqual({
      title: "A Study",
      authors: ["Ada Lovelace", "Turing"],
      sections: [
        {
          title: null,
          format: "html",
          source: '<rendered type="text/html">Abstract text</rendered>',
        },
        { title: "Intro", format: "markdown", source: "Intro body" },
        { title: "Methods", format: "latex", source: "\\emph{m}" },
      ],
    });
  });

  it("skips the empty document body and section headings when doc-section-headings is no", () => {
    const wiki = fakeWiki({
      Paper: {
        tags: [DOC_TAG],
        list: ["A"],
        text: "  ",
        "doc-section-headings": "no",
      },
      A: { type: "text/x-markdown", text: "a" },
    });
    expect(buildDocRequest(wiki, "Paper").sections).toEqual([
      { title: null, format: "markdown", source: "a" },
    ]);
  });

  it("accepts list and tags as TiddlyWiki list strings", () => {
    const wiki = fakeWiki({
      Paper: { tags: `[[${DOC_TAG}]]`, list: "[[Part one]]" },
      "Part one": { type: "text/x-markdown", text: "x" },
    });
    expect(buildDocRequest(wiki, "Paper").sections.map((s) => s.title)).toEqual(
      ["Part one"],
    );
  });

  it("names missing tiddlers in the error", () => {
    expect(() => buildDocRequest(fakeWiki({}), "Gone")).toThrow(/Gone/);
    const wiki = fakeWiki({
      Paper: { tags: [DOC_TAG], list: ["Missing section"] },
    });
    expect(() => buildDocRequest(wiki, "Paper")).toThrow(/Missing section/);
  });
});
