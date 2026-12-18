// @vitest-environment node
import { createRequire } from "node:module";
import path from "node:path";
import { readFileSync } from "node:fs";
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

/** Boots a real TiddlyWiki, with or without the Org macro modules. */
const bootWiki = async (withOrgMacros: boolean): Promise<Tw> => {
  const tw = require("tiddlywiki").TiddlyWiki() as Tw & { preloadTiddlers: object[] };
  tw.preloadTiddlers = withOrgMacros
    ? [
        moduleTiddler("macro-rule.ts", "$:/plugins/tiddly-org/macro-rule.js", "wikirule"),
        moduleTiddler("macro-widget.ts", "$:/plugins/tiddly-org/macro-widget.js", "widget"),
      ]
    : [];
  tw.boot.argv = ["--version"];
  tw.boot.extraPlugins = ["tiddlywiki/markdown"];
  await new Promise<void>((resolve) => tw.boot.boot(resolve));
  tw.wiki.addTiddler({ title: "$:/org-macros/greet", tags: "$:/tags/Macro/Org", text: "Hello, ''$1''!" });
  tw.wiki.addTiddler({ title: "Loop", tags: "$:/tags/Macro/Org", "macro-name": "loop", text: "x{{{loop}}}" });
  // The app's own Markdown config, so this test fails if the pragma drops the rule.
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

  it("expands in Markdown tiddlers too", () => {
    expect(render({ title: "Md", type: "text/markdown", text: "Say {{{greet(World)}}} now" })).toContain(
      "Say Hello, <strong>World</strong>! now",
    );
  });
});
