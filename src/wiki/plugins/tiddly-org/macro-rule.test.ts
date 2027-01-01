// @vitest-environment node
import { createRequire } from "node:module";
import path from "node:path";
import { readdirSync, readFileSync } from "node:fs";
import { buildSync } from "esbuild";
import { beforeAll, describe, expect, it } from "vitest";

const require = createRequire(import.meta.url);

type Tw = {
  boot: { argv: string[]; extraPlugins?: string[]; boot(callback: () => void): void };
  wiki: {
    addTiddler(fields: Record<string, string>): void;
    parseText(type: string, text: string, options?: object): { tree: unknown[] };
    renderTiddler(type: string, title: string, options?: object): string;
  };
};

type LiveTw = {
  fakeDocument: { createElement(tag: string): { textContent: string } };
  wiki: {
    makeTranscludeWidget(
      title: string,
      options: object,
    ): { render(parent: object, next: null): void; refresh(changed: Record<string, boolean>): boolean };
  };
};

const moduleTiddler = (file: string, title: string, moduleType: string) => ({
  title,
  type: "application/javascript",
  "module-type": moduleType,
  text: buildSync({
    entryPoints: [path.join(__dirname, file)],
    bundle: true,
    format: "cjs",
    platform: "browser",
    write: false,
    external: ["$:/core/modules/widgets/widget.js"],
  }).outputFiles[0].text,
});

const bootWiki = async (withOrgMacros: boolean): Promise<Tw> => {
  const tw = require("tiddlywiki").TiddlyWiki() as Tw & { preloadTiddlers: object[] };
  tw.preloadTiddlers = withOrgMacros
    ? [
        moduleTiddler("macro-rule.ts", "$:/plugins/tiddly-app-org/macro-rule.js", "wikirule"),
        moduleTiddler("macro-widget.ts", "$:/plugins/tiddly-app-org/macro-widget.js", "widget"),
      ]
    : [];
  tw.boot.argv = ["--version"];
  tw.boot.extraPlugins = ["tiddlywiki/markdown"];
  await new Promise<void>((resolve) => tw.boot.boot(resolve));
  tw.wiki.addTiddler({ title: "$:/org-macros/greet", tags: "$:/tags/Macro/Org", text: "Hello, ''$1''!" });
  tw.wiki.addTiddler({ title: "Loop", tags: "$:/tags/Macro/Org", "macro-name": "loop", text: "x{{{loop}}}" });
  const libraryDir = path.join(__dirname, "macros/tiddlers");
  for (const file of readdirSync(libraryDir)) {
    const [header, text = ""] = readFileSync(path.join(libraryDir, file), "utf8").split(/\n\n/, 2);
    const fields = Object.fromEntries(header.split("\n").map((line) => line.split(/: (.*)/s, 2)));
    tw.wiki.addTiddler({ ...fields, text });
  }
  for (const name of ["renderWikiText", "renderWikiTextPragma"]) {
    const file = path.join(__dirname, `../../template/tiddlers/$__config_markdown_${name}.tid`);
    const [header, text] = readFileSync(file, "utf8").split(/\n\n/, 2);
    tw.wiki.addTiddler({ title: header.replace(/^title: /, "").trim(), text: text.trim() });
  }
  return tw;
};

const FILTER_FIXTURES = [
  "{{{ [tag[x]] }}}",
  "{{{ [[A]] }}}",
  "{{{ [list[]]||Template }}}",
  "See {{{ [tag[x]] }}} inline",
  "{{{ unknown(1) }}}",
];

describe("tiddly-org macro rule", () => {
  let plain: Tw;
  let tw: Tw;
  beforeAll(async () => {
    plain = await bootWiki(false);
    tw = await bootWiki(true);
  });

  it.each(FILTER_FIXTURES)("leaves filtered transclusion %s parsing as before", (text) => {
    const tree = (wiki: Tw["wiki"]) => JSON.stringify(wiki.parseText("text/vnd.tiddlywiki", text).tree);
    expect(tree(tw.wiki)).toBe(tree(plain.wiki));
  });

  const render = (fields: Record<string, string>) => {
    tw.wiki.addTiddler(fields);
    return tw.wiki.renderTiddler("text/html", fields.title, { variables: { currentTiddler: fields.title } });
  };

  it("expands a global macro inline and as a block, parsing the result as wikitext", () => {
    expect(render({ title: "Inline", text: "Say {{{greet(World)}}} now" })).toContain(
      "Say Hello, <strong>World</strong>! now",
    );
    expect(render({ title: "Block", text: "{{{greet(A\\, B)}}}\n" })).toBe("<p>Hello, <strong>A, B</strong>!</p>");
  });

  it("uses the tiddler's macros field over globals", () => {
    expect(
      render({
        title: "Local",
        text: "{{{greet(you)}}} {{{sig}}}",
        macros: "greet: Hi $1\nsig: by me",
      }),
    ).toBe("<p>Hi you by me</p>");
  });

  it("stops runaway recursion at depth 20", () => {
    const html = render({ title: "Looping", text: "{{{loop}}}" });
    expect(html.split("x").length - 1).toBe(20);
    expect(html).toContain("deeper than 20");
  });

  it("stops a macro that calls itself twice after 1000 calls", () => {
    const html = render({ title: "Doubling", text: "{{{a}}}", macros: "a: x{{{a}}}{{{a}}}" });
    expect(html.split("x").length - 1).toBeLessThanOrEqual(1000);
    expect(html.split("more than 1000 macro calls").length - 1).toBe(1);
  });

  it("counts the 1000 calls per refresh, not over the life of the view", () => {
    const { wiki, fakeDocument } = tw as unknown as LiveTw;
    tw.wiki.addTiddler({ title: "Live", text: "{{{outer}}}", macros: "outer: {{{inner}}}\ninner: 0" });
    const widget = wiki.makeTranscludeWidget("Live", { document: fakeDocument, variables: { currentTiddler: "Live" } });
    const container = fakeDocument.createElement("div");
    widget.render(container, null);
    for (let i = 1; i <= 1001; i++) {
      tw.wiki.addTiddler({ title: "Live", text: "{{{outer}}}", macros: `outer: {{{inner}}}\ninner: ${i}` });
      widget.refresh({ Live: true });
    }
    expect(container.textContent).toBe("1001");
  });

  it("expands in Markdown tiddlers too", () => {
    expect(render({ title: "Md", type: "text/markdown", text: "Say {{{greet(World)}}} now" })).toContain(
      "Say Hello, <strong>World</strong>! now",
    );
  });

  describe("built-in library", () => {
    const fields = {
      title: "Trip notes",
      creator: "ada",
      created: "20261218093000000",
      modified: "20261219101500000",
      "outline-parent": "Trips",
      venue: "Lisbon",
    };
    const expand = (text: string, extra: Record<string, string> = {}) =>
      render({ ...fields, ...extra, text }).replace(/^<p>|<\/p>$/g, "");

    it("expands title, author, date and modification-time", () => {
      tw.wiki.addTiddler({ title: "Trips", budget: "900" });
      expect(expand("{{{title}}} by {{{author}}}")).toBe("Trip notes by ada");
      expect(expand("{{{author}}}", { author: "Grace" })).toBe("Grace");
      expect(expand("{{{date(%Y-%m-%d)}}} {{{modification-time(%d %B)}}}")).toBe("2026-12-18 19 December");
      expect(expand("{{{date}}}")).toBe("18th December 2026");
    });

    it("expands time(FORMAT) as now", () => {
      expect(expand("{{{time(%Y)}}}")).toBe(String(new Date().getFullYear()));
    });

    it("reads properties, inherited or from a target, and keywords", () => {
      expect(expand("{{{property(venue)}}} {{{property(budget)}}} {{{property(budget,Trips)}}}")).toBe(
        "Lisbon 900 900",
      );
      expect(expand("{{{keyword(venue)}}}|{{{keyword(budget)}}}|")).toBe("Lisbon||");
    });

    it("numbers n counters in text order", () => {
      expect(expand("{{{n}}} {{{n}}} {{{n(fig)}}} {{{n(,-)}}} {{{n(fig,5)}}}")).toBe("1 2 1 2 5");
    });

    it("shows a not-supported badge for an (eval …) macro", () => {
      tw.wiki.addTiddler({ title: "$:/org-macros/shout", tags: "$:/tags/Macro/Org", text: "(eval (upcase $1))" });
      expect(expand("{{{shout(hi)}}}")).toContain('class="tiddly-org-macro-unsupported"');
      expect(expand("{{{shout(hi)}}}")).toContain("not supported");
    });
  });
});
