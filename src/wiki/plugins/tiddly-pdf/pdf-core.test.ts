import { describe, expect, it } from "vitest";
import {
  ANNOTATION_TAG,
  appendQuote,
  literatureNoteFields,
  literatureNoteTitle,
  noteQuote,
  annotationTitle,
  buildAnnotationFields,
  denormalizeRect,
  generateAnnotationId,
  isPdfFields,
  listAnnotations,
  mergeLineRects,
  normalizeRects,
  parseAnnotation,
  quoteMarkup,
  targetStateTitle,
} from "./pdf-core";

describe("isPdfFields", () => {
  it("matches application/pdf only", () => {
    expect(isPdfFields({ type: "application/pdf" })).toBe(true);
    expect(isPdfFields({ type: " Application/PDF " })).toBe(true);
    expect(isPdfFields({ type: "text/vnd.tiddlywiki" })).toBe(false);
    expect(isPdfFields({})).toBe(false);
  });
});

describe("annotation ids and titles", () => {
  it("builds titles under the PDF title", () => {
    expect(annotationTitle("Paper.pdf", "20261217093000123")).toBe("Paper.pdf/annotation/20261217093000123");
  });

  it("dedupes timestamp ids", () => {
    const date = new Date(2026, 11, 17, 9, 30, 0, 123);
    expect(generateAnnotationId(date, new Set())).toBe("20261217093000123");
    expect(generateAnnotationId(date, new Set(["20261217093000123"]))).toBe("20261217093000123-2");
  });
});

describe("rect normalization", () => {
  const page = { left: 100, top: 50, width: 400, height: 800 };

  it("maps client rects to 0–1 page space", () => {
    expect(normalizeRects([{ left: 140, top: 130, width: 200, height: 16 }], page)).toEqual([
      { x: 0.1, y: 0.1, w: 0.5, h: 0.02 },
    ]);
  });

  it("clamps rects that spill past the page and drops empty ones", () => {
    expect(
      normalizeRects(
        [
          { left: 80, top: 50, width: 60, height: 40 },
          { left: 200, top: 200, width: 0, height: 10 },
        ],
        page,
      ),
    ).toEqual([{ x: 0, y: 0, w: 0.1, h: 0.05 }]);
  });

  it("round-trips through any zoom", () => {
    const [rect] = normalizeRects([{ left: 140, top: 130, width: 200, height: 16 }], page);
    expect(denormalizeRect(rect, { width: 800, height: 1600 })).toEqual({
      left: 80,
      top: 160,
      width: 400,
      height: 32,
    });
  });

  it("merges rects on the same line", () => {
    expect(
      mergeLineRects([
        { x: 0.1, y: 0.1, w: 0.2, h: 0.02 },
        { x: 0.3, y: 0.101, w: 0.1, h: 0.019 },
        { x: 0.1, y: 0.2, w: 0.3, h: 0.02 },
      ]),
    ).toEqual([
      { x: 0.1, y: 0.1, w: 0.3, h: 0.02 },
      { x: 0.1, y: 0.2, w: 0.3, h: 0.02 },
    ]);
  });
});

describe("annotation tiddlers", () => {
  const input = {
    pdfTitle: "Paper.pdf",
    id: "20261217093000123",
    page: 3,
    rects: [{ x: 0.1, y: 0.2, w: 0.3, h: 0.02 }],
    quote: "  the quoted text ",
    color: "yellow",
    comment: "My comment",
    now: "20261217093000123",
  };

  it("builds fields linked to the PDF", () => {
    expect(buildAnnotationFields(input)).toEqual({
      title: "Paper.pdf/annotation/20261217093000123",
      tags: `[[Paper.pdf]] ${ANNOTATION_TAG}`,
      type: "text/vnd.tiddlywiki",
      text: "My comment",
      "pdf-source": "Paper.pdf",
      "pdf-page": "3",
      "pdf-rects": JSON.stringify(input.rects),
      "pdf-quote": "the quoted text",
      "pdf-color": "yellow",
      created: input.now,
      modified: input.now,
    });
  });

  it("parses back, rejecting malformed fields", () => {
    const fields = buildAnnotationFields(input);
    expect(parseAnnotation(fields)).toEqual({
      title: fields.title,
      pdfTitle: "Paper.pdf",
      page: 3,
      rects: input.rects,
      quote: "the quoted text",
      color: "yellow",
      comment: "My comment",
      kind: "text",
      snapshot: "",
    });
    expect(parseAnnotation({ ...fields, "pdf-page": "x" })).toBeNull();
    expect(parseAnnotation({ ...fields, "pdf-rects": "{" })).toBeNull();
    expect(parseAnnotation({ title: "Plain" })).toBeNull();
  });

  it("lists a PDF's annotations in reading order", () => {
    const make = (id: string, page: number, y: number) =>
      buildAnnotationFields({
        ...input,
        id,
        page,
        rects: [{ x: 0, y, w: 0.1, h: 0.01 }],
      });
    const tiddlers: Record<string, Record<string, string>> = {};
    for (const fields of [make("c", 2, 0.5), make("a", 1, 0.9), make("b", 2, 0.1)]) tiddlers[fields.title] = fields;
    tiddlers["Other/annotation/z"] = {
      ...make("z", 1, 0),
      "pdf-source": "Other.pdf",
      title: "Other/annotation/z",
    };
    const wiki = {
      filterTiddlers: () => Object.keys(tiddlers),
      getTiddler: (title: string) => (tiddlers[title] ? { fields: tiddlers[title] } : undefined),
    };
    expect(listAnnotations(wiki, "Paper.pdf").map((a) => a.title)).toEqual([
      "Paper.pdf/annotation/a",
      "Paper.pdf/annotation/b",
      "Paper.pdf/annotation/c",
    ]);
  });
});

describe("quoteMarkup", () => {
  it("transcludes through the quote template", () => {
    expect(quoteMarkup("Paper.pdf/annotation/1")).toBe(
      "{{Paper.pdf/annotation/1||$:/plugins/tiddly-app-pdf/ui/QuoteTemplate}}",
    );
  });

  it("falls back to the widget form for titles that break {{ }}", () => {
    expect(quoteMarkup("A}}B/annotation/1")).toBe(
      '<$tiddler tiddler="""A}}B/annotation/1"""><$transclude tiddler="$:/plugins/tiddly-app-pdf/ui/QuoteTemplate"/></$tiddler>',
    );
  });
});

describe("noteQuote", () => {
  const fields = {
    title: "Paper.pdf/annotation/1",
    "pdf-source": "Paper.pdf",
    "pdf-page": "3",
    "pdf-quote": "1. the quick\nbrown [[fox]]",
  };

  it("writes an Org note an Org quote of the words, with a link to the highlight", () => {
    expect(noteQuote("text/x-org", fields)).toBe(
      "#+begin_quote\n\u200b1. the quick brown [\u200b[fox]]\n\n[[Paper.pdf/annotation/1][Paper.pdf, p. 3]]\n#+end_quote",
    );
  });

  it("keeps only the link for a region with no words", () => {
    expect(noteQuote("text/x-org", { ...fields, "pdf-quote": "" })).toBe(
      "#+begin_quote\n[[Paper.pdf/annotation/1][Paper.pdf, p. 3]]\n#+end_quote",
    );
  });

  it("leaves other notes with the transclusion", () => {
    expect(noteQuote("text/vnd.tiddlywiki", fields)).toBe(quoteMarkup(fields.title));
    expect(noteQuote("text/x-markdown", fields)).toBe(quoteMarkup(fields.title));
  });
});

describe("targetStateTitle", () => {
  it("names the per-PDF jump state", () => {
    expect(targetStateTitle("Paper.pdf")).toBe("$:/state/tiddly-pdf/target/Paper.pdf");
  });
});

describe("literature notes", () => {
  it("names the note after the PDF without its extension", () => {
    expect(literatureNoteTitle("Paper.pdf")).toBe("Paper notes");
    expect(literatureNoteTitle("Report")).toBe("Report notes");
  });

  it("builds a literature-stage Zettel tagged with the PDF", () => {
    expect(literatureNoteFields("Paper.pdf", "20261217093000123")).toEqual({
      title: "Paper notes",
      tags: "[[Paper.pdf]] Zettel",
      type: "text/vnd.tiddlywiki",
      text: "",
      "note-stage": "literature",
      "zettel-source": "Paper.pdf",
      created: "20261217093000123",
      modified: "20261217093000123",
    });
  });

  it("appends a quote as its own paragraph", () => {
    expect(appendQuote("", "{{A}}")).toBe("{{A}}\n");
    expect(appendQuote("Intro", "{{A}}")).toBe("Intro\n\n{{A}}\n");
    expect(appendQuote("Intro\n\n", "{{A}}")).toBe("Intro\n\n{{A}}\n");
    expect(appendQuote("Intro \n", "{{A}}")).toBe("Intro \n\n{{A}}\n");
    expect(appendQuote("Intro\n\n\n", "{{A}}")).toBe("Intro\n\n\n{{A}}\n");
  });
});
