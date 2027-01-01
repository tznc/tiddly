import { describe, expect, it } from "vitest";

import { CANVAS_TAG } from "../tiddly-canvas/canvas-core";
import { buildDocRequest, docTitles, leadingPragmas, sectionFormat, splitBlocks, type DocWiki } from "./assemble";

type Fields = Record<string, unknown>;

function fakeWiki(tiddlers: Record<string, Fields>): DocWiki {
  return {
    filterTiddlers: () => [],
    getTiddler: (title) => (tiddlers[title] ? { fields: { title, ...tiddlers[title] } } : undefined),
    getTiddlerText: (title) => tiddlers[title]?.text as string | undefined,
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
  it("puts the picture of an image note into an exported Markdown note", () => {
    const wiki = fakeWiki({
      "cat.png": { type: "image/png", text: "AAAA" },
      "café (1).svg": { type: "image/svg+xml", text: "<svg/>" },
      Note: {
        type: "text/x-markdown",
        text: "![Cat](cat.png) ![](#caf%C3%A9%20%281%29.svg) ![](https://a.co/b.png) `![](cat.png)`\n\n```\n![](cat.png)\n```",
      },
    });
    expect(buildDocRequest(wiki, "Note").sections[0].source).toBe(
      "![Cat](data:image/png;base64,AAAA) ![](data:image/svg+xml,%3Csvg%2F%3E) ![](https://a.co/b.png) `![](cat.png)`\n\n```\n![](cat.png)\n```",
    );
  });

  it("has TiddlyWiki draw a Markdown table that holds blocks or embeds, and leaves the rest as Markdown", () => {
    const rich = "| a |\n| - |\n| <ul><li>one</li></ul> |\n";
    const embed = "| b |\n| - |\n| x {{Other}} |\n";
    const plain = "| c |\n| - |\n| two<br>lines |\n";
    const code = "```\n| <ul><li>as code</li></ul> |\n```";
    const cloze = "| d |\n| - |\n| {{c1::word}} |\n";
    const wiki = fakeWiki({
      Note: { type: "text/x-markdown", text: `before\n\n${rich}\n${plain}\n${cloze}\n${code}\n\n${embed}\nafter` },
    });
    const html = (source: string) => ({ title: null, format: "html", source: `<html of="Note">${source}</html>` });
    const markdown = (source: string) => ({ title: null, format: "markdown", source });
    expect(buildDocRequest(wiki, "Note").sections).toEqual([
      markdown("before"),
      html(rich),
      markdown(`${plain}\n${cloze}\n${code}`),
      html(embed),
      markdown("after"),
    ]);
  });

  it("keeps the lines of code in a table cell, and drops what only the read view needs", () => {
    const wiki = fakeWiki({ Note: { type: "text/x-markdown", text: "| <pre>x</pre> |" } });
    wiki.renderText = () =>
      '<div class="markdown"><pre><code class="language-js">a<br>b</code></pre><a class="x" rel="r" target="_blank" href="#A">A</a><br></div>';
    expect(buildDocRequest(wiki, "Note").sections[0].source).toBe(
      '<pre><code class="language-js">a\nb</code></pre><a href="#A">A</a><br>',
    );
  });

  it("keeps a Markdown note with a footnote in one piece", () => {
    const text = "| a |\n| - |\n| <ul><li>one[^1]</li></ul> |\n\n[^1]: note";
    const wiki = fakeWiki({ Note: { type: "text/x-markdown", text } });
    expect(buildDocRequest(wiki, "Note").sections).toEqual([{ title: null, format: "markdown", source: text }]);
  });

  it("exports a plain tiddler as one section in its own format", () => {
    const wiki = fakeWiki({ Note: { type: "text/x-markdown", text: "# Hi" } });
    expect(buildDocRequest(wiki, "Note")).toEqual({
      title: "Note",
      authors: [],
      sections: [{ title: null, format: "markdown", source: "# Hi" }],
    });
  });

  it("sends the image tiddlers that an Org note shows with its section", () => {
    const wiki = fakeWiki({
      Note: { type: "text/x-org", text: "[[A clip.png]]\n\n[[file:dir/b.svg]] [[Other]] [[https://e.com/c.png]]" },
      "A clip.png": { type: "image/png", text: "QUJD" },
      "b.svg": { type: "image/svg+xml", text: "<svg/>" },
      Other: { type: "text/vnd.tiddlywiki", text: "no" },
    });
    expect(buildDocRequest(wiki, "Note").sections[0].images).toEqual({
      "A clip.png": "data:image/png;base64,QUJD",
      "dir/b.svg": "data:image/svg+xml,%3Csvg%2F%3E",
    });
  });

  it("keys each Org picture as the reader writes it, and reads a slash as a folder only in a path", () => {
    const png = { type: "image/png", text: "QUJD" };
    const titles = ["TCP/IP - Wikipedia clip.png", "Home / Tides clip.png", "file: a clip.png", "/r/tides clip.png"];
    const wiki = fakeWiki({
      Note: {
        type: "text/x-org",
        text: [...titles, "./dir/b.png", "file:/abs/b.png", "Ocean/b.png"].map((link) => `[[${link}]]`).join("\n\n"),
      },
      ...Object.fromEntries([...titles, "b.png"].map((title) => [title, png])),
    });
    const data = "data:image/png;base64,QUJD";
    expect(buildDocRequest(wiki, "Note").sections[0].images).toEqual({
      "TCP/IP - Wikipedia clip.png": data,
      "Home / Tides clip.png": data,
      " a clip.png": data,
      "file:///r/tides clip.png": data,
      "./dir/b.png": data,
      "file:///abs/b.png": data,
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

  describe("a board in a Markdown note", () => {
    const BOARD = '<$tiddly-board tiddler="a > b"/>';
    const DRAWN = "### To \\*do\\*\n\n- Buy \\[paint\\]\n- Order wood\n\n### Done";
    const source = (text: string) => {
      const wiki = fakeWiki({ Plan: { type: "text/x-markdown", text } });
      wiki.renderText = () => "<h3>To *do*</h3><ul><li>Buy [paint]</li><li>Order wood</li></ul><h3>Done</h3>";
      const { sections } = buildDocRequest(wiki, "Plan");
      expect(sections).toHaveLength(1);
      expect(sections[0].format).toBe("markdown");
      return sections[0].source;
    };

    it.each([
      BOARD,
      "<$tiddly-board/>",
      "<$tiddly-board tiddler='x'/>  ",
      "<$tiddly-board tiddler=<<currentTiddler>>/>",
      '<$tiddly-board\n  tiddler="x"\n/>',
      '<$tiddly-board tiddler="x"></$tiddly-board>',
    ])("is written as Markdown: %j", (board) => {
      expect(source(`Before [^1]\n${board}\nAfter\n\n[^1]: note`)).toBe(
        `Before [^1]\n\n${DRAWN}\n\nAfter\n\n[^1]: note`,
      );
      expect(source(`Before\r\n\r\n${board}\r\n\r\nAfter`)).toContain(DRAWN);
    });

    it("stays in its list item, and does not take in the list or code after it", () => {
      expect(source(`- a\n\n  ${BOARD}\n\n  b`)).toBe(`- a\n\n\n${DRAWN.replace(/^(?=.)/gm, "  ")}\n\n\n  b`);
      expect(source(`${BOARD}\n\n- next`)).toBe(`${DRAWN}\n\n<!-- -->\n\n\n- next`);
      expect(source(`${BOARD}\n\n  text`)).toContain("<!-- -->");
      expect(source(`1. a\n\n   ${BOARD}\n\n1. b`)).not.toContain("<!-- -->");
      expect(source(`- a\n  - b\n\n  ${BOARD}\n\n    still b`)).not.toContain("<!-- -->");
      expect(source(`${BOARD}\n\n    code`)).toBe(`${DRAWN}\n\n<!-- -->\n\n\n    code`);
    });

    it("reads a long text of unfinished board tags quickly", () => {
      const text = "<$tiddly-board <<\n".repeat(1000).trim();
      const start = performance.now();
      expect(source(text)).toBe(text);
      expect(performance.now() - start).toBeLessThan(1000);
    });

    it.each([
      `\`\`\`\n${BOARD}\n\`\`\``,
      `\`\`\`\r\n${BOARD}\r\n\`\`\`\r\n\r\nend`,
      `\`\`\`\`\n\`\`\`\n${BOARD}\n\`\`\`\``,
      `~~~ html\n${BOARD}\n~~~`,
      `\`\`\`\n${BOARD}`,
      `- \`\`\`\n  ${BOARD}\n  \`\`\``,
      `a\n\n    ${BOARD}`,
      `a\n\n<!--\n${BOARD}\n-->\n\nb`,
      `Inline ${BOARD}`,
    ])("is left as written in a sample, a comment or a sentence: %j", (text) => {
      expect(source(text)).toBe(text);
    });
  });

  describe("a plugin's tag in a Markdown note", () => {
    const TAG = "<$user-reading-list/>";
    const source = (text: string, drawn = "") => {
      const wiki = fakeWiki({ Plan: { type: "text/x-markdown", text } });
      wiki.renderText = (_output, _type, tag, options) => {
        expect(tag.trim()).toMatch(/^<\$user-/);
        expect(options?.variables?.["tiddly-export-format"]).toBe("markdown");
        return drawn;
      };
      return buildDocRequest(wiki, "Plan")
        .sections.map((section) => section.source)
        .join("");
    };

    it.each([
      TAG,
      '<$user-reading-list tag="a > b"/>',
      "<$user-reading-list></$user-reading-list>",
      "<$user-books.Chart/>",
    ])("leaves nothing, unless the plugin exports something: %j", (tag) => {
      expect(source(`Before\n\n${tag}\n\nAfter`)).toMatch(/^Before\n+After$/);
      const list = '<div data-export-markdown="yes">**Books**\n\n- Dune &amp; Emma</div>';
      expect(source(`Before\n\n${tag}\n\nAfter`, list)).toMatch(/^Before\n+\*\*Books\*\*\n\n- Dune & Emma\n+After$/);
      expect(source(`- a\n\n  ${tag}`, list)).toMatch(/^- a\n+ {2}\*\*Books\*\*\n\n {2}- Dune & Emma$/);
    });

    it("keeps the text that a widget without the UI kit writes, as text", () => {
      expect(source(`Before\n\n${TAG}`, "<p>2 * 3</p>")).toMatch(/^Before\n+2 \\\* 3$/);
    });

    it.each([`\`\`\`\n${TAG}\n\`\`\``, `Inline ${TAG}`, `a\n\n    ${TAG}`, "<$user-a></$user-b>"])(
      "is left as written in a sample or a sentence: %j",
      (text) => {
        expect(source(text)).toBe(text);
      },
    );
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

  it("never prints a drawing's scene, transcluded or exported itself", () => {
    const wiki = fakeWiki({
      Paper: { type: "text/x-markdown", text: "{{D}}" },
      D: { type: "application/vnd.excalidraw+json", text: '{"elements":[]}' },
    });
    const drawing = [{ title: null, format: "html", source: '<html of="D"><$excalidraw/></html>' }];
    expect(buildDocRequest(wiki, "Paper").sections).toEqual(drawing);
    expect(buildDocRequest(wiki, "D").sections).toEqual(drawing);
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

  it("walks a card that is embedded after the canvas that holds it", () => {
    const wiki = fakeWiki({
      Book: { text: "{{Map}}\n{{Card}}" },
      Map: { tags: CANVAS_TAG, text: JSON.stringify({ Card: "0,0" }) },
      Card: { text: "{{Inside}}" },
      Inside: { text: "x" },
    });
    expect(docTitles(wiki, "Book")).toEqual(["Book", "Map", "Card", "Inside"]);
  });
});
