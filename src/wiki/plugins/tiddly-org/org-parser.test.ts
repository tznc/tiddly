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

/** Boots a real TiddlyWiki with the parser and any extra module tiddlers. */
const bootWiki = async (modules: object[] = []): Promise<Tw> => {
  const tw = require("tiddlywiki").TiddlyWiki() as Tw & {
    preloadTiddlers: object[];
  };
  tw.preloadTiddlers = [parserModule, ...modules];
  tw.boot.argv = ["--version"];
  await new Promise<void>((resolve) => tw.boot.boot(resolve));
  return tw;
};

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
      expect(html).toContain(
        '<span class="tiddly-org-chip tiddly-org-todo" data-keyword="TODO">TODO</span>',
      );
      expect(html).toContain(
        '<span class="tiddly-org-chip tiddly-org-priority">#A</span>',
      );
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
      expect(html).toMatch(
        /<a class="tc-tiddlylink[^"]*" href="#Other%20Tiddler">Other Tiddler<\/a>/,
      );
      expect(html).toMatch(
        /<a class="tc-tiddlylink[^"]*" href="#notes">the notes<\/a>/,
      );
      expect(html).toContain(
        '<a class="tc-tiddlylink tiddly-org-unresolved" data-org-link-target="1234" data-org-link-type="id">by id</a>',
      );
      expect(html).toContain(
        '<a class="tc-tiddlylink tiddly-org-unresolved" data-org-link-target="20240101T000000" data-org-link-type="denote">denote:20240101T000000</a>',
      );
      expect(html).toMatch(
        /<a class="tc-tiddlylink-external" href="https:\/\/example.com"[^>]*>web<\/a>/,
      );
    });

    it("renders lists with checkboxes and nesting", () => {
      expect(html).toMatch(
        /<ul><li>one<\/li><li><input disabled="true" type="checkbox"\/?>unchecked<\/li>/,
      );
      expect(html).toMatch(
        /<input checked="true" disabled="true" type="checkbox"\/?>checked<ol><li>nested<\/li><\/ol><\/li><\/ul>/,
      );
    });

    it("hides #+ keywords", () => {
      expect(html).not.toContain("Project notes");
    });
  });

  it("reads TODO keywords from the wiki config, and from #+TODO: lines first", () => {
    tw.wiki.addTiddler({
      title: "$:/config/tiddly-org/todo-keywords",
      text: "TODO NEXT | DONE",
    });
    expect(render(tw, "* NEXT Run it\n")).toContain(
      'data-keyword="NEXT">NEXT</span>',
    );
    const own = render(
      tw,
      "#+TODO: WAITING | FIXED\n* FIXED Bug\n* NEXT Plain\n",
    );
    expect(own).toContain(
      '<span class="tiddly-org-chip tiddly-org-todo tiddly-org-done" data-keyword="FIXED">FIXED</span>',
    );
    expect(own).not.toContain('data-keyword="NEXT"');
  });

  it("keeps unknown elements as raw source", () => {
    const html = render(tw, "#+BEGIN_FOO\nsome *raw* text\n#+END_FOO\n");
    expect(html).toContain(
      '<pre class="tiddly-org-raw">#+BEGIN_FOO\nsome *raw* text\n#+END_FOO</pre>',
    );
  });
});
