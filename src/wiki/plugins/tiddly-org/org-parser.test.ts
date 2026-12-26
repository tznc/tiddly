// @vitest-environment node
import { createRequire } from "node:module";
import path from "node:path";
import { buildSync } from "esbuild";
import { beforeAll, describe, expect, it } from "vitest";

const require = createRequire(import.meta.url);

type Tw = {
  boot: { argv: string[]; boot(callback: () => void): void };
  config: { fileExtensionInfo: Record<string, { type: string }> };
  wiki: {
    addTiddler(fields: Record<string, string>): void;
    renderTiddler(type: string, title: string, options?: object): string;
  };
};

const parserModule = {
  title: "$:/plugins/tiddly-org/org-parser.js",
  type: "application/javascript",
  "module-type": "parser",
  text: buildSync({
    entryPoints: [path.join(__dirname, "org-parser.ts")],
    bundle: true,
    format: "cjs",
    platform: "browser",
    write: false,
    external: ["$:/core/modules/widgets/widget.js"],
  }).outputFiles[0].text,
};

const bootWiki = async (modules: object[] = []): Promise<Tw> => {
  const tw = require("tiddlywiki").TiddlyWiki() as Tw & {
    preloadTiddlers: object[];
  };
  tw.preloadTiddlers = [parserModule, ...modules];
  tw.boot.argv = ["--version"];
  await new Promise<void>((resolve) => tw.boot.boot(resolve));
  return tw;
};

const stubWidget = (name: string) => ({
  title: `$:/test/${name}.js`,
  type: "application/javascript",
  "module-type": "widget",
  text: `var W = require("$:/core/modules/widgets/widget.js").widget;
function S(n, o) { this.initialise(n, o); }
S.prototype = new W();
S.prototype.render = function (parent, next) {
  this.computeAttributes();
  var el = this.document.createElement("${name}-stub");
  for (var k in this.attributes) el.setAttribute(k, this.attributes[k]);
  parent.insertBefore(el, next);
  this.domNodes.push(el);
};
exports["${name}"] = S;`,
});

const FIXTURE = `#+TITLE: Project notes
* TODO [#A] Write the report :work:urgent:
Some *bold*, /italic/, _under_, =verb=, ~code~ and +strike+ text.
See [[Other Tiddler]], [[file:dir/notes.org][the notes]], [[id:1234][by id]], [[denote:20240101T000000]] and [[https://example.com][web]].
** DONE Sub item
- one
- [ ] unchecked
- [X] checked
  1. nested
`;

describe("text/x-org parser", () => {
  let tw: Tw;
  beforeAll(async () => {
    tw = await bootWiki();
  });

  const render = (wiki: Tw, text: string) => {
    wiki.wiki.addTiddler({ title: "Doc", type: "text/x-org", text });
    return wiki.wiki.renderTiddler("text/html", "Doc");
  };

  it("maps the .org extension to text/x-org", () => {
    expect(tw.config.fileExtensionInfo[".org"]?.type).toBe("text/x-org");
  });

  describe("fixture document", () => {
    let html: string;
    beforeAll(() => {
      html = render(tw, FIXTURE);
    });

    it("renders headings with TODO, priority and tag chips", () => {
      expect(html).toMatch(/<h1[^>]*>.*Write the report.*<\/h1>/s);
      expect(html).toContain('<span class="tiddly-org-chip tiddly-org-todo" data-keyword="TODO">TODO</span>');
      expect(html).toContain('<span class="tiddly-org-chip tiddly-org-priority">#A</span>');
      expect(html).toContain(
        '<span class="tiddly-org-tags"><span class="tiddly-org-tag">work</span><span class="tiddly-org-tag">urgent</span></span>',
      );
      expect(html).toContain(
        '<span class="tiddly-org-chip tiddly-org-todo tiddly-org-done" data-keyword="DONE">DONE</span>',
      );
      expect(html).toMatch(/<h2[^>]*>.*Sub item.*<\/h2>/s);
    });

    it("renders emphasis", () => {
      for (const part of [
        "<strong>bold</strong>",
        "<em>italic</em>",
        "<u>under</u>",
        "<code>verb</code>",
        "<code>code</code>",
        "<s>strike</s>",
      ])
        expect(html).toContain(part);
    });

    it("renders links", () => {
      expect(html).toMatch(/<a class="tc-tiddlylink[^"]*" href="#Other%20Tiddler">Other Tiddler<\/a>/);
      expect(html).toMatch(/<a class="tc-tiddlylink[^"]*" href="#notes">the notes<\/a>/);
      expect(html).toContain(
        '<a class="tc-tiddlylink tiddly-org-unresolved" data-org-link-target="1234" data-org-link-type="id">by id</a>',
      );
      expect(html).toContain(
        '<a class="tc-tiddlylink tiddly-org-unresolved" data-org-link-target="20240101T000000" data-org-link-type="denote">denote:20240101T000000</a>',
      );
      expect(html).toMatch(/<a class="tc-tiddlylink-external" href="https:\/\/example.com"[^>]*>web<\/a>/);
    });

    it("renders lists with checkboxes and nesting", () => {
      expect(html).toMatch(/<ul><li>one<\/li><li><input disabled="true" type="checkbox"\/?>unchecked<\/li>/);
      expect(html).toMatch(
        /<input checked="true" disabled="true" type="checkbox"\/?>checked<ol><li>nested<\/li><\/ol><\/li><\/ul>/,
      );
    });

    it("hides #+ keywords", () => {
      expect(html).not.toContain("Project notes");
    });
  });

  it("does not show the #+TITLE line of a file with a byte-order mark", () => {
    expect(render(tw, "\uFEFF#+TITLE: Windows plan\nBody.\n")).not.toContain("TITLE");
  });

  it("reads TODO keywords from the wiki config, and from #+TODO: lines first", () => {
    tw.wiki.addTiddler({
      title: "$:/config/tiddly-org/todo-keywords",
      text: "TODO NEXT | DONE",
    });
    expect(render(tw, "* NEXT Run it\n")).toContain('data-keyword="NEXT">NEXT</span>');
    const own = render(tw, "#+TODO: WAITING | FIXED\n* FIXED Bug\n* NEXT Plain\n");
    expect(own).toContain(
      '<span class="tiddly-org-chip tiddly-org-todo tiddly-org-done" data-keyword="FIXED">FIXED</span>',
    );
    expect(own).not.toContain('data-keyword="NEXT"');
  });

  it("shows the source when orga cannot parse it (a heading with only a keyword)", () => {
    expect(render(tw, "* TODO")).toContain(
      '<div class="tiddly-org-body"><pre class="tiddly-org-raw">* TODO</pre></div>',
    );
  });

  it("keeps unknown elements as raw source", () => {
    const html = render(tw, "#+BEGIN_FOO\nsome *raw* text\n#+END_FOO\n");
    expect(html).toContain('<pre class="tiddly-org-raw">#+BEGIN_FOO\nsome *raw* text\n#+END_FOO</pre>');
  });

  describe("pictures", () => {
    const sources = (html: string) => [...html.matchAll(/<img[^>]* src="([^"]*)"/g)].map((m) => m[1]);

    it("shows the pictures that the Web browser writes, each link alone on its line", () => {
      tw.wiki.addTiddler({ title: "Tide clip.png", type: "image/png", text: "QUJD" });
      const html = render(
        tw,
        "Notes.\n\n[[Tide clip.png]]\n\n[[https://e.com/p][Page]]\n\n[[https://e.com/i%281%29.PNG?w=2]]\n\n[[https://e.com/p][Page]]\n",
      );
      expect(sources(html)).toEqual(["data:image/png;base64,QUJD", "https://e.com/i%281%29.PNG?w=2"]);
      expect(html).not.toContain("tiddly-org-raw");
      expect(html).toContain(">Page</a>");
    });

    it.each([
      "Tides: a guide clip.png",
      "Tides:guide clip.png",
      "File: a clip.png",
      "file: a clip.png",
      "https: the story clip.png",
      "TCP/IP - Wikipedia clip.png",
      "A::B clip.png",
    ])("shows the clip titled %s", (title) => {
      tw.wiki.addTiddler({ title, type: "image/png", text: "QUJD" });
      const html = render(tw, `[[${title}]]\n\n- [[${title}]]\n`);
      expect(sources(html)).toEqual(["data:image/png;base64,QUJD", "data:image/png;base64,QUJD"]);
    });

    it("shows pictures inside a line, a list, a table and a quote", () => {
      const link = "[[https://e.com/a.jpg]]";
      const html = render(tw, `see ${link} here\n\n| ${link} |\n\n#+begin_quote\n${link}\n#+end_quote\n- ${link}\n`);
      expect(sources(html)).toHaveLength(4);
      expect(html).not.toContain("tiddly-org-raw");
    });

    it("keeps one paragraph for a line that starts with a link and the lines after it", () => {
      expect(render(tw, "[[Note]] and *this*\nnext line\n")).toMatch(
        /<div class="tiddly-org-body"><p><a[^>]*>Note<\/a> and <strong>this<\/strong>\nnext line\n?<\/p><\/div>/,
      );
    });

    it("keeps a link with a description, or to another page or note, as a link", () => {
      const html = render(tw, "[[https://e.com/a.png][cat]]\n\n[[https://e.com/page]]\n\n[[Note.png]]\n");
      expect(sources(html)).toEqual([]);
      expect(html.match(/<a /g)).toHaveLength(3);
    });
  });

  describe("blocks and widgets", () => {
    let withWidgets: Tw;
    let html: string;
    beforeAll(async () => {
      withWidgets = await bootWiki([stubWidget("tiddly-cite"), stubWidget("org-macro")]);
      html = render(
        withWidgets,
        `* TODO Report
  SCHEDULED: <2026-12-20 Sun 09:00 +1w> DEADLINE: <2026-12-24 Thu>
  :PROPERTIES:
  :ID: abc
  :END:
Cite [cite:@smith2020; @doe p. 5], macro {{{greet(World, again)}}}, footnote[fn:1].
#+BEGIN_SRC js
const x = 1 < 2;
#+END_SRC
#+BEGIN_QUOTE
Quoted *text*
#+END_QUOTE
#+BEGIN_EXAMPLE
example text
#+END_EXAMPLE
| a | b |
|---+---|
| 1 | 2 |

[fn:1] The footnote.
`,
      );
    });

    it("renders planning lines as badges", () => {
      expect(html).toContain(
        '<div class="tiddly-org-planning-line"><span class="tiddly-org-planning" data-keyword="SCHEDULED">SCHEDULED 2026-12-20 Sun 09:00 +1w</span><span class="tiddly-org-planning" data-keyword="DEADLINE">DEADLINE 2026-12-24 Thu</span></div>',
      );
    });

    it("collapses drawers", () => {
      expect(html).toMatch(
        /<details class="tiddly-org-drawer"><summary>PROPERTIES<\/summary><pre>.*:ID: abc.*<\/pre><\/details>/s,
      );
    });

    it("renders citations and Org macros with their widgets", () => {
      expect(html).toContain(
        '<tiddly-cite-stub items="[{&quot;key&quot;:&quot;smith2020&quot;},{&quot;key&quot;:&quot;doe&quot;,&quot;suffix&quot;:&quot; p. 5&quot;}]" source="[cite:@smith2020; @doe p. 5]"></tiddly-cite-stub>',
      );
      expect(html).toContain(
        '<org-macro-stub args="[&quot;World&quot;,&quot;again&quot;]" name="greet"></org-macro-stub>',
      );
    });

    it("falls back to literal text without the cite and macro widgets", () => {
      const plain = render(tw, "Cite [cite:@smith2020] and {{{greet(x)}}}.");
      expect(plain).toContain('<span class="tiddly-org-cite" data-cite-keys="smith2020">[cite:@smith2020]</span>');
      expect(plain).toContain("{{{greet(x)}}}");
    });

    it("renders footnotes", () => {
      expect(html).toContain('<sup class="tiddly-org-fnref">1</sup>');
      expect(html).toMatch(/<div class="tiddly-org-footnote"><sup>1<\/sup>.*The footnote\..*<\/div>/s);
    });

    it("renders src, quote and example blocks", () => {
      expect(html).toContain("<pre><code>const x = 1 &lt; 2;</code></pre>");
      expect(html).toMatch(/<blockquote><p>Quoted <strong>text<\/strong>\s*<\/p><\/blockquote>/);
      expect(html).toContain('<pre class="tiddly-org-example">example text</pre>');
    });

    it("renders tables with a header row", () => {
      expect(html).toContain(
        "<table><thead><tr><th>a</th><th>b</th></tr></thead><tbody><tr><td>1</td><td>2</td></tr></tbody></table>",
      );
    });
  });
});
