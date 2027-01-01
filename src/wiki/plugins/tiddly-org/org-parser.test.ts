// @vitest-environment node
import { createRequire } from "node:module";
import path from "node:path";
import { build } from "esbuild";
import { beforeAll, describe, expect, it } from "vitest";
import { orgaPatch } from "../../../build/orga-patch";
import { findCodeBlocks } from "./babel-core";

const require = createRequire(import.meta.url);

type Tw = {
  fakeDocument: Document;
  boot: { argv: string[]; boot(callback: () => void): void };
  config: { fileExtensionInfo: Record<string, { type: string }> };
  wiki: {
    addTiddler(fields: Record<string, string>): void;
    deleteTiddler(title: string): void;
    renderTiddler(type: string, title: string, options?: object): string;
    parseText(type: string, text: string): object;
    makeWidget(parser: object): {
      render(parent: Element, next: null): void;
      refresh(changes: object, parent: Element, next: null): boolean;
    };
  };
};

const parserModule = {
  title: "$:/plugins/tiddly-app-org/org-parser.js",
  type: "application/javascript",
  "module-type": "parser",
  text: (
    await build({
      entryPoints: [path.join(__dirname, "org-parser.ts")],
      bundle: true,
      format: "cjs",
      platform: "browser",
      write: false,
      external: ["$:/core/modules/widgets/widget.js"],
      plugins: [orgaPatch],
    })
  ).outputFiles[0].text,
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

  it("numbers ordered items from a counter cookie, as Org does", () => {
    const html = render(tw, "1. [@5] fifth\n2. sixth\n3. [@start:9] [X] ninth\n4. [@c] letter\n5. [@2]\n");
    expect(html).toContain('<ol><li value="5">fifth</li><li>sixth</li><li value="9">');
    expect(html).toMatch(/<li value="9"><input checked="true" disabled="true" type="checkbox"\/?>ninth<\/li>/);
    expect(html).toContain('<li value="3">letter</li><li value="2"></li></ol>');
  });

  it("hides the counter cookie in unordered lists and counts a box after it", () => {
    const html = render(tw, "* H [/]\n- [@3] one\n- [@4] [-] two\n- [@5] [x] three :: words\n");
    expect(html).toContain("H [1/2]");
    expect(html).toContain("<ul><li>one</li><li><input aria-checked=");
    expect(html).toContain("<strong>three</strong>");
    expect(html).not.toContain("[@");
  });

  it("keeps cookie-like text that is not a counter", () => {
    const html = render(tw, "1. word [@5]\n2. =[@5]=\n3. [@5]th\n4. [ ] [@5] x\n");
    expect(html.match(/\[@5\]/g)).toHaveLength(4);
    expect(html).not.toContain("value=");
  });

  it("draws a half-done box unticked, with its own look", () => {
    const html = render(tw, "- [-] half\n- [X] all\n");
    expect(html).toMatch(/<li><input aria-checked="mixed" class="tiddly-org-partial" disabled="true"[^>]*>half<\/li>/);
    expect(html).toContain('<input checked="true" disabled="true" type="checkbox">all');
  });

  it("shows the words of an inline footnote, and only the mark of a reference", () => {
    const html = render(tw, "A[fn:: Deposit is *500*] B[fn:n1:Call Ana] C[fn:n1]\n");
    const note = '<span class="tiddly-org-fnnote">';
    expect(html).toContain(`A${note}Deposit is <strong>500</strong></span> B`);
    expect(html).toContain(
      `B<sup class="tiddly-org-fnref">n1</sup>${note}Call Ana</span> C<sup class="tiddly-org-fnref">n1</sup>`,
    );
    expect(html).not.toContain("tiddly-org-raw");
  });

  it("keeps the lines and spaces of code results and other ': ' lines", () => {
    const pre = (value: string) => `<pre class="tiddly-org-example">${value}</pre>`;
    expect(render(tw, "#+RESULTS:\n: name    qty\n: apple     2\n:\n:   end\n")).toContain(
      pre("name    qty\napple     2\n\n  end"),
    );
    const mixed = render(tw, "* H\nSee *this*:\n  : a  *b\n  : c* d\nThen [[x]].\n:not one\n");
    expect(mixed).toMatch(
      /<p>See <strong>this<\/strong>:\s*<\/p><pre class="tiddly-org-example">a  \*b\nc\* d<\/pre><p>Then <a/,
    );
    expect(mixed).toContain(":not one");
  });

  it("renders a heading that holds only a keyword", () => {
    const html = render(tw, "* TODO\n* DONE\n** TODO");
    expect(html).not.toContain("tiddly-org-raw");
    expect(html.match(/data-keyword="TODO">TODO<\/span>/g)).toHaveLength(2);
    expect(html).toContain('data-keyword="DONE">DONE</span>');
  });

  it.each([
    ["1000 headings", "* H\n:PROPERTIES:\n:ID: a\n:END:\ntext\n".repeat(1000), /<h1/g, 1000],
    ["3000 lines of text", `* H\n${"some *bold* line\n".repeat(3000)}`, /<strong>/g, 3000],
    ["a 3000-item list", `* H\n${"- item\n".repeat(3000)}`, /<li>/g, 3000],
    ["a 3000-row table", "| a | b |\n".repeat(3000), /<tr>/g, 3000],
    ["a 3000-line code block", `* H\n#+BEGIN_SRC js\n${"x = 1\n".repeat(3000)}#+END_SRC\n`, /x = 1/g, 3000],
  ])("renders %s", (_name, source, part, count) => {
    const html = render(tw, source);
    expect(html).not.toContain("tiddly-org-raw");
    expect(html.match(part)).toHaveLength(count);
  });

  it("renders all of a note with CRLF line ends", () => {
    const html = render(tw, "#+TITLE: C\r\n* TODO\r\nFirst body.\r\n* Second heading\r\nMore *text*.\r\n");
    expect(html).not.toContain("\r");
    expect(html).toContain('data-keyword="TODO">TODO</span>');
    expect(html).toContain("<p>First body.\n</p>");
    expect(html).toContain("Second heading</h1><p>More <strong>text</strong>.");
  });

  it.each([
    ["an empty marker pair after a heading", "* H\n//\n\ntext"],
    ["marker pairs after text", "* H\nsee ** and ==\n\n++\n\n* __ ~~\ntext"],
    ["a marker pair in a footnote", "[fn:1] **\n\ntext"],
    ["a marker pair after a table", "| a |\n~~\n\ntext"],
    ["a Unicode line separator before a star", "* H\n\u2028* \u2029\ntext"],
  ])("renders, and does not freeze on, %s", (_name, source) => {
    const html = render(tw, source);
    expect(html).toContain("text</");
    expect(html).not.toContain('<pre class="tiddly-org-raw">*');
    for (const pair of source.match(/\/\/|\*\*|==|\+\+|__|~~/g) ?? []) expect(html).toContain(pair);
  });

  it("stops orga, alone without the preview's line ends, when it gets no further", async () => {
    const bundle = await build({
      stdin: {
        contents: 'export { parse } from "orga";',
        resolveDir: __dirname,
      },
      bundle: true,
      format: "cjs",
      write: false,
      plugins: [orgaPatch],
    });
    const module = {
      exports: {} as { parse: (source: string, options: object) => unknown },
    };
    new Function("module", "exports", bundle.outputFiles[0].text)(module, module.exports);
    expect(() => module.exports.parse("\u2028* ", { settings: { todo: "TODO" } })).toThrow("orga is stuck");
  });

  it("shows the source when orga cannot parse it", () => {
    const source = "#+TODO: ( | DONE\n* a";
    expect(render(tw, source)).toContain(`<pre class="tiddly-org-raw">${source}</pre>`);
  });

  it("draws nothing for blank lines, comments and comment blocks", () => {
    const html = render(
      tw,
      "#+TITLE: T\n\n# note to self\n\n* H\n:LOGBOOK:\nx\n:END:\n\n#+BEGIN_COMMENT\nhidden\n#+END_COMMENT\n\n- one\n\n- two\n\ntext\n",
    );
    expect(html).not.toContain("tiddly-org-raw");
    expect(html).not.toContain("hidden");
    expect(html.match(/<li>/g)).toHaveLength(2);
    expect(html).not.toContain("<p></p>");
  });

  it("shows links on their own line as links, and image links as images", () => {
    tw.wiki.addTiddler({ title: "here.png", type: "image/png", text: "iVBORw0KGgo=" });
    const html = render(
      tw,
      "[[file:here.png]]\n\n[[file:gone.png]] after\n\n[[https://example.invalid/a.png]]\n\n[[https://example.invalid/b.png][words]]\n",
    );
    expect(html).not.toContain("tiddly-org-raw");
    expect(html).toContain('src="data:image/png;base64,iVBORw0KGgo="');
    expect(html).toMatch(/<a class="tc-tiddlylink[^"]*" href="#gone.png">gone.png<\/a> after/);
    expect(html).toContain('src="https://example.invalid/a.png"');
    expect(html).toMatch(/<a class="tc-tiddlylink-external" href="https:\/\/example.invalid\/b.png"[^>]*>words<\/a>/);
  });

  it("renders centred and verse blocks", () => {
    const html = render(
      tw,
      "#+BEGIN_CENTER\nin the *middle*\n#+END_CENTER\n#+BEGIN_VERSE\n  *Roses* are red,\n\n    - violets /blue/\n#+END_VERSE\n",
    );
    expect(html).not.toContain("tiddly-org-raw");
    expect(html).toMatch(/<div class="tiddly-org-center"><p>in the <strong>middle<\/strong><\/p><\/div>/);
    expect(html).toContain(
      '<p class="tiddly-org-verse"><strong>Roses</strong> are red,\n\n  - violets <em>blue</em></p>',
    );
  });

  it.each(["", "\uFEFF", "# -*- mode: org -*-\n\n"])("folds the property drawer of the file, after %j", (before) => {
    const html = render(tw, `${before}:PROPERTIES:\n:ID: r1\n:END:\n#+TITLE: Roses\nBody.\n`);
    expect(html).toContain(
      '<details class="tiddly-org-drawer"><summary>PROPERTIES</summary><pre>:ID: r1</pre></details><p>Body.',
    );
    expect(html).not.toContain("<p>:ID:");
  });

  it("makes id:, denote: and denote file links open their note", async () => {
    const linked = await bootWiki([stubWidget("org-link")]);
    const html = render(
      linked,
      "[[id:r2::*Roses][garden]] [[denote:20220610T043241]] [[file:sub/20220610T043241--project-plan__work.org::*Now][plan]] [[file:dir/notes.org]]",
    );
    expect(html).toContain('<org-link-stub link="id:r2">');
    expect(html).toContain('<org-link-stub link="denote:20220610T043241">');
    expect(html).toContain('<org-link-stub link="denote:20220610T043241" to="20220610T043241--project-plan__work">');
    expect(html).toMatch(/href="#notes">/);
  });

  it("links mail and web addresses, and shows other schemes as text", () => {
    const html = render(
      tw,
      "[[mailto:a@example.invalid][mail]] [[mailto:b@example.invalid]] [[javascript:alert(1)][run]] [[ftp://example.invalid/f]]",
    );
    expect(html).toContain('href="mailto:a@example.invalid"');
    expect(html).toContain('href="mailto:b@example.invalid"');
    expect(html).not.toContain('href="javascript');
    expect(html).not.toContain('href="//');
    expect(html).toContain('<span title="javascript:alert(1)">run</span>');
    expect(html).toContain(">ftp://example.invalid/f</span>");
  });

  it("links bare and angle-bracket web addresses, but not in code or link labels", () => {
    const html = render(
      tw,
      "See https://example.invalid/a_(b)_c?q=1&r=2. Or <http://example.invalid/x y> (at https://example.invalid/p)\n" +
        "*bold https://example.invalid/bold* =https://example.invalid/code= [[https://example.invalid/l][https://example.invalid/label]]\n",
    );
    const hrefs = [...html.matchAll(/href="([^"]*)"/g)].map((match) => match[1]);
    expect(hrefs).toEqual([
      "https://example.invalid/a_(b)_c?q=1&amp;r=2",
      "http://example.invalid/x y",
      "https://example.invalid/p",
      "https://example.invalid/bold",
      "https://example.invalid/l",
    ]);
    expect(html).toContain("<code>https://example.invalid/code</code>");
    expect(html).not.toContain("&lt;http");
  });

  it("keeps the spaces around a link in a table cell", () => {
    expect(render(tw, "|  see https://example.invalid/t now  |\n")).toMatch(/<td>see <a [^>]*>[^<]*<\/a> now<\/td>/);
  });

  it("keeps signs that can end an address, and puts no link inside a styled link label", () => {
    const html = render(
      tw,
      "https://example.invalid/?sig=dGVzdA== https://example.invalid/a_ [[https://example.invalid/l][*see https://example.invalid/m*]]\n",
    );
    const hrefs = [...html.matchAll(/href="([^"]*)"/g)].map((match) => match[1]);
    expect(hrefs).toEqual([
      "https://example.invalid/?sig=dGVzdA==",
      "https://example.invalid/a_",
      "https://example.invalid/l",
    ]);
    expect(html).toContain("<strong>see https://example.invalid/m</strong>");
  });

  it("expands macros and citations in a link label", () => {
    const html = render(
      tw,
      "[[Other][{{{nosuch}}} and [cite:@a]]] [[https://example.invalid/l][*see* {{{nosuch}}}]]\n",
    );
    const plain = render(tw, "{{{nosuch}}} and [cite:@a]\n");
    const inner = /<p>(.*?)\s*<\/p>/s.exec(plain)![1];
    expect(inner).toContain("tiddly-org-cite");
    expect(html).toContain(`href="#Other">${inner}</a>`);
  });

  it.each(["}", "”", "’", "。", "，然后", "»"])("ends a bare address before %s", (mark) => {
    expect(render(tw, `https://example.invalid/a${mark}`)).toContain('href="https://example.invalid/a"');
  });

  it("does not freeze on a long run of brackets after an address", () => {
    const start = performance.now();
    expect(render(tw, `https://example.invalid/${")".repeat(50_000)}`)).toContain('href="https://example.invalid/"');
    expect(performance.now() - start).toBeLessThan(2000);
  });

  it("shows an image that is added after the note was read", () => {
    const parser = tw.wiki.parseText("text/x-org", "[[file:late.png]]");
    const widget = tw.wiki.makeWidget(parser);
    const container = tw.fakeDocument.createElement("div");
    widget.render(container, null);
    expect(container.innerHTML).toMatch(/<a class="tc-tiddlylink[^"]*" href="#late.png">late.png<\/a>/);
    tw.wiki.addTiddler({ title: "late.png", type: "image/png", text: "iVBORw0KGgo=" });
    widget.refresh({ "late.png": { modified: true } }, container, null);
    expect(container.innerHTML).toContain('src="data:image/png;base64,iVBORw0KGgo="');
  });

  describe("pictures", () => {
    const sources = (html: string) => [...html.matchAll(/<img[^>]* src="([^"]*)"/g)].map((match) => match[1]);
    const PNG = "data:image/png;base64,QUJD";
    const image = (title: string) => ({ title, type: "image/png", text: "QUJD" });

    const draw = (source: string) => {
      const widget = tw.wiki.makeWidget(tw.wiki.parseText("text/x-org", source));
      const container = tw.fakeDocument.createElement("div");
      widget.render(container, null);
      const refresh = (title: string) => widget.refresh({ [title]: { modified: true } }, container, null);
      return { container, refresh };
    };

    it.each([
      "Tides: a guide clip.png",
      "Tides:guide clip.png",
      "File: a clip.png",
      "file: a clip.png",
      "https: the story clip.png",
      "TCP/IP - Wikipedia clip.png",
      "A::B clip.png",
      "#1 tip clip.png",
      "... clip.png 1",
    ])("shows the clip titled %s, inside a line, a list, a table and a quote", (title) => {
      tw.wiki.addTiddler(image(title));
      const link = `[[${title}]]`;
      const html = render(tw, `see ${link} here\n\n- ${link}\n\n| ${link} |\n\n#+begin_quote\n${link}\n#+end_quote\n`);
      expect(sources(html)).toEqual([PNG, PNG, PNG, PNG]);
      expect(html).toMatch(/<p>see <img [^>]*> here\s*<\/p>/);
      expect(html).toMatch(/<li><img [^>]*><\/li>/);
      expect(html).toMatch(/<td><img [^>]*><\/td>/);
      expect(html).toMatch(/<blockquote><p><img [^>]*>\s*<\/p><\/blockquote>/);
    });

    it.each(["late clip.png", "Late: a clip.png", "Late/Night clip.png", "https: late.png 1", "file:later.png"])(
      "shows %s once the image is added, and the link again once it is deleted",
      (title) => {
        const { container, refresh } = draw(`[[${title}]]`);
        const link = container.innerHTML;
        expect(sources(link)).toEqual([]);
        tw.wiki.addTiddler(image(title));
        refresh(title);
        expect(sources(container.innerHTML)).toEqual([PNG]);
        tw.wiki.deleteTiddler(title);
        refresh(title);
        expect(container.innerHTML).toBe(link);
      },
    );

    it("keeps a link to another kind of tiddler, or with a description, as a link", () => {
      tw.wiki.addTiddler({ title: "Words: clip.png", text: "text" });
      tw.wiki.addTiddler({ title: "Paper clip.pdf", type: "application/pdf", text: "QUJD" });
      tw.wiki.addTiddler(image("Named clip.png"));
      const html = render(
        tw,
        "[[Words: clip.png]] [[Paper clip.pdf]] [[Named clip.png][words]] [[https://e.com/a.png?w=2][cat]] [[https://e.com/page?f=a.png]] [[a] b]]",
      );
      expect(sources(html)).toEqual([]);
      expect(html).not.toContain("<embed");
      expect(html).not.toContain("Filter error");
      expect(html).toContain('<span title="words: clip.png">words: clip.png</span>');
      expect(html).toContain(">words</a>");
    });

    it("shows a web image whose address has a query or a fragment", () => {
      const urls = ["https://e.com/i%281%29.PNG?w=2", "http://e.com/a.jpg#top"];
      expect(sources(render(tw, urls.map((url) => `[[${url}]]`).join("\n\n")))).toEqual(urls);
    });
  });

  it("keeps unknown elements as raw source", () => {
    const html = render(tw, "#+BEGIN_FOO\nsome *raw* text\n#+END_FOO\n");
    expect(html).toContain('<pre class="tiddly-org-raw">#+BEGIN_FOO\nsome *raw* text\n#+END_FOO</pre>');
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

  it("fills a file macro however often the note uses it, and in a link label", () => {
    const html = render(tw, `#+MACRO: hi Hello $1\n${"{{{hi(Ana)}}}\n".repeat(1200)}\n[[Other][{{{hi(Ben)}}}]]\n`);
    expect(html.match(/Hello Ana/g)).toHaveLength(1200);
    expect(html).toContain('href="#Other">Hello Ben</a>');
  });

  it("fills the file's own #+MACRO and #+AUTHOR, leaving unknown and source-block ones as typed", () => {
    const html = render(
      tw,
      [
        "#+author: Ada",
        "#+MACRO: greet Hello *$1*, from {{{author}}}",
        "#+begin_src org",
        "#+MACRO: no x",
        "#+end_src",
        "#+begin_quote",
        "{{{greet(Sam)}}}",
        "#+end_quote",
        "{{{no}}}",
      ].join("\n"),
    );
    expect(html).toContain("<blockquote><p>Hello <strong>Sam</strong>, from Ada");
    expect(html).toContain("{{{no}}}");
  });

  it("stops a file macro that calls itself, and does not run eval macros", () => {
    const html = render(
      tw,
      "#+MACRO: twice {{{twice}}}{{{twice}}}\n#+MACRO: grow {{{grow($1$1$1$1$1$1$1$1)}}}\n#+MACRO: e (eval (+ 1 2))\n{{{twice}}} {{{grow(x)}}} {{{e}}}",
    );
    expect(html).toContain("{{{twice}}}");
    expect(html.length).toBeLessThan(100000);
    expect(html).toContain("e: (eval …) not supported");
  });

  it("fills heading cookies from child states, else from the section's top-level boxes", () => {
    const html = render(
      tw,
      [
        "* Parts [%] [0/0]",
        "** DONE a",
        "** TODO b",
        "** notes",
        "* Boxes [/]",
        "- [X] one",
        "  - [ ] nested",
        "- [-] half",
        "- [ ] two",
        "* Empty [/] [%]",
        "* Part [1/2] of the story",
      ].join("\n"),
    );
    expect(html).toContain("Parts [50%] [1/2]");
    expect(html).toContain("Boxes [1/3]");
    expect(html).toContain("Empty [0/0] [0%]");
    expect(html).toContain("Part [1/2] of the story");
  });

  it("shows the output of a code block in a list without its results line", () => {
    const block = "  #+begin_src sh\n  x\n  #+end_src";
    const html = render(tw, `- Then\n${block}\n\n  #+RESULTS: foo\n  : one\n\nNext\n\n  #+RESULTS:\n\nEnd`);
    expect(html).not.toContain("#+");
    expect(html).toMatch(/<pre class="tiddly-org-example">one<\/pre>\s*<p>Next\s*<\/p>\s*<p>End/);
    expect(render(tw, "#+begin_src sh\nx\n#+end_src\n\n#+RESULTS[0a1b]: foo\n: one")).not.toContain("#+");
    expect(render(tw, "Write #+RESULTS: foo below")).toContain("Write #+RESULTS: foo below");
  });

  it("shows the code of a block as it runs", () => {
    const note = [
      "- item\n  #+begin_src sh\n    echo a\n      two\n  #+end_src",
      "#+begin_src python\n\n\tif x:\n\t\ty\n\n    z\n#+end_src",
      "#+begin_src bash\n,* head\n,#+x\n,,* two\n  ,* in\n, plain\n#+end_src",
      "#+begin_src node\n\n#+end_src",
      "#+begin_quote\n#+begin_src sh\nquoted\n#+end_src\n#+end_quote",
      "#+begin_example\n#+begin_src sh\nno\n#+end_src\n#+end_example",
      ":NOTES:\n#+begin_src sh\nin text\n#+end_src\n:END:",
      "* H\nSCHEDULED: <2027-01-05 Tue>\n:PROPERTIES:\n:A: b\n:END:\n:NOTES:\n#+begin_src sh\nno\n#+end_src\n:END:",
    ].join("\n\n");
    const code: unknown[] = [];
    JSON.stringify(tw.wiki.parseText("text/x-org", note), (_key, node) => {
      if (node?.type === "codeblock") code.push(node.attributes.code.value);
      return node;
    });
    expect(code).toHaveLength(6);
    expect(findCodeBlocks(note, "text/x-org").map((block) => block.code)).toEqual(code);
  });
});
